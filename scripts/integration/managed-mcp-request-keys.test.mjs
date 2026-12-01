import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";

/**
 * DG-504 milestone 3 on PostgreSQL: one Idempotency-Key across HTTP and MCP.
 * A folder, a comment thread or a reply created over HTTP with a key, then
 * asked for over MCP with the same key and the same request, answers the
 * first item and writes nothing (and the other way round); another request
 * under the key is MCP `conflict`. A keyed comment_reply with resolve whose
 * key already saved a reply resolves nothing again. The registry is the one
 * routes/mcp.mjs builds from the composed adapters, with the generic retry
 * store composition passes.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-mcp-request-keys
 */
const DIAGRAM =
  'diagram: "1"\nnodes:\n  - id: api\n    label: API\n  - id: db\n    label: Database\nedges: []\n';

test("DG-504: one Idempotency-Key across HTTP and MCP", async (t) => {
  const w = await templateWorld(t);
  const deps = w.dependencies;
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: deps.writes,
      comments: deps.comments,
    }),
    retries: createMcpRetries({
      store: w.store,
      tenantId,
      clock: Date.now,
      administratorEvidence: w.administratorEvidence,
    }),
  });
  const tool = async (who, name, args) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
      {
        actor: who.actor,
        bodyBytes: Buffer.byteLength(JSON.stringify(args)) + 256,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  const keyedPost = (who, path, json, key) =>
    call(w.port, path, {
      method: "POST",
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      }),
      body: JSON.stringify(json),
    });
  const count = async (table) =>
    (await w.db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
  const snapshot = async () => ({
    folders: await count("folders"),
    threads: await count("comment_threads"),
    entries: await count("comment_entries"),
    audit: await count("audit"),
    outbox: await count("event_outbox"),
  });
  const operations = async (key) =>
    (
      await w.db.query(
        "SELECT operation FROM idempotency_results WHERE key=$1 ORDER BY operation",
        [key],
      )
    ).rows.map((row) => row.operation);

  const diagram = (
    await w.content.create({
      actor: w.owner.actor,
      input: {
        folderId: w.brand.id,
        title: "Keyed comments",
        kind: "diagram",
        yaml: DIAGRAM,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;

  await t.test(
    "folder: HTTP first, then MCP with the same key and request answers the first folder; another request is conflict",
    async () => {
      // The owner's own Personal tree: owners may be omitted there, so the
      // HTTP body and folder_create's CreateFolder input are the same request.
      const personal = await call(w.port, "/api/v1/personal", {
        headers: w.headers(w.owner),
      });
      assert.equal(personal.status, 200, personal.body);
      const parentId = personal.json.root.id;
      const key = randomUUID();
      const body = {
        parentId,
        name: "Keyed over HTTP",
        accessMode: "inherited",
        grants: [],
      };
      const route = await keyedPost(w.owner, "/api/v1/folders", body, key);
      assert.equal(route.status, 201, route.body);
      const before = await snapshot();
      const mcp = await tool(w.owner, "folder_create", {
        parentId,
        name: "Keyed over HTTP",
        idempotencyKey: key,
      });
      assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
      assert.equal(mcp.value.folder.id, route.json.id);
      assert.equal(mcp.value.folder.name, "Keyed over HTTP");
      assert.equal(mcp.value.idempotencyKey, key);
      assert.deepEqual(await snapshot(), before);
      const other = await tool(w.owner, "folder_create", {
        parentId,
        name: "Another name",
        idempotencyKey: key,
      });
      assert.equal(other.ok, false);
      assert.equal(other.value.code, "conflict");
      assert.equal(other.value.idempotencyKey, key);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await operations(key), ["folder.create"]);
      // The other way round: MCP first, then HTTP.
      const mcpKey = randomUUID();
      const made = await tool(w.owner, "folder_create", {
        parentId,
        name: "Keyed over MCP",
        idempotencyKey: mcpKey,
      });
      assert.equal(made.ok, true, JSON.stringify(made.value));
      const afterMcp = await snapshot();
      const again = await keyedPost(
        w.owner,
        "/api/v1/folders",
        { ...body, name: "Keyed over MCP" },
        mcpKey,
      );
      assert.equal(again.status, 201, again.body);
      assert.equal(again.json.id, made.value.folder.id);
      assert.deepEqual(await snapshot(), afterMcp);
    },
  );

  await t.test(
    "comment thread and reply: HTTP first, then MCP with the same key answers the first thread and reply; another request is conflict",
    async () => {
      const threadKey = randomUUID();
      const threadBody = {
        anchor: { kind: "element", elementId: "api" },
        anchorLabel: "Node api",
        mode: "comment",
        body: "Keyed thread.",
      };
      const route = await keyedPost(
        w.owner,
        `/api/v1/documents/${diagram.id}/comments`,
        threadBody,
        threadKey,
      );
      assert.equal(route.status, 201, route.body);
      const threadId = route.json.thread.id;
      const before = await snapshot();
      const mcp = await tool(w.owner, "comment_create", {
        assetId: diagram.id,
        ...threadBody,
        idempotencyKey: threadKey,
      });
      assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
      assert.equal(mcp.value.thread.id, threadId);
      assert.equal(mcp.value.idempotencyKey, threadKey);
      assert.deepEqual(await snapshot(), before);
      const otherThread = await tool(w.owner, "comment_create", {
        assetId: diagram.id,
        ...threadBody,
        body: "Another thread.",
        idempotencyKey: threadKey,
      });
      assert.equal(otherThread.ok, false);
      assert.equal(otherThread.value.code, "conflict");
      assert.deepEqual(await snapshot(), before);

      const replyKey = randomUUID();
      const reply = await keyedPost(
        w.author,
        `/api/v1/comments/${threadId}/entries`,
        { body: "Keyed reply." },
        replyKey,
      );
      assert.equal(reply.status, 201, reply.body);
      const afterReply = await snapshot();
      const mcpReply = await tool(w.author, "comment_reply", {
        threadId,
        body: "Keyed reply.",
        idempotencyKey: replyKey,
      });
      assert.equal(mcpReply.ok, true, JSON.stringify(mcpReply.value));
      assert.equal(mcpReply.value.entry.id, reply.json.id);
      assert.equal(mcpReply.value.idempotencyKey, replyKey);
      assert.deepEqual(await snapshot(), afterReply);
      const otherReply = await tool(w.author, "comment_reply", {
        threadId,
        body: "Another reply.",
        idempotencyKey: replyKey,
      });
      assert.equal(otherReply.ok, false);
      assert.equal(otherReply.value.code, "conflict");
      assert.deepEqual(await snapshot(), afterReply);
      assert.deepEqual(await operations(threadKey), ["comment.thread.create"]);
      assert.deepEqual(await operations(replyKey), ["comment.reply"]);
    },
  );

  await t.test(
    "a keyed comment_reply with resolve, repeated after the thread was reopened, answers the first reply and resolves nothing again",
    async () => {
      const opened = await tool(w.owner, "comment_create", {
        assetId: diagram.id,
        anchor: { kind: "element", elementId: "db" },
        body: "Please fix.",
      });
      assert.equal(opened.ok, true, JSON.stringify(opened.value));
      const threadId = opened.value.thread.id;
      const key = randomUUID();
      const args = {
        threadId,
        body: "Fixed.",
        resolve: true,
        idempotencyKey: key,
      };
      const first = await tool(w.owner, "comment_reply", args);
      assert.equal(first.ok, true, JSON.stringify(first.value));
      assert.equal(first.value.thread.thread.status, "resolved");
      const reopened = await tool(w.owner, "comment_reopen", { threadId });
      assert.equal(reopened.ok, true, JSON.stringify(reopened.value));
      const before = await snapshot();
      const again = await tool(w.owner, "comment_reply", args);
      assert.equal(again.ok, true, JSON.stringify(again.value));
      assert.equal(again.value.entry.id, first.value.entry.id);
      assert.equal(again.value.idempotencyKey, key);
      // Not resolved again: the thread stays open, nothing was written.
      assert.equal(again.value.thread.thread.status, "open");
      assert.deepEqual(await snapshot(), before);
      // Another reply under that key is conflict before any resolve.
      const other = await tool(w.owner, "comment_reply", {
        ...args,
        body: "Something else.",
      });
      assert.equal(other.ok, false);
      assert.equal(other.value.code, "conflict");
      assert.deepEqual(await snapshot(), before);
    },
  );
});
