/**
 * DG-211: the hosted MCP comment tools on PostgreSQL through the real
 * composition. Each tool acts as the API key's person with exactly their
 * permissions: a Reader comments with via = 'mcp' (stored, never returned),
 * an owner reads the open thread, fixes the node and replies with resolve,
 * a Reader cannot resolve someone else's thread, and a person who cannot
 * read the asset gets, from every tool, the refusal diagram_read gives.
 * DG-486: `find` with `comments: true` returns the threads the key's person
 * may read (a Reader never sees an owner's draft thread; an outsider none).
 * Not covered: the "resolved by" inbox entry (needs DG-210).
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
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 17).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const sha = (value) => createHash("sha256").update(value).digest("hex");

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

/** A tool error without its per-request id: what two answers must share. */
const withoutRequestId = ({ requestId, ...rest }) => {
  assert.equal(typeof requestId, "string");
  return rest;
};

const yaml1 = 'diagram: "1"\nnodes:\n  - id: root\n  - id: worker\nedges: []\n';
const yaml2 =
  'diagram: "1"\nnodes:\n  - id: root\n  - id: worker\n  - id: cache\nedges: []\n';

test("hosted MCP comment tools on PostgreSQL: the person's own permissions", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_comments_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-mcp-comments-engine-"),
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
  const bySecret = new Map();
  const evidence = new Map();
  async function employee(displayName) {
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
      groupIds: [],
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
  const owner = await employee("Olga Owner"),
    reader = await employee("Rita Reader"),
    editor = await employee("Cora Contributor"),
    other = await employee("Rolf Reader"),
    outsider = await employee("Otto Outsider");

  const team = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "mcp-comments.fixture",
          requestId: randomUUID(),
        },
        name: "Team",
        ownerIds: [owner.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [reader, "reader"],
        [other, "reader"],
        [editor, "contributor"],
      ])
        await tx.grants.add({
          folderId: created.id,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        });
      return created;
    },
    { policyMutation: true },
  );

  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      loadEngine: () => engine,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  const mcp = mcpAdapter({
    ...composed.dependencies,
    // DG-208: the document tools (document_create) need the flow adapter, as on /mcp.
    flow: flowAdapter({ loadEngine: () => engine }),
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
  const rpc = (who, method, params, headers = {}) => {
    const text = JSON.stringify({ jsonrpc: "2.0", id: id++, method, params });
    return call(port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${who.secret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...headers,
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
  const entryRows = async (threadId) =>
    (
      await db.query(
        "SELECT author_id, via, body FROM comment_entries WHERE thread_id=$1 ORDER BY created_at, id",
        [threadId],
      )
    ).rows;

  // The diagram: created, then published by its owner through MCP (a Reader
  // comments on the publication).
  const created = await ok(owner, "diagram_create", {
    folderId: team.id,
    title: "Shop",
    yaml: yaml1,
    schemaVersion: "1",
  });
  const documentId = created.document.id;
  const submitted = await ok(owner, "proposal_submit", {
    targetDocumentId: documentId,
    submittedRevisionId: created.document.headRevisionId,
    expectedPublicationId: null,
    summary: "First publication",
  });
  const { etag: proposalEtag } = await ok(owner, "proposal_get", {
    proposalId: submitted.proposal.id,
  });
  await ok(owner, "proposal_approve", {
    proposalId: submitted.proposal.id,
    etag: proposalEtag,
    submittedRevisionId: created.document.headRevisionId,
    expectedPublicationId: null,
  });
  const element = (elementId) => ({ kind: "element", elementId });

  await t.test(
    "tools/list offers the seven tools with input schemas",
    async () => {
      // DG-334: the comments group is listed on request.
      const listed = (
        await rpc(owner, "tools/list", undefined, {
          "Atlas-Tool-Groups": "comments",
        })
      ).json.result.tools.filter((entry) => entry.name.startsWith("comment_"));
      assert.deepEqual(listed.map((entry) => entry.name).sort(), [
        "comment_create",
        "comment_list",
        "comment_read",
        "comment_reattach",
        "comment_reopen",
        "comment_reply",
        "comment_resolve",
      ]);
      for (const entry of listed) {
        assert.equal(entry.inputSchema.type, "object", entry.name);
        assert.ok(entry.inputSchema.required.length > 0, entry.name);
        assert.equal(entry.inputSchema.additionalProperties, false, entry.name);
      }
    },
  );

  let rita;
  await t.test(
    "a Reader's comment_create is authored by the Reader, via mcp, never shown",
    async () => {
      rita = await ok(reader, "comment_create", {
        assetId: documentId,
        anchor: element("worker"),
        body: "Should the worker retry?",
        mode: "question",
      });
      assert.equal(rita.thread.createdBy, reader.actor.id);
      assert.equal(rita.thread.author.displayName, "Rita Reader");
      assert.equal(rita.thread.mode, "question");
      assert.equal(rita.thread.status, "open");
      assert.equal(rita.entries[0].authorId, reader.actor.id);
      // The channel is stored for statistics and never returned or shown.
      assert.doesNotMatch(JSON.stringify(rita), /"via"|mcp/i);
      assert.deepEqual(await entryRows(rita.thread.id), [
        {
          author_id: reader.actor.id,
          via: "mcp",
          body: "Should the worker retry?",
        },
      ]);
      const audit = await db.query(
        "SELECT actor_id FROM audit WHERE action='comment.create' AND resource_id=$1",
        [documentId],
      );
      assert.deepEqual(audit.rows, [{ actor_id: reader.actor.id }]);
    },
  );

  await t.test(
    "the owner lists the thread, fixes the node and resolves with a reply",
    async () => {
      const list = await ok(owner, "comment_list", { assetId: documentId });
      assert.deepEqual(
        list.threads.map((thread) => thread.id),
        [rita.thread.id],
      );
      assert.equal(list.threads[0].firstEntry.body, "Should the worker retry?");
      assert.equal(list.threads[0].anchor.elementId, "worker");
      const read = await ok(owner, "comment_read", {
        threadId: rita.thread.id,
      });
      assert.equal(read.entries.length, 1);

      const doc = await ok(owner, "diagram_read", { documentId });
      await ok(owner, "diagram_write", {
        documentId,
        etag: doc.etag,
        expectedRevisionId: doc.revision.id,
        yaml: yaml2,
        schemaVersion: "1",
      });
      const replied = await ok(owner, "comment_reply", {
        threadId: rita.thread.id,
        body: "Added a cache; retries are in the worker now.",
        resolve: true,
      });
      assert.equal(replied.thread.thread.status, "resolved");
      assert.equal(replied.thread.thread.resolvedBy, owner.actor.id);
      assert.equal(replied.entry.authorId, owner.actor.id);
      assert.deepEqual(
        (await entryRows(rita.thread.id)).map((row) => [
          row.author_id,
          row.via,
        ]),
        [
          [reader.actor.id, "mcp"],
          [owner.actor.id, "mcp"],
        ],
      );
      assert.deepEqual(
        (await ok(owner, "comment_list", { assetId: documentId })).threads,
        [],
      );
      const resolved = await ok(owner, "comment_list", {
        assetId: documentId,
        status: "resolved",
      });
      assert.equal(resolved.threads.length, 1);
      // "Resolved by <owner>" in the Reader's inbox needs DG-210: not tested.
    },
  );

  await t.test(
    "a Reader's key cannot resolve, reopen or re-attach someone else's thread",
    async () => {
      const thread2 = await ok(reader, "comment_create", {
        assetId: documentId,
        anchor: element("root"),
        body: "Name this service.",
      });
      const threadId = thread2.thread.id;
      const before = (await entryRows(threadId)).length;
      await refused(other, "comment_resolve", { threadId }, "forbidden");
      await refused(
        other,
        "comment_reply",
        { threadId, body: "Done, trust me.", resolve: true },
        "forbidden",
      );
      await refused(
        other,
        "comment_reattach",
        { threadId, anchor: element("worker") },
        "forbidden",
      );
      assert.equal(
        (await ok(other, "comment_read", { threadId })).thread.status,
        "open",
      );
      assert.equal(
        (await entryRows(threadId)).length,
        before,
        "a refused resolve saves no reply",
      );
      // Another Reader may still reply; the author resolves their own thread.
      await ok(other, "comment_reply", { threadId, body: "It is the root." });
      assert.equal((await entryRows(threadId)).length, before + 1);
      const own = await ok(reader, "comment_resolve", {
        threadId,
        note: "Answered.",
      });
      assert.equal(own.thread.resolvedBy, reader.actor.id);
      assert.equal(own.thread.resolvedNote, "Answered.");
      await refused(other, "comment_reopen", { threadId }, "forbidden");
      // A folder editor reopens and resolves it for a Reader; a second
      // resolve is a conflict.
      await ok(editor, "comment_reopen", { threadId });
      const byEditor = await ok(editor, "comment_resolve", { threadId });
      assert.equal(byEditor.thread.resolvedBy, editor.actor.id);
      await refused(owner, "comment_resolve", { threadId }, "conflict");
      // Re-attach by the owner.
      const moved = await ok(owner, "comment_reattach", {
        threadId,
        anchor: element("worker"),
      });
      assert.equal(moved.thread.anchor.elementId, "worker");
    },
  );

  await t.test(
    "a key whose person cannot read the asset gets diagram_read's refusal from every tool",
    async () => {
      const expected = withoutRequestId(
        await refused(outsider, "diagram_read", { documentId }, "not-found"),
      );
      const threadId = rita.thread.id;
      const calls = [
        ["comment_list", { assetId: documentId }],
        ["comment_read", { threadId }],
        [
          "comment_create",
          { assetId: documentId, anchor: element("root"), body: "Hi" },
        ],
        ["comment_reply", { threadId, body: "Hi" }],
        ["comment_reply", { threadId, body: "Hi", resolve: true }],
        ["comment_resolve", { threadId }],
        ["comment_reopen", { threadId }],
        ["comment_reattach", { threadId, anchor: element("root") }],
      ];
      const before = (await entryRows(threadId)).length;
      // DG-504 milestone 3: comment_create and comment_reply are keyed
      // writes, so their refusal also answers the key (a generated one here),
      // like every keyed write; the rest of the answer is the same.
      const keyed = new Set(["comment_create", "comment_reply"]);
      for (const [toolName, args] of calls) {
        const { idempotencyKey, ...answer } = withoutRequestId(
          await refused(outsider, toolName, args, "not-found"),
        );
        assert.equal(
          typeof idempotencyKey === "string",
          keyed.has(toolName),
          toolName,
        );
        assert.deepEqual(answer, expected, toolName);
      }
      // An unknown id is the same answer.
      assert.deepEqual(
        withoutRequestId(
          await refused(
            owner,
            "comment_read",
            { threadId: randomUUID() },
            "not-found",
          ),
        ),
        expected,
      );
      assert.equal((await entryRows(threadId)).length, before);
    },
  );

  await t.test("bad input is refused and writes nothing", async () => {
    const threads = async () =>
      (await db.query("SELECT count(*)::int AS n FROM comment_threads")).rows[0]
        .n;
    const n = await threads();
    const base = { assetId: documentId, body: "x" };
    // An element the diagram does not have; a mention of an unknown person;
    // a suggestion (documents only, later); an empty body.
    await refused(
      reader,
      "comment_create",
      { ...base, anchor: element("nope") },
      "invalid-request",
    );
    await refused(
      reader,
      "comment_create",
      { ...base, anchor: element("root"), mentions: [randomUUID()] },
      "invalid-request",
    );
    // A suspended person cannot be mentioned either.
    const gone = await employee("Sam Suspended");
    // Suspension as administration writes it, with triggers on: the version
    // bump, its audit row, and every session revoked (migration 009).
    await db.query("BEGIN");
    const goneVersion = (
      await db.query(
        "UPDATE subjects SET suspended_at=now(), suspended_by=$2, suspension_reason='left', admin_version=admin_version+1 WHERE id=$1 RETURNING admin_version",
        [gone.actor.id, owner.actor.id],
      )
    ).rows[0].admin_version;
    await db.query(
      "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) VALUES($1,$2,'admin.user.suspend',$3,$4,'mcp-comments-test')",
      [randomUUID(), owner.actor.id, gone.actor.id, goneVersion],
    );
    await db.query("UPDATE sessions SET revoked_at=now() WHERE subject_id=$1", [
      gone.actor.id,
    ]);
    await db.query("COMMIT");
    await refused(
      reader,
      "comment_create",
      { ...base, anchor: element("root"), mentions: [gone.actor.id] },
      "invalid-request",
    );
    await refused(
      reader,
      "comment_create",
      { ...base, anchor: element("root"), mode: "suggestion" },
      "invalid-request",
    );
    await refused(
      reader,
      "comment_create",
      { ...base, anchor: element("root"), body: "" },
      "invalid-request",
    );
    assert.equal(await threads(), n);
    // A known, active person may be mentioned.
    const mentioned = await ok(reader, "comment_create", {
      ...base,
      anchor: element("root"),
      mentions: [owner.actor.id],
    });
    assert.deepEqual(mentioned.entries[0].mentions, [owner.actor.id]);
  });

  await t.test(
    "DG-208: on a document a Reader's key comments on the publication, the opening text included",
    async () => {
      // Owner decisions 2026-10-27 (1, 5): a reader comments on a document
      // as on a diagram; the text before the first heading is `_opening`.
      const text = "Start here.\n\n# Plan {#plan}\n\nTwo steps.\n";
      const made = await ok(owner, "document_create", {
        folderId: team.id,
        title: "Plan",
        from: { kind: "text", text },
      });
      const docId = made.document.id;
      const sent = await ok(owner, "proposal_submit", {
        targetDocumentId: docId,
        submittedRevisionId: made.document.headRevisionId,
        expectedPublicationId: null,
        summary: "First publication",
      });
      // Only a person approves a document's publication, in Atlas (never
      // through MCP): the owner approves it through the review services.
      const review = createReviewServices({
        store,
        tenantId,
        clock: Date.now,
        ...compatibility,
      });
      await review.approve({
        actor: owner.actor,
        proposalId: sent.proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: made.document.headRevisionId,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({
            actor: owner.actor,
            proposalId: sent.proposal.id,
          })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const opening = {
        kind: "text",
        blockId: "_opening",
        quote: "Start here",
      };
      const ritas = await ok(reader, "comment_create", {
        assetId: docId,
        anchor: opening,
        body: "Why here?",
      });
      assert.deepEqual(ritas.thread.anchor, opening);
      assert.notEqual(ritas.thread.publicationId, null);
      await ok(other, "comment_reply", {
        threadId: ritas.thread.id,
        body: "Because.",
      });
      await refused(
        other,
        "comment_resolve",
        { threadId: ritas.thread.id },
        "forbidden",
      );
      // A draft-only passage is not the reader's; the owner's draft one is.
      const read = await ok(owner, "document_read", { documentId: docId });
      await ok(owner, "document_write", {
        documentId: docId,
        etag: read.etag,
        expectedRevisionId: read.document.headRevisionId,
        text: text.replace("Two steps.", "Two steps. Then three."),
        summary: "Draft",
        reviewBasePublicationId: read.publicationId,
      });
      const draftOnly = { kind: "text", blockId: "plan", quote: "Then three" };
      await refused(
        reader,
        "comment_create",
        { assetId: docId, anchor: draftOnly, body: "x" },
        "invalid-request",
      );
      await ok(owner, "comment_create", {
        assetId: docId,
        anchor: draftOnly,
        body: "Draft note.",
      });
      await refused(
        outsider,
        "comment_create",
        { assetId: docId, anchor: opening, body: "x" },
        "not-found",
      );
    },
  );

  await t.test(
    "DG-486: find with comments: true returns the threads the key's person may read, and only those",
    async () => {
      const ownersDraft = await ok(owner, "comment_create", {
        assetId: documentId,
        anchor: element("worker"),
        body: "Quokka concern on the draft.",
      });
      assert.equal(ownersDraft.thread.publicationId, null);
      const ritasQuestion = await ok(reader, "comment_create", {
        assetId: documentId,
        anchor: element("worker"),
        body: "A quokka question on the publication.",
      });
      assert.notEqual(ritasQuestion.thread.publicationId, null);
      const found = async (who, extra = {}) =>
        ok(who, "find", {
          verb: "search",
          query: "quokka",
          comments: true,
          ...extra,
        });
      const threads = (answer) =>
        (answer.comments ?? []).map((c) => c.threadId).sort();
      // The Reader reads the publication: her thread, never the draft's.
      const ritas = await found(reader);
      assert.deepEqual(threads(ritas), [ritasQuestion.thread.id]);
      assert.ok(!JSON.stringify(ritas).includes("draft."));
      const [hit] = ritas.comments;
      assert.equal(hit.documentId, documentId);
      assert.equal(hit.documentTitle, "Shop");
      assert.equal(hit.status, "open");
      assert.equal(hit.author, "Rita Reader");
      assert.equal(hit.stage, "all");
      assert.deepEqual(hit.part, { type: "element", id: "worker" });
      assert.equal(
        hit.link,
        `#m/doc/${documentId}&comment=${ritasQuestion.thread.id}`,
      );
      assert.match(hit.snippet, /quokka question/);
      // The owner reads both; a person without access reads none.
      assert.deepEqual(
        threads(await found(owner)),
        [ownersDraft.thread.id, ritasQuestion.thread.id].sort(),
      );
      assert.deepEqual(await found(outsider).then((a) => a.comments), []);
      // Without the argument, no comments; a catalog search or no query
      // refuses it.
      const plain = await ok(owner, "find", {
        verb: "search",
        query: "quokka",
      });
      assert.equal("comments" in plain, false);
      await refused(
        owner,
        "find",
        { verb: "search", query: "quokka", kind: "catalog", comments: true },
        "invalid-request",
      );
      await refused(
        owner,
        "find",
        { verb: "search", comments: true },
        "invalid-request",
      );
    },
  );
});
