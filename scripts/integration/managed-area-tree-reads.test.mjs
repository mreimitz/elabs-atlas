// DG-337: a navigation area page (Personal, Public, Catalog, Shared) and a
// view-count batch read the tenant's folder tree once per request, so every
// folder decision of the page answers from memory instead of loading each
// listed folder on its own. The policy still decides every item from the
// same facts: these tests compare each page and batch against the former
// folder-by-folder reads (the per-item store, `per-item-store.mjs`, where
// each read takes its per-item fallback), item for item and page for page,
// and show an area page costs the same whatever the area holds.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  AREA_COMPLETE,
  createManagedReadServices,
} from "../../server/managed/read-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createViewServices } from "../../server/managed/view-services.mjs";
import {
  bindAdministratorEvidence,
  createFactsLoader,
  createGroupAdministratorEvidence,
  normalizeFactsConfig,
  touchesPublicArea,
} from "../../server/managed/facts.mjs";
import { effectiveFolderAccess } from "../../server/managed/policy.mjs";
import { createRoleMapCache } from "../../server/managed/role-map-cache.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { perItemStore } from "./per-item-store.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

/** Queries sent to PostgreSQL while `fn` runs, by statement. */
async function counted(fn) {
  const original = pg.Client.prototype.query;
  let queries = 0;
  const statements = [];
  pg.Client.prototype.query = function (...args) {
    queries++;
    statements.push(String(args[0]?.text ?? args[0]).slice(0, 120));
    return original.apply(this, args);
  };
  try {
    return { result: await fn(), queries, statements };
  } finally {
    pg.Client.prototype.query = original;
  }
}

/** A fresh migrated database, dropped after. */
async function database(t, connections = {}) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_area_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  // A plain client on the same database, for fixtures no service writes.
  connections.db = new pg.Client({ connectionString: url.href });
  await connections.db.connect();
  t.after(async () => {
    await connections.db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  return store;
}

/** A signed-in employee with a stored session. */
async function employee(store, displayName, groupIds = []) {
  const now = Date.now();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
  );
  const session = await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: subject.id,
      tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      csrfHash: "c".repeat(64),
      absoluteExpiresAt: new Date(now + 3600000),
      idleExpiresAt: new Date(now + 3600000),
    }),
  );
  return {
    ...subject,
    eligible: true,
    complete: true,
    groupIds,
    verifiedAt: now - 1,
    expiresAt: now + 600000,
    writableUntil: now + 600000,
    identityVersion: "1",
    sessionId: session.id,
    sessionVersion: String(session.version),
  };
}

const audit = (actor) => ({
  actorId: actor.id,
  action: "area.fixture",
  requestId: randomUUID(),
});

/** Adds `[person, group id or tenantId (everyone), role]` grants in `tx`. */
async function addGrants(tx, folderId, grants) {
  for (const [who, role] of grants)
    await tx.grants.add({
      folderId,
      tenantId,
      principalType:
        typeof who === "string"
          ? who === tenantId
            ? "everyone-signed-in"
            : "group"
          : "user",
      objectId: typeof who === "string" ? who : who.objectId,
      role,
    });
}

/** Adds these grants to an existing folder. */
const grant = (store, folderId, grants) =>
  store.transaction((tx) => addGrants(tx, folderId, grants), {
    policyMutation: true,
  });

/** A folder owned by `owner`, with these further grants. */
function folder(store, { name, owner, parentId, accessMode, grants = [] }) {
  return store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: audit(owner),
        name,
        ownerIds: [owner.id],
        accessMode,
        ...(parentId ? { parentId } : {}),
      });
      await addGrants(tx, f.id, [[owner, "folder-owner"], ...grants]);
      return f;
    },
    { policyMutation: true },
  );
}

const plain = Buffer.from("diagram: 1\nnodes: []\nedges: []\n");

