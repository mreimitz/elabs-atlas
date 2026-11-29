import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import pg from "pg";
// The hosted Publish control's module graph imports the UI kit's CSS.
import "../register-css-test-loader.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  AREA_CHILD_AUDIT_ACTIONS,
  createFolderServices,
  PERSONAL_ROOT_AUDIT_ACTION,
  PUBLIC_AREA_CHILDREN,
  PUBLIC_ROOT_AUDIT_ACTION,
} from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { everyoneSignedIn } from "../../server/managed/policy.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import {
  approverShape,
  runHandBack,
} from "./publisher-owns-copy-hand-back.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * The Public area and the fixed area folders on PostgreSQL (DG-126, owner
 * decisions 2026-10-10): adoption of a deployment's recorded starter roots,
 * idempotent provisioning under concurrency, the migration 019 guards, the
 * HTTP shape of GET /api/v1/public, and the fixed-folder refusals for the
 * Public and Personal areas. Personal and Shared paging, grants and moves
 * stay in managed-personal-areas.test.mjs.
 */

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const cursorKeys = `it:${Buffer.alloc(32, 9).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const rejectsWith = async (promise, codes) => {
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    return true;
  });
};
const ORIGIN = configInput.origin;
const FIXED_DELETE = "A fixed area folder cannot be deleted.";
const FIXED_RENAME = "A fixed area folder cannot be renamed.";

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-areas-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}
function call(port, path, headers = {}, { method = "GET", body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("Public area and fixed area folders on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_areas_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-areas-engine-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(engineDir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );

  const now = Date.now();
  const adminGroup = randomUUID();
  const sessions = new Map();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const csrf = opaque();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(csrf),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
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
    sessions.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    erin = await employee("Erin", [adminGroup]),
    finn = await employee("Finn", [adminGroup]);
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const reads = createManagedReadServices(settings);
  const moves = createMoveServices({ ...settings, administratorEvidence });
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };

  // The real composition and createManagedServer over this database; the
  // cookie maps to the stored session, every service rechecks the session
  // row and evaluates policy in its own transaction.
  let httpPort;
  const http = async () => {
    if (httpPort) return httpPort;
    const composed = composeManagedServices({
      services: { store: null, identity: configInput, cursorKeys },
      seams: {
        store,
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory,
        administratorEvidence,
        createContentServices: (config) =>
          createContentServices({ ...config, ...compatibility }),
      },
    });
    t.after(() => composed.close());
    httpPort = await serve(t, {
      ...composed.dependencies,
      identity: {
        ...composed.dependencies.identity,
        authenticateUnsafe(input) {
          return unsafeThenAuthenticate(this, input);
        },
        authenticate: async ({ sessionToken }) => {
          const actor = sessions.get(sessionToken);
          if (!actor)
            throw Object.assign(new Error(), {
              name: "IdentityError",
              code: "authentication-required",
            });
          return actor;
        },
      },
    });
    return httpPort;
  };
  const get = async (path, who) =>
    call(await http(), path, { Cookie: `__Host-atlas_session=${who.token}` });
  const send = async (method, path, who, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(
      await http(),
      path,
      {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...extra,
      },
      { method, body: text },
    );
  };
  const post = (path, who, body, extra) => send("POST", path, who, body, extra);

  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const grant = (who, role) => ({ principal: selection(who), role });
  const everyoneReader = {
    principal: everyoneSignedIn(tenantId),
    role: "reader",
  };
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM folder_grants) AS grants,(SELECT count(*)::int FROM folder_owners) AS owners,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM event_outbox) AS events,(SELECT epoch FROM policy_state) AS epoch",
      )
    ).rows[0];
  const row = async (id) =>
    (
      await db.query(
        "SELECT parent_id,name,slot,access_mode,personal_owner_id FROM folders WHERE id=$1",
        [id],
      )
    ).rows[0];
  const ownersOf = async (id) =>
    (
      await db.query(
        "SELECT subject_id FROM folder_owners WHERE folder_id=$1 ORDER BY subject_id",
        [id],
      )
    ).rows.map((r) => r.subject_id);
  const grantsOf = async (id) =>
    (
      await db.query(
        "SELECT principal_type,object_id,role FROM folder_grants WHERE folder_id=$1 ORDER BY principal_type,role",
        [id],
      )
    ).rows.map((r) => [r.principal_type, r.object_id, r.role]);
  const audits = async (action) =>
    (
      await db.query("SELECT actor_id,details FROM audit WHERE action=$1", [
        action,
      ])
    ).rows;
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id,
      version: (await db.query("SELECT version FROM folders WHERE id=$1", [id]))
        .rows[0].version,
    });
  const ensurePublic = (who) =>
    folders.ensurePublicArea({ actor: who.actor, requestId: randomUUID() });
  // DG-299: the Catalog is its own area; an administrator's first visit makes its root.
  const ensureCatalog = (who) =>
    folders.ensureCatalogArea({ actor: who.actor, requestId: randomUUID() });
  const ensureRoot = (who) =>
    folders.ensurePersonalRoot({ actor: who.actor, requestId: randomUUID() });
  const ensureArea = (who) =>
    folders.ensurePersonalArea({ actor: who.actor, requestId: randomUUID() });
  const create = (who, parentId, folderName, accessMode, grants) =>
    folders.create({
      actor: who.actor,
      input: {
        parentId,
        name: folderName,
        accessMode,
        owners: [selection(who)],
        grants: grants ?? [grant(who, "folder-owner")],
      },
      requestId: randomUUID(),
    });
  const sharedIds = async (who) => {
    const ids = [];
    let position = null;
    for (;;) {
      const page = await reads.shared({
        actor: who.actor,
        position,
        limit: 50,
      });
      for (const item of page.items) validateManagedModel("Folder", item);
      ids.push(...page.items.map((f) => f.id));
      if (page.exhausted) return ids.sort();
      position = page.nextPosition;
    }
  };
  // A statement the database refuses (check, unique or foreign key), in its
  // own connection so the suite's transactions are untouched.
  const refused = async (sql, values) => {
    const c = new pg.Client({ connectionString: url.href });
    await c.connect();
    try {
      await c.query("BEGIN");
      await assert.rejects(
        (async () => {
          await c.query(sql, values);
          await c.query("COMMIT");
        })(),
        (e) => ["23514", "23505", "23503"].includes(e.code),
      );
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      await c.end();
    }
  };
  const insertSlot = (parentId, folderName, slot, accessMode = "inherited") =>
    refused(
      "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,slot) VALUES($1,$2,$3,$4,$5,$6)",
      [randomUUID(), parentId, folderName, accessMode, randomUUID(), slot],
    );

  // A deployment before migration 019: the DG-109 starter run created and
  // recorded three top-level team folders. Templates and Examples have the
  // starter shape (readable by everyone signed in); Components lost that
  // grant, so it is not adopted later.
  let templates, examples, components;
  await t.test(
    "before an administrator provisions it, the Public area does not exist",
    async () => {
      templates = (
        await create(erin, null, "Templates", "restricted", [
          grant(erin, "folder-owner"),
          everyoneReader,
        ])
      ).value;
      examples = (
        await create(erin, null, "Examples", "restricted", [
          grant(erin, "folder-owner"),
          everyoneReader,
        ])
      ).value;
      components = (await create(erin, null, "Components", "restricted")).value;
      await store.transaction(async (tx) => {
        const claim = await tx.starterContent.claim({
          tenantId,
          ownerId: erin.actor.id,
          now: Date.now(),
          leaseMs: 60000,
        });
        assert.equal(claim.claimed, true);
        for (const [group, folder] of [
          ["templates", templates],
          ["examples", examples],
          ["components", components],
        ])
          assert.equal(
            await tx.starterContent.recordFolder({
              tenantId,
              token: claim.token,
              group,
              folderId: folder.id,
            }),
            true,
          );
        assert.equal(
          await tx.starterContent.complete({
            tenantId,
            token: claim.token,
            now: Date.now(),
          }),
          true,
        );
      });
      const before = await snapshot();
      const missing = await get("/api/v1/public?limit=10", alice);
      assert.equal(missing.status, 404, missing.body);
      assert.equal(missing.json.code, "not-found");
      await rejectsWith(ensurePublic(alice), ["forbidden"]);
      await rejectsWith(
        reads.public({ actor: alice.actor, position: null, limit: 10 }),
        ["not-found"],
      );
      // The starter roots are ordinary shared folders for everyone so far.
      assert.deepEqual(
        await sharedIds(alice),
        [templates.id, examples.id].sort(),
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  let publicRoot, publicChildren, provisioner;
  await t.test(
    "an administrator provisions the Public area once, adopting the recorded starter roots",
    async () => {
      const before = await snapshot();
      const results = await Promise.all([
        ensurePublic(erin),
        ensurePublic(finn),
        ensurePublic(erin),
      ]);
      assert.equal(new Set(results.map((r) => r.value.id)).size, 1);
      assert.equal(results.filter((r) => r.created).length, 1);
      publicRoot = results[0].value;
      publicChildren = results[0].children;
      validateManagedModel("Folder", publicRoot);
      assert.deepEqual(
        {
          parentId: publicRoot.parentId,
          name: publicRoot.name,
          accessMode: publicRoot.accessMode,
          slot: publicRoot.slot,
        },
        {
          parentId: null,
          name: "Public",
          accessMode: "restricted",
          slot: "public-root",
        },
      );
      assert.equal(publicRoot.ownerIds.length, 1);
      provisioner = publicRoot.ownerIds[0] === erin.actor.id ? erin : finn;
      for (const result of results) {
        assert.deepEqual(
          Object.keys(result.children).sort(),
          Object.keys(PUBLIC_AREA_CHILDREN).sort(),
        );
        for (const [slot, child] of Object.entries(result.children)) {
          validateManagedModel("Folder", child);
          assert.equal(child.id, publicChildren[slot].id);
          assert.deepEqual(
            [child.name, child.slot, child.parentId, child.accessMode],
            [PUBLIC_AREA_CHILDREN[slot], slot, publicRoot.id, "inherited"],
          );
        }
      }
      // Templates and Examples were adopted in place: same id, owners,
      // grants; now inherited children of the Public root.
      for (const [slot, old] of [
        ["public-templates", templates],
        ["public-examples", examples],
      ]) {
        assert.equal(publicChildren[slot].id, old.id);
        assert.deepEqual(await row(old.id), {
          parent_id: publicRoot.id,
          name: old.name,
          slot,
          access_mode: "inherited",
          personal_owner_id: null,
        });
        assert.deepEqual(await ownersOf(old.id), [erin.actor.id]);
        assert.deepEqual(await grantsOf(old.id), [
          ["everyone-signed-in", tenantId, "reader"],
          ["user", erin.actor.objectId, "folder-owner"],
        ]);
      }
      // DG-298: the recorded top-level Components folder is never adopted
      // (the section is Assets now, and it also lacked the everyone grant):
      // a fresh Assets child instead, and the recorded folder stays put.
      assert.notEqual(publicChildren["public-assets"].id, components.id);
      assert.deepEqual(await row(components.id), {
        parent_id: null,
        name: "Components",
        slot: null,
        access_mode: "restricted",
        personal_owner_id: null,
      });
      // Root: the provisioning administrator owns it, everyone signed in
      // reads it. Created children: one owner grant each, nothing more.
      assert.deepEqual(await ownersOf(publicRoot.id), [provisioner.actor.id]);
      assert.deepEqual(await grantsOf(publicRoot.id), [
        ["everyone-signed-in", tenantId, "reader"],
        ["user", provisioner.actor.objectId, "folder-owner"],
      ]);
      for (const slot of [
        "public-assets",
        "public-projects",
        "public-products",
      ]) {
        assert.deepEqual(await ownersOf(publicChildren[slot].id), [
          provisioner.actor.id,
        ]);
        assert.deepEqual(await grantsOf(publicChildren[slot].id), [
          ["user", provisioner.actor.objectId, "folder-owner"],
        ]);
      }
      // Writes: root + three children (DG-298: Assets, DG-260 Projects and
      // DG-256 Products; Templates and Examples are adopted; DG-299: the
      // Catalog is its own area, not a Public child); audit rows for the
      // root, each created child and each adoption, exactly once despite
      // three callers.
      const after = await snapshot();
      assert.equal(after.folders, before.folders + 4);
      assert.equal(after.owners, before.owners + 4);
      assert.equal(after.grants, before.grants + 5);
      assert.equal(after.audit, before.audit + 6);
      const rootAudit = await audits(PUBLIC_ROOT_AUDIT_ACTION);
      assert.equal(rootAudit.length, 1);
      assert.equal(rootAudit[0].actor_id, provisioner.actor.id);
      assert.equal(rootAudit[0].details.kind, "public-root");
      assert.equal(typeof rootAudit[0].details.authority, "string");
      assert.deepEqual(
        (await audits(AREA_CHILD_AUDIT_ACTIONS.create))
          .map((a) => [a.actor_id, a.details.slot])
          .sort((a, b) => a[1].localeCompare(b[1])),
        ["public-assets", "public-products", "public-projects"].map((slot) => [
          provisioner.actor.id,
          slot,
        ]),
      );
      assert.deepEqual(
        (await audits(AREA_CHILD_AUDIT_ACTIONS.adopt))
          .map((a) => [a.actor_id, a.details])
          .sort((a, b) => a[1].slot.localeCompare(b[1].slot)),
        ["public-examples", "public-templates"].map((slot) => [
          provisioner.actor.id,
          { slot, from: "starter-content" },
        ]),
      );
      // Repeats, by either administrator, are read-only.
      for (const who of [erin, finn]) {
        const again = await ensurePublic(who);
        assert.equal(again.created, false);
        assert.equal(again.value.id, publicRoot.id);
        assert.deepEqual(
          Object.fromEntries(
            Object.entries(again.children).map(([s, c]) => [s, c.id]),
          ),
          Object.fromEntries(
            Object.entries(publicChildren).map(([s, c]) => [s, c.id]),
          ),
        );
      }
      assert.deepEqual(await snapshot(), after);
      // Shared no longer lists the adopted folders (they sit under the Public
      // root, which Shared never lists); Erin's leftover Components stays.
      assert.deepEqual(await sharedIds(alice), []);
      assert.deepEqual(await sharedIds(erin), [components.id]);
    },
  );

  await t.test(
    "everyone signed in reads the Public area over HTTP",
    async () => {
      const page = await get("/api/v1/public?limit=10", alice);
      assert.equal(page.status, 200, page.body);
      assert.equal(page.headers["cache-control"], "no-store");
      assert.equal(page.headers.etag, await etagOf(publicRoot.id));
      validateManagedModel("PublicArea", page.json);
      assert.deepEqual(
        {
          id: page.json.root.id,
          name: page.json.root.name,
          slot: page.json.root.slot,
          parentId: page.json.root.parentId,
          accessMode: page.json.root.accessMode,
        },
        {
          id: publicRoot.id,
          name: "Public",
          slot: "public-root",
          parentId: null,
          accessMode: "restricted",
        },
      );
      assert.deepEqual(
        page.json.children.items
          .map((f) => [f.name, f.slot, f.parentId, f.accessMode])
          .sort(),
        Object.entries(PUBLIC_AREA_CHILDREN)
          .map(([slot, n]) => [n, slot, publicRoot.id, "inherited"])
          .sort(),
      );
      assert.equal(page.json.children.nextCursor, null);
      // Pages of two to exhaustion repeat the root and cover every child.
      const seen = [];
      let cursor = null,
        pages = 0;
      for (;;) {
        const r = await get(
          `/api/v1/public?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          bob,
        );
        assert.equal(r.status, 200, r.body);
        assert.equal(r.json.root.id, publicRoot.id);
        seen.push(...r.json.children.items.map((f) => f.id));
        pages += 1;
        if (r.json.children.nextCursor === null) break;
        cursor = r.json.children.nextCursor;
      }
      assert.equal(pages, 3);
      assert.deepEqual(
        seen.sort(),
        Object.values(publicChildren)
          .map((c) => c.id)
          .sort(),
      );
      // A fixed child read on its own shows its slot.
      const one = await get(`/api/v1/folders/${templates.id}`, alice);
      assert.equal(one.status, 200, one.body);
      assert.equal(one.json.slot, "public-templates");
      assert.equal(one.json.parentId, publicRoot.id);
      const shared = await get("/api/v1/shared?limit=10", alice);
      assert.equal(shared.status, 200, shared.body);
      assert.deepEqual(shared.json.items, []);
      assert.equal((await call(await http(), "/api/v1/public")).status, 401);
    },
  );

  await t.test(
    "the database keeps the area folders permanent and well-formed",
    async () => {
      const before = await snapshot();
      const diagrams = publicChildren["public-assets"].id;
      await refused("DELETE FROM folders WHERE id=$1", [publicRoot.id]);
      await refused("DELETE FROM folders WHERE id=$1", [diagrams]);
      await refused("UPDATE folders SET name='Other' WHERE id=$1", [diagrams]);
      await refused("UPDATE folders SET slot=NULL WHERE id=$1", [diagrams]);
      await refused("UPDATE folders SET parent_id=NULL WHERE id=$1", [
        diagrams,
      ]);
      await refused("UPDATE folders SET slot=NULL WHERE id=$1", [
        publicRoot.id,
      ]);
      // One Public root; a Public root is a restricted top-level folder.
      await insertSlot(null, "Public", "public-root", "restricted");
      await insertSlot(components.id, "Public", "public-root", "restricted");
      // One child per slot, under the right kind of parent, by its fixed name.
      await insertSlot(publicRoot.id, "Assets", "public-assets");
      await insertSlot(components.id, "Assets", "public-assets");
      // DG-298: the former sections' slots can no longer be used at all.
      await insertSlot(publicRoot.id, "Diagrams", "public-diagrams");
      await insertSlot(publicRoot.id, "Documents", "public-documents");
      await insertSlot(publicRoot.id, "Components", "public-components");
      await insertSlot(publicRoot.id, "Components", "personal-components");
      // DG-299: the former Catalog section's slot is gone, and the Catalog
      // root is a restricted top-level folder, never a Public child.
      await insertSlot(publicRoot.id, "Catalog", "public-catalog");
      await insertSlot(publicRoot.id, "Catalog", "catalog-root", "restricted");
      await insertSlot(publicRoot.id, "Assets", "public-assets", "restricted");
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "only administrators add to the Public area, and nobody removes or renames its fixed folders",
    async () => {
      const diagrams = publicChildren["public-assets"],
        componentsChild = publicChildren["public-templates"];
      const body = (who, parentId, folderName) => ({
        parentId,
        name: folderName,
        accessMode: "inherited",
        owners: [selection(who)],
        grants: [grant(who, "folder-owner")],
      });
      // A reader of the Public area learns nothing when trying to add to it.
      const denied = await post(
        "/api/v1/folders",
        alice,
        body(alice, diagrams.id, "Mine"),
      );
      assert.equal(denied.status, 404, denied.body);
      assert.equal(denied.json.code, "not-found");
      // An administrator who is not the recorded owner adds and removes.
      const other = provisioner === erin ? finn : erin;
      const created = await post(
        "/api/v1/folders",
        other,
        body(other, diagrams.id, "Team"),
      );
      assert.equal(created.status, 201, created.body);
      validateManagedModel("Folder", created.json);
      assert.equal(created.json.parentId, diagrams.id);
      assert.equal(created.json.slot, undefined);
      const removed = await send(
        "DELETE",
        `/api/v1/folders/${created.json.id}`,
        other,
        undefined,
        { "If-Match": await etagOf(created.json.id) },
      );
      assert.equal(removed.status, 204, removed.body);
      // Fixed folders: neither the owner nor another administrator deletes
      // or renames them; the refusal names the rule.
      for (const who of [provisioner, other]) {
        for (const target of [diagrams.id, publicRoot.id]) {
          const etag = await etagOf(target);
          const del = await send(
            "DELETE",
            `/api/v1/folders/${target}`,
            who,
            undefined,
            { "If-Match": etag },
          );
          assert.equal(del.status, 409, del.body);
          assert.equal(del.json.code, "conflict");
          const ren = await send(
            "PATCH",
            `/api/v1/folders/${target}`,
            who,
            { name: "Renamed" },
            { "If-Match": etag },
          );
          assert.equal(ren.status, 409, ren.body);
          assert.deepEqual(
            { code: ren.json.code, error: ren.json.error },
            { code: "conflict", error: FIXED_RENAME },
          );
        }
        const del = await send(
          "DELETE",
          `/api/v1/folders/${diagrams.id}`,
          who,
          undefined,
          { "If-Match": await etagOf(diagrams.id) },
        );
        assert.equal(del.json.error, FIXED_DELETE);
      }
      // A fixed child never moves; an ordinary folder inside the area does.
      const scratch = (
        await create(erin, componentsChild.id, "Scratch", "inherited")
      ).value;
      await rejectsWith(
        moves.preview({
          actor: erin.actor,
          kind: "folder",
          resourceId: diagrams.id,
          destinationFolderId: scratch.id,
          requestId: randomUUID(),
        }),
        ["not-found"],
      );
      const preview = await moves.preview({
        actor: erin.actor,
        kind: "folder",
        resourceId: scratch.id,
        destinationFolderId: diagrams.id,
        requestId: randomUUID(),
      });
      validateManagedModel("MovePreview", preview);
      assert.deepEqual(await row(diagrams.id), {
        parent_id: publicRoot.id,
        name: "Assets",
        slot: "public-assets",
        access_mode: "inherited",
        personal_owner_id: null,
      });
    },
  );

  // DG-297 (owner decision 2026-11-01): a Personal area is its root alone.
  // Before, this test proved four fixed children (Diagrams, Components,
  // Catalog, Documents) on the first read (+5 rows each), their concurrent
  // provisioning, and the fixed-folder delete/rename refusals; now it proves
  // the root alone (+1), concurrent provisioning of one root, an ordinary
  // folder the owner adds and renames, and that the database refuses every
  // former Personal slot.
  await t.test(
    "a Personal area is its root alone, and the database refuses a Personal fixed folder",
    async () => {
      const before = await snapshot();
      const bobRoot = (await ensureRoot(bob)).value;
      const childCount = async (id) =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM folders WHERE parent_id=$1",
            [id],
          )
        ).rows[0].n;
      assert.equal(await childCount(bobRoot.id), 0);
      // The first area read adds no children any more.
      const page = await get("/api/v1/personal?limit=10", bob);
      assert.equal(page.status, 200, page.body);
      validateManagedModel("PersonalArea", page.json);
      assert.equal(page.json.root.id, bobRoot.id);
      assert.deepEqual(page.json.children.items, []);
      assert.equal(await childCount(bobRoot.id), 0);
      const after = await snapshot();
      // The root alone.
      assert.equal(after.folders, before.folders + 1);
      assert.equal(after.grants, before.grants + 1);
      assert.equal(after.owners, before.owners + 1);
      assert.equal(after.audit, before.audit + 1);
      assert.equal(
        (await audits(PERSONAL_ROOT_AUDIT_ACTION)).filter(
          (a) => a.actor_id === bob.actor.id,
        ).length,
        1,
      );
      assert.deepEqual(
        (await audits(AREA_CHILD_AUDIT_ACTIONS.create)).filter(
          (a) => a.actor_id === bob.actor.id,
        ),
        [],
      );
      // Concurrent first provisioning of a whole area: one root, the same
      // id for every caller, and nothing below it.
      const both = await Promise.all([ensureArea(carol), ensureArea(carol)]);
      assert.equal(both[0].value.id, both[1].value.id);
      assert.equal(both.filter((r) => r.created).length, 1);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM folders WHERE parent_id=$1 OR id=$1",
            [both[0].value.id],
          )
        ).rows[0].n,
        1,
      );
      // The owner adds an ordinary folder at the top and renames it.
      const sub = await post("/api/v1/folders", bob, {
        parentId: bobRoot.id,
        name: "Diagrams",
        accessMode: "inherited",
        owners: [selection(bob)],
        grants: [grant(bob, "folder-owner")],
      });
      assert.equal(sub.status, 201, sub.body);
      assert.equal(sub.json.parentId, bobRoot.id);
      assert.equal(sub.json.slot ?? null, null);
      const ren = await send(
        "PATCH",
        `/api/v1/folders/${sub.json.id}`,
        bob,
        { name: "Drawings" },
        { "If-Match": await etagOf(sub.json.id) },
      );
      assert.equal(ren.status, 200, ren.body);
      assert.equal(ren.json.name, "Drawings");
      // Somebody else's folder is as hidden as the rest of their area.
      const hidden = await get(`/api/v1/folders/${sub.json.id}`, alice);
      assert.equal(hidden.status, 404, hidden.body);
      assert.deepEqual(await sharedIds(alice), []);
      // The database: no Personal slot anywhere, not even on an existing
      // ordinary folder, and no Public slot below a Personal root.
      await refused("UPDATE folders SET slot='personal-diagrams' WHERE id=$1", [
        sub.json.id,
      ]);
      const dave = await employee("Dave");
      const daveRoot = (await ensureRoot(dave)).value;
      for (const slot of [
        "personal-diagrams",
        "personal-components",
        "personal-catalog",
        "personal-documents",
      ])
        await insertSlot(daveRoot.id, "Diagrams", slot);
      await insertSlot(daveRoot.id, "Drawings", "personal-diagrams");
      await insertSlot(daveRoot.id, "Diagrams", "public-diagrams");
      await insertSlot(daveRoot.id, "Assets", "public-assets");
      await insertSlot(
        daveRoot.id,
        "Diagrams",
        "personal-diagrams",
        "restricted",
      );
      await insertSlot(components.id, "Diagrams", "personal-diagrams");
    },
  );
  await t.test(
    "an administrator's authoring reads list the documents of a Public folder",
    async () => {
      // The seed's own path: an administrator without an explicit grant on
      // Public creates and publishes in a fixed child, then lists the folder.
      // Every facts load of the read services binds the administrator's
      // evidence; without it the policy capped the administrator to reader
      // in Public and the authoring scan hid every shared document there,
      // from the very person who had just written it.
      const other = provisioner === erin ? finn : erin;
      const content = createContentServices({
        ...settings,
        administratorEvidence,
        ...compatibility,
      });
      const review = createReviewServices({
        ...settings,
        administratorEvidence,
      });
      const authoring = createManagedReadServices({
        ...settings,
        administratorEvidence,
      });
      const folderId = publicChildren["public-assets"].id;
      const listed = async (who) =>
        (
          await authoring.scan({
            actor: who.actor,
            collection: "documents",
            filters: { visibility: "shared", folderId },
            position: null,
            limit: 50,
          })
        ).items;
      const yaml =
        'diagram: "1"\ntitle: Public draft\nnodes:\n  - id: a\n    ref: catalog/aws/storage/simple-storage-service\n';
      const doc = (
        await content.create({
          actor: other.actor,
          input: {
            folderId,
            title: "Public draft",
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      // Listed for its author before any publication.
      let items = await listed(other);
      assert.deepEqual(
        items.map((d) => [d.id, d.publicationId ?? null]),
        [[doc.id, null]],
      );
      // Published through the administrator's own approval, as the seed does.
      const proposal = await review.submit({
        actor: other.actor,
        input: {
          targetDocumentId: doc.id,
          submittedDocumentId: doc.id,
          submittedRevisionId: doc.headRevisionId,
          expectedPublicationId: null,
          summary: "Public draft.",
        },
        requestId: randomUUID(),
      });
      const current = await review.proposal({
        actor: other.actor,
        proposalId: proposal.id,
      });
      await review.approve({
        actor: other.actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: doc.headRevisionId,
          comment: "Approved.",
        },
        ifMatch: current.etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      items = await listed(other);
      assert.equal(items.length, 1, JSON.stringify(items));
      assert.equal(items[0].id, doc.id);
      assert.equal(typeof items[0].publicationId, "string");
      // The explicit owner of the area sees the same list.
      assert.deepEqual(
        (await listed(provisioner)).map((d) => d.id),
        [doc.id],
      );
      // Over HTTP, the authoring listing of the folder answers the author.
      const drafts = await get(
        `/api/v1/documents?view=shared-drafts&folderId=${folderId}`,
        other,
      );
      assert.equal(drafts.status, 200, drafts.body);
      assert.deepEqual(
        drafts.json.items.map((d) => d.id),
        [doc.id],
      );
      // A reader of Public is no author there: the drafts listing is empty,
      // while the publication is readable.
      assert.deepEqual(await listed(alice), []);
      const published = await get(
        `/api/v1/publications/${items[0].publicationId}`,
        alice,
      );
      assert.equal(published.status, 200, published.body);
    },
  );
  // A document written straight into `folderId` by the repository, as a
  // Personal root from before its fixed children holds it.
  const placer =
    (who, folderId) =>
    (title, extra = {}) =>
      store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId,
          ownerId: who.actor.id,
          title,
          kind: extra.kind ?? "diagram",
          visibility: extra.visibility ?? "shared",
          catalogSource: extra.catalogSource ?? null,
          revision: {
            sourceBytes: Buffer.from(
              extra.text ?? `diagram: "1"\ntitle: ${title}\n`,
              "utf8",
            ),
            actorId: who.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: {
            actorId: who.actor.id,
            action: "document.create",
            requestId: randomUUID(),
          },
        }),
      );
  // DG-297 (owner decision 2026-11-01): a Personal root keeps what is at
  // it. Before, the first area visit moved the diagrams, components,
  // catalog entries and Markdown documents at a pre-019 root into the fixed
  // children (DG-127, DG-129, DG-180) as audited moves; now the visit moves
  // nothing, writes no move audit, and every document stays at the root
  // with its version.
  await t.test(
    "the first area visit leaves the documents at a Personal root where they are",
    async () => {
      const gina = await employee("Gina");
      const root = (await ensureRoot(gina)).value;
      const place = placer(gina, root.id);
      const diagram = await place("Overview"),
        draft = await place("Private idea", { visibility: "private" }),
        component = await place("Gateway", { kind: "component" }),
        entry = await place("Parts", {
          kind: "catalog-entry",
          catalogSource: {
            format: "atlas-catalog-v1",
            role: "parts",
            vendor: "gina",
          },
          text: "lambda: {name: Lambda}\n",
        }),
        paper = await place("Notes", { kind: "doc", text: "# Notes\n" }),
        gone = await place("Old");
      await store.transaction(
        (tx) =>
          tx.documents.softDelete({
            id: gone.id,
            expectedVersion: gone.version,
            audit: {
              actorId: gina.actor.id,
              action: "document.delete",
              requestId: randomUUID(),
            },
          }),
        { policyMutation: true },
      );
      const placed = async () =>
        Object.fromEntries(
          (
            await db.query(
              "SELECT id,folder_id,version::text AS version FROM documents WHERE owner_id=$1",
              [gina.actor.id],
            )
          ).rows.map((r) => [r.id, [r.folder_id, r.version]]),
        );
      const before = await placed();

      const page = await get("/api/v1/personal?limit=10", gina);
      assert.equal(page.status, 200, page.body);
      assert.deepEqual(page.json.children.items, []);
      assert.deepEqual(await placed(), before);
      for (const id of [diagram.id, draft.id, component.id, entry.id, paper.id])
        assert.equal(before[id][0], root.id);
      assert.deepEqual(
        (await audits("resource.move")).filter(
          (a) => a.actor_id === gina.actor.id,
        ),
        [],
      );
      // The documents are listed at the root by the usual reads.
      const listed = async (view) =>
        (
          await get(`/api/v1/documents?view=${view}&folderId=${root.id}`, gina)
        ).json.items.map((d) => d.id);
      // Exactly what sits at the root: the one private draft; the shared rest (the
      // deleted one is not listed).
      assert.deepEqual((await listed("mine")).sort(), [draft.id]);
      assert.deepEqual(
        (await listed("shared-drafts")).sort(),
        [diagram.id, component.id, entry.id, paper.id].sort(),
      );

      // A later visit writes nothing either.
      const later = await place("Kept at the root");
      const steady = await snapshot();
      const again = await get("/api/v1/personal?limit=10", gina);
      assert.equal(again.status, 200, again.body);
      assert.deepEqual(await snapshot(), steady);
      assert.equal((await placed())[later.id][0], root.id);
    },
  );

  // DG-297: before, an area from before migration 022 (Diagrams and
  // Components, no Catalog) gained its Catalog folder on the next visit and
  // the catalog entries at the root moved into it. No Personal fixed folder
  // exists any more (the database refuses one), so now a catalog entry at
  // the root stays there next to a diagram.
  await t.test(
    "a catalog entry at a Personal root stays there on the next visit",
    async () => {
      const ida = await employee("Ida");
      const root = (await ensureRoot(ida)).value;
      await insertSlot(root.id, "Catalog", "personal-catalog");
      const place = placer(ida, root.id);
      const diagram = await place("Kept at the root"),
        entry = await place("Parts", {
          kind: "catalog-entry",
          catalogSource: {
            format: "atlas-catalog-v1",
            role: "parts",
            vendor: "ida",
          },
          text: "lambda: {name: Lambda}\n",
        });

      const page = await get("/api/v1/personal?limit=10", ida);
      assert.equal(page.status, 200, page.body);
      assert.deepEqual(page.json.children.items, []);
      const folderOf = async (id) =>
        (await db.query("SELECT folder_id FROM documents WHERE id=$1", [id]))
          .rows[0].folder_id;
      assert.equal(await folderOf(entry.id), root.id);
      assert.equal(await folderOf(diagram.id), root.id);
    },
  );

  await t.test(
    "a Personal document proposed into a Public folder becomes a new document there on approval",
    async () => {
      // DG-128: the author proposes their own Personal document into a
      // Public folder; an administrator's approval creates the document in
      // that folder with its revision 1 and publication 1, owned by the
      // administrator; the original stays where it was and later proposes
      // its changes to the new document.
      const other = provisioner === erin ? finn : erin;
      const content = createContentServices({
        ...settings,
        administratorEvidence,
        ...compatibility,
      });
      const henry = await employee("Henry");
      // DG-297: ordinary folders named like the former fixed ones.
      const area = await personalFolders(folders, {
        actor: henry.actor,
        requestId: randomUUID(),
      });
      const personal = area.children["personal-diagrams"].id;
      const diagrams = publicChildren["public-assets"].id;
      const templates = publicChildren["public-templates"].id;
      const make = async (title, folderId = personal, who = henry) =>
        (
          await content.create({
            actor: who.actor,
            input: {
              folderId,
              title,
              kind: "diagram",
              yaml: `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n`,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
      const doc = await make("Payments");
      const body = (targetFolderId, extra = {}) => ({
        targetFolderId,
        submittedDocumentId: doc.id,
        submittedRevisionId: doc.headRevisionId,
        expectedPublicationId: null,
        summary: "Share the payments flow.",
        ...extra,
      });
      const fails = async (response, status, code) => {
        assert.equal(response.status, status, response.body);
        assert.equal(response.json.code, code);
      };
      const propose = (who, input) => post("/api/v1/proposals", who, input);
      const review = async (who, id) => get(`/api/v1/proposals/${id}`, who);
      const approve = (
        who,
        id,
        ifMatch,
        key = randomUUID(),
        submittedRevisionId = doc.headRevisionId,
      ) =>
        post(
          `/api/v1/proposals/${id}/approve`,
          who,
          {
            expectedPublicationId: null,
            submittedRevisionId,
            comment: "Welcome to Public.",
          },
          { "If-Match": ifMatch, "Idempotency-Key": key },
        );

      // Refusals write nothing: the Catalog and folders outside Public are
      // invalid targets, an unreadable folder is unknown, both targets or a
      // base publication break the contract, and only the owner proposes.
      const team = (await create(other, null, "Admin team", "restricted"))
        .value;
      // A team folder Henry owns, where Alice writes her own document; only
      // an administrator creates a top-level folder.
      const shared = (
        await folders.create({
          actor: other.actor,
          input: {
            parentId: null,
            name: "Henry's team",
            accessMode: "restricted",
            owners: [selection(henry)],
            grants: [grant(henry, "folder-owner"), grant(alice, "contributor")],
          },
          requestId: randomUUID(),
        })
      ).value;
      const alicesDoc = await make("Alice's flow", shared.id, alice);
      const catalogRoot = (await ensureCatalog(provisioner)).value;
      const before = await snapshot();
      await fails(
        await propose(henry, body(catalogRoot.id)),
        400,
        "invalid-request",
      );
      await fails(
        await propose(henry, body(area.children["personal-components"].id)),
        400,
        "invalid-request",
      );
      await fails(await propose(henry, body(team.id)), 404, "not-found");
      await fails(
        await propose(henry, body(diagrams, { targetDocumentId: doc.id })),
        400,
        "invalid-request",
      );
      await fails(
        await propose(
          henry,
          body(diagrams, { expectedPublicationId: randomUUID() }),
        ),
        400,
        "invalid-request",
      );
      await fails(
        await propose(
          henry,
          body(diagrams, {
            submittedDocumentId: alicesDoc.id,
            submittedRevisionId: alicesDoc.headRevisionId,
          }),
        ),
        400,
        "invalid-request",
      );
      await fails(await propose(alice, body(diagrams)), 404, "not-found");
      assert.deepEqual(await snapshot(), before);

      // One open proposal per revision (DG-343): a revision proposed into one folder is
      // refused a second proposal, into that folder or another, with the rule named, and
      // nothing is written. Its next revision goes to another folder.
      const firstRevision = doc.headRevisionId;
      const elsewhere = await propose(henry, body(templates));
      assert.equal(elsewhere.status, 201, elsewhere.body);
      const proposed = await snapshot();
      for (const folder of [templates, diagrams]) {
        const again = await propose(henry, body(folder));
        await fails(again, 409, "conflict");
        assert.equal(again.json.rule, "revision-already-proposed", again.body);
      }
      assert.deepEqual(await snapshot(), proposed);
      const revised = (
        await content.save({
          actor: henry.actor,
          documentId: doc.id,
          input: {
            expectedRevisionId: firstRevision,
            yaml: 'diagram: "1"\ntitle: Payments\nnodes:\n  - id: a\n  - id: c\n',
            schemaVersion: "1",
            summary: "Add c",
          },
          ifMatch: (await get(`/api/v1/documents/${doc.id}`, henry)).headers
            .etag,
          requestId: randomUUID(),
        })
      ).value;
      // From here on the document's head is the revised revision.
      doc.headRevisionId = revised.id;
      const submitted = await propose(henry, body(diagrams));
      assert.equal(submitted.status, 201, submitted.body);
      validateManagedModel("Proposal", submitted.json);
      assert.equal(submitted.json.targetDocumentId, null);
      assert.equal(submitted.json.targetFolderId, diagrams);
      assert.equal(submitted.json.createdDocumentId, null);
      assert.equal(submitted.json.status, "submitted");
      const id = submitted.json.id;
      const twice = await propose(henry, body(diagrams));
      await fails(twice, 409, "conflict");
      assert.equal(twice.json.rule, "revision-already-proposed", twice.body);

      // The author and the administrators see the destination path; any
      // other person sees nothing.
      const authorView = await review(henry, id);
      assert.equal(authorView.status, 200, authorView.body);
      validateManagedModel("ReviewProposal", authorView.json);
      // DG-298: Public's diagrams go to its Assets section.
      assert.deepEqual(authorView.json.targetFolderPath, ["Public", "Assets"]);
      assert.equal(authorView.json.baseStatus, "current");
      const reviewerView = await review(other, id);
      assert.equal(reviewerView.status, 200, reviewerView.body);
      assert.deepEqual(reviewerView.json.targetFolderPath, [
        "Public",
        "Assets",
      ]);
      await fails(await review(alice, id), 404, "not-found");
      const reviewable = await get("/api/v1/proposals?view=reviewable", other);
      assert.equal(reviewable.status, 200, reviewable.body);
      assert.ok(reviewable.json.items.some((p) => p.id === id));
      const notMine = await get("/api/v1/proposals?view=reviewable", henry);
      assert.ok(!notMine.json.items.some((p) => p.id === id));

      // The author is no reviewer of Public.
      await fails(
        await approve(henry, id, authorView.headers.etag),
        404,
        "not-found",
      );
      const key = randomUUID();
      const approved = await approve(other, id, reviewerView.headers.etag, key);
      assert.equal(approved.status, 201, approved.body);
      validateManagedModel("PublicPublication", approved.json);
      assert.equal(approved.json.number, 1);
      const createdId = approved.json.documentId;
      assert.notEqual(createdId, doc.id);
      const replay = await approve(other, id, reviewerView.headers.etag, key);
      assert.equal(replay.status, 201, replay.body);
      assert.equal(replay.json.id, approved.json.id);

      const docRow = async (docId) =>
        (
          await db.query(
            "SELECT d.folder_id,d.owner_id,d.title,d.kind,d.visibility,d.publication_id,d.published_as,d.head_revision_id,r.content_hash,r.actor_id,r.parent_revision_id,r.review_base_publication_id FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
            [docId],
          )
        ).rows[0];
      const created = await docRow(createdId),
        original = await docRow(doc.id);
      assert.deepEqual(
        {
          folder: created.folder_id,
          owner: created.owner_id,
          title: created.title,
          kind: created.kind,
          visibility: created.visibility,
          publication: created.publication_id,
          author: created.actor_id,
          parent: created.parent_revision_id,
          base: created.review_base_publication_id,
          hash: created.content_hash,
        },
        {
          folder: diagrams,
          // Henry published it, so Henry owns the copy, not the reviewer
          // who approved it (owner report 2026-11-06).
          owner: henry.actor.id,
          title: "Payments",
          kind: "diagram",
          visibility: "shared",
          publication: approved.json.id,
          author: henry.actor.id,
          parent: null,
          base: null,
          hash: original.content_hash,
        },
      );
      // The original stays in Henry's Personal area, unchanged but for its
      // link to the new document.
      assert.equal(original.folder_id, personal);
      assert.equal(original.head_revision_id, doc.headRevisionId);
      assert.equal(original.publication_id, null);
      assert.equal(original.published_as, createdId);
      const after = await review(henry, id);
      assert.equal(after.json.status, "approved");
      assert.equal(after.json.createdDocumentId, createdId);
      const mine = await get(`/api/v1/documents/${doc.id}`, henry);
      assert.equal(mine.status, 200, mine.body);
      assert.equal(mine.json.publishedAs, createdId);
      // Everyone signed in reads the publication.
      const readable = await get(
        `/api/v1/publications/${approved.json.id}`,
        alice,
      );
      assert.equal(readable.status, 200, readable.body);
      // Migration 074 hands back a copy that an approval before it gave the
      // approver (owner decision 2026-11-06), and a second run changes
      // nothing.
      await approverShape(db, {
        approver: other.actor,
        documentIds: [createdId],
      });
      assert.equal((await docRow(createdId)).owner_id, other.actor.id);
      const ownerAndVersion = async () =>
        (
          await db.query("SELECT owner_id,version FROM documents WHERE id=$1", [
            createdId,
          ])
        ).rows[0];
      await runHandBack(db);
      const handedBack = await ownerAndVersion();
      assert.equal(handedBack.owner_id, henry.actor.id);
      await runHandBack(db);
      assert.deepEqual(await ownerAndVersion(), handedBack);

      // The proposal into Templates is now stale; its author withdraws it.
      const staleView = await review(other, elsewhere.json.id);
      assert.equal(staleView.json.baseStatus, "stale");
      await fails(
        await approve(
          other,
          elsewhere.json.id,
          staleView.headers.etag,
          undefined,
          firstRevision,
        ),
        400,
        "invalid-request",
      );
      const withdrawn = await post(
        `/api/v1/proposals/${elsewhere.json.id}/decision`,
        henry,
        { decision: "withdraw", comment: "Published already." },
        { "If-Match": staleView.headers.etag },
      );
      assert.equal(withdrawn.status, 200, withdrawn.body);
      // A folder proposal from the published original is refused; its next
      // revision proposes to the new document instead.
      await fails(
        await propose(henry, body(templates)),
        400,
        "invalid-request",
      );
      const saved = (
        await content.save({
          actor: henry.actor,
          documentId: doc.id,
          input: {
            expectedRevisionId: doc.headRevisionId,
            yaml: 'diagram: "1"\ntitle: Payments\nnodes:\n  - id: a\n  - id: b\n',
            schemaVersion: "1",
            summary: "Add b",
          },
          ifMatch: mine.headers.etag,
          requestId: randomUUID(),
        })
      ).value;
      const followUp = await propose(henry, {
        targetDocumentId: createdId,
        submittedDocumentId: doc.id,
        submittedRevisionId: saved.id,
        expectedPublicationId: approved.json.id,
        summary: "Add b.",
      });
      assert.equal(followUp.status, 201, followUp.body);
      assert.equal(followUp.json.targetDocumentId, createdId);

      // A target folder moved to the Trash before approval: nobody reviews the
      // proposal any more, its author still reads and withdraws it.
      const archive = (await create(other, diagrams, "Archive", "inherited"))
        .value;
      const second = await make("Ledger");
      const doomed = await propose(henry, {
        ...body(archive.id),
        submittedDocumentId: second.id,
        submittedRevisionId: second.headRevisionId,
      });
      assert.equal(doomed.status, 201, doomed.body);
      const doomedView = await review(other, doomed.json.id);
      await folders.deleteFolder({
        actor: other.actor,
        folderId: archive.id,
        ifMatch: await etagOf(archive.id),
        requestId: randomUUID(),
      });
      await fails(
        await approve(other, doomed.json.id, doomedView.headers.etag),
        404,
        "not-found",
      );
      await fails(await review(other, doomed.json.id), 404, "not-found");
      const orphaned = await review(henry, doomed.json.id);
      assert.equal(orphaned.status, 200, orphaned.body);
      assert.equal(orphaned.json.targetFolderPath, null);
      assert.equal(orphaned.json.baseStatus, "stale");
      const gone = await post(
        `/api/v1/proposals/${doomed.json.id}/decision`,
        henry,
        { decision: "withdraw", comment: "Folder removed." },
        { "If-Match": orphaned.headers.etag },
      );
      assert.equal(gone.status, 200, gone.body);

      // The hosted editor, driven over the mounted routes as Henry's browser
      // would: after its publication into Public, the original's edits save
      // and its proposals to the Public document are accepted, also after a
      // second publication of that document landed while the editor was open
      // (DG-146 walk: every save was refused 409 and showed "Not saved").
      const root = fileURLToPath(new URL("../../", import.meta.url));
      const load = async (file) =>
        (
          await runnerImport(`${root}/${file}`, {
            root,
            configFile: false,
            logLevel: "error",
            // src/pack/wording.ts imports the `virtual:atlas-pack` module.
            plugins: [atlasPack()],
          })
        ).module;
      const { createManagedClient } = await load("src/managed/client.ts");
      const { createManagedEditing } = await load(
        "src/managed/editing/managed-editing.ts",
      );
      const port = await http();
      const browser = createManagedClient(async (input, init = {}) => {
        const path = String(input);
        if (path === "/api/auth/csrf")
          return new Response(JSON.stringify({ token: henry.csrf }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        const headers = Object.fromEntries(new Headers(init.headers ?? {}));
        const sent = init.body === undefined ? undefined : String(init.body);
        const answer = await call(
          port,
          path,
          {
            ...headers,
            Cookie: `__Host-atlas_session=${henry.token}`,
            Origin: ORIGIN,
            ...(sent === undefined
              ? {}
              : { "Content-Length": Buffer.byteLength(sent) }),
          },
          { method: init.method ?? "GET", body: sent },
        );
        const replyHeaders = new Headers();
        for (const [name, value] of Object.entries(answer.headers))
          if (typeof value === "string") replyHeaders.set(name, value);
        return new Response(answer.body === "" ? null : answer.body, {
          status: answer.status,
          headers: replyHeaders,
        });
      });
      let shown = { text: "", path: null };
      const listeners = new Set();
      const text = {
        get: () => shown,
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        load(value, path) {
          shown = { text: value, path };
          listeners.forEach((listener) => listener());
        },
        replace(value) {
          this.load(value, shown.path);
        },
        rewrite(value) {
          this.load(value, shown.path);
        },
        markPersisted() {},
        flush: () => true,
      };
      const editing = createManagedEditing({
        client: () => browser,
        text,
        delayMs: 60_000,
        timers: { set: () => 0, clear: () => {} },
      });

      const ledger = await make("Settlement");
      const intoPublic = await propose(henry, {
        ...body(diagrams),
        submittedDocumentId: ledger.id,
        submittedRevisionId: ledger.headRevisionId,
      });
      assert.equal(intoPublic.status, 201, intoPublic.body);
      const intoView = await review(other, intoPublic.json.id);
      const first = await post(
        `/api/v1/proposals/${intoPublic.json.id}/approve`,
        other,
        {
          expectedPublicationId: null,
          submittedRevisionId: ledger.headRevisionId,
          comment: "Welcome to Public.",
        },
        { "If-Match": intoView.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(first.status, 201, first.body);
      const publicId = first.json.documentId;

      const opened = await browser.getDocument(ledger.id);
      assert.equal(opened.value.publishedAs, publicId);
      assert.equal(opened.value.publicationId, null);
      editing.open({
        document: opened.value,
        etag: opened.etag,
        head: await browser.getRevision(ledger.id, opened.value.headRevisionId),
      });
      const editAndPropose = async (yaml, expectedPublicationId) => {
        text.load(yaml, shown.path);
        await editing.saveNow();
        assert.deepEqual(editing.store.get().status, { kind: "saved" });
        const head = editing.store.get().loaded.head;
        assert.equal(head.yaml, yaml);
        assert.equal(head.reviewBasePublicationId, expectedPublicationId);
        const proposed = await propose(henry, {
          targetDocumentId: publicId,
          submittedDocumentId: ledger.id,
          submittedRevisionId: head.id,
          expectedPublicationId,
          summary: "Edited after publication.",
        });
        assert.equal(proposed.status, 201, proposed.body);
        assert.equal(proposed.json.targetDocumentId, publicId);
        return { head, proposal: proposed.json };
      };
      const edited = await editAndPropose(
        'diagram: "1"\ntitle: Settlement\nnodes:\n  - id: a\n  - id: b\n',
        first.json.id,
      );
      const editedView = await review(other, edited.proposal.id);
      const republished = await post(
        `/api/v1/proposals/${edited.proposal.id}/approve`,
        other,
        {
          expectedPublicationId: first.json.id,
          submittedRevisionId: edited.head.id,
          comment: "Thanks.",
        },
        {
          "If-Match": editedView.headers.etag,
          "Idempotency-Key": randomUUID(),
        },
      );
      assert.equal(republished.status, 201, republished.body);
      assert.equal(republished.json.number, 2);
      // The editor stayed open: its next save is based on publication 2.
      await editAndPropose(
        'diagram: "1"\ntitle: Settlement\nnodes:\n  - id: a\n  - id: b\n  - id: c\n',
        republished.json.id,
      );
      editing.dispose();

      // A component original published into Public/Assets: the hosted
      // Publish control (`publishHostedComponent`, as Henry's browser runs it)
      // proposes each later edit to the Public component, based on its
      // current publication, before and after that component's publication 2.
      const { publishHostedComponent } = await load(
        "src/managed/component-publication.tsx",
      );
      const gear = (
        await content.create({
          actor: henry.actor,
          input: {
            folderId: area.children["personal-components"].id,
            title: "Gear",
            kind: "component",
            yaml: 'diagram: "1"\nnodes:\n  - id: gear\nedges: []\n',
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const gearIntoPublic = await propose(henry, {
        targetFolderId: publicChildren["public-assets"].id,
        submittedDocumentId: gear.id,
        submittedRevisionId: gear.headRevisionId,
        expectedPublicationId: null,
        summary: "Share the gear.",
      });
      assert.equal(gearIntoPublic.status, 201, gearIntoPublic.body);
      const gearView = await review(other, gearIntoPublic.json.id);
      const gearFirst = await post(
        `/api/v1/proposals/${gearIntoPublic.json.id}/approve`,
        other,
        {
          expectedPublicationId: null,
          submittedRevisionId: gear.headRevisionId,
          comment: "Welcome to Public.",
        },
        { "If-Match": gearView.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(gearFirst.status, 201, gearFirst.body);
      const publicGear = gearFirst.json.documentId;
      const editGear = async (yaml) => {
        const { value, etag } = await browser.getDocument(gear.id);
        assert.equal(value.publishedAs, publicGear);
        assert.equal(value.publicationId, null);
        await browser.saveRevision(
          gear.id,
          {
            expectedRevisionId: value.headRevisionId,
            yaml,
            schemaVersion: "1",
            summary: "Edited after publication.",
          },
          etag,
        );
      };
      // Owner report 2026-11-06 (production defect): Henry published the
      // gear, so he owns its Public copy and approves his own updates to it
      // (an owner reviews proposals into their document); each Publish puts
      // the next version live at once, based on the publication before it.
      const publishGear = async (expectedPublicationId, number) => {
        const result = await publishHostedComponent({
          client: browser,
          documentId: gear.id,
          catalogRef: "",
          me: henry.actor.id,
          approve: true,
          settle: async () => true,
        });
        assert.equal(result.kind, "published");
        const view = await review(henry, result.proposalId);
        assert.equal(view.status, 200, view.body);
        assert.equal(view.json.targetDocumentId, publicGear);
        assert.equal(view.json.status, "approved");
        assert.equal(view.json.expectedPublicationId, expectedPublicationId);
        const submitted = await db.query(
          "SELECT document_id FROM revisions WHERE id=$1",
          [view.json.submittedRevisionId],
        );
        assert.equal(submitted.rows[0].document_id, gear.id);
        const live = await db.query(
          "SELECT p.id, p.number, p.author_id, p.approver_id, d.owner_id FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
          [publicGear],
        );
        assert.equal(live.rows[0].number, String(number));
        assert.equal(live.rows[0].author_id, henry.actor.id);
        assert.equal(live.rows[0].approver_id, henry.actor.id);
        assert.equal(live.rows[0].owner_id, henry.actor.id);
        return live.rows[0].id;
      };
      await editGear(
        'diagram: "1"\nnodes:\n  - id: gear\n  - id: cog\nedges: []\n',
      );
      const gearSecond = await publishGear(gearFirst.json.id, 2);
      // The original's head is still based on publication 1: Publish bases
      // the next proposal on publication 2.
      await editGear(
        'diagram: "1"\nnodes:\n  - id: gear\n  - id: cog\n  - id: axle\nedges: []\n',
      );
      await publishGear(gearSecond, 3);
    },
  );

  await t.test(
    "Public Catalog refuses a component proposal and Public Assets takes every kind; any Personal folder takes every kind",
    async () => {
      // DG-180 (owner decision 2026-10-19): Public/Documents held Markdown
      // documents, Image assets and diagrams and refused a component; DG-298
      // replaced it by Assets, which takes every kind. DG-297 (owner decision 2026-11-01): Personal has no fixed
      // folders and no kind rule, so a folder named Documents in Personal
      // (and one below it) now takes a component and a catalog entry on
      // create and move; before, both were refused there (invalid-input,
      // nothing written).
      const content = createContentServices({
        ...settings,
        administratorEvidence,
        ...compatibility,
      });
      const review = createReviewServices({
        ...settings,
        administratorEvidence,
      });
      const jo = await employee("Jo");
      // DG-297: ordinary folders named like the former fixed ones.
      const area = await personalFolders(folders, {
        actor: jo.actor,
        requestId: randomUUID(),
      });
      const documents = area.children["personal-documents"].id;
      assert.equal(area.children["personal-documents"].name, "Documents");
      const make = async (folderId, title, kind, yaml) =>
        content.create({
          actor: jo.actor,
          input: {
            folderId,
            title,
            kind,
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        });
      const folderOf = async (id) =>
        (await db.query("SELECT folder_id FROM documents WHERE id=$1", [id]))
          .rows[0].folder_id;
      const paper = (await make(documents, "Paper", "doc", "# Paper\n")).value;
      assert.equal(await folderOf(paper.id), documents);
      const figure = (
        await make(
          documents,
          "Figure",
          "diagram",
          'diagram: "1"\ntitle: Figure\nnodes:\n  - id: a\n',
        )
      ).value;
      assert.equal(await folderOf(figure.id), documents);

      const component = 'diagram: "1"\nnodes:\n  - id: gear\nedges: []\n';
      const nested = (await create(jo, documents, "Chapters", "inherited"))
        .value;
      for (const folderId of [documents, nested.id]) {
        const made = (await make(folderId, "Gear", "component", component))
          .value;
        assert.equal(await folderOf(made.id), folderId);
      }

      const gear = (
        await make(
          area.children["personal-components"].id,
          "Gear",
          "component",
          component,
        )
      ).value;
      const entry = await placer(jo, area.children["personal-catalog"].id)(
        "Parts",
        {
          kind: "catalog-entry",
          catalogSource: {
            format: "atlas-catalog-v1",
            role: "parts",
            vendor: "jo",
          },
          text: "lambda: {name: Lambda}\n",
        },
      );
      for (const resourceId of [gear.id, entry.id])
        validateManagedModel(
          "MovePreview",
          await moves.preview({
            actor: jo.actor,
            kind: "document",
            resourceId,
            destinationFolderId: documents,
            requestId: randomUUID(),
          }),
        );
      // A diagram moves in; the paper and the figure stay where they are.
      const sketch = (
        await make(
          area.children["personal-diagrams"].id,
          "Sketch",
          "diagram",
          'diagram: "1"\ntitle: Sketch\nnodes:\n  - id: a\n',
        )
      ).value;
      const preview = await moves.preview({
        actor: jo.actor,
        kind: "document",
        resourceId: sketch.id,
        destinationFolderId: documents,
        requestId: randomUUID(),
      });
      validateManagedModel("MovePreview", preview);

      // DG-298: Public/Documents is gone; Public/Assets takes every kind
      // (component, document, diagram) and only the Catalog (its own area
      // since DG-299) refuses a component proposal (before: Documents
      // refused it).
      const proposalsBefore = (
        await db.query("SELECT count(*)::int AS n FROM proposals")
      ).rows[0].n;
      const catalogRoot = (await ensureCatalog(provisioner)).value;
      const submit = (doc, target = publicChildren["public-assets"].id) =>
        review.submit({
          actor: jo.actor,
          input: {
            targetFolderId: target,
            submittedDocumentId: doc.id,
            submittedRevisionId: doc.headRevisionId,
            expectedPublicationId: null,
            summary: "Share it.",
          },
          requestId: randomUUID(),
        });
      await rejectsWith(submit(gear, catalogRoot.id), ["invalid-input"]);
      assert.equal(
        (await db.query("SELECT count(*)::int AS n FROM proposals")).rows[0].n,
        proposalsBefore,
      );
      assert.ok((await submit(gear)).id);
      assert.ok((await submit(paper)).id);
      assert.ok((await submit(figure)).id);
    },
  );

  await t.test(
    "a person made co-owner of a Public folder manages it and nothing else in Public",
    async () => {
      // DG-134 (owner decision 2026-10-12): an administrator makes Carol a
      // co-owner of one ordinary Public folder. She manages that folder and
      // everything below it and reviews proposals into it; the rest of
      // Public stays read-only for her.
      const other = provisioner === erin ? finn : erin;
      const content = createContentServices({
        ...settings,
        administratorEvidence,
        ...compatibility,
      });
      const diagrams = publicChildren["public-assets"].id;
      const delegated = (
        await create(other, diagrams, "Delegated", "inherited")
      ).value;
      const sibling = (await create(other, diagrams, "Sibling", "inherited"))
        .value;
      const path = `/api/v1/folders/${delegated.id}/grants`;
      const setOwners = async (who, owners, extra = []) =>
        send(
          "PUT",
          path,
          who,
          {
            accessMode: "inherited",
            owners: owners.map(selection),
            grants: [...owners.map((o) => grant(o, "folder-owner")), ...extra],
          },
          { "If-Match": await etagOf(delegated.id) },
        );
      // Before the grant Carol only reads the folder.
      const unlisted = await get(path, carol);
      assert.equal(unlisted.status, 404, unlisted.body);
      const added = await setOwners(other, [other, carol]);
      assert.equal(added.status, 200, added.body);
      validateManagedModel("Folder", added.json);
      assert.deepEqual(
        await ownersOf(delegated.id),
        [other.actor.id, carol.actor.id].sort(),
      );

      // Carol lists its people, adds a subfolder and a diagram, and both
      // inherit her ownership.
      const listed = await get(path, carol);
      assert.equal(listed.status, 200, listed.body);
      const sub = await post("/api/v1/folders", carol, {
        parentId: delegated.id,
        name: "Carol's",
        accessMode: "inherited",
        owners: [selection(carol)],
        grants: [grant(carol, "folder-owner")],
      });
      assert.equal(sub.status, 201, sub.body);
      const make = async (who, folderId, title) =>
        (
          await content.create({
            actor: who.actor,
            input: {
              folderId,
              title,
              kind: "diagram",
              yaml: `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n`,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
      const made = await make(carol, delegated.id, "Delegated flow");
      assert.equal(made.folderId, delegated.id);
      assert.equal(
        (await make(carol, sub.json.id, "Deeper")).folderId,
        sub.json.id,
      );
      // She edits a diagram someone else put in her folder, but not one in
      // the sibling folder. The sibling's version tag comes from its author,
      // so the refusal is the policy's and not a missing precondition.
      const edit = async (doc, tagFrom = carol) =>
        content.save({
          actor: carol.actor,
          documentId: doc.id,
          input: {
            expectedRevisionId: doc.headRevisionId,
            yaml: `diagram: "1"\ntitle: ${doc.title}\nnodes:\n  - id: a\n  - id: b\n`,
            schemaVersion: "1",
            summary: "Add b",
          },
          ifMatch: (await get(`/api/v1/documents/${doc.id}`, tagFrom)).headers
            .etag,
          requestId: randomUUID(),
        });
      const theirs = await make(other, delegated.id, "Their flow");
      assert.notEqual((await edit(theirs)).value.id, theirs.headRevisionId);
      await rejectsWith(
        edit(await make(other, sibling.id, "Beside flow"), other),
        ["not-found"],
      );

      // Nothing outside her folder: the sibling, Diagrams and the root
      // refuse her as they refuse any reader.
      for (const parentId of [sibling.id, diagrams, publicRoot.id]) {
        const refused = await post("/api/v1/folders", carol, {
          parentId,
          name: "Not mine",
          accessMode: "inherited",
          owners: [selection(carol)],
          grants: [grant(carol, "folder-owner")],
        });
        assert.equal(refused.status, 404, refused.body);
        await rejectsWith(make(carol, parentId, "Not mine"), ["not-found"]);
      }
      const siblingGrants = await get(
        `/api/v1/folders/${sibling.id}/grants`,
        carol,
      );
      assert.equal(siblingGrants.status, 404, siblingGrants.body);

      // Only people become co-owners inside Public: a reader, contributor
      // or everyone grant is refused and changes nothing.
      const before = await grantsOf(delegated.id);
      for (const extra of [
        grant(alice, "reader"),
        grant(alice, "contributor"),
        everyoneReader,
      ]) {
        const refused = await setOwners(carol, [other, carol], [extra]);
        assert.equal(refused.status, 404, refused.body);
      }
      assert.deepEqual(await grantsOf(delegated.id), before);

      // A proposal into her folder reaches Carol's Reviews and she approves
      // it; one into the sibling stays with the administrators.
      const ivy = await employee("Ivy");
      // DG-297: ordinary folders named like the former fixed ones.
      const area = await personalFolders(folders, {
        actor: ivy.actor,
        requestId: randomUUID(),
      });
      const personal = area.children["personal-diagrams"].id;
      const propose = async (targetFolderId, title) => {
        const doc = await make(ivy, personal, title);
        const proposed = await post("/api/v1/proposals", ivy, {
          targetFolderId,
          submittedDocumentId: doc.id,
          submittedRevisionId: doc.headRevisionId,
          expectedPublicationId: null,
          summary: `Share ${title}.`,
        });
        assert.equal(proposed.status, 201, proposed.body);
        return { doc, id: proposed.json.id };
      };
      const into = await propose(delegated.id, "Into");
      const beside = await propose(sibling.id, "Beside");
      const reviewable = await get("/api/v1/proposals?view=reviewable", carol);
      assert.equal(reviewable.status, 200, reviewable.body);
      const ids = reviewable.json.items.map((p) => p.id);
      assert.ok(ids.includes(into.id));
      assert.ok(!ids.includes(beside.id));
      const besideView = await get(`/api/v1/proposals/${beside.id}`, carol);
      assert.equal(besideView.status, 404, besideView.body);
      const view = await get(`/api/v1/proposals/${into.id}`, carol);
      assert.equal(view.status, 200, view.body);
      const approved = await post(
        `/api/v1/proposals/${into.id}/approve`,
        carol,
        {
          expectedPublicationId: null,
          submittedRevisionId: into.doc.headRevisionId,
          comment: "Welcome.",
        },
        { "If-Match": view.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(approved.status, 201, approved.body);

      // She hands the folder on to Bob and leaves; from then on she is a
      // reader again and Bob manages it.
      const handed = await setOwners(carol, [bob]);
      assert.equal(handed.status, 200, handed.body);
      assert.deepEqual(await ownersOf(delegated.id), [bob.actor.id]);
      assert.equal((await get(path, carol)).status, 404);
      assert.equal((await get(path, bob)).status, 200);
      await rejectsWith(make(carol, delegated.id, "Too late"), ["not-found"]);
    },
  );

  await t.test(
    "the Public area never needs a new owner when its provisioning administrator leaves",
    async () => {
      const other = provisioner === erin ? finn : erin;
      // The control: a team folder only the provisioner owns.
      const team = (
        await create(provisioner, null, "Provisioner's team", "restricted")
      ).value;
      // The directory refused the provisioner at their last check.
      await db.query(
        "UPDATE subjects SET eligibility_revoked_at=clock_timestamp() WHERE id=$1",
        [provisioner.actor.id],
      );
      evidence.delete(provisioner.actor.objectId);
      const publicTree = (
        await db.query(
          "WITH RECURSIVE t AS (SELECT id FROM folders WHERE id=$1 UNION ALL SELECT f.id FROM folders f JOIN t ON f.parent_id=t.id) SELECT id FROM t",
          [publicRoot.id],
        )
      ).rows.map((r) => r.id);
      // Fixed folders and the folders added inside them.
      assert.ok(publicTree.length > 6, publicTree.length);
      const listed = [];
      let position = null;
      for (;;) {
        const page = await folders.listOrphanedFolders({
          actor: other.actor,
          position,
          limit: 50,
        });
        listed.push(...page.items.map((f) => f.id));
        if (page.exhausted) break;
        position = page.nextPosition;
      }
      assert.ok(listed.includes(team.id), JSON.stringify(listed));
      assert.deepEqual(
        publicTree.filter((id) => listed.includes(id)),
        [],
      );
      const recover = async (folderId) =>
        folders.reassignOrphanOwner({
          actor: other.actor,
          folderId,
          input: {
            reason: "Owner left the company",
            ticketReference: "OPS-126",
            newOwnerId: alice.actor.id,
          },
          ifMatch: await etagOf(folderId),
          requestId: randomUUID(),
        });
      const before = await snapshot();
      for (const id of [publicRoot.id, publicChildren["public-assets"].id])
        await assert.rejects(recover(id), (e) => e.code === "conflict");
      assert.deepEqual(await snapshot(), before);
      await recover(team.id);
      assert.deepEqual(await ownersOf(team.id), [alice.actor.id]);
    },
  );
});
