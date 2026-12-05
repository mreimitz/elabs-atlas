// DG-245: navigation cost on PostgreSQL. Production 2026-10-25: folders-list
// 1.6 s typical, library-list and documents-list up to 14.9 s, and the MCP
// workspace tree 11 s typical, because every listed item was authorized with
// its own facts load and every hidden candidate was examined. A listing now
// decides the caller's role in every folder once, reads only the candidates
// that role can show, authorizes each returned item as before, and reads the
// library's and search's rows in batches.
import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { availableParallelism, loadavg } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createAdminServices } from "../../server/managed/admin-services.mjs";
import { createRoleMapCache } from "../../server/managed/role-map-cache.mjs";
import {
  backfillSearchText,
  indexPublication,
} from "../../server/managed/search-text.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { NARROWING, PREFETCH, hidingStore } from "./per-item-store.mjs";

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
  const statements = new Map();
  pg.Client.prototype.query = function (...args) {
    queries++;
    const text = String(args[0]?.text ?? args[0]).slice(0, 90);
    statements.set(text, (statements.get(text) ?? 0) + 1);
    return original.apply(this, args);
  };
  const started = performance.now();
  try {
    const result = await fn();
    return {
      result,
      queries,
      ms: Math.round(performance.now() - started),
      statements,
    };
  } finally {
    pg.Client.prototype.query = original;
  }
}

/** The statements `c` sent more than once, most frequent first. */
const repeated = (c) =>
  [...c.statements]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])
    .map(([sql, n]) => `${n} x ${sql}`)
    .join("\n");