/** `n` shared (or `visibility`) diagrams of `author` in `folderId`. */
function fill(store, author, folderId, n, visibility = "shared") {
  return store.transaction(async (tx) => {
    const out = [];
    for (let i = 0; i < n; i++)
      out.push(
        await tx.documents.create({
          folderId,
          ownerId: author.id,
          title: `Document ${randomUUID()}`,
          kind: "diagram",
          visibility,
          revision: {
            actorId: author.id,
            sourceBytes: plain,
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: audit(author),
        }),
      );
    return out;
  });
}

/** Every page of `list(position)`, or the refusal that ended it. */
async function allPages(list) {
  const out = [];
  let position = null;
  for (let n = 0; n < 200; n++) {
    let page;
    try {
      page = await list(position);
    } catch (e) {
      out.push({ error: e.code });
      break;
    }
    out.push(page);
    if (page.nextPosition === null) break;
    position = page.nextPosition;
  }
  return out;
}

/**
 * A tenant with every area: Public and Catalog (Erin administers them; each
 * holds open, restricted-to-a-group and hidden child folders), Alice's and
 * Bob's Personal areas (Alice shares some of hers with Bob, one with a
 * group, and keeps a restricted one), a team root shared with a group, and
 * a stranger's hidden root.
 */
async function tenant(store) {
  const adminGroup = randomUUID(),
    teamGroup = randomUUID();
  const erin = await employee(store, "Erin", [adminGroup]),
    alice = await employee(store, "Alice"),
    bob = await employee(store, "Bob", [teamGroup]),
    carol = await employee(store, "Carol"),
    stranger = await employee(store, "Stranger");
  const people = [erin, alice, bob, carol, stranger];
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const p = people.find((x) => x.objectId === objectId) ?? erin;
      return { ...p, sessionId: undefined, sessionVersion: undefined };
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const folders = createFolderServices({
    store,
    tenantId,
    administratorEvidence,
    directory,
  });
  const publicRoot = (
    await folders.ensurePublicArea({ actor: erin, requestId: randomUUID() })
  ).value.id;
  const catalogRoot = (
    await folders.ensureCatalogArea({ actor: erin, requestId: randomUUID() })
  ).value.id;
  const personalRoot = async (actor) =>
    (await folders.ensurePersonalArea({ actor, requestId: randomUUID() })).value
      .id;
  const roots = {
    alice: await personalRoot(alice),
    bob: await personalRoot(bob),
  };
  /** `n` child folders of `parentId`, in turn open, a team's, and hidden. */
  async function children(owner, parentId, n, label) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const kind = i % 3;
      out.push(
        await folder(store, {
          name: `${label} ${i}`,
          owner,
          parentId,
          accessMode: kind === 0 ? "inherited" : "restricted",
          grants: kind === 1 ? [[teamGroup, "reader"]] : [],
        }),
      );
    }
    return out;
  }
  const personalChildren = async (owner, n, label) => {
    const out = [];
    for (let i = 0; i < n; i++)
      out.push(
        await folders.create({
          actor: owner,
          input: {
            parentId: roots[owner.displayName.toLowerCase()],
            name: `${label} ${i}`,
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        }),
      );
    return out.map((f) => f.value);
  };
  const publicChildren = await children(erin, publicRoot, 6, "Public");
  const catalogChildren = await children(erin, catalogRoot, 6, "Catalog");
  const aliceChildren = await personalChildren(alice, 4, "Alice");
  await personalChildren(bob, 2, "Bob");
  // Alice shares her first folder with Bob, her second with the team group,
  // and keeps a restricted folder inside the first.
  await grant(store, aliceChildren[0].id, [[bob, "reader"]]);
  await grant(store, aliceChildren[1].id, [[teamGroup, "contributor"]]);
  const aliceSecret = await folder(store, {
    name: "Alice secret",
    owner: alice,
    parentId: aliceChildren[0].id,
    accessMode: "restricted",
  });
  const team = await folder(store, {
    name: "Team",
    owner: carol,
    accessMode: "restricted",
    grants: [[teamGroup, "reader"]],
  });
  const teamHidden = await folder(store, {
    name: "Team hidden",
    owner: carol,
    parentId: team.id,
    accessMode: "restricted",
  });
  const hidden = await folder(store, {
    name: "Hidden",
    owner: stranger,
    accessMode: "restricted",
  });
  // Documents in each kind of folder, for the view-count batches.
  const documents = [];
  for (const [author, list] of [
    [erin, [...publicChildren, ...catalogChildren]],
    [alice, [...aliceChildren, aliceSecret]],
    [carol, [team, teamHidden]],
    [stranger, [hidden]],
  ])
    for (const f of list)
      documents.push(...(await fill(store, author, f.id, 1)));
  documents.push(...(await fill(store, alice, aliceChildren[0].id, 2)));
  documents.push(
    ...(await fill(store, alice, aliceChildren[0].id, 2, "private")),
  );
  documents.push(...(await fill(store, carol, team.id, 2)));
  documents.push(...(await fill(store, stranger, hidden.id, 2)));
  return {
    people,
    administratorEvidence,
    folders,
    erin,
    alice,
    bob,
    carol,
    stranger,
    teamGroup,
    publicRoot,
    catalogRoot,
    roots,
    children,
    personalChildren,
    documents,
  };
}

