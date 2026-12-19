import test from "node:test";
import assert from "node:assert/strict";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { toolError, toolFailure } from "../../server/managed/mcp/errors.mjs";
import * as commentRoutes from "../../server/managed/routes/comments.mjs";

const { commentError } = commentRoutes;

const THREAD = "00000000-0000-4000-8000-000000000040";
const ASSET = "00000000-0000-4000-8000-000000000002";
const actor = { id: "actor" };

function build(overrides = {}) {
  const calls = [];
  const method = (name) => async (input) => {
    calls.push([name, input]);
    if (overrides[name]) return overrides[name](input);
    return { ok: name };
  };
  const comments = Object.fromEntries(
    [
      "listThreads",
      "getThread",
      "createThread",
      "reply",
      "updateThread",
      "earlierReply",
    ].map((name) => [name, method(name)]),
  );
  const stub = {};
  const tools = new Map(
    createManagedTools({
      reads: stub,
      writes: stub,
      history: stub,
      deletions: stub,
      comments,
    })
      .filter((entry) => entry.name.startsWith("comment_"))
      .map((entry) => [entry.name, entry]),
  );
  const run = (name, args, state = {}) =>
    tools.get(name).run({ actor, args, requestId: "req-1", state });
  return { calls, tools, run };
}

test("the seven comment tools are defined with closed input schemas", () => {
  const { tools } = build();
  assert.deepEqual(
    [...tools.keys()],
    [
      "comment_list",
      "comment_read",
      "comment_create",
      "comment_reply",
      "comment_resolve",
      "comment_reopen",
      "comment_reattach",
    ],
  );
  for (const entry of tools.values()) {
    assert.equal(entry.inputSchema.type, "object", entry.name);
    assert.equal(entry.inputSchema.additionalProperties, false, entry.name);
    assert.ok(entry.inputSchema.required.length > 0, entry.name);
  }
});

test("every write stores via mcp as the key's person; reads pass no via", async () => {
  const { calls, run } = build();
  const anchor = { kind: "element", elementId: "api" };
  await run("comment_create", { assetId: ASSET, anchor, body: "Why?" });
  await run("comment_reply", { threadId: THREAD, body: "Because." });
  await run("comment_list", { assetId: ASSET, status: "all" });
  await run("comment_read", { threadId: THREAD });
  await run("comment_resolve", { threadId: THREAD, note: "done" });
  await run("comment_reopen", { threadId: THREAD });
  await run("comment_reattach", { threadId: THREAD, anchor });
  const byName = Object.fromEntries(calls.map(([n, i]) => [n, i]));
  assert.equal(byName.createThread.via, "mcp");
  assert.equal(byName.reply.via, "mcp");
  assert.equal(byName.createThread.actor, actor);
  assert.equal(byName.createThread.documentId, ASSET);
  assert.equal(byName.listThreads.status, "all");
  for (const [name, input] of calls) {
    assert.equal(input.actor, actor, name);
    if (["listThreads", "getThread", "updateThread"].includes(name))
      assert.equal(Object.hasOwn(input, "via"), false, name);
  }
  assert.deepEqual(
    calls.filter(([n]) => n === "updateThread").map(([, i]) => i.status),
    ["resolved", "open", undefined],
  );
});

test("reply with resolve resolves first, so a refused resolve saves no reply", async () => {
  const forbidden = build({
    updateThread: () => {
      throw new StoreError("forbidden");
    },
  });
  await assert.rejects(
    forbidden.run("comment_reply", {
      threadId: THREAD,
      body: "Fixed.",
      resolve: true,
    }),
    (error) => commentError(error).status === 403,
  );
  assert.deepEqual(
    forbidden.calls.map(([n]) => n),
    ["updateThread"],
  );
  // A body the service would refuse never touches the thread.
  const bad = build();
  await assert.rejects(
    bad.run("comment_reply", { threadId: THREAD, body: "  ", resolve: true }),
    (error) => error.code === "invalid-input",
  );
  assert.deepEqual(bad.calls, []);
});

test("a reply that fails after the resolve says the thread stays resolved", async () => {
  const { tools, run } = build({
    reply: () => {
      throw new StoreError("capacity-exceeded");
    },
  });
  const state = {};
  await assert.rejects(
    run("comment_reply", { threadId: THREAD, body: "x", resolve: true }, state),
  );
  assert.match(tools.get("comment_reply").errorExtra(state).hint, /resolved/);
  assert.deepEqual(tools.get("comment_reply").errorExtra({}), {});
});

test("without a comment adapter no comment tool is offered; with one all seven", () => {
  const stub = {};
  const base = { reads: stub, writes: stub, history: stub, deletions: stub };
  const names = (extra) =>
    createManagedTools({ ...base, ...extra })
      .map((t) => t.name)
      .filter((n) => n.startsWith("comment_"));
  assert.deepEqual(names({}), []);
  assert.equal(names({ comments: stub }).length, 7);
});

