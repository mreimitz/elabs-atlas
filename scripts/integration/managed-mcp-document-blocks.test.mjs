/**
 * DG-165 part 4: the MCP document Blocks tools on PostgreSQL, through the
 * real composition and /mcp with personal API keys. A writer creates a
 * block with document_block_put (a `block.create` audit row by that person),
 * reads it with its etag, changes its definition and title in one call, and
 * a stale etag is precondition-failed with nothing written; a definition its
 * kind refuses is validation-failed with its problems and nothing written. A
 * reader cannot read an unpublished document's blocks, then sees only the
 * blocks the current publication pins, without etag,
 * and is refused every write with not-found and nothing written. A delete
 * while the head still shows the block is block-in-use; after the directive
 * leaves the text the delete is soft and the published revision still shows
 * the block.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { BLOCK_AUDIT_ACTIONS } from "../../server/managed/block-services.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 23).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const sha = (value) => createHash("sha256").update(value).digest("hex");
const TABLE = "data: |\n  Item,Cost\n  Hosting,10\n";
const TABLE_2 = "caption: Monthly\ndata: |\n  Item,Cost\n  Hosting,12\n";
const uses = (...ids) =>
  `# Guide\n\n${ids.map((id) => `::block{ref="blk/${id}"}`).join("\n\n")}\n`;

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(parts).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json:
              text &&
              /^application\/json/.test(res.headers["content-type"] ?? "")
                ? JSON.parse(text)
                : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** The managed server for the document saves and the publication. */