const reads = (store, config, extra = {}) =>
  createManagedReadServices({ store, tenantId, ...config, ...extra });

const AREAS = ["personal", "public", "catalogArea", "designArea", "shared"];

test("every area page shows exactly what the folder-by-folder reads show", async (t) => {
  const store = await database(t);
  const { people, administratorEvidence } = await tenant(store);
  const config = { administratorEvidence };
  const now = reads(store, config),
    before = reads(perItemStore(store), config);
  let items = 0,
    pages = 0;
  for (const actor of people)
    for (const limit of [1, 2, 5, 100])
      for (const area of AREAS) {
        const list = (r) =>
          allPages((position) => r[area]({ actor, position, limit }));
        const expected = await list(before);
        assert.deepEqual(
          await list(now),
          expected,
          `${actor.displayName} ${area} limit ${limit}`,
        );
        items += expected.reduce((n, p) => n + (p.items?.length ?? 0), 0);
        pages += expected.length;
      }
  t.diagnostic(`items compared: ${items} on ${pages} pages`);
  assert.ok(items > 200, `only ${items} items compared`);
});

test("an area page costs the same whatever the area holds", async (t) => {
  const store = await database(t);
  const fixture = await tenant(store);
  const { administratorEvidence, alice, bob, erin, carol, teamGroup } = fixture;
  const r = reads(store, { administratorEvidence });
  const pageOf = {
    personal: () => r.personal({ actor: alice, position: null, limit: 100 }),
    public: () => r.public({ actor: bob, position: null, limit: 100 }),
    catalogArea: () =>
      r.catalogArea({ actor: alice, position: null, limit: 100 }),
    shared: () => r.shared({ actor: bob, position: null, limit: 100 }),
  };
  async function measure(label) {
    const out = {};
    for (const [area, run] of Object.entries(pageOf)) {
      // The second of two pages: the first may warm the connection.
      await run();
      const c = await counted(run);
      out[area] = { queries: c.queries, items: c.result.items.length };
      t.diagnostic(`${label}: ${area} ${c.queries} queries`);
      // DG337_STATEMENTS=1 lists each page's statements, in order.
      if (process.env.DG337_STATEMENTS) t.diagnostic(c.statements.join("\n"));
    }
    return out;
  }
  const small = await measure("small areas");
  // Ten times as many folders in every area: open, a group's and hidden.
  await fixture.personalChildren(alice, 26, "More of Alice");
  await fixture.children(erin, fixture.publicRoot, 30, "More public");
  await fixture.children(erin, fixture.catalogRoot, 30, "More catalog");
  for (let i = 0; i < 30; i++)
    await folder(store, {
      name: `Shared with Bob ${i}`,
      owner: carol,
      accessMode: "restricted",
      grants: i % 2 ? [[bob, "reader"]] : [[teamGroup, "reader"]],
    });
  const large = await measure("ten times the folders");
  for (const area of Object.keys(pageOf)) {
    assert.ok(
      large[area].items > small[area].items,
      `${area}: the larger area lists more folders`,
    );
    assert.equal(
      large[area].queries,
      small[area].queries,
      `${area}: ${large[area].items} folders against ${small[area].items}`,
    );
  }
});

test("a view-count batch counts exactly what the folder-by-folder reads count", async (t) => {
  const store = await database(t);
  const { people, administratorEvidence, documents } = await tenant(store);
  const config = { store, tenantId, administratorEvidence };
  const now = createViewServices(config),
    before = createViewServices({ ...config, store: perItemStore(store) });
  const documentIds = [...documents.map((d) => d.id), randomUUID()];
  let shown = 0,
    left = 0;
  for (const actor of people) {
    const expected = await before.forDocuments({ actor, documentIds });
    const c = await counted(() => now.forDocuments({ actor, documentIds }));
    assert.deepEqual(c.result, expected, actor.displayName);
    const old = await counted(() =>
      before.forDocuments({ actor, documentIds }),
    );
    t.diagnostic(
      `${actor.displayName}: ${c.queries} queries (folder by folder ${old.queries}), ${expected.items.length} of ${documentIds.length} shown`,
    );
    if (process.env.DG337_STATEMENTS) {
      const by = new Map();
      for (const q of c.statements) by.set(q, (by.get(q) ?? 0) + 1);
      t.diagnostic(
        [...by]
          .sort((a, b) => b[1] - a[1])
          .map(([q, n]) => `${n} x ${q}`)
          .join("\n"),
      );
    }
    // Each asset's folders answer from the one tree read, not their own.
    assert.ok(c.queries < old.queries, `${actor.displayName} costs less`);
    shown += expected.items.length;
    left += documentIds.length - expected.items.length;
  }
  assert.ok(shown > 20 && left > 20, `shown ${shown}, left out ${left}`);
});

