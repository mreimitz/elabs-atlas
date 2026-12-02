import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import { pruneRequestAnswers } from "../../server/managed/request-answer-prune.mjs";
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
 * DG-521 milestone 3: the replay window. An answer younger than 7 days still
 * replays after the daily prune; one older than that is deleted, and a repeat
 * of its key is a new request. Nobody deletes a younger answer, the owner
 * included; atlas_runtime cannot delete at all, only run the prune function.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-mcp-request-keys
 */
const DIAGRAM =
  'diagram: "1"\nnodes:\n  - id: api\n    label: API\n  - id: db\n    label: Database\nedges: []\n';

test("DG-504: one Idempotency-Key across HTTP and MCP", async (t) => {
  const w = await templateWorld(t);
  const deps = w.dependencies;
  const retries = createMcpRetries({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: deps.writes,
      comments: deps.comments,
    }),
    // As routes/mcp.mjs passes it: the store, and the reads a generic
    // key's replay checks again as the person.
    retries: Object.freeze({
      find: (args) => retries.find(args),
      record: (args) => retries.record(args),
      readDocument: (args) => deps.reads.getDocument(args),
      readFolder: (args) => deps.reads.getFolder(args),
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

  // DG-64 S3b: a key is the person's own on every DG-504 create. Person B
  // sending person A's Idempotency-Key with A's very request, over HTTP,
  // MCP or the generic pre-milestone-3 MCP key space, never gets A's
  // stored answer: B's request runs as B's own (or B's own access refuses
  // it), and A's stored row stays as it was.
  await t.test(
    "a key is the person's own: another person's same key and request over HTTP or MCP creates their own folder, thread and reply, or is refused by their own access, and the first person's stored answer is untouched",
    async () => {
      const keyRows = async (key) =>
        (
          await w.db.query(
            "SELECT actor_id, operation, fingerprint, result, created_at FROM idempotency_results WHERE key=$1 ORDER BY actor_id, operation",
            [key],
          )
        ).rows;
      const rowsOf = async (key, who) =>
        (await keyRows(key)).filter((row) => row.actor_id === who.actor.id);
      const actorsOf = async (key) =>
        (await keyRows(key)).map((row) => row.actor_id).sort();
      const assertNotFound = (response) => {
        assert.equal(response.status, 404, response.body);
        assert.equal(response.json.code, "not-found");
      };
      const refusedTool = (result) => {
        assert.equal(result.ok, false, JSON.stringify(result.value));
        assert.equal(result.value.code, "not-found");
      };
      const alice = w.owner,
        bob = w.author,
        eve = w.stranger;

      // Folders, in each person's own Personal tree (owners may be omitted
      // there, so the HTTP body and folder_create's input are one request).
      const personalRoot = async (who) => {
        const personal = await call(w.port, "/api/v1/personal", {
          headers: w.headers(who),
        });
        assert.equal(personal.status, 200, personal.body);
        return personal.json.root.id;
      };
      const aliceRoot = await personalRoot(alice),
        bobRoot = await personalRoot(bob);
      const folderBody = (parentId, name) => ({
        parentId,
        name,
        accessMode: "inherited",
        grants: [],
      });
      const folderKey = randomUUID();
      const alices = await keyedPost(
        alice,
        "/api/v1/folders",
        folderBody(aliceRoot, "Same child"),
        folderKey,
      );
      assert.equal(alices.status, 201, alices.body);
      const alicesRow = await rowsOf(folderKey, alice);
      assert.equal(alicesRow.length, 1);
      assert.equal(alicesRow[0].result.folderId, alices.json.id);
      let before = await snapshot();
      // Bob and Eve send Alice's key with her very request, over HTTP and
      // MCP: their own access refuses it; nothing is replayed or kept.
      for (const who of [bob, eve]) {
        assertNotFound(
          await keyedPost(
            who,
            "/api/v1/folders",
            folderBody(aliceRoot, "Same child"),
            folderKey,
          ),
        );
        const refused = await tool(who, "folder_create", {
          parentId: aliceRoot,
          name: "Same child",
          idempotencyKey: folderKey,
        });
        refusedTool(refused);
        assert.equal(refused.value.folder, undefined);
      }
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await actorsOf(folderKey), [alice.actor.id]);
      // The same key on a create Bob may make runs as his own, neither
      // Alice's replay nor a conflict with her request; each replays only
      // their own.
      const bobs = await keyedPost(
        bob,
        "/api/v1/folders",
        folderBody(bobRoot, "Same child"),
        folderKey,
      );
      assert.equal(bobs.status, 201, bobs.body);
      assert.notEqual(bobs.json.id, alices.json.id);
      assert.equal((await snapshot()).folders, before.folders + 1);
      before = await snapshot();
      const bobsMcpAgain = await tool(bob, "folder_create", {
        parentId: bobRoot,
        name: "Same child",
        idempotencyKey: folderKey,
      });
      assert.equal(bobsMcpAgain.ok, true, JSON.stringify(bobsMcpAgain.value));
      assert.equal(bobsMcpAgain.value.folder.id, bobs.json.id);
      const alicesAgain = await keyedPost(
        alice,
        "/api/v1/folders",
        folderBody(aliceRoot, "Same child"),
        folderKey,
      );
      assert.equal(alicesAgain.status, 201, alicesAgain.body);
      assert.equal(alicesAgain.json.id, alices.json.id);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(
        await actorsOf(folderKey),
        [alice.actor.id, bob.actor.id].sort(),
      );
      assert.deepEqual(await rowsOf(folderKey, alice), alicesRow);

      // Over MCP first: Alice keys a folder; Bob's same call is refused by
      // his access, and his own create under her key is his.
      const mcpFolderKey = randomUUID();
      const alicesMcp = await tool(alice, "folder_create", {
        parentId: aliceRoot,
        name: "Same MCP child",
        idempotencyKey: mcpFolderKey,
      });
      assert.equal(alicesMcp.ok, true, JSON.stringify(alicesMcp.value));
      const alicesMcpRow = await rowsOf(mcpFolderKey, alice);
      before = await snapshot();
      refusedTool(
        await tool(bob, "folder_create", {
          parentId: aliceRoot,
          name: "Same MCP child",
          idempotencyKey: mcpFolderKey,
        }),
      );
      assertNotFound(
        await keyedPost(
          bob,
          "/api/v1/folders",
          folderBody(aliceRoot, "Same MCP child"),
          mcpFolderKey,
        ),
      );
      assert.deepEqual(await snapshot(), before);
      const bobsMcp = await tool(bob, "folder_create", {
        parentId: bobRoot,
        name: "Same MCP child",
        idempotencyKey: mcpFolderKey,
      });
      assert.equal(bobsMcp.ok, true, JSON.stringify(bobsMcp.value));
      assert.equal(bobsMcp.value.replayed, undefined);
      assert.notEqual(bobsMcp.value.folder.id, alicesMcp.value.folder.id);
      assert.equal((await snapshot()).folders, before.folders + 1);
      assert.deepEqual(await rowsOf(mcpFolderKey, alice), alicesMcpRow);
      // The generic key space: a key Alice's folder_create kept as
      // `mcp.write` replays for her alone; Bob's same call is refused by
      // his access, never answered with her pins.
      const legacyKey = randomUUID();
      const legacyArgs = { parentId: aliceRoot, name: "Legacy child" };
      await retries.record({
        actor: alice.actor,
        key: legacyKey,
        request: { version: 1, tool: "folder_create", arguments: legacyArgs },
        tool: "folder_create",
        value: { folder: alicesMcp.value.folder },
      });
      const alicesLegacyRow = await rowsOf(legacyKey, alice);
      assert.deepEqual(
        alicesLegacyRow.map((row) => row.operation),
        ["mcp.write"],
      );
      before = await snapshot();
      const bobsLegacy = await tool(bob, "folder_create", {
        ...legacyArgs,
        idempotencyKey: legacyKey,
      });
      refusedTool(bobsLegacy);
      assert.equal(bobsLegacy.value.replayed, undefined);
      assert.equal(bobsLegacy.value.folder, undefined);
      assert.deepEqual(await snapshot(), before);
      const alicesLegacy = await tool(alice, "folder_create", {
        ...legacyArgs,
        idempotencyKey: legacyKey,
      });
      assert.equal(alicesLegacy.value.replayed, true);
      assert.equal(alicesLegacy.value.folder.id, alicesMcp.value.folder.id);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await rowsOf(legacyKey, alice), alicesLegacyRow);
      assert.deepEqual(await actorsOf(legacyKey), [alice.actor.id]);

      // Comment threads: a diagram in Brand, which Alice owns and Bob
      // contributes to; Eve cannot read it.
      const diagram = (
        await w.content.create({
          actor: alice.actor,
          input: {
            folderId: w.brand.id,
            title: "Keyed per person",
            kind: "diagram",
            yaml: DIAGRAM,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const threadsPath = `/api/v1/documents/${diagram.id}/comments`;
      const threadBody = {
        anchor: { kind: "element", elementId: "api" },
        anchorLabel: "Node api",
        mode: "comment",
        body: "Same thread.",
      };
      const threadKey = randomUUID();
      const alicesThread = await keyedPost(
        alice,
        threadsPath,
        threadBody,
        threadKey,
      );
      assert.equal(alicesThread.status, 201, alicesThread.body);
      const alicesThreadRow = await rowsOf(threadKey, alice);
      assert.equal(
        alicesThreadRow[0].result.threadId,
        alicesThread.json.thread.id,
      );
      before = await snapshot();
      const bobsThread = await keyedPost(
        bob,
        threadsPath,
        threadBody,
        threadKey,
      );
      assert.equal(bobsThread.status, 201, bobsThread.body);
      assert.notEqual(bobsThread.json.thread.id, alicesThread.json.thread.id);
      assert.equal((await snapshot()).threads, before.threads + 1);
      // Bob's MCP retry of his HTTP request replays his thread, not hers.
      before = await snapshot();
      const bobsThreadMcp = await tool(bob, "comment_create", {
        assetId: diagram.id,
        ...threadBody,
        idempotencyKey: threadKey,
      });
      assert.equal(bobsThreadMcp.ok, true, JSON.stringify(bobsThreadMcp.value));
      assert.equal(bobsThreadMcp.value.thread.id, bobsThread.json.thread.id);
      const alicesThreadMcp = await tool(alice, "comment_create", {
        assetId: diagram.id,
        ...threadBody,
        idempotencyKey: threadKey,
      });
      assert.equal(
        alicesThreadMcp.ok,
        true,
        JSON.stringify(alicesThreadMcp.value),
      );
      assert.equal(
        alicesThreadMcp.value.thread.id,
        alicesThread.json.thread.id,
      );
      assertNotFound(await keyedPost(eve, threadsPath, threadBody, threadKey));
      const eveThread = await tool(eve, "comment_create", {
        assetId: diagram.id,
        ...threadBody,
        idempotencyKey: threadKey,
      });
      refusedTool(eveThread);
      assert.equal(eveThread.value.thread, undefined);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(
        await actorsOf(threadKey),
        [alice.actor.id, bob.actor.id].sort(),
      );
      assert.deepEqual(await rowsOf(threadKey, alice), alicesThreadRow);
      // Over MCP first: Alice's key, first used by Bob over MCP.
      const mcpThreadKey = randomUUID();
      const alicesMcpThread = await tool(alice, "comment_create", {
        assetId: diagram.id,
        ...threadBody,
        body: "Same MCP thread.",
        idempotencyKey: mcpThreadKey,
      });
      assert.equal(
        alicesMcpThread.ok,
        true,
        JSON.stringify(alicesMcpThread.value),
      );
      const alicesMcpThreadRow = await rowsOf(mcpThreadKey, alice);
      const bobsMcpThread = await tool(bob, "comment_create", {
        assetId: diagram.id,
        ...threadBody,
        body: "Same MCP thread.",
        idempotencyKey: mcpThreadKey,
      });
      assert.equal(bobsMcpThread.ok, true, JSON.stringify(bobsMcpThread.value));
      assert.equal(bobsMcpThread.value.replayed, undefined);
      assert.notEqual(
        bobsMcpThread.value.thread.id,
        alicesMcpThread.value.thread.id,
      );
      assert.deepEqual(await rowsOf(mcpThreadKey, alice), alicesMcpThreadRow);
      // The generic key space: Alice's kept comment_create is not Bob's.
      const legacyThreadKey = randomUUID();
      const legacyThreadArgs = {
        assetId: diagram.id,
        ...threadBody,
        body: "Legacy thread.",
      };
      const alicesThreadValue = { ...alicesMcpThread.value };
      delete alicesThreadValue.idempotencyKey;
      await retries.record({
        actor: alice.actor,
        key: legacyThreadKey,
        request: {
          version: 1,
          tool: "comment_create",
          arguments: legacyThreadArgs,
        },
        tool: "comment_create",
        value: alicesThreadValue,
      });
      const alicesLegacyThreadRow = await rowsOf(legacyThreadKey, alice);
      before = await snapshot();
      const bobsLegacyThread = await tool(bob, "comment_create", {
        ...legacyThreadArgs,
        idempotencyKey: legacyThreadKey,
      });
      assert.equal(
        bobsLegacyThread.ok,
        true,
        JSON.stringify(bobsLegacyThread.value),
      );
      assert.equal(bobsLegacyThread.value.replayed, undefined);
      assert.notEqual(
        bobsLegacyThread.value.thread.id,
        alicesMcpThread.value.thread.id,
      );
      assert.equal((await snapshot()).threads, before.threads + 1);
      // Alice's same call replays her kept pins, and writes nothing.
      before = await snapshot();
      const alicesLegacyThread = await tool(alice, "comment_create", {
        ...legacyThreadArgs,
        idempotencyKey: legacyThreadKey,
      });
      assert.equal(
        alicesLegacyThread.ok,
        true,
        JSON.stringify(alicesLegacyThread.value),
      );
      assert.equal(alicesLegacyThread.value.replayed, true);
      assert.equal(
        alicesLegacyThread.value.thread.id,
        alicesMcpThread.value.thread.id,
      );
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(
        await rowsOf(legacyThreadKey, alice),
        alicesLegacyThreadRow,
      );

      // Replies: on Alice's thread, which both may answer.
      const threadId = alicesThread.json.thread.id;
      const entriesPath = `/api/v1/comments/${threadId}/entries`;
      const replyBody = { body: "Same reply." };
      const replyKey = randomUUID();
      const alicesReply = await keyedPost(
        alice,
        entriesPath,
        replyBody,
        replyKey,
      );
      assert.equal(alicesReply.status, 201, alicesReply.body);
      const alicesReplyRow = await rowsOf(replyKey, alice);
      assert.equal(alicesReplyRow[0].result.entryId, alicesReply.json.id);
      before = await snapshot();
      const bobsReply = await keyedPost(bob, entriesPath, replyBody, replyKey);
      assert.equal(bobsReply.status, 201, bobsReply.body);
      assert.notEqual(bobsReply.json.id, alicesReply.json.id);
      assert.equal((await snapshot()).entries, before.entries + 1);
      before = await snapshot();
      const bobsReplyMcp = await tool(bob, "comment_reply", {
        threadId,
        ...replyBody,
        idempotencyKey: replyKey,
      });
      assert.equal(bobsReplyMcp.ok, true, JSON.stringify(bobsReplyMcp.value));
      assert.equal(bobsReplyMcp.value.entry.id, bobsReply.json.id);
      const alicesReplyMcp = await tool(alice, "comment_reply", {
        threadId,
        ...replyBody,
        idempotencyKey: replyKey,
      });
      assert.equal(alicesReplyMcp.value.entry.id, alicesReply.json.id);
      assertNotFound(await keyedPost(eve, entriesPath, replyBody, replyKey));
      const eveReply = await tool(eve, "comment_reply", {
        threadId,
        ...replyBody,
        idempotencyKey: replyKey,
      });
      refusedTool(eveReply);
      assert.equal(eveReply.value.entry, undefined);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(
        await actorsOf(replyKey),
        [alice.actor.id, bob.actor.id].sort(),
      );
      assert.deepEqual(await rowsOf(replyKey, alice), alicesReplyRow);
      // Over MCP first, and the generic key space.
      const mcpReplyKey = randomUUID();
      const mcpReplyArgs = { threadId, body: "Same MCP reply." };
      const alicesMcpReply = await tool(alice, "comment_reply", {
        ...mcpReplyArgs,
        idempotencyKey: mcpReplyKey,
      });
      assert.equal(
        alicesMcpReply.ok,
        true,
        JSON.stringify(alicesMcpReply.value),
      );
      const alicesMcpReplyRow = await rowsOf(mcpReplyKey, alice);
      const bobsMcpReply = await tool(bob, "comment_reply", {
        ...mcpReplyArgs,
        idempotencyKey: mcpReplyKey,
      });
      assert.equal(bobsMcpReply.ok, true, JSON.stringify(bobsMcpReply.value));
      assert.equal(bobsMcpReply.value.replayed, undefined);
      assert.notEqual(
        bobsMcpReply.value.entry.id,
        alicesMcpReply.value.entry.id,
      );
      assert.deepEqual(await rowsOf(mcpReplyKey, alice), alicesMcpReplyRow);
      const legacyReplyKey = randomUUID();
      const legacyReplyArgs = { threadId, body: "Legacy reply." };
      const alicesReplyValue = { ...alicesMcpReply.value };
      delete alicesReplyValue.idempotencyKey;
      await retries.record({
        actor: alice.actor,
        key: legacyReplyKey,
        request: {
          version: 1,
          tool: "comment_reply",
          arguments: legacyReplyArgs,
        },
        tool: "comment_reply",
        value: alicesReplyValue,
      });
      const alicesLegacyReplyRow = await rowsOf(legacyReplyKey, alice);
      before = await snapshot();
      const bobsLegacyReply = await tool(bob, "comment_reply", {
        ...legacyReplyArgs,
        idempotencyKey: legacyReplyKey,
      });
      assert.equal(
        bobsLegacyReply.ok,
        true,
        JSON.stringify(bobsLegacyReply.value),
      );
      assert.equal(bobsLegacyReply.value.replayed, undefined);
      assert.notEqual(
        bobsLegacyReply.value.entry.id,
        alicesMcpReply.value.entry.id,
      );
      assert.equal((await snapshot()).entries, before.entries + 1);
      // Alice's same call replays her kept pins, and writes nothing.
      before = await snapshot();
      const alicesLegacyReply = await tool(alice, "comment_reply", {
        ...legacyReplyArgs,
        idempotencyKey: legacyReplyKey,
      });
      assert.equal(
        alicesLegacyReply.ok,
        true,
        JSON.stringify(alicesLegacyReply.value),
      );
      assert.equal(alicesLegacyReply.value.replayed, true);
      assert.equal(
        alicesLegacyReply.value.entry.id,
        alicesMcpReply.value.entry.id,
      );
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(
        await rowsOf(legacyReplyKey, alice),
        alicesLegacyReplyRow,
      );
    },
  );

  await t.test(
    "DG-521: an answer inside the 7-day window still replays after the prune; an older one is gone and its key is a new request; atlas_runtime cannot delete",
    async () => {
      const personal = await call(w.port, "/api/v1/personal", {
        headers: w.headers(w.owner),
      });
      assert.equal(personal.status, 200, personal.body);
      const parentId = personal.json.root.id;
      const folder = (name) => ({
        parentId,
        name,
        accessMode: "inherited",
        grants: [],
      });
      const youngKey = randomUUID();
      const oldKey = randomUUID();
      const young = await keyedPost(
        w.owner,
        "/api/v1/folders",
        folder("Kept answer"),
        youngKey,
      );
      assert.equal(young.status, 201, young.body);
      const old = await keyedPost(
        w.owner,
        "/api/v1/folders",
        folder("Expired answer"),
        oldKey,
      );
      assert.equal(old.status, 201, old.body);
      const backdate = async (key) => {
        // Only the test moves a row's clock back: triggers off for this
        // transaction (superuser), so the UPDATE refusal does not apply.
        await w.db.query("BEGIN");
        try {
          await w.db.query("SET LOCAL session_replication_role = replica");
          const moved = await w.db.query(
            "UPDATE idempotency_results SET created_at = clock_timestamp() - interval '8 days' WHERE key=$1",
            [key],
          );
          assert.equal(moved.rowCount, 1);
          await w.db.query("COMMIT");
        } catch (error) {
          await w.db.query("ROLLBACK");
          throw error;
        }
      };
      await backdate(oldKey);
      // Before the prune, the expired key still binds its first request.
      const early = await keyedPost(
        w.owner,
        "/api/v1/folders",
        folder("Another name"),
        oldKey,
      );
      assert.equal(early.status, 409, early.body);
      const refused = async (sql, params = []) => {
        await w.db.query("SAVEPOINT refused");
        try {
          await assert.rejects(w.db.query(sql, params), { code: "23514" });
        } finally {
          await w.db.query("ROLLBACK TO SAVEPOINT refused");
        }
      };
      // The owner cannot delete a young answer, update any answer, or
      // empty the table.
      await w.db.query("BEGIN");
      try {
        await refused("DELETE FROM idempotency_results WHERE key=$1", [
          youngKey,
        ]);
        await refused("DELETE FROM idempotency_results");
        await refused(
          "UPDATE idempotency_results SET created_at=created_at WHERE key=$1",
          [oldKey],
        );
        await refused("TRUNCATE idempotency_results");
      } finally {
        await w.db.query("ROLLBACK");
      }
      const keys = async () =>
        (
          await w.db.query(
            "SELECT key FROM idempotency_results WHERE key = ANY($1) ORDER BY key",
            [[youngKey, oldKey]],
          )
        ).rows.map((row) => row.key);
      assert.deepEqual(await keys(), [youngKey, oldKey].sort());

      const before = await count("idempotency_results");
      assert.deepEqual(await pruneRequestAnswers({ store: w.store }), {
        pruned: 1,
      });
      assert.equal(await count("idempotency_results"), before - 1);
      assert.deepEqual(await keys(), [youngKey]);
      assert.deepEqual(await pruneRequestAnswers({ store: w.store }), {
        pruned: 0,
      });

      // The young answer replays and writes nothing.
      const kept = await snapshot();
      const replay = await keyedPost(
        w.owner,
        "/api/v1/folders",
        folder("Kept answer"),
        youngKey,
      );
      assert.equal(replay.status, 201, replay.body);
      assert.equal(replay.json.id, young.json.id);
      assert.deepEqual(await snapshot(), kept);
      // The expired key is a new request now.
      const fresh = await keyedPost(
        w.owner,
        "/api/v1/folders",
        folder("Another name"),
        oldKey,
      );
      assert.equal(fresh.status, 201, fresh.body);
      assert.notEqual(fresh.json.id, old.json.id);
      assert.equal((await snapshot()).folders, kept.folders + 1);
      assert.deepEqual(await operations(oldKey), ["folder.create"]);

      // atlas_runtime, with the deployed grants: no DELETE or TRUNCATE, only
      // the prune function, which still keeps young answers.
      const createdRole = !(
        await w.db.query("SELECT 1 FROM pg_roles WHERE rolname='atlas_runtime'")
      ).rowCount;
      if (createdRole) await w.db.query("CREATE ROLE atlas_runtime NOLOGIN");
      try {
        await w.db.query(
          readFileSync(
            new URL(
              "../../infra/azure/sql/20-runtime-grants.sql",
              import.meta.url,
            ),
            "utf8",
          ),
        );
        await backdate(youngKey);
        await w.db.query("BEGIN");
        try {
          await w.db.query("SET LOCAL ROLE atlas_runtime");
          for (const sql of [
            "DELETE FROM idempotency_results",
            "TRUNCATE idempotency_results",
          ]) {
            await w.db.query("SAVEPOINT denied");
            await assert.rejects(w.db.query(sql), { code: "42501" });
            await w.db.query("ROLLBACK TO SAVEPOINT denied");
          }
          const pruned = await w.db.query(
            "SELECT public.prune_idempotency_results(1000)::int AS n",
          );
          assert.equal(pruned.rows[0].n, 1);
          // The backdated answer is gone; the expired key's new answer,
          // written above, is young and kept.
          assert.deepEqual(await keys(), [oldKey]);
          // The batch is clamped inside the function.
          const clamped = await w.db.query(
            "SELECT public.prune_idempotency_results(-5)::int AS n",
          );
          assert.equal(clamped.rows[0].n, 0);
        } finally {
          await w.db.query("ROLLBACK");
        }
        assert.deepEqual(await keys(), [youngKey, oldKey].sort());
      } finally {
        if (createdRole)
          await w.db.query(
            "DROP OWNED BY atlas_runtime; DROP ROLE atlas_runtime",
          );
      }
    },
  );
});
