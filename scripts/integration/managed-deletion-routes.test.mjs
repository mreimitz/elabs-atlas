import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 6).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

/**
 * Serves the real managed server (createManagedServer with the mounted route
 * table from routes/index.mjs) over the composed dependencies.
 */
async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-deletion-db-"));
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

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers.etag, undefined);
}

test("deletion routes run CSRF, policy, audit and transactions on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_deletion_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-deletion-engine-"),
  );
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
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const fixtureAudit = () => ({
    actorId: owner.actor.id,
    action: "routes.fixture",
    requestId: randomUUID(),
  });
  async function folder(folderName, grants) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: fixtureAudit(),
          name: folderName,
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
  const shared = await folder("Shared", [
    [owner, "folder-owner"],
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const hidden = await folder("Hidden", [[owner, "folder-owner"]]);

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
  t.after(() => composed.close());
  // The composition wires real deletion services with the read adapter's
  // cursor pagination.
  assert.ok(composed.dependencies.reads?.pagination);
  assert.equal(
    composed.dependencies.deletions?.pagination,
    composed.dependencies.reads.pagination,
  );
  const port = await serve(t, {
    ...composed.dependencies,
    // Eligibility rechecks are covered by the auth-routes suites. Here the
    // cookie maps to the stored session; Origin and CSRF go through the real
    // composed identity against PostgreSQL, and every service rechecks the
    // session row and evaluates policy in its own transaction.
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

  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const send = (method, path, who, body, extra = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        ...headers(who, { "Content-Type": "application/json", ...extra }),
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const remove = (who, documentId, ifMatch, extra = {}) =>
    call(port, `/api/v1/documents/${documentId}`, {
      method: "DELETE",
      headers: headers(who, {
        ...(ifMatch === undefined ? {} : { "If-Match": ifMatch }),
        ...extra,
      }),
    });
  const restore = (who, documentId, ifMatch, body = {}, extra = {}) =>
    send("POST", `/api/v1/documents/${documentId}/restore-deleted`, who, body, {
      ...(ifMatch === undefined ? {} : { "If-Match": ifMatch }),
      ...extra,
    });
  const get = (path, who) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const lifecycleAudit = async () =>
    (
      await db.query(
        "SELECT action, resource_id, actor_id FROM audit WHERE action IN ('document.delete','document.restore') ORDER BY created_at, id",
      )
    ).rows;
  const snapshot = async () => ({
    audit: await lifecycleAudit(),
    documents: (
      await db.query(
        "SELECT id, version, deleted_at, folder_id, owner_id, head_revision_id FROM documents ORDER BY id",
      )
    ).rows,
    revisions: Number(
      (await db.query("SELECT count(*)::int AS n FROM revisions")).rows[0].n,
    ),
  });

  const yaml = 'diagram: "1"\nnodes:\n  - id: root\nedges: []\n';
  async function createDocument(who, title, folderId = shared.id) {
    const created = await send("POST", "/api/v1/documents", who, {
      folderId,
      title,
      kind: "diagram",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(created.status, 201, created.body);
    const current = await get(`/api/v1/documents/${created.json.id}`, who);
    assert.equal(current.status, 200, current.body);
    return { id: created.json.id, etag: current.headers.etag };
  }
  const listIds = async (who, query = "") => {
    const page = await get(`/api/v1/deleted-documents${query}`, who);
    assert.equal(page.status, 200, page.body);
    validateManagedModel("DeletedDocumentPage", page.json);
    return page.json.items.map((entry) => entry.id);
  };

  const plan = await createDocument(author, "Architecture plan");
  const active = await createDocument(author, "Still active");
  let deletedEtag;

  await t.test(
    "refused deletes change nothing and are indistinguishable",
    async () => {
      const before = await snapshot();
      for (const extra of [
        { Origin: "https://evil.example" },
        { "X-CSRF-Token": reader.csrf },
      ])
        assertError(
          await remove(author, plan.id, plan.etag, extra),
          403,
          "csrf-invalid",
        );
      assertError(
        await remove(author, plan.id, undefined),
        428,
        "precondition-required",
      );
      assertError(
        await remove(author, plan.id, `"${"x".repeat(43)}"`),
        412,
        "precondition-failed",
      );
      const denied = [
        await remove(reader, plan.id, plan.etag),
        await remove(stranger, plan.id, plan.etag),
        await remove(author, randomUUID(), plan.etag),
      ];
      for (const response of denied) assertError(response, 404, "not-found");
      assert.equal(
        new Set(denied.map((response) => response.json.error)).size,
        1,
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "delete hides the document from reads and audits once",
    async () => {
      const before = await lifecycleAudit();
      const removed = await remove(author, plan.id, plan.etag);
      assert.equal(removed.status, 204, removed.body);
      assert.equal(removed.body, "");
      assert.match(removed.headers.etag, /^"[A-Za-z0-9_-]+"$/);
      assert.notEqual(removed.headers.etag, plan.etag);
      deletedEtag = removed.headers.etag;
      assert.deepEqual(await lifecycleAudit(), [
        ...before,
        {
          action: "document.delete",
          resource_id: plan.id,
          actor_id: author.actor.id,
        },
      ]);
      assertError(
        await get(`/api/v1/documents/${plan.id}`, author),
        404,
        "not-found",
      );
      const drafts = await get(
        `/api/v1/documents?view=shared-drafts&folderId=${shared.id}`,
        author,
      );
      assert.equal(drafts.status, 200, drafts.body);
      assert.deepEqual(
        drafts.json.items.map((entry) => entry.id),
        [active.id],
      );
      // Deleting again is the same 404 as any unknown document.
      assertError(await remove(author, plan.id, deletedEtag), 404, "not-found");
    },
  );

  await t.test(
    "deleted detail and list only for current restorers",
    async () => {
      for (const who of [author, owner]) {
        const detail = await get(`/api/v1/deleted-documents/${plan.id}`, who);
        assert.equal(detail.status, 200, detail.body);
        validateManagedModel("DeletedDocumentItem", detail.json);
        assert.equal(detail.json.id, plan.id);
        assert.equal(detail.json.folderId, shared.id);
        assert.equal(detail.json.restore.allowed, true);
        assert.equal(detail.headers.etag, deletedEtag);
        assert.equal(detail.headers["cache-control"], "no-store");
        assert.deepEqual(await listIds(who), [plan.id]);
        assert.deepEqual(await listIds(who, `?folderId=${shared.id}`), [
          plan.id,
        ]);
      }
      // A folder filter is a read of that folder, as on the live list.
      assert.deepEqual(await listIds(owner, `?folderId=${hidden.id}`), []);
      assertError(
        await get(`/api/v1/deleted-documents?folderId=${hidden.id}`, author),
        404,
        "not-found",
      );
      const notFound = [
        await get(`/api/v1/deleted-documents/${plan.id}`, reader),
        await get(`/api/v1/deleted-documents/${plan.id}`, stranger),
        await get(`/api/v1/deleted-documents/${active.id}`, author),
        await get(`/api/v1/deleted-documents/${randomUUID()}`, author),
      ];
      for (const response of notFound) assertError(response, 404, "not-found");
      assert.equal(
        new Set(notFound.map((response) => response.json.error)).size,
        1,
      );
      assert.deepEqual(await listIds(reader), []);
      assert.deepEqual(await listIds(stranger), []);
      assertError(
        await get("/api/v1/deleted-documents?includeDeleted=true", author),
        400,
        "invalid-request",
      );
    },
  );

  await t.test(
    "hidden tombstones cannot be counted by stepping small pages",
    async () => {
      // Three tombstones only the Hidden folder's owner may restore.
      for (const title of ["Hidden one", "Hidden two", "Hidden three"]) {
        const doc = await createDocument(owner, title, hidden.id);
        assert.equal(
          (await remove(owner, doc.id, doc.etag)).status,
          204,
          "hidden fixture deleted",
        );
      }
      // A second restorable tombstone for the author in Shared.
      const second = await createDocument(author, "Second restorable");
      const secondRemoved = await remove(author, second.id, second.etag);
      assert.equal(secondRemoved.status, 204, secondRemoved.body);

      for (const who of [stranger, reader]) {
        const page = await get("/api/v1/deleted-documents?limit=1", who);
        assert.equal(page.status, 200, page.body);
        assert.deepEqual(page.json, { items: [], nextCursor: null });
      }
      // The author steps exactly one page per restorable tombstone.
      const pages = [];
      let cursor = null;
      do {
        const page = await get(
          `/api/v1/deleted-documents?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          author,
        );
        assert.equal(page.status, 200, page.body);
        pages.push(page.json.items.map((entry) => entry.id));
        cursor = page.json.nextCursor;
      } while (cursor && pages.length < 10);
      assert.equal(pages.length, 2);
      assert.deepEqual(pages.flat().sort(), [plan.id, second.id].sort());
      // The owner restores all five, in Shared and Hidden.
      assert.equal((await listIds(owner, "?limit=100")).length, 5);
      // A restricted folder and a random UUID are the same 404.
      const restricted = await get(
        `/api/v1/deleted-documents?limit=1&folderId=${hidden.id}`,
        stranger,
      );
      const unknown = await get(
        `/api/v1/deleted-documents?limit=1&folderId=${randomUUID()}`,
        stranger,
      );
      assertError(restricted, 404, "not-found");
      assertError(unknown, 404, "not-found");
      assert.equal(restricted.json.error, unknown.json.error);
      assert.equal(restricted.body.length, unknown.body.length);
      assert.equal(
        (await restore(author, second.id, secondRemoved.headers.etag)).status,
        200,
      );
    },
  );

  await t.test("deleted list pages through sealed cursors", async () => {
    const extra = [];
    for (const title of ["Page one", "Page two"]) {
      const doc = await createDocument(author, title);
      const removed = await remove(author, doc.id, doc.etag);
      assert.equal(removed.status, 204, removed.body);
      extra.push({ id: doc.id, etag: removed.headers.etag });
    }
    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const page = await get(
        `/api/v1/deleted-documents?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        author,
      );
      assert.equal(page.status, 200, page.body);
      validateManagedModel("DeletedDocumentPage", page.json);
      seen.push(...page.json.items.map((entry) => entry.id));
      cursor = page.json.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    assert.deepEqual(
      seen.sort(),
      [plan.id, ...extra.map((entry) => entry.id)].sort(),
    );
    // A cursor is bound to its caller: another session's cursor is refused.
    const first = await get("/api/v1/deleted-documents?limit=1", author);
    assertError(
      await get(
        `/api/v1/deleted-documents?limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
        owner,
      ),
      400,
      "invalid-cursor",
    );
    // Restore the extras so later cases see only `plan` deleted.
    for (const entry of extra)
      assert.equal((await restore(author, entry.id, entry.etag)).status, 200);
  });

  await t.test(
    "refused restores change nothing; stale If-Match is 412",
    async () => {
      const before = await snapshot();
      assertError(
        await restore(author, plan.id, plan.etag),
        412,
        "precondition-failed",
      );
      assertError(
        await restore(author, plan.id, undefined),
        428,
        "precondition-required",
      );
      assertError(
        await restore(author, plan.id, deletedEtag, { folderId: hidden.id }),
        400,
        "invalid-request",
      );
      assertError(
        await restore(
          author,
          plan.id,
          deletedEtag,
          {},
          {
            Origin: "https://evil.example",
          },
        ),
        403,
        "csrf-invalid",
      );
      for (const response of [
        await restore(reader, plan.id, deletedEtag),
        await restore(stranger, plan.id, deletedEtag),
        await restore(author, active.id, active.etag),
        await restore(author, randomUUID(), deletedEtag),
      ])
        assertError(response, 404, "not-found");
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "G-REVOCATION grace: deleted reads continue, delete and restore are 503",
    async () => {
      const live = actors.get(author.token);
      actors.set(author.token, { ...live, writableUntil: Date.now() - 1 });
      try {
        const before = await snapshot();
        const detail = await get(
          `/api/v1/deleted-documents/${plan.id}`,
          author,
        );
        assert.equal(detail.status, 200, detail.body);
        assert.deepEqual(await listIds(author), [plan.id]);
        const refusedDelete = await remove(author, active.id, active.etag);
        assertError(refusedDelete, 503, "session-read-only");
        assert.equal(refusedDelete.headers["set-cookie"], undefined);
        const refusedRestore = await restore(author, plan.id, deletedEtag);
        assertError(refusedRestore, 503, "session-read-only");
        assert.equal(refusedRestore.headers["set-cookie"], undefined);
        assert.deepEqual(await snapshot(), before);
      } finally {
        actors.set(author.token, live);
      }
    },
  );

  await t.test(
    "restore keeps identity when the title was reused meanwhile",
    async () => {
      // Managed documents are addressed by UUID; a folder and title are not
      // a unique path, so a newer document with the same title coexists.
      const reuse = await createDocument(author, "Architecture plan");
      const reuseBefore = (
        await db.query("SELECT * FROM documents WHERE id=$1", [reuse.id])
      ).rows[0];
      const revisionsBefore = (
        await db.query(
          "SELECT id FROM revisions WHERE document_id=$1 ORDER BY id",
          [plan.id],
        )
      ).rows;
      const auditBefore = await lifecycleAudit();
      // Two concurrent restores with the same If-Match: exactly one wins.
      const outcomes = await Promise.all([
        restore(author, plan.id, deletedEtag),
        restore(owner, plan.id, deletedEtag),
      ]);
      const winners = outcomes.filter((response) => response.status === 200);
      assert.equal(winners.length, 1, outcomes.map((r) => r.body).join("\n"));
      const loser = outcomes.find((response) => response.status !== 200);
      assert.ok(
        [404, 412].includes(loser.status),
        `${loser.status} ${loser.body}`,
      );
      assert.ok(["not-found", "precondition-failed"].includes(loser.json.code));
      const restored = winners[0];
      validateManagedModel("Document", restored.json);
      assert.equal(restored.json.id, plan.id);
      assert.equal(restored.json.folderId, shared.id);
      assert.notEqual(restored.headers.etag, deletedEtag);
      const restoreRows = (await lifecycleAudit()).slice(auditBefore.length);
      assert.equal(restoreRows.length, 1);
      assert.equal(restoreRows[0].action, "document.restore");
      assert.equal(restoreRows[0].resource_id, plan.id);
      assert.deepEqual(
        (
          await db.query(
            "SELECT id FROM revisions WHERE document_id=$1 ORDER BY id",
            [plan.id],
          )
        ).rows,
        revisionsBefore,
      );
      assert.deepEqual(
        (await db.query("SELECT * FROM documents WHERE id=$1", [reuse.id]))
          .rows[0],
        reuseBefore,
      );
      const current = await get(`/api/v1/documents/${plan.id}`, author);
      assert.equal(current.status, 200, current.body);
      assert.equal(current.headers.etag, restored.headers.etag);
      assertError(
        await get(`/api/v1/deleted-documents/${plan.id}`, author),
        404,
        "not-found",
      );
      assert.deepEqual(await listIds(author), []);
      // A replayed restore after success is the uniform 404.
      assertError(
        await restore(author, plan.id, deletedEtag),
        404,
        "not-found",
      );
      // The restored document is deletable again under its new ETag.
      assert.equal(
        (await remove(author, plan.id, restored.headers.etag)).status,
        204,
      );
    },
  );
});