/**
 * DG-337 (builder E): the role map path (area candidates from the epoch's
 * cached tree, folder decisions from the role map) against the per-folder
 * loads (the per-item store), for an administrator,
 * employees, a group member and a guest, over Trash folders, folders owned
 * from another tenant, a non-root everyone-signed-in grant, group grants,
 * every area, the folder-filtered document lists and the folder listing;
 * and the over-limit fallback (a cache bounded below the tree).
 */
// `foreign`: also two folders owned and granted from another tenant (one
// in Public, one at the top), in their own test so a refused folder cannot
// turn the main fixture's listings into one refusal compared with another.
async function roleMapTenant(t, { foreign = false } = {}) {
  const connections = {};
  const store = await database(t, connections);
  const fixture = await tenant(store);
  const { folders, alice, erin, carol, teamGroup, roots, publicRoot } = fixture;
  const created = (actor, parentId, name, grants = [], accessMode) =>
    folders.create({
      actor,
      input: {
        parentId,
        name,
        accessMode: accessMode ?? (grants.length ? "restricted" : "inherited"),
        grants,
      },
      requestId: randomUUID(),
    });
  // Trash: a Personal folder with a subfolder and a document, deleted.
  const doomed = await created(alice, roots.alice, "Doomed");
  const doomedChild = await created(alice, doomed.value.id, "Doomed child");
  await fill(store, alice, doomedChild.value.id, 1);
  await folders.deleteFolder({
    actor: alice,
    folderId: doomed.value.id,
    ifMatch: doomed.etag,
    requestId: randomUUID(),
  });
  // A non-root everyone-signed-in grant on a restricted folder deep in a
  // team tree, and a group grant below it.
  const open = await folder(store, {
    name: "Open to everyone",
    owner: carol,
    parentId: (
      await folder(store, {
        name: "Team section",
        owner: carol,
        accessMode: "restricted",
        grants: [[teamGroup, "contributor"]],
      })
    ).id,
    accessMode: "restricted",
    grants: [[tenantId, "reader"]],
  });
  const groupOnly = await folder(store, {
    name: "Group only",
    owner: carol,
    parentId: open.id,
    accessMode: "restricted",
    grants: [[teamGroup, "reader"]],
  });
  await fill(store, carol, open.id, 2);
  await fill(store, carol, groupOnly.id, 2);
  // Folders owned (and granted) from another tenant: one in Public, one at
  // the top. Every read refuses them.
  const otherTenant = randomUUID();
  const { db } = connections;
  const foreignIds = [];
  const foreignRefused = [];
  for (const parentId of foreign ? [publicRoot, null] : []) {
    try {
      const foreignSubject = (
        await db.query(
          "INSERT INTO subjects (id,tenant_id,object_id,display_name) VALUES ($1,$2,$3,'Foreign') RETURNING id,object_id::text",
          [randomUUID(), otherTenant, randomUUID()],
        )
      ).rows[0];
      const f = await store.transaction(
        async (tx) => {
          const row = await tx.folders.create({
            audit: audit(erin),
            name: "Foreign",
            ownerIds: [foreignSubject.id],
            accessMode: parentId ? "inherited" : "restricted",
            ...(parentId ? { parentId } : {}),
          });
          await tx.grants.add({
            folderId: row.id,
            tenantId: otherTenant,
            principalType: "user",
            objectId: foreignSubject.object_id,
            role: "folder-owner",
          });
          return row;
        },
        { policyMutation: true },
      );
      foreignIds.push(f.id);
      await fill(store, erin, f.id, 1);
    } catch (error) {
      // The database itself refusing such a folder is reported, not hidden.
      foreignRefused.push(error.code ?? error.message);
    }
  }
  // A guest: signed in, not eligible.
  const guest = {
    ...(await employee(store, "Guest", [teamGroup])),
    eligible: false,
  };
  const folderIds = (
    await db.query("SELECT id::text FROM folders ORDER BY id")
  ).rows.map((r) => r.id);
  const trashed = (
    await db.query(
      "SELECT count(*)::int AS n FROM folders WHERE deleted_at IS NOT NULL",
    )
  ).rows[0].n;
  return {
    store,
    fixture,
    actors: [...fixture.people, guest],
    folderIds,
    trashed,
    foreignIds,
    foreignRefused,
    victim: fixture.roots.alice,
    open,
  };
}

