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
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

/**
 * Serves the real managed server (createManagedServer with the mounted route
 * table from routes/index.mjs) over the composed dependencies.
 */
async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-history-db-"));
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
}

const sameError = (a, b) =>
  assert.deepEqual({ ...a.json, requestId: 0 }, { ...b.json, requestId: 0 });

test("history routes compare, snapshot and restore on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_history_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-history-engine-"),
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
  // Real session rows: the composed identity's Origin/CSRF check reads them.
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
    return { actor, token, csrf };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const audit = (who = owner) => ({
    actorId: who.actor.id,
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

  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  // Capture the exact service instances the composition builds and hands to
  // historyAdapter (the suite seeds copies and hidden documents through them).
  const built = {};
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      createContentServices: (config) =>
        (built.contentServices = createContentServices({
          ...config,
          ...compatibility,
        })),
      createHistoryServices: (config) =>
        (built.historyServices = createHistoryServices(config)),
      createReadServices: (config) =>
        (built.readServices = createManagedReadServices(config)),
    },
  });
  t.after(() => composed.close());
  assert.ok(
    composed.dependencies.reads &&
      composed.dependencies.writes &&
      composed.dependencies.history,
  );
  // The history services share the composition's single content instance.
  assert.ok(built.historyServices && built.contentServices);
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
  const state = async () => ({
    documents: await count("documents"),
    revisions: await count("revisions"),
    audit: await count("audit"),
    heads: (
      await db.query(
        "SELECT id, head_revision_id, version, publication_id FROM documents ORDER BY id",
      )
    ).rows,
  });

  const yamlAt = (n) =>
    `# Exact v${n}\r\ndiagram: "1"\nnodes:\n  - id: root # Ω  \n${
      n > 1 ? `  - id: n${n}\n` : ""
    }edges: []\n`;
  const head = async (documentId, who = author) => {
    const read = await get(`/api/v1/documents/${documentId}`, who);
    assert.equal(read.status, 200, read.body);
    return {
      etag: read.headers.etag,
      headRevisionId: read.json.headRevisionId,
    };
  };
  async function save(documentId, yaml, who = author) {
    const current = await head(documentId, who);
    const saved = await send(
      "POST",
      `/api/v1/documents/${documentId}/revisions`,
      who,
      {
        expectedRevisionId: current.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Saved",
      },
      { "If-Match": current.etag },
    );
    assert.equal(saved.status, 201, saved.body);
    return saved.json;
  }
  const comparePath = (documentId, base, target) =>
    `/api/v1/documents/${documentId}/compare?baseRevisionId=${base}&targetRevisionId=${target}`;
  const snapshotPath = (documentId, revisionId) =>
    `/api/v1/documents/${documentId}/revisions/${revisionId}/snapshot`;
  const restorePath = (documentId) => `/api/v1/documents/${documentId}/restore`;

  // Shared document with revisions 1-3 through the mounted HTTP routes.
  const created = await send("POST", "/api/v1/documents", author, {
    folderId: shared.id,
    title: "History document",
    kind: "diagram",
    yaml: yamlAt(1),
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(created.status, 201, created.body);
  const documentId = created.json.id;
  const v1 = created.json.headRevisionId;
  const v2 = (await save(documentId, yamlAt(2))).id;
  const v3 = (await save(documentId, yamlAt(3))).id;
  // A second document whose revisions must never pair with the first.
  const other = await send("POST", "/api/v1/documents", author, {
    folderId: shared.id,
    title: "Other document",
    kind: "diagram",
    yaml: yamlAt(1),
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(other.status, 201, other.body);

  await t.test("compare returns the exact diff to authors only", async () => {
    const compared = await get(comparePath(documentId, v1, v3), author);
    assert.equal(compared.status, 200, compared.body);
    assert.equal(compared.headers["cache-control"], "no-store");
    assert.equal(compared.headers.etag, undefined);
    validateManagedModel("Compare", compared.json);
    assert.equal(compared.json.baseRevisionId, v1);
    assert.equal(compared.json.targetRevisionId, v3);
    assert.equal(compared.json.semanticStatus, "available");
    assert.match(compared.json.exactYamlDiff, /-# Exact v1\r/);
    assert.match(compared.json.exactYamlDiff, /\+# Exact v3\r/);
    assert.ok(
      compared.json.changes.some(
        (c) => c.kind === "node" && c.change === "added",
      ),
      compared.body,
    );
    const identical = await get(comparePath(documentId, v2, v2), owner);
    assert.equal(identical.status, 200, identical.body);
    assert.equal(identical.json.exactYamlDiff, "");
    assert.deepEqual(identical.json.changes, []);

    // A folder reader sees publications only; strangers see nothing. Every
    // refusal is the same 404 as a missing document or revision.
    const missing = await get(comparePath(randomUUID(), v1, v3), author);
    assertError(missing, 404, "not-found");
    for (const who of [reader, stranger]) {
      const refused = await get(comparePath(documentId, v1, v3), who);
      assertError(refused, 404, "not-found");
      sameError(refused, missing);
    }
    for (const path of [
      comparePath(documentId, randomUUID(), v3),
      comparePath(documentId, v1, randomUUID()),
      comparePath(documentId, other.json.headRevisionId, v3),
      comparePath(other.json.id, v1, other.json.headRevisionId),
    ]) {
      const refused = await get(path, author);
      assertError(refused, 404, "not-found");
      sameError(refused, missing);
    }
    assertError(
      await get(
        `/api/v1/documents/${documentId}/compare?baseRevisionId=${v1}`,
        author,
      ),
      400,
      "invalid-request",
    );
  });

  await t.test("snapshot resolves one revision for authors only", async () => {
    const snap = await get(snapshotPath(documentId, v2), author);
    assert.equal(snap.status, 200, snap.body);
    // DG-338: a conditional read. The 200 carries the strong tag of this
    // reader's body (snapshot tokens numbered by first appearance); asking
    // again with it is 304 with no body.
    const order = new Map();
    const numbered = snap.body.replace(
      /"snapshot:[A-Za-z0-9_-]+"/g,
      (token) => {
        if (!order.has(token)) order.set(token, order.size);
        return `"snapshot:#${order.get(token)}"`;
      },
    );
    assert.equal(snap.headers.etag, `"${sha(numbered)}"`);
    const unchanged = await call(port, snapshotPath(documentId, v2), {
      headers: {
        Cookie: `__Host-atlas_session=${author.token}`,
        "If-None-Match": snap.headers.etag,
      },
    });
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.body, "");
    assert.equal(unchanged.headers.etag, snap.headers.etag);
    validateManagedModel("RenderSnapshot", snap.json);
    assert.equal(snap.json.root.revisionId, v2);
    assert.equal(snap.json.root.yaml, yamlAt(2));
    const missing = await get(snapshotPath(documentId, randomUUID()), author);
    assertError(missing, 404, "not-found");
    for (const [who, path] of [
      [reader, snapshotPath(documentId, v2)],
      [stranger, snapshotPath(documentId, v2)],
      [author, snapshotPath(documentId, other.json.headRevisionId)],
      [author, snapshotPath(randomUUID(), v2)],
    ]) {
      const refused = await get(path, who);
      assertError(refused, 404, "not-found");
      sameError(refused, missing);
      // DG-338: whatever tag a reader without access sends, today's refusal, never 304.
      const tagged = await call(port, path, {
        headers: {
          Cookie: `__Host-atlas_session=${who.token}`,
          "If-None-Match": snap.headers.etag,
        },
      });
      assertError(tagged, 404, "not-found");
      sameError(tagged, missing);
    }
  });

  let restored;
  // Set by the publication case: a private copy and its lineage source.
  let lineage;
  await t.test("refused restores change nothing", async () => {
    const current = await head(documentId);
    const body = {
      revisionId: v1,
      expectedRevisionId: current.headRevisionId,
      summary: "Restore v1",
    };
    const before = await state();
    for (const extra of [
      { Origin: "https://evil.example" },
      { "X-CSRF-Token": stranger.csrf },
      { "X-CSRF-Token": opaque() },
    ])
      assertError(
        await send("POST", restorePath(documentId), author, body, {
          "If-Match": current.etag,
          ...extra,
        }),
        403,
        "csrf-invalid",
      );
    assertError(
      await send("POST", restorePath(documentId), author, body),
      428,
      "precondition-required",
    );
    assertError(
      await send("POST", restorePath(documentId), author, body, {
        "If-Match": `W/${current.etag}`,
      }),
      400,
      "invalid-request",
    );
    assertError(
      await send(
        "POST",
        restorePath(documentId),
        author,
        { ...body, extra: true },
        { "If-Match": current.etag },
      ),
      400,
      "invalid-request",
    );
    // Stale head through expectedRevisionId under a current If-Match.
    assertError(
      await send(
        "POST",
        restorePath(documentId),
        author,
        { ...body, expectedRevisionId: v2 },
        { "If-Match": current.etag },
      ),
      409,
      "conflict",
    );
    const missing = await send(
      "POST",
      restorePath(randomUUID()),
      author,
      body,
      { "If-Match": current.etag },
    );
    assertError(missing, 404, "not-found");
    for (const [who, path, input] of [
      [reader, restorePath(documentId), body],
      [stranger, restorePath(documentId), body],
      [author, restorePath(documentId), { ...body, revisionId: randomUUID() }],
      [
        author,
        restorePath(documentId),
        { ...body, revisionId: other.json.headRevisionId },
      ],
    ]) {
      const refused = await send("POST", path, who, input, {
        "If-Match": current.etag,
      });
      assertError(refused, 404, "not-found");
      sameError(refused, missing);
    }
    // G-REVOCATION grace: the author's last eligibility check is past the
    // re-check window. History reads continue; restore is 503
    // session-read-only, keeps the cookies and writes nothing.
    const live = actors.get(author.token);
    actors.set(author.token, { ...live, writableUntil: Date.now() - 1 });
    try {
      const compare = await get(
        `/api/v1/documents/${documentId}/compare?baseRevisionId=${v1}&targetRevisionId=${v2}`,
        author,
      );
      assert.equal(compare.status, 200, compare.body);
      const readOnly = await send(
        "POST",
        restorePath(documentId),
        author,
        body,
        {
          "If-Match": current.etag,
        },
      );
      assertError(readOnly, 503, "session-read-only");
      assert.equal(readOnly.headers["set-cookie"], undefined);
    } finally {
      actors.set(author.token, live);
    }
    assert.deepEqual(await state(), before);
  });

  await t.test(
    "restore appends revision 1 after revision 3 and retains 2 and 3",
    async () => {
      const current = await head(documentId);
      assert.equal(current.headRevisionId, v3);
      const revisionsBefore = await count("revisions");
      const response = await send(
        "POST",
        restorePath(documentId),
        author,
        { revisionId: v1, expectedRevisionId: v3, summary: "Restore v1" },
        { "If-Match": current.etag, "X-Request-Id": "client-restore-id" },
      );
      assert.equal(response.status, 201, response.body);
      validateManagedModel("Revision", response.json);
      restored = response.json;
      assert.equal(restored.documentId, documentId);
      assert.equal(restored.parentRevisionId, v3);
      assert.equal(restored.restoredFromRevisionId, v1);
      assert.equal(restored.actorId, author.actor.id);
      assert.equal(restored.summary, "Restore v1");
      assert.equal(restored.yaml, yamlAt(1));
      assert.notEqual(restored.id, v1);
      assert.equal(await count("revisions"), revisionsBefore + 1);
      const after = await head(documentId);
      assert.equal(after.headRevisionId, restored.id);
      assert.equal(response.headers.etag, after.etag);
      assert.notEqual(after.etag, current.etag);
      // Every earlier revision is still readable and unchanged.
      for (const [revisionId, n] of [
        [v1, 1],
        [v2, 2],
        [v3, 3],
      ]) {
        const exact = await get(
          `/api/v1/documents/${documentId}/revisions/${revisionId}`,
          author,
        );
        assert.equal(exact.status, 200, exact.body);
        assert.equal(exact.json.yaml, yamlAt(n));
      }
      const listed = await get(
        `/api/v1/documents/${documentId}/revisions?limit=10`,
        author,
      );
      assert.equal(listed.status, 200, listed.body);
      assert.deepEqual(
        listed.json.items.map((r) => r.id),
        [restored.id, v3, v2, v1],
      );
      // Audit: one history.restore row with a server-generated request ID.
      const rows = (
        await db.query(
          "SELECT actor_id, action, request_id FROM audit WHERE action='history.restore'",
        )
      ).rows;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].actor_id, author.actor.id);
      assert.notEqual(rows[0].request_id, "client-restore-id");
      assert.match(rows[0].request_id, /^[0-9a-f-]{36}$/);
      // The restored revision compares as identical to revision 1.
      const same = await get(comparePath(documentId, v1, restored.id), author);
      assert.equal(same.status, 200, same.body);
      assert.equal(same.json.exactYamlDiff, "");
      // A replay with the old ETag is stale and appends nothing.
      const before = await state();
      assertError(
        await send(
          "POST",
          restorePath(documentId),
          author,
          { revisionId: v1, expectedRevisionId: v3, summary: "Restore v1" },
          { "If-Match": current.etag },
        ),
        412,
        "precondition-failed",
      );
      assert.deepEqual(await state(), before);
    },
  );

  await t.test(
    "restore of a published shared document leaves the publication unchanged",
    async () => {
      const record = (
        await db.query(
          "SELECT head_revision_id, version, title, kind FROM documents WHERE id=$1",
          [documentId],
        )
      ).rows[0];
      // Fixture publication of the current head (approval workflow is not
      // part of this slice), mirroring the content-workflows suite.
      const proposal = await store.transaction((tx) =>
        tx.proposals.insert({
          tenantId,
          targetDocumentId: documentId,
          submittedDocumentId: documentId,
          submittedRevisionId: record.head_revision_id,
          expectedPublicationId: null,
          authorId: author.actor.id,
          submittedTitle: record.title,
          submittedKind: record.kind,
          submissionSummary: "Published summary",
          audit: audit(author),
        }),
      );
      const publication = await store.transaction(async (tx) => {
        await tx.query(
          "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=$3,version=version+1 WHERE id=$1",
          [proposal.id, owner.actor.id, new Date(now)],
        );
        await tx.audit.append({
          ...audit(),
          resourceId: proposal.id,
          resourceVersion: "2",
        });
        const pub = await tx.publications.insert({
          tenantId,
          documentId,
          number: 1,
          revisionDocumentId: documentId,
          revisionId: record.head_revision_id,
          proposalId: proposal.id,
          authorId: author.actor.id,
          approverId: owner.actor.id,
          rendererVersion: "fixture",
          audit: audit(),
        });
        await tx.query(
          "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
          [documentId, pub.id],
        );
        await tx.audit.append({
          ...audit(),
          resourceId: documentId,
          resourceVersion: (await tx.documents.get(documentId)).version,
        });
        return pub;
      });
      const current = await head(documentId);
      const response = await send(
        "POST",
        restorePath(documentId),
        author,
        {
          revisionId: v2,
          expectedRevisionId: current.headRevisionId,
          summary: "Restore v2",
        },
        { "If-Match": current.etag },
      );
      assert.equal(response.status, 201, response.body);
      assert.equal(response.json.restoredFromRevisionId, v2);
      assert.equal(response.json.parentRevisionId, current.headRevisionId);
      const after = (
        await db.query(
          "SELECT head_revision_id, publication_id FROM documents WHERE id=$1",
          [documentId],
        )
      ).rows[0];
      assert.equal(after.head_revision_id, response.json.id);
      // The publication still points at the approved revision; changing it
      // needs a new proposal and approval.
      assert.equal(after.publication_id, publication.id);
      assert.equal(
        (
          await db.query("SELECT revision_id FROM publications WHERE id=$1", [
            publication.id,
          ])
        ).rows[0].revision_id,
        record.head_revision_id,
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM proposals WHERE target_document_id=$1",
            [documentId],
          )
        ).rows[0].n,
        1,
      );

      // A private copy of the publication restores with restore provenance
      // for its own author only.
      const copy = await built.contentServices.copy({
        actor: author.actor,
        input: { sourcePublicationId: publication.id },
        requestId: randomUUID(),
      });
      const copyId = copy.value.documentId;
      const firstCopyRevision = (await head(copyId)).headRevisionId;
      const draft = await save(copyId, "x: [\n# unfinished private draft\n");
      assert.equal(draft.valid, false);
      const invalidCompare = await get(
        comparePath(copyId, firstCopyRevision, draft.id),
        author,
      );
      assert.equal(invalidCompare.status, 200, invalidCompare.body);
      assert.equal(invalidCompare.json.semanticStatus, "unavailable");
      const copyHead = await head(copyId);
      for (const who of [owner, reader, stranger])
        assertError(
          await send(
            "POST",
            restorePath(copyId),
            who,
            {
              revisionId: firstCopyRevision,
              expectedRevisionId: draft.id,
              summary: "Restore private",
            },
            { "If-Match": copyHead.etag },
          ),
          404,
          "not-found",
        );
      const privateRestore = await send(
        "POST",
        restorePath(copyId),
        author,
        {
          revisionId: firstCopyRevision,
          expectedRevisionId: draft.id,
          summary: "Restore private",
        },
        { "If-Match": copyHead.etag },
      );
      assert.equal(privateRestore.status, 201, privateRestore.body);
      validateManagedModel("Revision", privateRestore.json);
      assert.equal(
        privateRestore.json.restoredFromRevisionId,
        firstCopyRevision,
      );
      assert.equal(privateRestore.json.parentRevisionId, draft.id);
      assert.equal(privateRestore.json.reviewBasePublicationId, publication.id);
      assert.equal(privateRestore.json.valid, true);
      lineage = {
        copyId,
        copyHead: privateRestore.json.id,
        sourceRevisionId: record.head_revision_id,
      };
    },
  );

  await t.test(
    "revision IDs of other documents in the loaded closure are plain 404s",
    async () => {
      // A shared component pinned by a consumer revision.
      const component = await send("POST", "/api/v1/documents", author, {
        folderId: shared.id,
        title: "Pinned component",
        kind: "component",
        yaml: 'diagram: "1"\nnodes:\n  - id: nested\nedges: []\n',
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(component.status, 201, component.body);
      const componentRevision = component.json.headRevisionId;
      const consumer = await send("POST", "/api/v1/documents", author, {
        folderId: shared.id,
        title: "Consumer",
        kind: "diagram",
        yaml: yamlAt(1),
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(consumer.status, 201, consumer.body);
      const consumerId = consumer.json.id;
      const current = await head(consumerId);
      const pinnedSave = await send(
        "POST",
        `/api/v1/documents/${consumerId}/revisions`,
        author,
        {
          expectedRevisionId: current.headRevisionId,
          yaml: 'diagram: "1"\nnodes: [{id: a, ref: ws/components/pinned}]\nedges: []\n',
          schemaVersion: "1",
          summary: "Pin",
          dependencySelections: [
            {
              kind: "diagram",
              reference: "ws/components/pinned",
              source: {
                type: "revision",
                documentId: component.json.id,
                revisionId: componentRevision,
              },
            },
          ],
        },
        { "If-Match": current.etag },
      );
      assert.equal(pinnedSave.status, 201, pinnedSave.body);
      const pinned = pinnedSave.json.id;
      // The consumer revision pins exactly the component revision.
      assert.deepEqual(
        (
          await db.query(
            "SELECT document_id, dependency_revision_id FROM revision_dependencies WHERE revision_id=$1",
            [pinned],
          )
        ).rows,
        [
          {
            document_id: component.json.id,
            dependency_revision_id: componentRevision,
          },
        ],
      );

      // Each probe is compared byte for byte (apart from the request ID) with
      // the same request naming an unknown revision ID.
      const probes = [
        [
          comparePath(consumerId, componentRevision, pinned),
          comparePath(consumerId, randomUUID(), pinned),
        ],
        [
          comparePath(consumerId, pinned, componentRevision),
          comparePath(consumerId, pinned, randomUUID()),
        ],
        [
          snapshotPath(consumerId, componentRevision),
          snapshotPath(consumerId, randomUUID()),
        ],
        [
          comparePath(
            lineage.copyId,
            lineage.sourceRevisionId,
            lineage.copyHead,
          ),
          comparePath(lineage.copyId, randomUUID(), lineage.copyHead),
        ],
        [
          comparePath(
            lineage.copyId,
            lineage.copyHead,
            lineage.sourceRevisionId,
          ),
          comparePath(lineage.copyId, lineage.copyHead, randomUUID()),
        ],
        [
          snapshotPath(lineage.copyId, lineage.sourceRevisionId),
          snapshotPath(lineage.copyId, randomUUID()),
        ],
      ];
      for (const who of [author, stranger])
        for (const [probe, unknown] of probes) {
          const a = await get(probe, who);
          const b = await get(unknown, who);
          assertError(a, 404, "not-found");
          assertError(b, 404, "not-found");
          assert.equal(
            a.body.replace(a.json.requestId, ""),
            b.body.replace(b.json.requestId, ""),
          );
        }
      // Restore of a lineage-source or pinned revision is the same 404.
      for (const [documentId, revisionId] of [
        [lineage.copyId, lineage.sourceRevisionId],
        [consumerId, componentRevision],
      ]) {
        const target = await head(documentId);
        const before = await state();
        for (const id of [revisionId, randomUUID()])
          assertError(
            await send(
              "POST",
              restorePath(documentId),
              author,
              {
                revisionId: id,
                expectedRevisionId: target.headRevisionId,
                summary: "Probe",
              },
              { "If-Match": target.etag },
            ),
            404,
            "not-found",
          );
        assert.deepEqual(await state(), before);
      }
    },
  );

  await t.test("restricted folders stay invisible to non-members", async () => {
    // A document in a folder the author cannot read is the same 404.
    const hiddenDoc = await built.contentServices.create({
      actor: owner.actor,
      input: {
        folderId: hidden.id,
        title: "Hidden",
        kind: "diagram",
        yaml: yamlAt(1),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    });
    const hiddenId = hiddenDoc.value.id;
    const hiddenRevision = hiddenDoc.value.headRevisionId;
    const missing = await get(
      comparePath(randomUUID(), hiddenRevision, hiddenRevision),
      author,
    );
    for (const path of [
      comparePath(hiddenId, hiddenRevision, hiddenRevision),
      snapshotPath(hiddenId, hiddenRevision),
    ]) {
      const refused = await get(path, author);
      assertError(refused, 404, "not-found");
      sameError(refused, missing);
    }
    assert.equal(
      (await get(comparePath(hiddenId, hiddenRevision, hiddenRevision), owner))
        .status,
      200,
    );
  });

  await t.test(
    "the history timeline pages past 50 entries with its public cursors",
    async () => {
      const paged = await send("POST", "/api/v1/documents", author, {
        folderId: shared.id,
        title: "Paged history",
        kind: "diagram",
        yaml: yamlAt(1),
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(paged.status, 201, paged.body);
      for (let n = 2; n <= 120; n++)
        await save(paged.json.id, `${yamlAt(1)}# save ${n}\n`);
      const epoch = async () =>
        (await db.query("SELECT epoch FROM policy_state")).rows[0].epoch;
      const seen = [];
      const epochs = [await epoch()];
      let path = `/api/v1/documents/${paged.json.id}/history`;
      for (let page = 0; page < 5 && path; page++) {
        const response = await get(path, author);
        epochs.push(await epoch());
        assert.equal(
          response.status,
          200,
          `page ${page + 1}: ${response.body}; epochs ${epochs.join(",")}`,
        );
        validateManagedModel("HistoryPage", response.json);
        seen.push(...response.json.items.map((item) => item.id));
        path = response.json.nextCursor
          ? `/api/v1/documents/${paged.json.id}/history?cursor=${encodeURIComponent(response.json.nextCursor)}`
          : null;
      }
      assert.equal(path, null);
      assert.equal(new Set(seen).size, 120);
    },
  );

  await t.test(
    "history cursors survive unrelated tenant changes and restart on this document's access (DG-267)",
    async () => {
      const epoch = async () =>
        Number(
          (await db.query("SELECT epoch FROM policy_state")).rows[0].epoch,
        );
      // A sign-in as session-issue.mjs writes it: one policy-mutating
      // transaction, which advances the tenant-wide policy epoch.
      const signIn = () =>
        store.transaction(
          async (tx) => {
            const subject = await tx.subjects.upsert({
              tenantId,
              objectId: randomUUID(),
              displayName: "Colleague",
            });
            await tx.sessions.create({
              subjectId: subject.id,
              tokenHash: sha(opaque()),
              csrfHash: sha(opaque()),
              absoluteExpiresAt: new Date(now + 3600000),
              idleExpiresAt: new Date(now + 3600000),
            });
          },
          { policyMutation: true },
        );
      const grant = (folderId) =>
        store.transaction(
          (tx) =>
            tx.grants.add({
              folderId,
              tenantId,
              principalType: "user",
              objectId: randomUUID(),
              role: "reader",
            }),
          { policyMutation: true },
        );
      const unrelated = await folder("Unrelated", [[owner, "folder-owner"]]);
      for (const kind of ["history", "revisions"]) {
        const doc = await send("POST", "/api/v1/documents", author, {
          folderId: shared.id,
          title: `Busy ${kind}`,
          kind: "diagram",
          yaml: yamlAt(1),
          schemaVersion: "1",
          dependencySelections: [],
        });
        assert.equal(doc.status, 201, doc.body);
        for (let n = 2; n <= 12; n++)
          await save(doc.json.id, `${yamlAt(1)}# save ${n}\n`);
        const base = `/api/v1/documents/${doc.json.id}/${kind}`;
        const seen = [];
        let cursor = null;
        const next = async () => {
          const response = await get(
            cursor
              ? `${base}?cursor=${encodeURIComponent(cursor)}`
              : `${base}?limit=3`,
            author,
          );
          if (response.status === 200) {
            seen.push(...response.json.items.map((item) => item.id));
            cursor = response.json.nextCursor;
          }
          return response;
        };
        const ok = (response, step) =>
          assert.equal(
            response.status,
            200,
            `${kind} ${step}: ${response.body}`,
          );
        ok(await next(), "page 1");
        assert.ok(cursor);

        // Another person signs in, a folder is created elsewhere, a
        // document is created next to this one and this one is saved.
        let before = await epoch();
        await signIn();
        await folder("Created elsewhere", [[owner, "folder-owner"]]);
        const neighbour = await send("POST", "/api/v1/documents", owner, {
          folderId: shared.id,
          title: `Neighbour ${kind}`,
          kind: "diagram",
          yaml: yamlAt(1),
          schemaVersion: "1",
          dependencySelections: [],
        });
        assert.equal(neighbour.status, 201, neighbour.body);
        await save(doc.json.id, `${yamlAt(1)}# newer\n`);
        assert.ok((await epoch()) > before, "the policy epoch advanced");
        ok(await next(), "page 2 after sign-in and creates");

        // A grant changes on a folder that does not hold this document.
        before = await epoch();
        await grant(unrelated.id);
        assert.ok((await epoch()) > before, "the policy epoch advanced");
        ok(await next(), "page 3 after an unrelated grant");
        assert.equal(seen.length, 9);
        assert.equal(new Set(seen).size, 9);

        // A grant changes on this document's folder: the list restarts.
        await grant(shared.id);
        assertError(await next(), 400, "invalid-cursor");
      }
    },
  );
});
