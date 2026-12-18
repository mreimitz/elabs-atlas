import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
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
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 5).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

/** What the server logged, one JSON line per entry. */
const logged = [];

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-write-db-"));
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
    logger: (entry) => logged.push(JSON.stringify(entry)),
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
}

test("mounted write routes run CSRF, policy and transactions on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_writes_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-write-engine-"),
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
  // Real session rows: the composed identity's Origin/CSRF check reads them.
  const adminGroup = randomUUID();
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
    stranger = await employee("Stranger"),
    administrator = await employee("Administrator", [adminGroup]);
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const audit = () => ({
    actorId: owner.actor.id,
    action: "routes.fixture",
    requestId: randomUUID(),
  });
  async function folder(folderName, grants) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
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
      // Test-only stand-in for the G-IDENTITY administrator group.
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: adminGroup,
      }),
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  assert.ok(composed.dependencies.writes);
  assert.equal(typeof composed.dependencies.identity.assertUnsafe, "function");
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
    "Content-Type": "application/json",
    ...extra,
  });
  const send = (method, path, who, body, extra = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        ...headers(who, extra),
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const get = (path, who) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const count = async (table) =>
    Number(
      (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n,
    );
  const folderEtag = (f) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id: f.id,
      version: String(f.version),
    });

  const childInput = (parentId, folderName = "Child") => ({
    parentId,
    name: folderName,
    accessMode: "inherited",
    owners: [selection(owner)],
    grants: [{ principal: selection(owner), role: "folder-owner" }],
  });
  const yaml =
    '# Exact\r\ndiagram: "1"\nnodes:\n  - id: root # Ω  \nedges: []\n';
  const documentInput = (folderId) => ({
    folderId,
    title: "Route document",
    kind: "diagram",
    yaml,
    schemaVersion: "1",
    dependencySelections: [],
  });

  await t.test("CSRF and request-shape refusals change nothing", async () => {
    const before = {
      folders: await count("folders"),
      documents: await count("documents"),
      audit: await count("audit"),
    };
    for (const extra of [
      { Origin: "https://evil.example" },
      { "X-CSRF-Token": author.csrf },
      { "X-CSRF-Token": opaque() },
    ])
      assertError(
        await send(
          "POST",
          "/api/v1/folders",
          owner,
          childInput(shared.id),
          extra,
        ),
        403,
        "csrf-invalid",
      );
    const noOrigin = headers(owner);
    delete noOrigin.Origin;
    assertError(
      await call(port, "/api/v1/documents", {
        method: "POST",
        headers: { ...noOrigin, "Content-Length": 2 },
        body: "{}",
      }),
      403,
      "csrf-invalid",
    );
    const noCsrf = headers(author);
    delete noCsrf["X-CSRF-Token"];
    assertError(
      await call(port, "/api/v1/documents", {
        method: "POST",
        headers: { ...noCsrf, "Content-Length": 2 },
        body: "{}",
      }),
      403,
      "csrf-invalid",
    );
    assertError(
      await send(
        "POST",
        "/api/v1/documents",
        author,
        documentInput(shared.id),
        {
          "Content-Type": "text/plain",
        },
      ),
      400,
      "invalid-request",
    );
    assertError(
      await send("POST", "/api/v1/documents", author, '{"folderId":'),
      400,
      "invalid-request",
    );
    assertError(
      await call(port, "/api/v1/folders", {
        method: "POST",
        headers: { ...headers(owner), "Content-Length": String(262145) },
      }),
      413,
      "request-too-large",
    );
    // Schema validation is the service's: an unknown field is 400.
    assertError(
      await send("POST", "/api/v1/documents", author, {
        ...documentInput(shared.id),
        ownerId: stranger.actor.id,
      }),
      400,
      "invalid-request",
    );
    assert.deepEqual(
      {
        folders: await count("folders"),
        documents: await count("documents"),
        audit: await count("audit"),
      },
      before,
    );
  });

  await t.test(
    "folder create: owners create children; others get 404",
    async () => {
      const created = await send(
        "POST",
        "/api/v1/folders",
        owner,
        childInput(shared.id),
        { "X-Request-Id": "route-folder-create" },
      );
      assert.equal(created.status, 201, created.body);
      validateManagedModel("Folder", created.json);
      assert.equal(created.json.parentId, shared.id);
      assert.equal(created.headers.etag, undefined);
      // The audit request ID is server-generated, never the client value.
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM audit WHERE request_id=$1",
            ["route-folder-create"],
          )
        ).rows[0].n,
        0,
      );
      const auditRow = await db.query(
        "SELECT actor_id, action, request_id FROM audit WHERE resource_id=$1",
        [created.json.id],
      );
      assert.equal(auditRow.rows.length, 1);
      assert.equal(auditRow.rows[0].actor_id, owner.actor.id);
      assert.equal(auditRow.rows[0].action, "folder.create");
      assert.match(
        auditRow.rows[0].request_id,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      const visible = await get(`/api/v1/folders/${created.json.id}`, owner);
      assert.equal(visible.status, 200, visible.body);

      const before = await count("folders");
      // Root bootstrap without administrator evidence: an explicit 403 that
      // names no resource, before any directory call or write.
      for (const who of [owner, author, stranger])
        assertError(
          await send("POST", "/api/v1/folders", who, childInput(null)),
          403,
          "forbidden",
        );
      for (const who of [author, reader])
        assertError(
          await send("POST", "/api/v1/folders", who, {
            ...childInput(shared.id),
            owners: [selection(who)],
            grants: [{ principal: selection(who), role: "folder-owner" }],
          }),
          404,
          "not-found",
        );
      const hiddenParent = await send("POST", "/api/v1/folders", stranger, {
        ...childInput(hidden.id),
        owners: [selection(stranger)],
        grants: [{ principal: selection(stranger), role: "folder-owner" }],
      });
      const missingParent = await send("POST", "/api/v1/folders", stranger, {
        ...childInput(randomUUID()),
        owners: [selection(stranger)],
        grants: [{ principal: selection(stranger), role: "folder-owner" }],
      });
      assertError(hiddenParent, 404, "not-found");
      assert.deepEqual(
        { ...hiddenParent.json, requestId: 0 },
        { ...missingParent.json, requestId: 0 },
      );
      assert.equal(await count("folders"), before);
    },
  );

  await t.test(
    "root bootstrap: administrator evidence creates an audited root",
    async () => {
      const auditBefore = await count("audit");
      const root = await send(
        "POST",
        "/api/v1/folders",
        administrator,
        childInput(null, "Top level"),
      );
      assert.equal(root.status, 201, root.body);
      validateManagedModel("Folder", root.json);
      assert.equal(root.json.parentId, null);
      assert.deepEqual(root.json.ownerIds, [owner.actor.id]);
      const rows = (
        await db.query(
          "SELECT actor_id, action, request_id, details FROM audit WHERE resource_id=$1",
          [root.json.id],
        )
      ).rows;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].actor_id, administrator.actor.id);
      assert.equal(rows[0].action, "admin.folder.root.create");
      assert.deepEqual(rows[0].details, { authority: "administrator-group" });
      assert.match(rows[0].request_id, /^[0-9a-f-]{36}$/);
      assert.equal(await count("audit"), auditBefore + 1);
      // Administrator authority grants no read access to the new folder.
      assertError(
        await get(`/api/v1/folders/${root.json.id}`, administrator),
        404,
        "not-found",
      );
      assert.equal(
        (await get(`/api/v1/folders/${root.json.id}`, owner)).status,
        200,
      );
      // An ineligible selected owner is 404 and writes nothing.
      const folders = await count("folders");
      evidence.set(stranger.actor.objectId, {
        ...evidence.get(stranger.actor.objectId),
        eligible: false,
      });
      try {
        assertError(
          await send("POST", "/api/v1/folders", administrator, {
            ...childInput(null, "Refused"),
            owners: [selection(stranger)],
            grants: [{ principal: selection(stranger), role: "folder-owner" }],
          }),
          404,
          "not-found",
        );
      } finally {
        evidence.set(stranger.actor.objectId, {
          ...evidence.get(stranger.actor.objectId),
          eligible: true,
        });
      }
      assert.equal(await count("folders"), folders);
    },
  );

  await t.test(
    "folder grants: list with ETag, replace under If-Match",
    async () => {
      const path = `/api/v1/folders/${shared.id}/grants`;
      const listed = await get(path, owner);
      assert.equal(listed.status, 200, listed.body);
      validateManagedModel("GrantPage", listed.json);
      assert.equal(listed.json.nextCursor, null);
      assert.deepEqual(listed.json.items.map((g) => g.role).sort(), [
        "contributor",
        "folder-owner",
        "reader",
      ]);
      assert.equal(listed.headers.etag, folderEtag(shared));
      for (const who of [author, reader])
        assertError(await get(path, who), 404, "not-found");
      const hiddenList = await get(
        `/api/v1/folders/${hidden.id}/grants`,
        stranger,
      );
      const missingList = await get(
        `/api/v1/folders/${randomUUID()}/grants`,
        stranger,
      );
      assertError(hiddenList, 404, "not-found");
      assertError(missingList, 404, "not-found");

      const replacement = {
        accessMode: "restricted",
        owners: [selection(owner)],
        grants: [
          { principal: selection(owner), role: "folder-owner" },
          { principal: selection(author), role: "contributor" },
          { principal: selection(reader), role: "reader" },
          { principal: selection(stranger), role: "reader" },
        ],
      };
      assertError(
        await send("PUT", path, owner, replacement),
        428,
        "precondition-required",
      );
      assertError(
        await send("PUT", path, owner, replacement, {
          "If-Match": `W/${listed.headers.etag}`,
        }),
        400,
        "invalid-request",
      );
      assertError(
        await send("PUT", path, owner, replacement, { "If-Match": "*" }),
        400,
        "invalid-request",
      );
      for (const who of [author, reader])
        assertError(
          await send("PUT", path, who, replacement, {
            "If-Match": listed.headers.etag,
          }),
          404,
          "not-found",
        );
      const replaced = await send("PUT", path, owner, replacement, {
        "If-Match": listed.headers.etag,
      });
      assert.equal(replaced.status, 200, replaced.body);
      validateManagedModel("Folder", replaced.json);
      const version = (
        await db.query("SELECT version FROM folders WHERE id=$1", [shared.id])
      ).rows[0].version;
      assert.equal(
        replaced.headers.etag,
        aggregateEtag({
          tenantId,
          kind: "folder",
          id: shared.id,
          version: String(version),
        }),
      );
      assert.notEqual(replaced.headers.etag, listed.headers.etag);
      // A replay with the old ETag is stale; nothing is applied twice.
      assertError(
        await send("PUT", path, owner, replacement, {
          "If-Match": listed.headers.etag,
        }),
        412,
        "precondition-failed",
      );
      const after = await get(path, owner);
      assert.equal(after.headers.etag, replaced.headers.etag);
      assert.equal(after.json.items.length, 4);
      // The stranger can now read the folder.
      assert.equal(
        (await get(`/api/v1/folders/${shared.id}`, stranger)).status,
        200,
      );
    },
  );

  await t.test(
    "documents: contributors create and save; readers cannot",
    async () => {
      const before = await count("documents");
      for (const who of [reader, stranger])
        assertError(
          await send(
            "POST",
            "/api/v1/documents",
            who,
            documentInput(shared.id),
          ),
          404,
          "not-found",
        );
      const hiddenFolder = await send(
        "POST",
        "/api/v1/documents",
        author,
        documentInput(hidden.id),
      );
      const missingFolder = await send(
        "POST",
        "/api/v1/documents",
        author,
        documentInput(randomUUID()),
      );
      assertError(hiddenFolder, 404, "not-found");
      assert.deepEqual(
        { ...hiddenFolder.json, requestId: 0 },
        { ...missingFolder.json, requestId: 0 },
      );
      assert.equal(await count("documents"), before);

      const created = await send(
        "POST",
        "/api/v1/documents",
        author,
        documentInput(shared.id),
      );
      assert.equal(created.status, 201, created.body);
      validateManagedModel("Document", created.json);
      assert.equal(created.headers.etag, undefined);
      const documentId = created.json.id;
      const read = await get(`/api/v1/documents/${documentId}`, author);
      assert.equal(read.status, 200, read.body);
      const etag = read.headers.etag;
      const revisionsPath = `/api/v1/documents/${documentId}/revisions`;
      const saveBody = {
        expectedRevisionId: read.json.headRevisionId,
        yaml: `${yaml}# second\n`,
        schemaVersion: "1",
        summary: "Second",
      };
      assertError(
        await send("POST", revisionsPath, author, saveBody),
        428,
        "precondition-required",
      );
      for (const who of [reader])
        assertError(
          await send("POST", revisionsPath, who, saveBody, {
            "If-Match": etag,
          }),
          404,
          "not-found",
        );
      assertError(
        await send(
          "POST",
          `/api/v1/documents/${randomUUID()}/revisions`,
          author,
          saveBody,
          {
            "If-Match": etag,
          },
        ),
        404,
        "not-found",
      );
      const saved = await send("POST", revisionsPath, author, saveBody, {
        "If-Match": etag,
      });
      assert.equal(saved.status, 201, saved.body);
      validateManagedModel("Revision", saved.json);
      assert.equal(saved.json.yaml, saveBody.yaml);
      const head = await get(`/api/v1/documents/${documentId}`, author);
      assert.equal(head.json.headRevisionId, saved.json.id);
      assert.equal(saved.headers.etag, head.headers.etag);
      assert.notEqual(saved.headers.etag, etag);
      // A replay of the same save is stale and appends nothing.
      const revisions = await count("revisions");
      assertError(
        await send("POST", revisionsPath, author, saveBody, {
          "If-Match": etag,
        }),
        412,
        "precondition-failed",
      );
      // DG-534: a new key on this already-saved body is not a replay: the
      // ordinary conflict (its expected revision is no longer the head).
      assertError(
        await send("POST", revisionsPath, author, saveBody, {
          "If-Match": saved.headers.etag,
          "Idempotency-Key": randomUUID(),
        }),
        409,
        "conflict",
      );
      assert.equal(await count("revisions"), revisions);
      // Exact bytes are preserved in history.
      const exact = await get(`${revisionsPath}/${saved.json.id}`, author);
      assert.equal(exact.json.yaml, saveBody.yaml);
      // G-CAPACITY: YAML over 2,000,000 UTF-8 bytes is 413 on create and
      // save, whether it is long in characters or only in bytes.
      const documentsBefore = await count("documents");
      const revisionsBefore = await count("revisions");
      for (const big of ["x".repeat(2000001), "\u00e9".repeat(1000001)]) {
        assertError(
          await send("POST", "/api/v1/documents", author, {
            ...documentInput(shared.id),
            yaml: big,
          }),
          413,
          "request-too-large",
        );
        assertError(
          await send(
            "POST",
            revisionsPath,
            author,
            { ...saveBody, expectedRevisionId: saved.json.id, yaml: big },
            { "If-Match": saved.headers.etag },
          ),
          413,
          "request-too-large",
        );
      }
      assert.equal(await count("documents"), documentsBefore);
      assert.equal(await count("revisions"), revisionsBefore);
      // DG-534 (a save whose answer was lost): the repeat with the same key
      // and body replays the first revision as 201, though its If-Match is
      // now stale, and appends nothing; the key with another body is 409.
      const key = randomUUID(),
        keyedBody = {
          ...saveBody,
          expectedRevisionId: saved.json.id,
          yaml: `${yaml}# keyed\n`,
          summary: "Keyed",
        };
      const keyedSave = await send("POST", revisionsPath, author, keyedBody, {
        "If-Match": saved.headers.etag,
        "Idempotency-Key": key,
      });
      assert.equal(keyedSave.status, 201, keyedSave.body);
      assert.equal(await count("revisions"), revisionsBefore + 1);
      const replay = await send("POST", revisionsPath, author, keyedBody, {
        "If-Match": saved.headers.etag,
        "Idempotency-Key": key,
      });
      assert.equal(replay.status, 201, replay.body);
      validateManagedModel("Revision", replay.json);
      assert.equal(replay.json.id, keyedSave.json.id);
      assert.equal(replay.headers.etag, keyedSave.headers.etag);
      assertError(
        await send(
          "POST",
          revisionsPath,
          author,
          { ...keyedBody, summary: "Other" },
          { "If-Match": keyedSave.headers.etag, "Idempotency-Key": key },
        ),
        409,
        "idempotency-conflict",
      );
      assert.equal(await count("revisions"), revisionsBefore + 1);
    },
  );

  await t.test(
    "document rename: writers rename under If-Match with an audit row; others get 404; refusals write nothing",
    async () => {
      const created = await send(
        "POST",
        "/api/v1/documents",
        author,
        documentInput(shared.id),
      );
      assert.equal(created.status, 201, created.body);
      const documentId = created.json.id;
      const path = `/api/v1/documents/${documentId}`;
      const read = await get(path, author);
      const etag = read.headers.etag;
      const snapshot = async () => ({
        documents: await count("documents"),
        revisions: await count("revisions"),
        audit: await count("audit"),
      });
      const before = await snapshot();
      assertError(
        await send("PATCH", path, author, { title: "X" }),
        428,
        "precondition-required",
      );
      for (const who of [reader, stranger])
        assertError(
          await send("PATCH", path, who, { title: "X" }, { "If-Match": etag }),
          404,
          "not-found",
        );
      assertError(
        await send(
          "PATCH",
          `/api/v1/documents/${randomUUID()}`,
          author,
          { title: "X" },
          { "If-Match": etag },
        ),
        404,
        "not-found",
      );
      for (const bad of [{ title: "" }, { title: "a".repeat(513) }, { x: 1 }])
        assertError(
          await send("PATCH", path, author, bad, { "If-Match": etag }),
          400,
          "invalid-request",
        );
      assert.deepEqual(await snapshot(), before);

      const done = await send(
        "PATCH",
        path,
        author,
        { title: "Renamed" },
        { "If-Match": etag },
      );
      assert.equal(done.status, 200, done.body);
      validateManagedModel("Document", done.json);
      assert.equal(done.json.title, "Renamed");
      assert.equal(done.json.headRevisionId, read.json.headRevisionId);
      assert.notEqual(done.headers.etag, etag);
      const after = await get(path, author);
      assert.equal(after.json.title, "Renamed");
      assert.equal(after.headers.etag, done.headers.etag);
      // The diagram's YAML and history are untouched: no revision was written.
      assert.deepEqual(await snapshot(), {
        ...before,
        audit: before.audit + 1,
      });
      assert.deepEqual(
        (
          await db.query(
            "SELECT action,details FROM audit WHERE resource_id=$1 AND action='document.rename'",
            [documentId],
          )
        ).rows,
        [
          {
            action: "document.rename",
            details: { title: "Renamed", was: "Route document" },
          },
        ],
      );
      // The old ETag is now stale.
      assertError(
        await send(
          "PATCH",
          path,
          author,
          { title: "Again" },
          { "If-Match": etag },
        ),
        412,
        "precondition-failed",
      );
      // A reader of the folder still cannot rename it.
      assertError(
        await send(
          "PATCH",
          path,
          reader,
          { title: "Mine" },
          { "If-Match": done.headers.etag },
        ),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "DG-534 D, E, F: a whiteboard save names the revision an object comes back from; its retry is stored once, and a refusal names the object",
    async () => {
      const text = (...ids) =>
        `title: Route board\nwhiteboard: 1\nobjects:\n${ids
          .map(
            (id, i) =>
              `  - { id: ${id}, type: sticky, box: { x: ${i * 200}, y: 0, w: 99, h: 99 } }\n`,
          )
          .join("")}`;
      const made = await send("POST", "/api/v1/documents", author, {
        ...documentInput(shared.id),
        title: "Route board",
        kind: "whiteboard",
        yaml: text("n1", "n2"),
      });
      assert.equal(made.status, 201, made.body);
      const path = `/api/v1/documents/${made.json.id}`;
      const first = made.json.headRevisionId;
      const write = async (yamlText, extra = {}, key = randomUUID()) => {
        const { json, headers: h } = await get(path, author);
        const body = {
          expectedRevisionId: json.headRevisionId,
          yaml: yamlText,
          schemaVersion: "1",
          summary: "",
          ...extra,
        };
        const again = () =>
          send("POST", `${path}/revisions`, author, body, {
            "If-Match": h.etag,
            "Idempotency-Key": key,
          });
        return { answer: await again(), again };
      };
      const removed = (await write(text("n1"))).answer;
      assert.equal(removed.status, 201, removed.body);
      validateManagedModel("Revision", removed.json);
      assert.deepEqual(removed.json.highestRetiredIds, ["n2"]);
      const before = await count("revisions");
      const refusal = (await write(text("n1", "n2"))).answer;
      assert.equal(refusal.status, 422, refusal.body);
      assert.deepEqual(Object.keys(refusal.json), [
        "error",
        "code",
        "requestId",
        "problems",
      ]);
      assert.equal(refusal.json.code, "validation-failed");
      assert.match(
        refusal.json.error,
        /^Content failed validation: objects\[1\]\.id: The ID "n2" belonged to something deleted earlier/,
      );
      assert.equal(refusal.json.problems[0].code, "reused-id");
      const invalid = [];
      for (const named of [
        [randomUUID()],
        [first, first],
        Array.from({ length: 9 }, () => randomUUID()),
        "n2",
        null,
      ]) {
        const { answer } = await write(text("n1", "n2"), {
          returnedFromRevisionIds: named,
        });
        assertError(answer, 400, "invalid-request");
        invalid.push({ ...answer.json, requestId: 0 });
      }
      for (const answer of invalid) assert.deepEqual(answer, invalid[0]);
      assert.equal(await count("revisions"), before);
      const { answer, again } = await write(text("n1", "n2"), {
        returnedFromRevisionIds: [first],
      });
      assert.equal(answer.status, 201, answer.body);
      assert.deepEqual(answer.json.highestRetiredIds, []);
      const replay = await again();
      assert.equal(replay.status, 201, replay.body);
      assert.deepEqual(replay.json, answer.json);
      assert.equal(replay.headers.etag, answer.headers.etag);
      assert.equal(await count("revisions"), before + 1);
    },
  );

  await t.test(
    "DG-534 E10, E11, E12, E17: a whiteboard save by a person who lost edit, a reader or an outsider is answered not-found and writes nothing, and no board text reaches an answer or the log",
    async (t) => {
      const printed = [];
      for (const level of ["log", "info", "warn", "error"])
        t.mock.method(console, level, (...args) =>
          printed.push(args.map(String).join(" ")),
        );
      const from = logged.length;
      const place = await folder("Boards", [
        [owner, "folder-owner"],
        [author, "contributor"],
        [reader, "reader"],
      ]);
      const board = (text) =>
        `title: Zephyr plan\nwhiteboard: 1\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 99, h: 99 }, text: ${text} }\n`;
      const secrets = ["Zephyr", "Quokka", "Marmot"];
      const made = await send("POST", "/api/v1/documents", author, {
        ...documentInput(place.id),
        title: "Zephyr plan",
        kind: "whiteboard",
        yaml: board("Quokka budget"),
      });
      assert.equal(made.status, 201, made.body);
      const path = `/api/v1/documents/${made.json.id}`;
      const { etag } = (await get(path, author)).headers;
      const before = [await count("revisions"), await count("documents")];
      // The forced save knows the current revision and etag: only access can refuse it.
      const force = async (who) => {
        const answer = await send(
          "POST",
          `${path}/revisions`,
          who,
          {
            expectedRevisionId: made.json.headRevisionId,
            yaml: board("Marmot budget"),
            schemaVersion: "1",
            summary: "",
          },
          { "If-Match": etag, "Idempotency-Key": randomUUID() },
        );
        assertError(answer, 404, "not-found");
        for (const secret of secrets)
          assert.equal(answer.body.includes(secret), false, answer.body);
      };
      // E12: the outsider's read and save.
      const read = await get(path, stranger);
      assertError(read, 404, "not-found");
      for (const secret of secrets)
        assert.equal(read.body.includes(secret), false, read.body);
      await force(stranger);
      // E11: the reader's save.
      await force(reader);
      // E10: the author's right goes down to reading before the save arrives.
      await db.query(
        "UPDATE folder_grants SET role='reader' WHERE folder_id=$1 AND object_id=$2",
        [place.id, author.actor.objectId],
      );
      await force(author);
      assert.deepEqual(
        [await count("revisions"), await count("documents")],
        before,
      );
      const head = await get(path, owner);
      assert.equal(head.json.headRevisionId, made.json.headRevisionId);
      // E17: the requests were logged, and nothing of the board with them.
      const lines = [...logged.slice(from), ...printed];
      for (const status of [201, 404])
        assert.ok(
          lines.some((line) => line.includes(`"status":${status}`)),
          `no line for a ${status}`,
        );
      for (const secret of secrets)
        assert.deepEqual(
          lines.filter((line) => line.includes(secret)),
          [],
        );
    },
  );

  // DG-504 milestone 2: the optional Idempotency-Key of the creates.
  await t.test(
    "DG-504: a keyed folder, document, comment thread and reply create answers a repeat with the first item, read as the caller now",
    async () => {
      const snapshot = async () => ({
        folders: await count("folders"),
        documents: await count("documents"),
        revisions: await count("revisions"),
        threads: await count("comment_threads"),
        entries: await count("comment_entries"),
        audit: await count("audit"),
        outbox: await count("event_outbox"),
      });
      const keyed = (key) => ({ "Idempotency-Key": key });
      const withoutBody = ({ "Content-Type": _, ...rest }) => rest;
      // Each create, sent twice with one key, then with another request.
      // `model`: the projection checked (none for the comment answers);
      // `idOf`: the created item's id in the answer.
      async function repeated(
        who,
        path,
        body,
        otherBody,
        model,
        idOf = (json) => json.id,
      ) {
        const key = randomUUID();
        const first = await send("POST", path, who, body, keyed(key));
        assert.equal(first.status, 201, first.body);
        if (model) validateManagedModel(model, first.json);
        const before = await snapshot();
        const again = await send("POST", path, who, body, keyed(key));
        assert.equal(again.status, 201, again.body);
        if (model) validateManagedModel(model, again.json);
        assert.equal(idOf(again.json), idOf(first.json));
        assert.ok(idOf(first.json));
        assertError(
          await send("POST", path, who, otherBody, keyed(key)),
          409,
          "idempotency-conflict",
        );
        // Nothing was created, audited or announced twice.
        assert.deepEqual(await snapshot(), before);
        // The stored answer holds the created ids only.
        const [stored] = (
          await db.query(
            "SELECT result FROM idempotency_results WHERE key=$1",
            [key],
          )
        ).rows;
        assert.ok(
          Object.keys(stored.result).every(
            (name) => name === "version" || name.endsWith("Id"),
          ),
          JSON.stringify(stored.result),
        );
        return { key, first };
      }
      const folderCreate = await repeated(
        owner,
        "/api/v1/folders",
        childInput(shared.id, "Keyed child"),
        childInput(shared.id, "Another child"),
        "Folder",
      );
      const documentCreate = await repeated(
        author,
        "/api/v1/documents",
        { ...documentInput(shared.id), title: "Keyed document" },
        { ...documentInput(shared.id), title: "Another document" },
        "Document",
      );
      const documentId = documentCreate.first.json.id;
      const threadBody = (body) => ({
        anchor: { kind: "element", elementId: "root" },
        anchorLabel: "Node root",
        mode: "comment",
        body,
      });
      const threadCreate = await repeated(
        author,
        `/api/v1/documents/${documentId}/comments`,
        threadBody("Keyed thread."),
        threadBody("Another thread."),
        null,
        (json) => json.thread.id,
      );
      const threadId = threadCreate.first.json.thread.id;
      const replyCreate = await repeated(
        author,
        `/api/v1/comments/${threadId}/entries`,
        { body: "Keyed reply." },
        { body: "Another reply." },
        null,
      );
      // A malformed key is 400 before any write.
      const before = await snapshot();
      assertError(
        await send(
          "POST",
          "/api/v1/documents",
          author,
          documentInput(shared.id),
          keyed("not-a-key"),
        ),
        400,
        "invalid-request",
      );
      assert.deepEqual(await snapshot(), before);

      // Since deleted: a repeat answers what a fresh read would, 404.
      const folderPath = `/api/v1/folders/${folderCreate.first.json.id}`;
      const folderRead = await get(folderPath, owner);
      assert.equal(folderRead.status, 200, folderRead.body);
      const folderGone = await call(port, folderPath, {
        method: "DELETE",
        headers: withoutBody(
          headers(owner, { "If-Match": folderRead.headers.etag }),
        ),
      });
      assert.ok([200, 204].includes(folderGone.status), folderGone.body);
      assertError(await get(folderPath, owner), 404, "not-found");
      assertError(
        await send(
          "POST",
          "/api/v1/folders",
          owner,
          childInput(shared.id, "Keyed child"),
          keyed(folderCreate.key),
        ),
        404,
        "not-found",
      );
      const documentPath = `/api/v1/documents/${documentId}`;
      const documentRead = await get(documentPath, author);
      assert.equal(documentRead.status, 200, documentRead.body);
      const documentGone = await call(port, documentPath, {
        method: "DELETE",
        headers: withoutBody(
          headers(author, { "If-Match": documentRead.headers.etag }),
        ),
      });
      assert.ok([200, 204].includes(documentGone.status), documentGone.body);
      assertError(await get(documentPath, author), 404, "not-found");
      const afterDeletes = await snapshot();
      for (const [path, body, key] of [
        [
          "/api/v1/documents",
          { ...documentInput(shared.id), title: "Keyed document" },
          documentCreate.key,
        ],
        [
          `/api/v1/documents/${documentId}/comments`,
          threadBody("Keyed thread."),
          threadCreate.key,
        ],
        [
          `/api/v1/comments/${threadId}/entries`,
          { body: "Keyed reply." },
          replyCreate.key,
        ],
      ])
        assertError(
          await send("POST", path, author, body, keyed(key)),
          404,
          "not-found",
        );
      assert.deepEqual(await snapshot(), afterDeletes);
    },
  );

  await t.test(
    "G-REVOCATION grace: reads continue, a document create is 503 session-read-only and writes nothing",
    async () => {
      // The author's identity now carries outage-grace evidence: the last
      // successful check is past the re-check window but inside the grace.
      const live = actors.get(author.token);
      actors.set(author.token, { ...live, writableUntil: Date.now() - 1 });
      const snapshot = async () => ({
        documents: await count("documents"),
        revisions: await count("revisions"),
        audit: await count("audit"),
        outbox: await count("event_outbox"),
        epoch: (await db.query("SELECT epoch FROM policy_state")).rows[0].epoch,
      });
      try {
        const before = await snapshot();
        const read = await get(`/api/v1/folders/${shared.id}`, author);
        assert.equal(read.status, 200, read.body);
        const refused = await send(
          "POST",
          "/api/v1/documents",
          author,
          documentInput(shared.id),
        );
        assertError(refused, 503, "session-read-only");
        assert.equal(refused.headers["set-cookie"], undefined);
        assert.deepEqual(await snapshot(), before);
      } finally {
        actors.set(author.token, live);
      }
      // A fresh successful check restores writes.
      const created = await send(
        "POST",
        "/api/v1/documents",
        author,
        documentInput(shared.id),
      );
      assert.equal(created.status, 201, created.body);
    },
  );

  await t.test("a revoked session is refused before any write", async () => {
    await db.query(
      "UPDATE sessions SET revoked_at=now(), version=version+1 WHERE id=$1",
      [reader.actor.sessionId],
    );
    const refused = await send(
      "POST",
      "/api/v1/documents",
      reader,
      documentInput(shared.id),
    );
    assertError(refused, 401, "authentication-required");
    assert.ok(refused.headers["set-cookie"]);
  });

  await t.test(
    "DG-582: under a stream of saves, a removed folder grant and a revoked session are refused on the very next request",
    async () => {
      // Milestone 4: the fair queue in front of the policy row must not let
      // a request answer from before a sharing change or a sign-out that
      // committed before it was sent. The raw answers are read: status and
      // body, never a helper's interpretation.
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const guest = await employee("Guest"),
        leaver = await employee("Leaver");
      const room = await folder("Room", [
        [owner, "folder-owner"],
        [guest, "contributor"],
        [leaver, "contributor"],
      ]);
      // The guest keeps a right in another folder, which must stay listed.
      // Nothing here answers from a remembered decision: the Shared listing
      // reads its candidates from the grants (`listGrantedCandidates`) and
      // decides each with facts loaded in the request's own transaction;
      // the access tree cached by policy epoch holds folder structure only.
      const lobby = await folder("Lobby", [
        [owner, "folder-owner"],
        [guest, "reader"],
      ]);
      const own = await send("POST", "/api/v1/documents", guest, {
        ...documentInput(room.id),
        title: "Guest document",
      });
      assert.equal(own.status, 201, own.body);
      const documentPath = `/api/v1/documents/${own.json.id}`;
      // The stream: the author saves into Shared about 30 times a second.
      let stop = false;
      const saves = [];
      const load = (async () => {
        for (let i = 0; !stop; i++) {
          saves.push(
            send("POST", "/api/v1/documents", author, {
              ...documentInput(shared.id),
              title: `Load ${i}`,
            }),
          );
          await wait(33);
        }
      })();
      try {
        // About 20 saves before the change, so it lands in a running stream.
        await wait(600);
        const before = await get(documentPath, guest);
        assert.equal(before.status, 200, before.body);
        assert.equal(before.json.id, own.json.id);
        // The folder and the Shared listing show the room before the change.
        const roomPath = `/api/v1/folders/${room.id}`;
        const roomBefore = await get(roomPath, guest);
        assert.equal(roomBefore.status, 200, roomBefore.body);
        const sharedBefore = await get("/api/v1/shared", guest);
        assert.equal(sharedBefore.status, 200, sharedBefore.body);
        assert.deepEqual(
          sharedBefore.json.items
            .map((f) => f.id)
            .filter((id) => id === room.id || id === lobby.id)
            .sort(),
          [room.id, lobby.id].sort(),
        );
        const grantsPath = `/api/v1/folders/${room.id}/grants`;
        const listed = await get(grantsPath, owner);
        assert.equal(listed.status, 200, listed.body);
        const changed = await send(
          "PUT",
          grantsPath,
          owner,
          {
            accessMode: "restricted",
            owners: [selection(owner)],
            grants: [
              { principal: selection(owner), role: "folder-owner" },
              { principal: selection(leaver), role: "contributor" },
            ],
          },
          { "If-Match": listed.headers.etag },
        );
        assert.equal(changed.status, 200, changed.body);
        // The very next requests of the guest: the folder, the listing, the
        // document and a write.
        const roomAfter = await get(roomPath, guest);
        assert.equal(roomAfter.status, 404, roomAfter.body);
        assert.equal(roomAfter.json.code, "not-found");
        const sharedAfter = await get("/api/v1/shared", guest);
        assert.equal(sharedAfter.status, 200, sharedAfter.body);
        assert.deepEqual(
          sharedAfter.json.items
            .map((f) => f.id)
            .filter((id) => id === room.id || id === lobby.id),
          [lobby.id],
        );
        const read = await get(documentPath, guest);
        assert.equal(read.status, 404, read.body);
        assert.equal(read.json.code, "not-found");
        const write = await send(
          "POST",
          "/api/v1/documents",
          guest,
          documentInput(room.id),
        );
        assert.equal(write.status, 404, write.body);
        assert.equal(write.json.code, "not-found");
        // A sign-out through the store's own revocation while saves go on.
        const allowed = await send("POST", "/api/v1/documents", leaver, {
          ...documentInput(room.id),
          title: "Leaver document",
        });
        assert.equal(allowed.status, 201, allowed.body);
        await store.transaction((tx) =>
          tx.sessions.revoke({ id: leaver.actor.sessionId }),
        );
        const refused = await send(
          "POST",
          "/api/v1/documents",
          leaver,
          documentInput(room.id),
        );
        assert.equal(refused.status, 401, refused.body);
        assert.equal(refused.json.code, "authentication-required");
      } finally {
        stop = true;
        await load;
      }
      const statuses = (await Promise.all(saves)).map((r) => r.status);
      assert.ok(statuses.length >= 20, `${statuses.length} saves`);
      assert.deepEqual(
        statuses.filter((status) => status !== 201),
        [],
      );
    },
  );
});