/** Every page of each area, document list and folder list per actor. */
async function everyRead(r, actors, folderIds) {
  const out = [];
  for (const actor of actors) {
    for (const limit of [1, 3, 100])
      for (const area of AREAS)
        out.push([
          `${actor.displayName} ${area} ${limit}`,
          await allPages((position) => r[area]({ actor, position, limit })),
        ]);
    const scan = (collection, filters, limit) =>
      allPages((position) =>
        r.scan({ actor, collection, filters, position, limit }),
      );
    out.push([
      `${actor.displayName} documents`,
      await scan("documents", {}, 7),
    ]);
    out.push([`${actor.displayName} folders`, await scan("folders", {}, 7)]);
    for (const folderId of folderIds) {
      out.push([
        `${actor.displayName} documents in ${folderId}`,
        await scan("documents", { folderId }, 50),
      ]);
      out.push([
        `${actor.displayName} shared drafts in ${folderId}`,
        await scan("documents", { visibility: "shared", folderId }, 50),
      ]);
    }
  }
  return out;
}

const compare = (actual, expected) => {
  for (let i = 0; i < expected.length; i++)
    assert.deepEqual(actual[i], expected[i], expected[i][0]);
  assert.equal(actual.length, expected.length);
};

/** The kind of read an `everyRead` label names. */
const readKind = (label) =>
  / (documents|shared drafts) in /.test(label)
    ? "folder-filtered listing"
    : / documents$/.test(label)
      ? "document listing"
      : / folders$/.test(label)
        ? "folder listing"
        : "areas";
/** Items returned per read kind, and per kind and actor. */
function itemCounts(reads) {
  const kinds = {},
    byActor = {};
  for (const [label, pages] of reads) {
    const kind = readKind(label),
      actor = label.split(" ")[0],
      n = pages.reduce((sum, p) => sum + (p.items?.length ?? 0), 0);
    kinds[kind] = (kinds[kind] ?? 0) + n;
    byActor[kind] ??= {};
    byActor[kind][actor] = (byActor[kind][actor] ?? 0) + n;
  }
  return { kinds, byActor };
}

/**
 * A role map cache that records every map it hands out (a copy, as handed
 * out, with the actor, time, evidence and epoch it was computed for).
 */
function capturing(inner) {
  const captured = [];
  return {
    captured,
    cache: {
      ...inner,
      roleMap(snapshot, epoch, base) {
        const roles = inner.roleMap(snapshot, epoch, base);
        captured.push({ epoch: String(epoch), base, roles: new Map(roles) });
        return roles;
      },
    },
  };
}

/**
 * Every decision of every captured role map against the policy's answer
 * from that folder's own load, in its own read transaction: the facts a
 * folder read loads (`folder.read` with its visible parent), the map's
 * administrator evidence bound as the read services bind it (only when the
 * facts reach a curated area), `effectiveFolderAccess` at the map's time.
 * Returns each difference (an entry whose own load refuses counts).
 */
