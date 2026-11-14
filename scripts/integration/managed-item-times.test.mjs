import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

// DG-153 (schema 31): created and last-edited times and owner names on
// folders and documents, over HTTP and PostgreSQL, and the backfill of
// migration 031 on a database that already holds folders and documents.
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const ms = (iso) => Date.parse(iso);

/**
 * Cleanup that runs last-registered-first, after the test: the server closes
 * before the pools, the pools before the DROP DATABASE, the admin client last.
 * (node:test runs after-hooks in registration order.)
 */
function cleanup(t) {
  const stack = [];
  t.after(async () => {
    while (stack.length) await stack.pop()();
  });
  return (fn) => stack.push(fn);
}

async function serve(defer, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-times-db-"));
  defer(() => rm(dir, { recursive: true, force: true }));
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
  defer(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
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

async function database(defer, admin, prefix) {
  const name = `${prefix}_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  defer(() => admin.query(`DROP DATABASE IF EXISTS ${name}`));
  return url.href;
}

/** A subject with a stored session, as the other route suites set it up. */
async function employees(store) {
  const now = Date.now();
  const actors = new Map();
  const evidence = new Map();
  async function employee(displayName) {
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
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  return { employee, actors, evidence };
}

const fixtureAudit = (actorId) => ({
  actorId,
  action: "times.fixture",
  requestId: randomUUID(),
});

async function teamFolder(store, owner, grants, name = "Team") {
  return store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: fixtureAudit(owner.actor.id),
        name,
        ownerIds: [owner.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of grants)
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
}

test("migration 031 backfills times on a database that already has content", async (t) => {
  const admin = new pg.Client({ connectionString });
  const defer = cleanup(t);
  await admin.connect();
  defer(() => admin.end());
  const href = await database(defer, admin, "atlas_times_backfill");
  const prefixDirectory = await mkdtemp(join(tmpdir(), "atlas-times-prefix-"));
  defer(() => rm(prefixDirectory, { recursive: true, force: true }));
  const BEFORE = MIGRATION_FILES.slice(0, 30);
  assert.equal(MIGRATION_FILES[30], "031-item-times.sql");
  const migrations = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  for (const file of BEFORE)
    await writeFile(
      join(prefixDirectory, file),
      await readFile(new URL(file, migrations)),
    );
  assert.deepEqual(
    await migrateManaged({
      connectionString: href,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration(BEFORE),
  );
  const store = createPostgresStore({ connectionString: href, ssl: false });
  const db = new pg.Client({ connectionString: href });
  await db.connect();
  defer(async () => {
    await db.end();
    await store.close();
  });

  // Content written by the current runtime on schema 30: it names none of the
  // new columns.
  const { employee } = await employees(store);
  const owner = await employee("Owner");
  const team = await teamFolder(store, owner, [[owner, "folder-owner"]]);
  const quiet = await teamFolder(
    store,
    owner,
    [[owner, "folder-owner"]],
    "Quiet",
  );
  const revision = (text) => ({
    sourceBytes: Buffer.from(text),
    actorId: owner.actor.id,
    valid: true,
    schemaVersion: "1",
    rendererVersion: "fixture",
  });
  const create = (title) =>
    store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: team.id,
        ownerId: owner.actor.id,
        title,
        kind: "diagram",
        visibility: "shared",
        revision: revision("diagram: test\n"),
        audit: fixtureAudit(owner.actor.id),
      }),
    );
  const saved = await create("Saved"),
    renamed = await create("Renamed"),
    untouched = await create("Untouched");
  await store.transaction(async (tx) => {
    const d = await tx.documents.get(renamed.id);
    // Saved first, renamed later: the rename is the last edit.
    const s = await tx.documents.append({
      documentId: d.id,
      expectedHeadRevisionId: d.headRevisionId,
      expectedVersion: d.version,
      revision: revision("diagram: renamed\n"),
      audit: { ...fixtureAudit(owner.actor.id), action: "document.save" },
    });
    return s;
  });
  await store.transaction(async (tx) => {
    const d = await tx.documents.get(renamed.id);
    return tx.documents.rename({
      documentId: d.id,
      title: "Renamed twice",
      expectedVersion: d.version,
      audit: { ...fixtureAudit(owner.actor.id), action: "document.rename" },
    });
  });
  // A save in a later transaction than the rename above.
  await store.transaction(async (tx) => {
    const d = await tx.documents.get(saved.id);
    return tx.documents.append({
      documentId: d.id,
      expectedHeadRevisionId: d.headRevisionId,
      expectedVersion: d.version,
      revision: revision("diagram: saved\n"),
      audit: { ...fixtureAudit(owner.actor.id), action: "document.save" },
    });
  });
  await store.transaction(async (tx) => {
    const f = await tx.folders.get(team.id);
    return tx.folders.rename({
      id: f.id,
      expectedVersion: f.version,
      name: "Team renamed",
      audit: { ...fixtureAudit(owner.actor.id), action: "folder.rename" },
    });
  });

  assert.deepEqual(
    await migrateManaged({ connectionString: href, ssl: false }),
    migratedFrom(30),
  );
  const value = async (sql, params) => (await db.query(sql, params)).rows[0];
  const doc = (id) =>
    value(
      "SELECT d.created_at,d.updated_at,r.created_at AS head_at FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [id],
    );
  const lastAudit = (id, action) =>
    value(
      "SELECT max(created_at) AS at FROM audit WHERE resource_id=$1 AND action=$2",
      [id, action],
    );
  // A saved document: its head revision. Untouched: its first revision is
  // written after the row, so the head revision's time.
  for (const id of [saved.id, untouched.id]) {
    const d = await doc(id);
    assert.equal(d.updated_at.getTime(), d.head_at.getTime(), id);
  }
  // A document renamed after its last save: the audited rename.
  const r = await doc(renamed.id);
  const rename = await lastAudit(renamed.id, "document.rename");
  assert.equal(r.updated_at.getTime(), rename.at.getTime());
  assert.ok(r.updated_at > r.head_at);
  // A folder: its first audit row (creation), then its last audited rename.
  const folderTimes = (id) =>
    value("SELECT created_at,updated_at FROM folders WHERE id=$1", [id]);
  const first = await value(
    "SELECT min(created_at) AS at FROM audit WHERE resource_id=$1",
    [team.id],
  );
  const f = await folderTimes(team.id);
  assert.equal(f.created_at.getTime(), first.at.getTime());
  assert.equal(
    f.updated_at.getTime(),
    (await lastAudit(team.id, "folder.rename")).at.getTime(),
  );
  const q = await folderTimes(quiet.id);
  assert.equal(q.updated_at.getTime(), q.created_at.getTime());
  // Nothing is left without a time, and the triggers are back on: a version
  // change without its audit row is still refused.
  assert.equal(
    (
      await value(
        "SELECT (SELECT count(*) FROM documents WHERE updated_at IS NULL)+(SELECT count(*) FROM folders WHERE created_at IS NULL OR updated_at IS NULL) AS n",
      )
    ).n,
    "0",
  );
  await assert.rejects(
    db.query("UPDATE folders SET name='x',version=version+1 WHERE id=$1", [
      quiet.id,
    ]),
  );
});

test("folders and documents carry times and owner names over HTTP", async (t) => {
  const admin = new pg.Client({ connectionString });
  const defer = cleanup(t);
  await admin.connect();
  defer(() => admin.end());
  const href = await database(defer, admin, "atlas_times_routes");
  // A fresh database takes every migration, 031 included.
  assert.deepEqual(
    await migrateManaged({ connectionString: href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: href, ssl: false });
  const db = new pg.Client({ connectionString: href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-times-engine-"),
  );
  defer(async () => {
    await db.end();
    await store.close();
    await rm(engineDir, { recursive: true, force: true });
  });
  const columns = (
    await db.query(
      "SELECT table_name,column_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' AND ((table_name='documents' AND column_name='updated_at') OR (table_name='folders' AND column_name IN ('created_at','updated_at'))) ORDER BY table_name,column_name",
    )
  ).rows;
  assert.deepEqual(
    columns.map((c) => [c.table_name, c.column_name, c.is_nullable]),
    [
      ["documents", "updated_at", "NO"],
      ["folders", "created_at", "NO"],
      ["folders", "updated_at", "NO"],
    ],
  );
  for (const c of columns) assert.equal(c.column_default, "clock_timestamp()");

  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );
  const { employee, actors, evidence } = await employees(store);
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader");
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const team = await teamFolder(store, owner, [
    [owner, "folder-owner"],
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
    },
  });
  defer(() => composed.close());
  const port = await serve(defer, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = actors.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });
  const send = (method, path, who, body, extra = {}) => {
    const text = body === undefined ? "" : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(body === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...extra,
      },
      body: body === undefined ? undefined : text,
    });
  };
  const get = async (path, who) => {
    const response = await call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
    assert.equal(response.status, 200, `${path}: ${response.body}`);
    return response;
  };
  const display = (who, displayName) => ({ id: who.actor.id, displayName });
  const yaml = 'diagram: "1"\nnodes:\n  - id: root\nedges: []\n';
  const row = async (sql, params) => (await db.query(sql, params)).rows[0];

  const created = await send("POST", "/api/v1/documents", author, {
    folderId: team.id,
    title: "Timed",
    kind: "diagram",
    yaml,
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(created.status, 201, created.body);
  validateManagedModel("Document", created.json);
  const documentId = created.json.id;
  // A new document: created and last edited at once; the owner by name.
  assert.equal(created.json.updatedAt, created.json.createdAt);
  assert.deepEqual(created.json.owner, display(author, "Author"));

  await t.test(
    "a draft document carries its owner name on every read",
    async () => {
      const one = await get(`/api/v1/documents/${documentId}`, author);
      validateManagedModel("Document", one.json);
      assert.deepEqual(one.json.owner, display(author, "Author"));
      assert.equal(one.json.publicationId, null);
      const listed = await get(
        `/api/v1/documents?view=shared-drafts&folderId=${team.id}&limit=50`,
        owner,
      );
      validateManagedModel("DocumentPage", listed.json);
      const item = listed.json.items.find((d) => d.id === documentId);
      assert.deepEqual(item.owner, display(author, "Author"));
      assert.equal(item.createdAt, created.json.createdAt);
      // Another member of the folder sees the same name.
      const seen = await get(`/api/v1/documents/${documentId}`, owner);
      assert.deepEqual(seen.json.owner, display(author, "Author"));
    },
  );

  let etag = (await get(`/api/v1/documents/${documentId}`, author)).headers
    .etag;
  await t.test(
    "after a save, updatedAt is the head revision's time",
    async () => {
      const head = await get(`/api/v1/documents/${documentId}`, author);
      const saved = await send(
        "POST",
        `/api/v1/documents/${documentId}/revisions`,
        author,
        {
          expectedRevisionId: head.json.headRevisionId,
          yaml: `${yaml}# second\n`,
          schemaVersion: "1",
          summary: "Second",
        },
        { "If-Match": head.headers.etag },
      );
      assert.equal(saved.status, 201, saved.body);
      const after = await get(`/api/v1/documents/${documentId}`, author);
      assert.equal(after.json.headRevisionId, saved.json.id);
      assert.equal(after.json.updatedAt, saved.json.createdAt);
      assert.equal(after.json.createdAt, created.json.createdAt);
      assert.ok(ms(after.json.updatedAt) > ms(after.json.createdAt));
      const stored = await row(
        "SELECT d.updated_at=r.created_at AS same FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [documentId],
      );
      assert.equal(stored.same, true);
      etag = after.headers.etag;
    },
  );

  await t.test(
    "a rename moves updatedAt forward and keeps createdAt",
    async () => {
      const before = await get(`/api/v1/documents/${documentId}`, author);
      const renamed = await send(
        "PATCH",
        `/api/v1/documents/${documentId}`,
        author,
        { title: "Timed and renamed" },
        { "If-Match": etag },
      );
      assert.equal(renamed.status, 200, renamed.body);
      validateManagedModel("Document", renamed.json);
      assert.equal(renamed.json.createdAt, before.json.createdAt);
      assert.ok(ms(renamed.json.updatedAt) > ms(before.json.updatedAt));
      assert.deepEqual(renamed.json.owner, display(author, "Author"));
      const read = await get(`/api/v1/documents/${documentId}`, author);
      assert.equal(read.json.updatedAt, renamed.json.updatedAt);
      etag = read.headers.etag;
    },
  );

  await t.test("an owner change counts and names the new owner", async () => {
    const before = await get(`/api/v1/documents/${documentId}`, author);
    const changed = await send(
      "PUT",
      `/api/v1/documents/${documentId}/owner`,
      owner,
      { owner: selection(reader) },
      { "If-Match": etag },
    );
    assert.equal(changed.status, 200, changed.body);
    validateManagedModel("Document", changed.json);
    assert.deepEqual(changed.json.owner, display(reader, "Reader"));
    assert.ok(ms(changed.json.updatedAt) > ms(before.json.updatedAt));
    assert.equal(changed.json.createdAt, before.json.createdAt);
    etag = changed.headers.etag;
  });

  await t.test(
    "folders: times and owner on every read; a grant change does not count",
    async () => {
      const first = await get(`/api/v1/folders/${team.id}`, owner);
      validateManagedModel("Folder", first.json);
      assert.equal(typeof first.json.createdAt, "string");
      assert.equal(first.json.updatedAt, first.json.createdAt);
      assert.deepEqual(first.json.owner, display(owner, "Owner"));
      // ownerDisplay keeps its Shared-area meaning.
      assert.ok(!("ownerDisplay" in first.json));
      const listed = await get("/api/v1/folders?limit=100", reader);
      const item = listed.json.items.find((f) => f.id === team.id);
      assert.deepEqual(item.owner, display(owner, "Owner"));
      assert.equal(item.createdAt, first.json.createdAt);
      // The saves, rename and owner change inside it do not roll up.
      const inside = await get(`/api/v1/documents/${documentId}`, owner);
      assert.ok(ms(first.json.updatedAt) < ms(inside.json.updatedAt));

      const policy = (owners, readerRole) => ({
        accessMode: "restricted",
        owners: owners.map(selection),
        grants: [
          ...owners.map((who) => ({
            principal: selection(who),
            role: "folder-owner",
          })),
          { principal: selection(author), role: "contributor" },
          ...(owners.includes(reader)
            ? []
            : [{ principal: selection(reader), role: readerRole }]),
        ],
      });
      const path = `/api/v1/folders/${team.id}/grants`;
      const replace = async (body) => {
        const listedGrants = await get(path, owner);
        const response = await send("PUT", path, owner, body, {
          "If-Match": listedGrants.headers.etag,
        });
        assert.equal(response.status, 200, response.body);
        validateManagedModel("Folder", response.json);
        return response.json;
      };
      const grantOnly = await replace(policy([owner], "contributor"));
      assert.equal(grantOnly.updatedAt, first.json.updatedAt);
      assert.equal(grantOnly.createdAt, first.json.createdAt);

      const ownerChange = await replace(policy([owner, reader]));
      assert.ok(ms(ownerChange.updatedAt) > ms(first.json.updatedAt));
      assert.equal(ownerChange.createdAt, first.json.createdAt);
      // The marker is consumed with that change: a later grant-only change
      // leaves the time alone.
      const later = await replace(policy([owner], "reader"));
      assert.ok(ms(later.updatedAt) > ms(ownerChange.updatedAt));
      const grantAgain = await replace(policy([owner], "contributor"));
      assert.equal(grantAgain.updatedAt, later.updatedAt);

      const folderEtag = (await get(`/api/v1/folders/${team.id}`, owner))
        .headers.etag;
      const renamed = await send(
        "PATCH",
        `/api/v1/folders/${team.id}`,
        owner,
        { name: "Team renamed" },
        { "If-Match": folderEtag },
      );
      assert.equal(renamed.status, 200, renamed.body);
      validateManagedModel("Folder", renamed.json);
      assert.ok(ms(renamed.json.updatedAt) > ms(later.updatedAt));
      assert.equal(renamed.json.createdAt, first.json.createdAt);
      const stored = await row(
        "SELECT created_at,updated_at FROM folders WHERE id=$1",
        [team.id],
      );
      assert.equal(stored.updated_at.toISOString(), renamed.json.updatedAt);
      assert.equal(stored.created_at.toISOString(), first.json.createdAt);
    },
  );

  await t.test(
    "a library item keeps the published revision's time while the draft moves on",
    async () => {
      const shown = await send("POST", "/api/v1/documents", author, {
        folderId: team.id,
        title: "Shown",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(shown.status, 201, shown.body);
      const shownId = shown.json.id;
      const submitted = await send("POST", "/api/v1/proposals", author, {
        targetDocumentId: shownId,
        submittedDocumentId: shownId,
        submittedRevisionId: shown.json.headRevisionId,
        expectedPublicationId: null,
        summary: "Share it.",
      });
      assert.equal(submitted.status, 201, submitted.body);
      const proposalId = submitted.json.id;
      const approved = await send(
        "POST",
        `/api/v1/proposals/${proposalId}/approve`,
        owner,
        {
          expectedPublicationId: null,
          submittedRevisionId: shown.json.headRevisionId,
          comment: "Approved.",
        },
        {
          "If-Match": (await get(`/api/v1/proposals/${proposalId}`, owner))
            .headers.etag,
          "Idempotency-Key": randomUUID(),
        },
      );
      assert.equal(approved.status, 201, approved.body);
      const published = await row(
        "SELECT p.id,r.created_at AS revision_at,p.created_at AS published_at FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [shownId],
      );
      const revisionAt = published.revision_at.toISOString();
      // What a reader of the publication sees: the library card and the
      // published view's item.
      const readerView = async () => {
        const library = await get(
          `/api/v1/library?folderId=${team.id}&limit=50`,
          reader,
        );
        validateManagedModel("PublishedDocumentPage", library.json);
        const card = library.json.items.find((i) => i.id === shownId);
        assert.equal(card.publicationId, published.id);
        const view = await get(
          `/api/v1/documents/${shownId}/published`,
          reader,
        );
        assert.equal(view.json.document.id, shownId);
        return [card, view.json.document];
      };
      for (const item of await readerView()) {
        assert.equal(item.updatedAt, revisionAt);
        assert.equal(item.createdAt, shown.json.createdAt);
        assert.equal(item.publishedAt, published.published_at.toISOString());
      }

      // The author saves a new draft revision and renames the draft.
      const head = await get(`/api/v1/documents/${shownId}`, author);
      const saved = await send(
        "POST",
        `/api/v1/documents/${shownId}/revisions`,
        author,
        {
          expectedRevisionId: head.json.headRevisionId,
          yaml: `${yaml}# unpublished\n`,
          schemaVersion: "1",
          summary: "Private work",
        },
        { "If-Match": head.headers.etag },
      );
      assert.equal(saved.status, 201, saved.body);
      const draft = await get(`/api/v1/documents/${shownId}`, author);
      const renamed = await send(
        "PATCH",
        `/api/v1/documents/${shownId}`,
        author,
        { title: "Shown, renamed in private" },
        { "If-Match": draft.headers.etag },
      );
      assert.equal(renamed.status, 200, renamed.body);
      // The author's own Document moves with the draft...
      const mine = await get(`/api/v1/documents/${shownId}`, author);
      validateManagedModel("Document", mine.json);
      assert.ok(ms(mine.json.updatedAt) > ms(revisionAt));
      assert.ok(ms(mine.json.updatedAt) >= ms(saved.json.createdAt));
      // ...the reader's card and published view do not.
      for (const item of await readerView()) {
        assert.equal(item.updatedAt, revisionAt);
        assert.equal(item.createdAt, shown.json.createdAt);
        assert.notEqual(item.updatedAt, mine.json.updatedAt);
        assert.equal(item.title, "Shown");
      }
    },
  );

  await t.test("a deleted document keeps its last edit time", async () => {
    const before = await get(`/api/v1/documents/${documentId}`, owner);
    const deleted = await send(
      "DELETE",
      `/api/v1/documents/${documentId}`,
      owner,
      undefined,
      { "If-Match": before.headers.etag },
    );
    assert.ok([200, 204].includes(deleted.status), deleted.body);
    const page = await get(
      `/api/v1/deleted-documents?folderId=${team.id}`,
      owner,
    );
    validateManagedModel("DeletedDocumentPage", page.json);
    const item = page.json.items.find((d) => d.id === documentId);
    assert.equal(item.updatedAt, before.json.updatedAt);
    // Deleting is not an edit.
    const stored = await row("SELECT updated_at FROM documents WHERE id=$1", [
      documentId,
    ]);
    assert.equal(stored.updated_at.toISOString(), before.json.updatedAt);
  });
});