/** A fresh migrated database (and a plain client of it), dropped after. */
async function database(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_nav_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  return { store, db };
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
  action: "cost.fixture",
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
function folder(store, { name, owner, parentId, accessMode, grants }) {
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
const sha = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

/** Creates a document in `tx`, as `author`. */
function createIn(tx, author, folderId, extra = {}, revision = {}) {
  return tx.documents.create({
    folderId,
    ownerId: author.id,
    title: `Document ${randomUUID()}`,
    kind: "diagram",
    visibility: "shared",
    revision: {
      actorId: author.id,
      sourceBytes: plain,
      valid: true,
      schemaVersion: "1",
      rendererVersion: "fixture",
      ...revision,
    },
    audit: audit(author),
    ...extra,
  });
}

/** Publishes `doc`'s head revision as its first publication, in `tx`. */
async function publishIn(tx, owner, doc) {
  const p = await tx.proposals.insert({
    tenantId,
    targetDocumentId: doc.id,
    submittedDocumentId: doc.id,
    submittedRevisionId: doc.headRevisionId,
    expectedPublicationId: null,
    authorId: owner.id,
    submittedTitle: doc.title,
    submittedKind: doc.kind,
    submissionSummary: "Fixture",
    audit: audit(owner),
  });
  await tx.query(
    "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
    [p.id, owner.id],
  );
  await tx.audit.append({
    ...audit(owner),
    resourceId: p.id,
    resourceVersion: "2",
  });
  const pub = await tx.publications.insert({
    tenantId,
    documentId: doc.id,
    number: 1,
    revisionDocumentId: doc.id,
    revisionId: doc.headRevisionId,
    proposalId: p.id,
    authorId: owner.id,
    approverId: owner.id,
    rendererVersion: "fixture",
    audit: audit(owner),
  });
  await tx.query(
    "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
    [doc.id, pub.id],
  );
  // As documents.advancePublication: the search index follows it.
  await indexPublication(tx, doc.id, pub.id);
  await tx.audit.append({
    ...audit(owner),
    resourceId: doc.id,
    resourceVersion: (await tx.documents.get(doc.id)).version,
  });
  return pub;
}

/**
 * `n` diagrams of `author` in `folderId`: shared ones, each published when
 * `published`, or private drafts; `revision` (or `revision(i)` for the i-th)
 * overrides their revision. Returns them.
 */
async function fill(
  store,
  author,
  folderId,
  n,
  { published = false, visibility = "shared", revision = {} } = {},
) {
  const out = [];
  for (let done = 0; done < n;) {
    const step = Math.min(50, n - done);
    await store.transaction(async (tx) => {
      for (let i = 0; i < step; i++) {
        const d = await createIn(
          tx,
          author,
          folderId,
          { visibility },
          typeof revision === "function" ? revision(out.length) : revision,
        );
        if (published) await publishIn(tx, author, d);
        out.push(d);
      }
    });
    done += step;
  }
  return out;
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

/** A search engine that matches every authorized document. */
const engine = {
  matchDocumentText: () => ({ titleMatch: true, titleRanges: [], reasons: [] }),
  searchDisplayText: (s) => s,
};

/**
 * `store` for listings item by item as before DG-245: without the folder
 * tree read (`folders.prefetchTree`, as past ROLE_MAP_FOLDERS), without the
 * candidate reads' narrowing inputs (NARROWING: a folder filter's own draft
 * scope included) and without their `prefetch` option.
 */
const itemByItem = (store) =>
  hidingStore(store, ["folders.prefetchTree", NARROWING, PREFETCH]);
const services = (store, extra = {}) =>
  createManagedReadServices({
    store,
    tenantId,
    loadEngine: () => engine,
    ...extra,
  });
/**
 * DG-337: what `run(reads)` costs on the first request of a policy epoch
 * (`cold`: read services with an empty tree and role map cache, so the
 * request reads the epoch's access tree) and on the next one (`warm`: the
 * same services, the tree cached). The cache lives per process and epoch
 * (`role-map-cache.mjs`), so a measurement that left it to chance would
 * compare a first request with a later one whenever no policy change came
 * between them. Both, and the last result.
 */
async function coldAndWarm(store, run, extra = {}) {
  const reads = services(store, { ...extra, roleMaps: createRoleMapCache() });
  const cold = await counted(() => run(reads)),
    warm = await counted(() => run(reads));
  return { cold, warm };
}
/** `c.queries`, cold and warm, of a `coldAndWarm` measurement. */
const queriesOf = ({ cold, warm }) => ({
  cold: cold.queries,
  warm: warm.queries,
});

/** The listings a folder expansion and the workspace tree send. */
const listings = {
  sharedDrafts: (reads, actor, folderId, position, limit = 50) =>
    reads.scan({
      actor,
      collection: "documents",
      filters: { visibility: "shared", ...(folderId ? { folderId } : {}) },
      position,
      limit,
    }),
  mine: (reads, actor, folderId, position, limit = 50) =>
    reads.scan({
      actor,
      collection: "documents",
      filters: {
        visibility: "private",
        authorId: actor.id,
        ...(folderId ? { folderId } : {}),
      },
      position,
      limit,
    }),
  library: (reads, actor, folderId, position, limit = 50) =>
    reads.scan({
      actor,
      collection: "library",
      filters: folderId ? { folderId } : {},
      position,
      limit,
    }),
  folders: (reads, actor, _folderId, position, limit = 100) =>
    reads.scan({
      actor,
      collection: "folders",
      filters: {},
      position,
      limit,
    }),
  search: (reads, actor, _folderId, position, limit = 50) =>
    reads.search({ actor, query: "Document", position, limit }),
};

/**
 * A team tree: Team (restricted; owner, contributor, reader), Target
 * inside it, and Hidden (restricted, only its owner) for the documents
 * outside the caller's reach.
 */
async function teamTree(store) {
  const owner = await employee(store, "Owner"),
    contributor = await employee(store, "Contributor"),
    reader = await employee(store, "Reader"),
    stranger = await employee(store, "Stranger");
  const team = await folder(store, {
    name: "Team",
    owner,
    accessMode: "restricted",
    grants: [
      [contributor, "contributor"],
      [reader, "reader"],
    ],
  });
  const target = await folder(store, {
    name: "Target",
    owner,
    parentId: team.id,
    accessMode: "inherited",
    grants: [],
  });
  const hidden = await folder(store, {
    name: "Hidden",
    owner: stranger,
    accessMode: "restricted",
    grants: [],
  });
  return { owner, contributor, reader, stranger, team, target, hidden };
}

test("a folder page costs the same whatever the folder and tenant hold", async (t) => {
  const { store } = await database(t);
  const tree = await teamTree(store);
  // A folder expansion: its shared drafts, the caller's private drafts and
  // its library, 20 items a page; each the first request of its epoch
  // (cold) and the next one (warm).
  const pages = {
    sharedDrafts: (reads) =>
      listings.sharedDrafts(reads, tree.contributor, tree.target.id, null, 20),
    mine: (reads) =>
      listings.mine(reads, tree.contributor, tree.target.id, null, 20),
    library: (reads) =>
      listings.library(reads, tree.reader, tree.target.id, null, 20),
  };
  async function measure(label) {
    const out = {};
    for (const [name, run] of Object.entries(pages)) {
      const m = await coldAndWarm(store, run);
      for (const [state, c] of Object.entries(m)) {
        assert.equal(c.result.items.length, 20, `${label}: ${name} ${state}`);
        t.diagnostic(
          `${label}: ${name} ${state} ${c.queries} queries, ${c.ms} ms`,
        );
        if (process.env.DG245_STATEMENTS) t.diagnostic(repeated(c));
      }
      assert.deepEqual(m.warm.result, m.cold.result, `${label}: ${name}`);
      out[name] = queriesOf(m);
    }
    return out;
  }
  const add = async (n) => {
    await fill(store, tree.owner, tree.target.id, n, { published: true });
    await fill(store, tree.contributor, tree.target.id, n, {
      visibility: "private",
    });
  };
  await add(20);
  await fill(store, tree.stranger, tree.hidden.id, 50, { published: true });
  const small = await measure("20 items, 50 hidden");
  await add(180);
  const large = await measure("200 items, 50 hidden");
  await fill(store, tree.stranger, tree.hidden.id, 950, { published: true });
  const crowded = await measure("200 items, 1,000 hidden");
  assert.deepEqual(large, small, "a folder of 200 items against 20");
  assert.deepEqual(crowded, large, "1,000 hidden documents against 50");
});

test("the folder tree costs the same whatever the tenant holds", async (t) => {
  const { store } = await database(t);
  const tree = await teamTree(store);
  // The first walk of an epoch (cold) and the next one (warm).
  const walk = async (label) => {
    const m = await coldAndWarm(store, (reads) =>
      allPages((position) =>
        listings.folders(reads, tree.contributor, null, position, 100),
      ),
    );
    for (const [state, c] of Object.entries(m)) {
      t.diagnostic(`${label}, ${state}: ${c.queries} queries, ${c.ms} ms`);
      if (process.env.DG245_STATEMENTS) t.diagnostic(repeated(c));
      assert.equal(c.result.length, 1);
      assert.deepEqual(
        c.result[0].items.map((f) => f.id),
        [tree.team.id, tree.target.id].sort(),
      );
    }
    return queriesOf(m);
  };
  const hiddenFolders = async (n) => {
    for (let i = 0; i < n; i++)
      await folder(store, {
        name: `Hidden ${i}`,
        owner: tree.stranger,
        accessMode: "restricted",
        grants: [],
      });
  };
  await hiddenFolders(19);
  await fill(store, tree.stranger, tree.hidden.id, 50);
  const small = await walk("20 hidden folders, 50 documents");
  await hiddenFolders(180);
  const more = await walk("200 hidden folders, 50 documents");
  await fill(store, tree.stranger, tree.hidden.id, 950);
  const crowded = await walk("200 hidden folders, 1,000 documents");
  assert.deepEqual(more, small, "200 hidden folders against 20");
  assert.deepEqual(crowded, more, "1,000 documents against 50");
});

test("library and search pages read their rows in batches", async (t) => {
  const { store } = await database(t);
  const tree = await teamTree(store);
  await fill(store, tree.owner, tree.target.id, 30, { published: true });
  await fill(store, tree.contributor, tree.team.id, 10);
  await fill(store, tree.stranger, tree.hidden.id, 50, { published: true });
  const now = services(store),
    before = services(itemByItem(store));
  for (const [name, actor] of [
    ["library", tree.reader],
    ["search", tree.reader],
    ["search", tree.contributor],
  ]) {
    const run = (reads) =>
      counted(() => listings[name](reads, actor, null, null));
    const old = await run(before),
      current = await run(now);
    assert.deepEqual(current.result, old.result, name);
    t.diagnostic(
      `${name} as ${actor.displayName} (${current.result.items.length} items): ${old.queries} queries before, ${current.queries} now (${old.ms} ms, ${current.ms} ms)`,
    );
    if (process.env.DG245_STATEMENTS) t.diagnostic(repeated(current));
    assert.ok(
      current.queries * 10 <= old.queries,
      `${name}: ${current.queries} queries now, ${old.queries} before`,
    );
  }
});

test("the workspace tree's listings cost the same whatever is hidden", async (t) => {
  const { store } = await database(t);
  const tree = await teamTree(store);
  await fill(store, tree.owner, tree.target.id, 20, { published: true });
  await fill(store, tree.contributor, tree.team.id, 5, {
    visibility: "private",
  });
  // What MCP workspace_tree walks (server/managed/mcp/tools.mjs): the
  // folders, then every page of the caller's private drafts, the shared
  // drafts and the library, 100 at a time.
  const pass = async (reads) => {
    const out = {};
    for (const name of ["folders", "mine", "sharedDrafts", "library"])
      out[name] = await allPages((position) =>
        listings[name](reads, tree.contributor, null, position, 100),
      );
    return out;
  };
  // The first walk of an epoch (cold) and the next one (warm).
  const walk = async () => {
    const m = await coldAndWarm(store, pass);
    assert.deepEqual(m.warm.result, m.cold.result);
    return { ...m, result: m.cold.result, queries: queriesOf(m) };
  };
  const items = (result) =>
    Object.fromEntries(
      Object.entries(result).map(([name, pages]) => [
        name,
        pages.flatMap((p) => p.items ?? [p]),
      ]),
    );
  await fill(store, tree.stranger, tree.hidden.id, 50, { published: true });
  const small = await walk();
  await fill(store, tree.stranger, tree.hidden.id, 950, { published: true });
  const crowded = await walk(),
    old = await counted(() => pass(services(itemByItem(store))));
  const cost = ({ cold, warm }) =>
    `${cold.queries} queries, ${cold.ms} ms cold; ${warm.queries} queries, ${warm.ms} ms warm`;
  t.diagnostic(
    `50 hidden: ${cost(small)}; 1,000 hidden: ${cost(crowded)}; before: ${old.queries} queries, ${old.ms} ms, ${Object.values(old.result).reduce((n, p) => n + p.length, 0)} pages`,
  );
  assert.deepEqual(crowded.result, small.result);
  assert.deepEqual(crowded.queries, small.queries, "1,000 hidden against 50");
  // Hidden candidates no longer end a page early: one page each.
  for (const pages of Object.values(crowded.result))
    assert.equal(pages.length, 1);
  assert.deepEqual(items(crowded.result), items(old.result));
});

test("a folder page of a 2,000-document tenant answers within 150 ms", async (t) => {
  const { store } = await database(t);
  const tree = await teamTree(store);
  await fill(store, tree.owner, tree.target.id, 150, { published: true });
  await fill(store, tree.contributor, tree.target.id, 50, {
    visibility: "private",
  });
  await fill(store, tree.stranger, tree.hidden.id, 900, { published: true });
  await fill(store, tree.stranger, tree.hidden.id, 900);
  const reads = services(store);
  const busy = loadavg()[0] > availableParallelism();
  for (const [name, actor] of [
    ["sharedDrafts", tree.contributor],
    ["mine", tree.contributor],
    ["library", tree.reader],
  ]) {
    const run = () => listings[name](reads, actor, tree.target.id, null, 50);
    await run();
    const times = [];
    for (let i = 0; i < 5; i++) times.push((await counted(run)).ms);
    const median = times.sort((a, b) => a - b)[2];
    t.diagnostic(`${name}: median ${median} ms (${times.join(", ")})`);
    // A machine busier than its cores measures the load, not the page.
    if (!busy) assert.ok(median < 150, `${name}: ${median} ms`);
  }
  if (busy) t.diagnostic(`load ${loadavg()[0]}: times not asserted`);
});

test("a library page measures only its own documents' rows", async (t) => {
  // The library prefetch reads its page's document rows joined on id and
  // size. Joined on those alone, PostgreSQL hashed every row of the
  // documents table (every tenant's, not only this one's) on both keys, so
  // each row's size (canonical JSON, a recursive PL/pgSQL function) was
  // computed for the whole table: about 90 ms of a 2,000-document test
  // database's 150 ms folder page (2026-12-05). The statement the page sends
  // now reads only the page's own rows, whatever the plan.
  const { store, db } = await database(t);
  const tree = await teamTree(store);
  await fill(store, tree.owner, tree.target.id, 30, { published: true });
  await fill(store, tree.stranger, tree.hidden.id, 400);
  const reads = services(store);
  const original = pg.Client.prototype.query;
  const sent = [];
  pg.Client.prototype.query = function (...args) {
    const text = String(args[0]?.text ?? args[0]);
    if (text.includes("AS p(id,bytes)"))
      sent.push({ text, values: args[0]?.values ?? args[1] });
    return original.apply(this, args);
  };
  let page;
  try {
    page = await listings.library(reads, tree.reader, tree.target.id, null, 50);
  } finally {
    pg.Client.prototype.query = original;
  }
  assert.equal(page.items.length, 30);
  assert.equal(sent.length, 1, "one document row read for the page");
  const [{ text, values }] = sent;
  const [
    {
      "QUERY PLAN": [plan],
    },
  ] = (await db.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${text}`, values)).rows;
  // Every documents row any node of the plan produced, over all its loops.
  const documentRows = (node) =>
    (node["Relation Name"] === "documents"
      ? node["Actual Rows"] * node["Actual Loops"]
      : 0) + (node.Plans ?? []).reduce((n, p) => n + documentRows(p), 0);
  const rows = documentRows(plan.Plan);
  t.diagnostic(
    `${values[0].length} page documents, ${rows} documents rows read`,
  );
  assert.equal(values[0].length, 30, "the statement carries the page's ids");
  // A plan with no documents node would read none and measure nothing.
  assert.ok(
    rows >= values[0].length,
    `${rows} documents rows read: the plan must read the page's own rows`,
  );
  assert.ok(
    rows <= values[0].length,
    `${rows} documents rows read for ${values[0].length} page documents`,
  );
});

/**
 * A tenant of every access case: the Public area, a Personal area shared to
 * a reader, a team tree with a reader group and a restricted subfolder, a
 * hidden folder, pins of a component its readers cannot read, a deleted
 * document and a suspended contributor. `revision(i)` gives the i-th
 * document of each batch its revision (pins and their component excepted).
 */
async function mixedTenant(store, { revision = {} } = {}) {
  const adminGroup = randomUUID(),
    readerGroup = randomUUID();
  const erin = await employee(store, "Erin", [adminGroup]),
    owner = await employee(store, "Owner"),
    contributor = await employee(store, "Contributor"),
    member = await employee(store, "Member", [readerGroup]),
    alice = await employee(store, "Alice"),
    bob = await employee(store, "Bob"),
    stranger = await employee(store, "Stranger"),
    newcomer = await employee(store, "Newcomer"),
    carol = await employee(store, "Carol");
  const people = [
    erin,
    owner,
    contributor,
    member,
    alice,
    bob,
    stranger,
    newcomer,
    carol,
  ];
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
  // The Public area (everyone signed in reads it; Erin administers it).
  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const publicDiagrams = publicArea.children["public-assets"].id;
  await fill(store, erin, publicDiagrams, 3, { published: true, revision });
  await fill(store, erin, publicDiagrams, 2, { revision });
  await fill(store, erin, publicDiagrams, 1, {
    visibility: "private",
    revision,
  });
  // Alice's Personal area: her Diagrams shared to Bob as a reader, and a
  // restricted folder of her own inside it.
  const area = await personalFolders(folders, {
    actor: alice,
    requestId: randomUUID(),
  });
  const personal = area.children["personal-diagrams"].id;
  await grant(store, personal, [[bob, "reader"]]);
  const notes = await folder(store, {
    name: "Notes",
    owner: alice,
    parentId: personal,
    accessMode: "restricted",
    grants: [],
  });
  await fill(store, alice, personal, 4, { revision });
  await fill(store, alice, personal, 2, { visibility: "private", revision });
  await fill(store, alice, notes.id, 2, { revision });
  // A team tree: Team (restricted; a reader group, Carol contributes), Sub
  // inside it, Secret (restricted, its owner only) below Team, and Other.
  const team = await folder(store, {
    name: "Team",
    owner,
    accessMode: "restricted",
    grants: [
      [contributor, "contributor"],
      [readerGroup, "reader"],
      [carol, "contributor"],
    ],
  });
  const sub = await folder(store, {
    name: "Sub",
    owner,
    parentId: team.id,
    accessMode: "inherited",
    grants: [],
  });
  const secret = await folder(store, {
    name: "Secret",
    owner,
    parentId: team.id,
    accessMode: "restricted",
    grants: [],
  });
  const other = await folder(store, {
    name: "Other",
    owner: stranger,
    accessMode: "restricted",
    grants: [],
  });
  await fill(store, owner, team.id, 4, { published: true, revision });
  await fill(store, owner, team.id, 3, { revision });
  await fill(store, owner, team.id, 1, { visibility: "private", revision });
  await fill(store, contributor, team.id, 2, {
    visibility: "private",
    revision,
  });
  await fill(store, carol, team.id, 1, { published: true, revision });
  await fill(store, carol, team.id, 1, { revision });
  await fill(store, owner, sub.id, 2, { published: true, revision });
  await fill(store, owner, sub.id, 1, { revision });
  const [component] = await fill(store, owner, secret.id, 1, {
    published: true,
  });
  await fill(store, owner, secret.id, 1, { revision });
  await fill(store, stranger, other.id, 3, { published: true, revision });
  await fill(store, stranger, other.id, 1, { visibility: "private", revision });
  // Pins of a component in Secret, which only its owner reads: published
  // and draft.
  const pin = {
    dependencies: [
      {
        kind: "diagram",
        reference: "ws/parts/component.yaml",
        documentId: component.id,
        revisionId: component.headRevisionId,
        contentHash: sha(plain),
        authority: { type: "direct" },
      },
    ],
  };
  await fill(store, owner, team.id, 1, { published: true, revision: pin });
  await fill(store, owner, team.id, 1, { revision: pin });
  // A deleted document.
  const [removed] = await fill(store, owner, team.id, 1, { revision });
  await store.transaction(async (tx) => {
    await tx.query(
      "UPDATE documents SET deleted_at=clock_timestamp(),version=version+1 WHERE id=$1",
      [removed.id],
    );
    await tx.audit.append({
      ...audit(owner),
      resourceId: removed.id,
      resourceVersion: "2",
    });
  });
  // Carol is suspended: her documents stay, her own requests are refused.
  const administration = createAdminServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
  });
  const suspension = await administration.suspend({
    actor: erin,
    subjectId: carol.id,
    input: { reason: "Left the team" },
    ifMatch: (
      await administration.getUser({ actor: erin, subjectId: carol.id })
    ).etag,
    requestId: randomUUID(),
  });
  assert.equal(suspension.value.status, "suspended");

  return {
    people,
    administratorEvidence,
    erin,
    owner,
    contributor,
    member,
    alice,
    bob,
    team,
    sub,
    secret,
    other,
    personal,
    notes,
    publicDiagrams,
  };
}

test("narrowed listings show exactly what the per-item checks show", async (t) => {
  const { store } = await database(t);
  const {
    people,
    administratorEvidence,
    team,
    sub,
    secret,
    personal,
    notes,
    publicDiagrams,
  } = await mixedTenant(store);
  const config = { administratorEvidence };
  const now = services(store, config),
    before = services(itemByItem(store), config);
  const scans = (actor) => [
    ["documents", { visibility: "shared" }],
    ["documents", { visibility: "private", authorId: actor.id }],
    ["documents", {}],
    ...[team.id, sub.id, secret.id, personal, notes.id, publicDiagrams].map(
      (folderId) => ["documents", { visibility: "shared", folderId }],
    ),
    [
      "documents",
      { visibility: "private", authorId: actor.id, folderId: team.id },
    ],
    ["library", {}],
    ...[team.id, secret.id, personal, publicDiagrams].map((folderId) => [
      "library",
      { folderId },
    ]),
    ["folders", {}],
  ];
  let compared = 0,
    pagesCompared = 0;
  for (const actor of people)
    for (const limit of [2, 5, 100]) {
      for (const [collection, filters] of scans(actor)) {
        const list = (reads) =>
          allPages((position) =>
            reads.scan({ actor, collection, filters, position, limit }),
          );
        const expected = await list(before),
          actual = await list(now);
        assert.deepEqual(
          actual,
          expected,
          `${actor.displayName} ${collection} ${JSON.stringify(filters)} limit ${limit}`,
        );
        compared += expected.reduce((n, p) => n + (p.items?.length ?? 0), 0);
        pagesCompared += expected.length;
      }
      const search = (reads) =>
        allPages((position) =>
          listings.search(reads, actor, null, position, limit),
        );
      const expected = await search(before);
      assert.deepEqual(
        await search(now),
        expected,
        `${actor.displayName} search limit ${limit}`,
      );
      compared += expected.reduce((n, p) => n + (p.items?.length ?? 0), 0);
    }
  t.diagnostic(`items compared: ${compared} on ${pagesCompared} pages`);
  assert.ok(compared > 500, `only ${compared} items compared`);
});

/** The real content engine, as production loads it. */
const contentEngine = () => import("../../.managed/content-engine.mjs");
/** A diagram whose one box is titled `title`. */
const titled = (title) => ({
  sourceBytes: Buffer.from(
    `diagram: "1"\nnodes:\n  - id: box\n    title: ${title}\n`,
  ),
});
const WORDS = ["Warehouse", "Lakehouse Café", "Nightly Loader", "Kiosk"];

/**
 * DG-331: a search page without its `indexed` flag, which says how the
 * candidates were chosen (true: the search index; false: every document,
 * the scan the per-item side runs) rather than what the page shows. The
 * suites assert the flag on its own.
 */
const shown = ({ indexed: _indexed, ...page }) => page;
/** Every search page of `pages` without `indexed` (a refusal unchanged). */
const pagesShown = (pages) => pages.map((p) => (p.error ? p : shown(p)));
/** The `indexed` flag of every page of `pages` (a refusal's is undefined). */
const indexedFlags = (pages) => pages.map((p) => p.indexed);

/** `fn`'s result and how many statements read the search index. */
async function indexReads(fn) {
  const original = pg.Client.prototype.query;
  let reads = 0;
  pg.Client.prototype.query = function (...args) {
    if (String(args[0]?.text ?? args[0]).includes("FROM document_search_text"))
      reads++;
    return original.apply(this, args);
  };
  try {
    return { result: await fn(), reads };
  } finally {
    pg.Client.prototype.query = original;
  }
}

test("index search shows exactly what the old scan shows", async (t) => {
  const { store, db } = await database(t);
  const { people, administratorEvidence, team, secret, publicDiagrams, other } =
    await mixedTenant(store, {
      revision: (i) => titled(WORDS[i % WORDS.length]),
    });
  // Published documents get a newer head that only their authors match.
  const published = (
    await db.query(
      "SELECT id FROM documents WHERE publication_id IS NOT NULL AND deleted_at IS NULL AND folder_id=ANY($1::uuid[]) ORDER BY id",
      [[team.id, publicDiagrams, other.id]],
    )
  ).rows;
  assert.ok(published.length >= 8);
  await store.transaction(async (tx) => {
    for (const { id } of published) {
      const d = await tx.documents.get(id);
      await tx.documents.append({
        documentId: id,
        expectedHeadRevisionId: d.headRevisionId,
        expectedVersion: d.version,
        revision: {
          actorId: d.ownerId,
          sourceBytes: titled("Redesign Warehouse").sourceBytes,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: audit({ id: d.ownerId }),
      });
    }
  });
  assert.equal((await backfillSearchText(store)).done, true);
  // A row stored without the engine (title only) stays a candidate.
  const degraded = await db.query(
    "UPDATE document_search_text SET extracted=false,body_text='',title_text=lower(title_text) WHERE source='head' AND document_id=(SELECT id FROM documents WHERE folder_id=$1 AND visibility='shared' AND publication_id IS NULL AND deleted_at IS NULL ORDER BY id LIMIT 1)",
    [team.id],
  );
  assert.equal(degraded.rowCount, 1);
  // Part of a title in Secret, which only its owner reads.
  const hiddenTitle = (
    await db.query(
      "SELECT title FROM documents WHERE folder_id=$1 ORDER BY id LIMIT 1",
      [secret.id],
    )
  ).rows[0].title;
  const queries = [
    "document",
    "warehouse",
    "rehou",
    "CAFÉ",
    "lakehouse cafe",
    "loader night",
    "redesign",
    "kiosk warehouse",
    "absent-word",
    "wh",
    hiddenTitle.slice(12, 20),
  ];
  const config = { administratorEvidence, loadEngine: contentEngine };
  const now = services(store, config),
    before = services(itemByItem(store), config);
  let compared = 0,
    narrowed = 0;
  for (const actor of people)
    for (const query of queries)
      for (const limit of [3, 100]) {
        const search = (reads) =>
          indexReads(() =>
            allPages((position) =>
              reads.search({ actor, query, position, limit }),
            ),
          );
        const expected = await search(before),
          actual = await search(now);
        const label = `${actor.displayName} "${query}" limit ${limit}`;
        assert.equal(expected.reads, 0, "the old scan reads no index");
        assert.deepEqual(
          pagesShown(actual.result),
          pagesShown(expected.result),
          label,
        );
        // Each page says how its candidates were chosen: the old scan by
        // reading every document, the index search by the index whenever it
        // read it.
        assert.deepEqual(
          indexedFlags(expected.result),
          expected.result.map((p) => (p.error ? undefined : false)),
          `${label}: the old scan`,
        );
        assert.deepEqual(
          indexedFlags(actual.result),
          actual.result.map((p) => (p.error ? undefined : actual.reads > 0)),
          `${label}: the index search`,
        );
        compared += expected.result.reduce(
          (n, p) => n + (p.items?.length ?? 0),
          0,
        );
        // Carol is suspended: refused before any candidate is read.
        if (actual.reads > 0) narrowed++;
      }
  t.diagnostic(
    `search items compared: ${compared}; ${narrowed} of ${people.length * queries.length * 2} searches read the index`,
  );
  assert.ok(compared > 300, `only ${compared} items compared`);
  assert.ok(narrowed >= (people.length - 1) * queries.length * 2);
});

test("a search page costs the same whatever the tenant holds", async (t) => {
  const { store } = await database(t);
  const tree = await teamTree(store);
  const reads = services(store, { loadEngine: contentEngine }),
    before = services(itemByItem(store), { loadEngine: contentEngine });
  const hit = titled("Central Warehouse"),
    miss = titled("Kiosk");
  // Per n: n matching publications and n matching private drafts of the
  // contributor in Team, 5n other documents there, and 5n matching
  // publications in Hidden.
  const add = async (n) => {
    await fill(store, tree.owner, tree.target.id, n, {
      published: true,
      revision: hit,
    });
    await fill(store, tree.contributor, tree.target.id, n, {
      visibility: "private",
      revision: hit,
    });
    await fill(store, tree.owner, tree.target.id, 5 * n, {
      published: true,
      revision: miss,
    });
    await fill(store, tree.stranger, tree.hidden.id, 5 * n, {
      published: true,
      revision: hit,
    });
  };
  async function measure(label) {
    const out = {};
    for (const actor of [tree.reader, tree.contributor]) {
      const run = (r) =>
        counted(() =>
          r.search({ actor, query: "warehouse", position: null, limit: 20 }),
        );
      await run(reads);
      const c = await run(reads),
        old = await run(before);
      assert.equal(c.result.items.length, 20, `${label}: ${actor.displayName}`);
      assert.deepEqual(
        shown(c.result),
        shown(old.result),
        `${label}: ${actor.displayName}`,
      );
      // The index chose this page's candidates; the old scan read them all.
      assert.equal(c.result.indexed, true, `${label}: ${actor.displayName}`);
      assert.equal(old.result.indexed, false, `${label}: ${actor.displayName}`);
      out[actor.displayName] = c.queries;
      t.diagnostic(
        `${label}, ${actor.displayName}: ${c.queries} queries, ${c.ms} ms (before: ${old.queries} queries, ${old.ms} ms)`,
      );
      if (process.env.DG245_STATEMENTS) t.diagnostic(repeated(c));
    }
    return out;
  }
  await add(20);
  assert.equal((await backfillSearchText(store)).done, true);
  const small = await measure("140 documents in Team, 100 hidden");
  await add(180);
  const large = await measure("1,400 documents in Team, 1,000 hidden");
  assert.deepEqual(large, small, "a tenant ten times larger");
});
