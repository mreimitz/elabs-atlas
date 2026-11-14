import test from "node:test";
import assert from "node:assert/strict";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { toolFailure } from "../../server/managed/mcp/errors.mjs";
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
    ["listThreads", "getThread", "createThread", "reply", "updateThread"].map(
      (name) => [name, method(name)],
    ),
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