async function decisionDifferences(store, captured) {
  const loader = createFactsLoader(normalizeFactsConfig({ tenantId }));
  const seen = new Set(),
    differences = [];
  let decisions = 0;
  for (const { epoch, base, roles } of captured) {
    const key = JSON.stringify([
      epoch,
      base.actor,
      base.administrator,
      [...roles],
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [folderId, decided] of roles) {
      decisions++;
      const own = await store.read(async (tx) => {
        try {
          const facts = await loader.load(tx, {
            actor: base.actor,
            now: base.now,
            action: "folder.read",
            resource: { kind: "folder", id: folderId },
            operation: { visibleParent: true },
          });
          if (facts.policyVersion !== epoch)
            return { stale: facts.policyVersion };
          if (base.administrator && touchesPublicArea(facts))
            bindAdministratorEvidence(facts, {
              action: "folder.read",
              evidence: base.administrator,
            });
          return effectiveFolderAccess({
            actor: base.actor,
            folderId,
            facts,
            now: base.now,
          });
        } catch (error) {
          return { error: error.code ?? error.message };
        }
      });
      if (!isDeepStrictEqual({ ...decided }, { ...own }))
        differences.push({
          actor: base.actor.displayName ?? base.actor.id,
          folderId,
          decided,
          own,
        });
    }
  }
  return { decisions, maps: seen.size, differences };
}

test("DG-337: role-map reads answer exactly what per-folder loads answer, for every actor and fixture", async (t) => {
  const { store, fixture, actors, folderIds, trashed } = await roleMapTenant(t);
  assert.ok(trashed >= 2, "Trash folders in the tree");
  const config = { administratorEvidence: fixture.administratorEvidence };
  const roleMaps = createRoleMapCache();
  const { cache, captured } = capturing(roleMaps);
  const now = reads(store, config, { roleMaps: cache }),
    before = reads(perItemStore(store), config);
  const expected = await everyRead(before, actors, folderIds);
  compare(await everyRead(now, actors, folderIds), expected);
  // The role map path ran: trees and role maps were cached.
  assert.equal(roleMaps.size().trees, 1);
  assert.ok(roleMaps.size().roleMaps >= 4, JSON.stringify(roleMaps.size()));
  // Every single decision the role maps handed out is the folder's own.
  const checked = await decisionDifferences(store, captured);
  t.diagnostic(
    `${checked.maps} distinct role maps, ${checked.decisions} decisions checked against per-folder loads`,
  );
  assert.deepEqual(checked.differences, []);
  // Every signed-in person got role maps (the ineligible guest's session
  // check refuses before any).
  assert.deepEqual(
    new Set(captured.map(({ base }) => base.actor.id)),
    new Set(fixture.people.map((p) => p.id)),
  );
  assert.ok(
    checked.decisions >= checked.maps * (folderIds.length - trashed) &&
      checked.decisions > 0,
    `only ${checked.decisions} decisions`,
  );
  // Something on every side: items of every read kind, refusals, and
  // empty folders. No read of this fixture fails outright.
  const flat = expected.flatMap(([, pages]) => pages);
  const { kinds, byActor } = itemCounts(expected);
  t.diagnostic(
    `${expected.length} reads; items compared per kind: ${JSON.stringify(kinds)}`,
  );
  const floors = {
    areas: 60,
    "folder listing": 10,
    "document listing": 10,
    "folder-filtered listing": 20,
  };
  for (const [kind, floor] of Object.entries(floors))
    assert.ok(
      (kinds[kind] ?? 0) >= floor,
      `${kind}: only ${kinds[kind] ?? 0} items (floor ${floor})`,
    );
  assert.ok(
    Object.values(byActor["folder listing"]).some((n) => n > 0),
    "the folder listing returns items for at least one actor",
  );
  assert.ok(flat.some((p) => p.error === "not-found"));
  assert.ok(
    expected.some(
      ([label, pages]) =>
        readKind(label) === "folder-filtered listing" &&
        pages.length === 1 &&
        pages[0].items?.length === 0,
    ),
    "an empty folder's listing",
  );
  // The unfiltered listings answer every signed-in person (foreign
  // folders, which would fail them, have their own test); the ineligible
  // guest is refused them on both paths.
  const unfiltered = expected.filter(([label]) =>
    ["document listing", "folder listing"].includes(readKind(label)),
  );
  const names = new Set(fixture.people.map((p) => p.displayName));
  assert.deepEqual(
    unfiltered
      .filter(([label]) => names.has(label.split(" ")[0]))
      .filter(([, pages]) => pages.some((p) => p.error))
      .map(([label]) => label),
    [],
  );
  assert.deepEqual(
    unfiltered
      .filter(([, pages]) => pages.some((p) => p.error))
      .map(([label]) => label),
    ["Guest documents", "Guest folders"],
  );
  // The over-limit fallback: a cache bounded below the tree answers the
  // same through the per-folder loads, and caches the tree as too large.
  const small = createRoleMapCache({ maxFolders: 1 });
  compare(
    await everyRead(
      reads(store, config, { roleMaps: small }),
      actors,
      folderIds,
    ),
    expected,
  );
  assert.equal(small.size().roleMaps, 0);
  // A missing area root's 404 tells the personal adapter the area is
  // incomplete, on both paths (a person without a Personal area yet).
  const newcomer = await employee(store, "Newcomer");
  for (const r of [before, now])
    await assert.rejects(
      r.personal({ actor: newcomer, position: null, limit: 5 }),
      (error) => error.code === "not-found" && error[AREA_COMPLETE] === false,
    );
});

test("DG-337: folders of another tenant are refused by both paths; no role map answers for them", async (t) => {
  const { store, fixture, actors, folderIds, foreignIds, foreignRefused } =
    await roleMapTenant(t, { foreign: true });
  t.diagnostic(
    `foreign-tenant folders: ${foreignIds.length} (refused by the database: ${foreignRefused.join(", ") || "none"})`,
  );
  assert.equal(
    foreignIds.length,
    2,
    `foreign folders refused by the database: ${foreignRefused}`,
  );
  const config = { administratorEvidence: fixture.administratorEvidence };
  const { cache, captured } = capturing(createRoleMapCache());
  const now = reads(store, config, { roleMaps: cache }),
    before = reads(perItemStore(store), config);
  // The refusal itself: each foreign folder's own read fails for every
  // actor, administrators included, on both paths.
  for (const r of [before, now])
    for (const actor of actors)
      for (const folderId of foreignIds)
        await assert.rejects(r.folder({ actor, folderId }), (error) => {
          assert.notEqual(error.code, undefined);
          return true;
        });
  const expected = await everyRead(before, actors, folderIds),
    actual = await everyRead(now, actors, folderIds);
  assert.equal(actual.length, expected.length);
  // Every read the per-folder path answers, the role-map path answers the
  // same. A read the per-folder path fails as unavailable (a foreign
  // folder among its candidates: the candidate query refuses its row) may
  // fail at another page on the role-map path, which skips denied
  // candidates before that folder's own load refuses it; neither ever
  // shows it (checked below).
  let failed = 0;
  const firstFailing = (pages) => {
    const n = pages.findIndex((p) => p.error);
    return n === -1 ? "none" : `page ${n + 1} (${pages[n].error})`;
  };
  for (let i = 0; i < expected.length; i++) {
    assert.equal(actual[i][0], expected[i][0]);
    // Only the foreign folder's refusal is excused; any other failure (a
    // 404 of an area the actor has not, say) must match exactly.
    if (expected[i][1].some((p) => p.error === "unavailable")) {
      failed++;
      t.diagnostic(
        `excused ${expected[i][0]}: per-folder fails at ${firstFailing(expected[i][1])}, role map at ${firstFailing(actual[i][1])}`,
      );
    } else assert.deepEqual(actual[i], expected[i], expected[i][0]);
  }
  t.diagnostic(
    `${expected.length} reads, ${failed} failed on the per-folder path at a foreign folder`,
  );
  // The diverging case is exercised: some reads meet a foreign folder.
  assert.ok(failed > 0, "no read met a foreign folder");
  // No item of any read, on either path, is a foreign folder or lies in
  // one (a document's folder, a folder's parent, an area page's root).
  const foreign = new Set(foreignIds);
  let shown = 0;
  for (const [label, pages] of [...expected, ...actual])
    for (const page of pages) {
      if (page.root?.value) {
        shown++;
        assert.equal(foreign.has(page.root.value.id), false, label);
      }
      for (const item of page.items ?? []) {
        shown++;
        for (const key of ["id", "folderId", "parentId"])
          assert.equal(
            foreign.has(item[key]),
            false,
            `${label}: ${key} of ${JSON.stringify(item)}`,
          );
      }
    }
  assert.ok(shown > 0, "items were shown");
  // No role map decides a foreign folder: their own loads decide (and
  // refuse), and every other decision is the folder's own.
  assert.ok(captured.length > 0, "role maps were used");
  for (const { roles } of captured)
    for (const id of foreignIds) assert.equal(roles.has(id), false, id);
  const checked = await decisionDifferences(store, captured);
  t.diagnostic(`${checked.decisions} decisions checked`);
  assert.deepEqual(checked.differences, []);
});

test("DG-337: the comparison catches one role-map decision that differs from the folder's own", async (t) => {
  const { store, fixture, actors, folderIds, victim } = await roleMapTenant(t);
  const config = { administratorEvidence: fixture.administratorEvidence };
  const alice = actors.find((a) => a.displayName === "Alice");
  const before = reads(perItemStore(store), config);
  // Seeded divergence: the role map hides one folder Alice reads (her
  // Personal root's first child) that its own load allows.
  const child = (
    await before.personal({ actor: alice, position: null, limit: 100 })
  ).items[0].id;
  assert.ok(child && victim);
  const real = createRoleMapCache();
  const seeded = {
    ...real,
    roleMap(snapshot, epoch, base) {
      const roles = real.roleMap(snapshot, epoch, base);
      if (base.actor.id === alice.id)
        roles.set(child, Object.freeze({ allowed: false, code: "not-found" }));
      return roles;
    },
  };
  const { cache, captured } = capturing(seeded);
  const expected = await everyRead(before, [alice], folderIds);
  const actual = await everyRead(
    reads(store, config, { roleMaps: cache }),
    [alice],
    folderIds,
  );
  assert.throws(() => compare(actual, expected), assert.AssertionError);
  const differing = expected
    .filter((e, i) => !isDeepStrictEqual(actual[i], e))
    .map(([label]) => label);
  t.diagnostic(`divergent reads: ${differing.join("; ")}`);
  assert.ok(differing.some((label) => label.startsWith("Alice personal")));
  // The per-decision check names exactly the seeded decision.
  const checked = await decisionDifferences(store, captured);
  assert.ok(checked.differences.length > 0, "the seeded decision is caught");
  assert.deepEqual(
    [...new Set(checked.differences.map((d) => d.folderId))],
    [child],
  );
  for (const d of checked.differences) {
    assert.equal(d.decided.allowed, false);
    assert.equal(d.own.allowed, true);
  }
});

test("DG-337: a folder entered by the tree or seed statements deep-equals its own read", async (t) => {
  const connections = {};
  const store = await database(t, connections);
  await tenant(store);
  const ids = (
    await connections.db.query("SELECT id FROM folders ORDER BY id")
  ).rows.map((r) => r.id);
  // Grants of every kind and people in the folders compared.
  const kinds = (
    await connections.db.query(
      "SELECT DISTINCT principal_type FROM folder_grants ORDER BY 1",
    )
  ).rows.map((r) => r.principal_type);
  assert.ok(kinds.includes("group") && kinds.includes("user"), kinds.join());
  const budget = { maxBytes: String(64 * 1024 * 1024), repeatable: true };
  const get = (r, id) =>
    r.folders.getWithOwnersAndGrants({ tenantId, id, maxMembers: 1000 });
  // Each folder in its own read transaction, without a tree.
  const own = [];
  for (const id of ids)
    own.push(
      await store.read((tx) =>
        get(tx.readModels.withMetadataBudget(budget), id),
      ),
    );
  assert.ok(own.some((f) => f.grants.length > 1));
  // The tree statement (`prefetchTree`) enters every folder; each read then
  // answers from memory.
  const tree = await store.read(async (tx) => {
    const r = tx.readModels.withMetadataBudget({ ...budget, shared: true });
    const entered = await r.folders.prefetchTree({
      tenantId,
      maxFolders: 1000,
    });
    assert.deepEqual(entered, ids);
    const { result, queries } = await counted(async () => {
      const out = [];
      for (const id of ids) out.push(await get(r, id));
      return out;
    });
    assert.equal(queries, 0, "every folder answered from the tree");
    return result;
  });
  assert.deepEqual(tree, own);
  // The seed statement (`seedFolders`): a tree with no folder entered
  // (`accessTree`), so each folder read enters its ancestry as one set.
  const seeded = await store.read(async (tx) => {
    const r = tx.readModels.withMetadataBudget({ ...budget, shared: true });
    const snapshot = await r.folders.accessTree({
      tenantId,
      maxFolders: 1000,
      cache: createRoleMapCache(),
    });
    assert.ok(snapshot, "the access tree was read");
    const { result, statements } = await counted(async () => {
      const out = [];
      for (const id of ids) out.push(await get(r, id));
      return out;
    });
    // The folders came from the seed statement, not from their own reads.
    assert.ok(
      statements.some((s) =>
        s.startsWith("SELECT z.batch_bytes,(SELECT array_agg(q.subject_id)"),
      ),
      "the seed statement ran",
    );
    return result;
  });
  assert.deepEqual(seeded, own);
});