test("every comment tool maps failures like the comment routes", () => {
  const { tools } = build();
  assert.equal(tools.size, 7);
  for (const entry of tools.values()) {
    assert.equal(entry.mapError, commentError, entry.name);
    for (const [code, status, error] of [
      ["not-found", 404, "not-found"],
      ["forbidden", 403, "forbidden"],
      ["invalid-input", 400, "invalid-request"],
    ]) {
      const failure = toolFailure(new StoreError(code), entry.mapError);
      assert.equal(failure.status, status, `${entry.name} ${code}`);
      assert.equal(failure.code, error, `${entry.name} ${code}`);
    }
  }
});

test("write comment tools allow the comment routes' body plus the envelope", () => {
  const { tools } = build();
  const limit = tools.get("comment_create").maxBodyBytes;
  // The comment routes' JSON_BODY_BYTES; read off the namespace so a build
  // without that export fails this assertion instead of failing to link.
  const routeLimit = commentRoutes.JSON_BODY_BYTES;
  assert.equal(typeof routeLimit, "number", "route exports JSON_BODY_BYTES");
  assert.ok(limit > routeLimit, "envelope added on top of the route limit");
  for (const name of [
    "comment_create",
    "comment_reply",
    "comment_resolve",
    "comment_reopen",
    "comment_reattach",
  ])
    assert.equal(tools.get(name).maxBodyBytes, limit, name);
});

// DG-504 milestone 3: comment_create and comment_reply pass the call's key to
// the comment service (protocol.mjs puts it in the arguments), and a keyed
// reply with resolve asks for the earlier reply before it resolves.
test("DG-504: comment_create and comment_reply pass the key to the comment service", async () => {
  const { calls, run } = build();
  const anchor = { kind: "element", elementId: "api" };
  await run("comment_create", {
    assetId: ASSET,
    anchor,
    body: "Why?",
    idempotencyKey: "key-1",
  });
  await run("comment_reply", {
    threadId: THREAD,
    body: "Because.",
    idempotencyKey: "key-2",
  });
  const byName = Object.fromEntries(calls.map(([n, i]) => [n, i]));
  assert.equal(byName.createThread.idempotencyKey, "key-1");
  assert.equal(byName.reply.idempotencyKey, "key-2");
  // Without resolve the earlier reply is the service's own lookup.
  assert.equal(byName.earlierReply, undefined);
});

test("DG-504: a keyed reply with resolve whose key saved a reply answers it and resolves nothing again", async () => {
  const entry = { id: "entry-1", body: "Fixed." };
  const thread = { thread: { id: THREAD, status: "resolved" }, entries: [] };
  const { calls, run } = build({
    earlierReply: () => entry,
    getThread: () => thread,
  });
  const answer = await run("comment_reply", {
    threadId: THREAD,
    body: "Fixed.",
    mentions: [],
    resolve: true,
    idempotencyKey: "key-3",
  });
  assert.deepEqual(answer, { entry, thread });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["earlierReply", "getThread"],
  );
  assert.deepEqual(calls[0][1], {
    actor,
    threadId: THREAD,
    body: "Fixed.",
    mentions: [],
    idempotencyKey: "key-3",
  });
});

test("DG-504: a keyed reply with resolve and no earlier reply resolves, then replies with the key", async () => {
  const { calls, run } = build({ earlierReply: () => null });
  await run("comment_reply", {
    threadId: THREAD,
    body: "Fixed.",
    resolve: true,
    idempotencyKey: "key-4",
  });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["earlierReply", "updateThread", "reply"],
  );
  assert.equal(calls[2][1].idempotencyKey, "key-4");
  // An unkeyed reply with resolve never asks for an earlier reply.
  calls.length = 0;
  await run("comment_reply", { threadId: THREAD, body: "x", resolve: true });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["updateThread", "reply"],
  );
});

// DG-229: the comment tools describe the story anchors; the service's refusals
// answer as the routes do.
test("DG-229: a malformed story anchor answers invalid-request; a linked section's part comment-on-source with the source story", async () => {
  const { tools } = build();
  const create = tools.get("comment_create");
  const answer = (error, mapError) => {
    const result = toolError(error, { mapError, requestId: "req-1" });
    assert.equal(result.isError, true);
    return JSON.parse(result.content[0].text);
  };
  const malformed = answer(new StoreError("invalid-input"), create.mapError);
  assert.equal(malformed.code, "invalid-request");
  for (const name of ["comment_create", "comment_reattach"]) {
    const entry = tools.get(name);
    const refusal = new StoreError("comment-on-source");
    refusal.source = "ws/00000000-0000-4000-8000-000000000003";
    refusal.sectionId = "se-why";
    const failure = toolFailure(refusal, entry.mapError);
    assert.deepEqual(
      [failure.status, failure.code],
      [409, "comment-on-source"],
    );
    assert.match(
      failure.message,
      /ws\/00000000-0000-4000-8000-000000000003#se-why/,
    );
    const body = answer(refusal, entry.mapError);
    assert.equal(body.code, "comment-on-source", name);
    assert.equal(body.source, "ws/00000000-0000-4000-8000-000000000003");
    assert.equal(body.sectionId, "se-why");
    assert.match(body.hint, /source story/);
  }
  // The tool descriptions say where such a comment goes.
  assert.match(create.description, /slide, scene or connection/);
  assert.match(
    JSON.stringify(create.inputSchema.properties.anchor),
    /comment-on-source/,
  );
});
