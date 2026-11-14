/**
 * DG-315 (owner decisions 2026-11-05): an MCP write never changes Public
 * unless the caller asks for it with editLive, on PostgreSQL through the
 * real composition and `/mcp`. Erin, an administrator, owns the Public area;
 * Bob is an ordinary signed-in person. Bob's save of a Public diagram lands
 * in a new private copy in his Personal area and Public is unchanged; his
 * next save reuses that copy. Erin's save without editLive copies too; with
 * editLive it changes Public, published at once, and Bob reads it. Bob's
 * editLive is refused and writes nothing. A create in a Public folder
 * without editLive lands in the caller's Personal area. document_copy makes
 * a copy up front. Bob proposes his copy with the write's next, Erin
 * approves it, and Public carries Bob's text.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  MCP_PATH,
  flowAdapter,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";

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
const diagram = (...ids) =>
  `diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n${ids
    .map((id) => `  - id: ${id}\n`)
    .join("")}`;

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

test("MCP writes to Public on PostgreSQL: Personal copy by default, live only with editLive by an owner", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_public_copy_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-mcp-public-copy-"),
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
  const loadEngine = () => engine;

  const now = Date.now();
  const adminGroup = randomUUID();
  const bySecret = new Map();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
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
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    const secret = apiKeySecret();
    bySecret.set(secret, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, secret };
  }
  // Bob is an ordinary signed-in person; Erin is an administrator.
  const bob = await employee("Bob"),
    erin = await employee("Erin", [adminGroup]);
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
  const compatibility = {
    contentCompatibility: createContentCompatibility({ loadEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const folders = createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
    directory,
  });
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      loadEngine,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility, loadEngine }),
    },
  });
  t.after(() => composed.close());
  assert.ok(composed.dependencies.copies, "the composition has copies");
  const mcp = mcpAdapter({
    ...composed.dependencies,
    flow: flowAdapter({ loadEngine }),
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
  const port = await serveMcp(t, { mcp });

  let id = 1;
  const rpc = (who, method, params) => {
    const text = JSON.stringify({ jsonrpc: "2.0", id: id++, method, params });
    return call(port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${who.secret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const tool = async (who, toolName, args = {}) => {
    const response = await rpc(who, "tools/call", {
      name: toolName,
      arguments: args,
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
  const ok = async (who, toolName, args) => {
    const result = await tool(who, toolName, args);
    assert.equal(result.ok, true, `${toolName}: ${result.text}`);
    return result.value;
  };
  const refused = async (who, toolName, args, code) => {
    const result = await tool(who, toolName, args);
    assert.equal(result.ok, false, `${toolName} should fail`);
    assert.equal(result.value.code, code, result.text);
    return result.value;
  };
  const row = async (documentId) =>
    (
      await db.query(
        `SELECT d.id, d.folder_id, d.visibility, d.head_revision_id,
                d.publication_id, d.version,
                p.revision_id AS published_revision_id,
                convert_from(r.source_bytes, 'UTF8') AS head_source
           FROM documents d
           LEFT JOIN publications p ON p.id = d.publication_id
           JOIN revisions r ON r.id = d.head_revision_id
          WHERE d.id = $1`,
        [documentId],
      )
    ).rows[0];
  const documentCount = async () =>
    (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
  /** What a reader opens: the publication's revision and its text. */
  const published = async (who, documentId) => {
    const read = await ok(who, "published_read", { documentId });
    return {
      publicationId: read.publication.id,
      revisionId: read.publication.revisionId,
      yaml: read.snapshot.root.yaml,
    };
  };
  /** A save based on what a reader read: the publication id, quoted, as the etag. */
  const fromPublication = (open, yaml, extra = {}) => ({
    etag: `"${open.publicationId}"`,
    expectedRevisionId: open.revisionId,
    yaml,
    schemaVersion: "1",
    ...extra,
  });

  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const personalRoot = async (who) =>
    (
      await folders.ensurePersonalArea({
        actor: who.actor,
        requestId: randomUUID(),
      })
    ).value.id;

  // Erin creates the Public diagram live: it is published at once.
  const made = await ok(erin, "diagram_create", {
    folderId: pub["public-assets"],
    title: "Flow",
    yaml: diagram("a"),
    schemaVersion: "1",
    editLive: true,
  });
  assert.equal(made.live, true);
  const flow = made.document.id;
  assert.equal((await row(flow)).folder_id, pub["public-assets"]);
  const original = await row(flow);
  assert.equal(original.published_revision_id, original.head_revision_id);

  let bobCopy;
  await t.test(
    "a reader's write lands in a new Personal copy and Public is unchanged",
    async () => {
      const open = await published(bob, flow);
      const saved = await ok(
        bob,
        "diagram_write",
        fromPublication(open, diagram("a", "b"), { documentId: flow }),
      );
      assert.equal(saved.live, false);
      assert.equal(saved.reusedCopy, false);
      bobCopy = saved.savedTo.documentId;
      assert.notEqual(bobCopy, flow);
      assert.deepEqual(saved.copiedFrom, {
        documentId: flow,
        title: "Flow",
        publicationId: open.publicationId,
      });
      assert.equal(saved.next.tool, "proposal_submit");
      assert.equal(saved.next.targetDocumentId, flow);
      assert.equal(saved.next.submittedDocumentId, bobCopy);
      assert.equal(saved.next.expectedPublicationId, open.publicationId);
      assert.match(saved.message, /Public is unchanged/);
      const copy = await row(bobCopy);
      assert.equal(copy.visibility, "private");
      assert.equal(copy.folder_id, await personalRoot(bob));
      assert.equal(copy.head_source, diagram("a", "b"));
      assert.equal(saved.next.submittedRevisionId, copy.head_revision_id);
      assert.deepEqual(await row(flow), original);
      assert.equal((await published(bob, flow)).yaml, diagram("a"));
    },
  );

  await t.test("a second write reuses the copy", async () => {
    const before = await documentCount();
    const saved = await ok(
      bob,
      "diagram_write",
      fromPublication(await published(bob, flow), diagram("a", "b", "c"), {
        documentId: flow,
      }),
    );
    assert.equal(saved.reusedCopy, true);
    assert.equal(saved.savedTo.documentId, bobCopy);
    assert.equal(await documentCount(), before);
    assert.equal((await row(bobCopy)).head_source, diagram("a", "b", "c"));
    assert.deepEqual(await row(flow), original);
  });

  await t.test("an owner's write without editLive also copies", async () => {
    const read = await ok(erin, "diagram_read", { documentId: flow });
    const saved = await ok(erin, "diagram_write", {
      documentId: flow,
      etag: read.etag,
      expectedRevisionId: read.revision.id,
      yaml: diagram("a", "e"),
      schemaVersion: "1",
    });
    assert.equal(saved.live, false);
    assert.notEqual(saved.savedTo.documentId, flow);
    assert.notEqual(saved.savedTo.documentId, bobCopy);
    const copy = await row(saved.savedTo.documentId);
    assert.equal(copy.visibility, "private");
    assert.equal(copy.folder_id, await personalRoot(erin));
    assert.deepEqual(await row(flow), original);
  });

  await t.test(
    "a reader with editLive is refused and nothing is written",
    async () => {
      const before = await documentCount();
      const refusal = await refused(
        bob,
        "diagram_write",
        fromPublication(await published(bob, flow), diagram("x"), {
          documentId: flow,
          editLive: true,
        }),
        "forbidden",
      );
      assert.equal(refusal.reason, "public-live-edit-refused");
      assert.match(refusal.hint, /Drop editLive/);
      assert.equal(await documentCount(), before);
      assert.deepEqual(await row(flow), original);
      assert.equal((await row(bobCopy)).head_source, diagram("a", "b", "c"));
    },
  );

  await t.test(
    "an owner with editLive changes Public and readers see it",
    async () => {
      const read = await ok(erin, "diagram_read", { documentId: flow });
      const saved = await ok(erin, "diagram_write", {
        documentId: flow,
        etag: read.etag,
        expectedRevisionId: read.revision.id,
        yaml: diagram("a", "live"),
        schemaVersion: "1",
        reviewBasePublicationId: read.document.publicationId,
        editLive: true,
      });
      assert.equal(saved.live, true);
      assert.equal(Object.hasOwn(saved, "savedTo"), false);
      const after = await row(flow);
      assert.equal(after.head_source, diagram("a", "live"));
      assert.equal(after.published_revision_id, after.head_revision_id);
      assert.equal((await published(bob, flow)).yaml, diagram("a", "live"));
    },
  );

  await t.test(
    "a create in a Public folder without editLive lands in Personal",
    async () => {
      const created = await ok(bob, "diagram_create", {
        folderId: pub["public-assets"],
        title: "Idea",
        yaml: diagram("i"),
        schemaVersion: "1",
      });
      assert.equal(created.live, false);
      assert.equal(created.createdIn, "personal");
      assert.equal(created.requestedFolderId, pub["public-assets"]);
      assert.equal(created.document.folderId, await personalRoot(bob));
      assert.deepEqual(created.next, {
        tool: "proposal_submit",
        targetFolderId: pub["public-assets"],
        submittedDocumentId: created.document.id,
        submittedRevisionId: created.document.headRevisionId,
        expectedPublicationId: null,
      });
      const kept = await row(created.document.id);
      assert.equal(kept.folder_id, await personalRoot(bob));
      assert.equal(kept.publication_id, null);
    },
  );

  await t.test(
    "document_copy makes a private copy of the current publication",
    async () => {
      const open = await published(bob, flow);
      const target = await personalRoot(bob);
      const copied = await ok(bob, "document_copy", {
        documentId: flow,
        folderId: target,
        title: "My Flow",
      });
      assert.equal(copied.document.title, "My Flow");
      assert.equal(copied.document.visibility, "private");
      assert.equal(copied.document.folderId, target);
      assert.equal(typeof copied.etag, "string");
      assert.deepEqual(copied.copiedFrom, {
        documentId: flow,
        title: "Flow",
        publicationId: open.publicationId,
        revisionId: open.revisionId,
      });
      assert.deepEqual(copied.next, {
        tool: "proposal_submit",
        targetDocumentId: flow,
        submittedDocumentId: copied.document.id,
        expectedPublicationId: open.publicationId,
      });
      assert.equal((await row(copied.document.id)).head_source, open.yaml);
      // A document that is not published cannot be copied.
      const draft = (
        await ok(bob, "diagram_create", {
          title: "Draft",
          yaml: diagram("d"),
          schemaVersion: "1",
        })
      ).document.id;
      await refused(bob, "document_copy", { documentId: draft }, "not-found");
    },
  );

  await t.test(
    "proposal_submit from the copy, approved, updates Public",
    async () => {
      const saved = await ok(
        bob,
        "diagram_write",
        fromPublication(await published(bob, flow), diagram("a", "live", "b"), {
          documentId: flow,
        }),
      );
      assert.equal(saved.live, false);
      const { tool: next, ...proposal } = saved.next;
      assert.equal(next, "proposal_submit");
      const submitted = await ok(bob, "proposal_submit", {
        ...proposal,
        summary: "Add b",
      });
      assert.equal(submitted.proposal.status, "submitted");
      assert.equal(
        (await row(flow)).head_source,
        diagram("a", "live"),
        "Public waits for the approval",
      );
      const { proposals } = composed.dependencies;
      const pending = await proposals.getProposal({
        actor: erin.actor,
        proposalId: submitted.proposal.id,
      });
      await proposals.approveProposal({
        actor: erin.actor,
        proposalId: submitted.proposal.id,
        input: {
          expectedPublicationId: proposal.expectedPublicationId,
          submittedRevisionId: proposal.submittedRevisionId,
          comment: "",
        },
        ifMatch: pending.etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      assert.equal(
        (await published(bob, flow)).yaml,
        diagram("a", "live", "b"),
      );
    },
  );
});