async function serveApp(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-blocks-db-"));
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

/** `/mcp` as managed-mcp.test.mjs serves it. */
async function serveMcp(t, dependencies) {
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    if ((req.url ?? "").split("?")[0] !== MCP_PATH) {
      res.writeHead(404);
      return res.end();
    }
    const length = req.headers["content-length"];
    if (
      req.headers["transfer-encoding"] ||
      (length !== undefined && Number(length) > 0)
    )
      res.setHeader("Connection", "close");
    const route = mcpRoutes.find((entry) => entry.method === req.method);
    await (route?.handler ?? mcpMethodNotAllowed)({
      req,
      res,
      requestId,
      dependencies,
      logger: () => {},
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

test("MCP document Blocks tools on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const dbName = `atlas_mcp_blocks_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${dbName}`);
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.end();
  });

  const now = Date.now();
  const bySession = new Map();
  const bySecret = new Map();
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
    const secret = apiKeySecret();
    bySession.set(token, actor);
    bySecret.set(secret, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf, secret };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader");
  const shared = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "mcp-block.fixture",
          requestId: randomUUID(),
        },
        name: "Shared",
        ownerIds: [owner.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [author, "contributor"],
        [reader, "reader"],
      ])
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

  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory: {
        operationTimeoutMs: 1000,
        async inspect(objectId) {
          return evidence.get(objectId);
        },
        async inspectGroup() {
          return undefined;
        },
      },
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.blocks?.list, "function");
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    ...compatibility,
  });
  const appPort = await serveApp(t, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = bySession.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });
  // /mcp over the composition's adapters, as composition.mjs passes them
  // (dependencies.blocks among them).
  const mcp = mcpAdapter({
    ...composed.dependencies,
    allowedOrigins: [ORIGIN],
    appOrigin: ORIGIN,
    rateLimit: {
      capacity: 10000,
      refillPerMinute: 100000,
      personCapacity: 10000,
      personRefillPerMinute: 100000,
    },
    authenticateBearer: async (key) => {
      const actor = bySecret.get(key);
      if (!actor) throw new IdentityError("authentication-required");
      return actor;
    },
  });
  const mcpPort = await serveMcp(t, { mcp });

  // --- HTTP helpers for the document saves and the publication.
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: String((await row(id)).version),
    });
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const json = (who, method, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(appPort, path, {
      method,
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(text)),
        ...extra,
      },
      body: text,
    });
  };
  const saved = async (documentId, text) => {
    const response = await json(
      author,
      "POST",
      `/api/v1/documents/${documentId}/revisions`,
      {
        expectedRevisionId: (await row(documentId)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: (await row(documentId)).publication_id,
      },
      { "If-Match": await etagOf(documentId) },
    );
    assert.equal(response.status, 201, response.body);
    return (await row(documentId)).head_revision_id;
  };
  /** The document's head proposed into itself and approved by Owner. */
  const publish = async (documentId) => {
    const { head_revision_id: revisionId, publication_id: expected } =
      await row(documentId);
    const proposal = await json(author, "POST", "/api/v1/proposals", {
      targetDocumentId: documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: revisionId,
      expectedPublicationId: expected,
      summary: "Publish.",
    });
    assert.equal(proposal.status, 201, proposal.body);
    const current = await call(
      appPort,
      `/api/v1/proposals/${proposal.json.id}`,
      { headers: cookie(owner) },
    );
    const approved = await json(
      owner,
      "POST",
      `/api/v1/proposals/${proposal.json.id}/approve`,
      {
        expectedPublicationId: expected,
        submittedRevisionId: revisionId,
        comment: "Yes.",
      },
      { "If-Match": current.headers.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, approved.body);
    return revisionId;
  };

  // --- MCP helpers.
  let rpcId = 1;
  const tool = async (who, name, args) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId++,
      method: "tools/call",
      params: { name, arguments: args },
    });
    const response = await call(mcpPort, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${who.secret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    assert.ok(result, response.body);
    return {
      ok: result.isError !== true,
      text: result.content[0].text,
      value: JSON.parse(result.content[0].text),
    };
  };
  const ok = async (who, name, args) => {
    const result = await tool(who, name, args);
    assert.equal(result.ok, true, `${name}: ${result.text}`);
    return result.value;
  };
  const refused = async (who, name, args, code) => {
    const result = await tool(who, name, args);
    assert.equal(result.ok, false, `${name} should fail: ${result.text}`);
    assert.equal(result.value.code, code, result.text);
    return result.value;
  };
  // Everything a block write could change, for "nothing written".
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM revisions) AS doc_revisions,(SELECT count(*)::int FROM document_block_revisions) AS revisions,(SELECT count(*)::int FROM revision_block_pins) AS pins,(SELECT jsonb_agg(jsonb_build_array(id,title,head_revision_id,version,deleted_at) ORDER BY id) FROM document_blocks) AS blocks",
      )
    ).rows[0];
  const lastAudit = async () =>
    (
      await db.query(
        "SELECT action,actor_id,resource_id FROM audit ORDER BY created_at DESC, id DESC LIMIT 1",
      )
    ).rows[0];

  const guide = (
    await content.create({
      actor: author.actor,
      input: {
        folderId: shared.id,
        title: "Guide",
        kind: "doc",
        yaml: "# Guide\n",
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  const documentId = guide.id;

  // The tools are listed for a key holder.
  const listBody = JSON.stringify({
    jsonrpc: "2.0",
    id: 0,
    method: "tools/list",
  });
  const listed = await call(mcpPort, MCP_PATH, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${author.secret}`,
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(listBody),
      // The Blocks tools are in the documents group, listed on request.
      "Atlas-Tool-Groups": "documents",
    },
    body: listBody,
  });
  assert.equal(listed.status, 200, listed.body);
  const names = listed.json.result.tools.map((entry) => entry.name);
  for (const name of [
    "document_block_list",
    "document_block_get",
    "document_block_put",
    "document_block_delete",
  ])
    assert.ok(names.includes(name), name);

  // A writer creates, reads and changes a block.
  const empty = await ok(author, "document_block_list", { documentId });
  assert.equal(empty.canWrite, true);
  assert.deepEqual(empty.blocks, []);
  const made = await ok(author, "document_block_put", {
    documentId,
    kind: "datatable",
    title: "Costs",
    definition: TABLE,
  });
  assert.equal(made.created, true);
  assert.equal(made.kind, "datatable");
  assert.equal(made.title, "Costs");
  assert.match(made.etag, /^"/);
  assert.equal(made.directive, `::block{ref="blk/${made.id}"}`);
  assert.deepEqual(await lastAudit(), {
    action: BLOCK_AUDIT_ACTIONS.create,
    actor_id: author.actor.id,
    resource_id: made.id,
  });
  const got = await ok(author, "document_block_get", {
    documentId,
    blockId: made.id,
  });
  assert.equal(got.definition, TABLE);
  assert.equal(got.etag, made.etag);
  assert.equal(got.directive, made.directive);

  // A definition its kind refuses: validation-failed with problems, nothing written.
  let before = await snapshot();
  // DG-414: a second block with the same title (ignoring case) is refused
  // block-title-taken with its hint, and nothing is written.
  const beforeTaken = await snapshot();
  const taken = await refused(
    author,
    "document_block_put",
    { documentId, kind: "datatable", title: "COSTS", definition: TABLE },
    "block-title-taken",
  );
  assert.match(taken.hint, /another title/);
  assert.deepEqual(await snapshot(), beforeTaken);
  const invalid = await refused(
    author,
    "document_block_put",
    {
      documentId,
      blockId: made.id,
      etag: made.etag,
      definition: "caption: no data\n",
      title: "Never",
    },
    "validation-failed",
  );
  assert.ok(Array.isArray(invalid.problems) && invalid.problems.length > 0);
  for (const problem of invalid.problems) {
    assert.equal(typeof problem.path, "string");
    assert.equal(typeof problem.message, "string");
  }
  assert.deepEqual(await snapshot(), before);
  const badCreate = await refused(
    author,
    "document_block_put",
    { documentId, kind: "datatable", title: "Bad", definition: "rows: 0\n" },
    "validation-failed",
  );
  assert.ok(badCreate.problems.length > 0);
  assert.deepEqual(await snapshot(), before);

  // Definition and title in one call: two block writes, the newest etag.
  const changed = await ok(author, "document_block_put", {
    documentId,
    blockId: made.id,
    etag: made.etag,
    definition: TABLE_2,
    title: "Monthly costs",
  });
  assert.equal(changed.created, false);
  assert.equal(changed.title, "Monthly costs");
  assert.equal(changed.definition, TABLE_2);
  assert.notEqual(changed.etag, made.etag);
  assert.equal(
    (await ok(author, "document_block_get", { documentId, blockId: made.id }))
      .etag,
    changed.etag,
  );
  assert.equal((await lastAudit()).action, BLOCK_AUDIT_ACTIONS.rename);

  // A stale etag is precondition-failed, nothing written.
  before = await snapshot();
  await refused(
    author,
    "document_block_put",
    { documentId, blockId: made.id, etag: made.etag, title: "Stale" },
    "precondition-failed",
  );
  await refused(
    author,
    "document_block_delete",
    { documentId, blockId: made.id, etag: made.etag },
    "precondition-failed",
  );
  assert.deepEqual(await snapshot(), before);

  // Before a publication a reader cannot read the document at all (the same
  // not-found as an unknown one), and may write nothing.
  await refused(reader, "document_block_list", { documentId }, "not-found");
  await refused(
    reader,
    "document_block_get",
    { documentId, blockId: made.id },
    "not-found",
  );
  const writes = [
    [
      "document_block_put",
      { documentId, kind: "datatable", title: "Mine", definition: TABLE },
    ],
    [
      "document_block_put",
      {
        documentId,
        blockId: made.id,
        etag: changed.etag,
        definition: TABLE,
      },
    ],
    [
      "document_block_put",
      { documentId, blockId: made.id, etag: changed.etag, title: "Mine" },
    ],
    [
      "document_block_delete",
      { documentId, blockId: made.id, etag: changed.etag },
    ],
  ];
  const refusedWrites = async () => {
    for (const [name, args] of writes) {
      const answer = await refused(reader, name, args, "not-found");
      assert.equal(answer.definitionSaved, undefined);
    }
  };
  await refusedWrites();
  assert.deepEqual(await snapshot(), before);

  // Published, the reader sees the pinned block at its pinned version, no etag.
  const publishedRevision = await saved(documentId, uses(made.id));
  await publish(documentId);
  const theirs = await ok(reader, "document_block_list", { documentId });
  assert.equal(theirs.canWrite, false);
  assert.equal(theirs.revisionId, publishedRevision);
  assert.deepEqual(
    theirs.blocks.map((block) => [block.id, Object.hasOwn(block, "etag")]),
    [[made.id, false]],
  );
  const shown = await ok(reader, "document_block_get", {
    documentId,
    blockId: made.id,
  });
  assert.equal(shown.definition, TABLE_2);
  assert.equal(Object.hasOwn(shown, "etag"), false);
  before = await snapshot();
  await refusedWrites();
  assert.deepEqual(await snapshot(), before);

  // Delete: refused while the head shows the block, soft once it does not.
  const inUse = await refused(
    author,
    "document_block_delete",
    { documentId, blockId: made.id, etag: changed.etag },
    "block-in-use",
  );
  assert.match(inUse.hint, /Remove its .*line with document_write/);
  assert.deepEqual(await snapshot(), before);
  await saved(documentId, "# Guide\n");
  const current = await ok(author, "document_block_get", {
    documentId,
    blockId: made.id,
  });
  assert.deepEqual(
    await ok(author, "document_block_delete", {
      documentId,
      blockId: made.id,
      etag: current.etag,
    }),
    { documentId, blockId: made.id, deleted: true },
  );
  assert.deepEqual(await lastAudit(), {
    action: BLOCK_AUDIT_ACTIONS.remove,
    actor_id: author.actor.id,
    resource_id: made.id,
  });
  assert.deepEqual(
    (await ok(author, "document_block_list", { documentId })).blocks.filter(
      (block) => !block.deleted,
    ),
    [],
  );
  // The published revision still shows the deleted block.
  const pinned = await ok(author, "document_block_get", {
    documentId,
    blockId: made.id,
    revisionId: publishedRevision,
  });
  assert.equal(pinned.definition, TABLE_2);
});
