// DG-335: the lock, thread and inbox facades
// (server/managed/mcp/collaboration-tools.mjs): their convention, schemas,
// dispatch to the route adapters and error mapping. The inbox services'
// API-key admission is scripts/tests/managed-inbox-api-key.test.mjs.
// The permission and refusal parity with the HTTP routes is the DB test
// scripts/integration/managed-mcp-collaboration.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  collaborationTools,
  inboxFacade,
  lockFacade,
  threadFacade,
} from "../../server/managed/mcp/collaboration-tools.mjs";
import {
  facadeProblems,
  TOOL_ERROR_CODES,
} from "../../server/managed/mcp/facades.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { lockError } from "../../server/managed/routes/locks.mjs";
import { commentError } from "../../server/managed/routes/comments.mjs";
import {
  domainError,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { mcpAdapter } from "../../server/managed/routes/mcp.mjs";
import { mcpInboxAdapter } from "../../server/managed/routes/inbox.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const DOC = "11111111-1111-4111-8111-111111111111";
const THREAD = "22222222-2222-4222-8222-222222222222";
const PERSON = "33333333-3333-4333-8333-333333333333";
const ACTOR = Object.freeze({ id: PERSON, credential: "api-key" });

function recorder(names, answers = {}) {
  const calls = [];
  const adapter = Object.fromEntries(
    names.map((name) => [
      name,
      async (input) => {
        calls.push([name, input]);
        return name in answers ? answers[name] : { name };
      },
    ]),
  );
  return { adapter, calls };
}
const LOCK_METHODS = [
  "get",
  "acquire",
  "release",
  "requestTakeover",
  "answer",
  "takeover",
];
const THREAD_METHODS = [
  "acceptSuggestion",
  "rejectSuggestion",
  "markRead",
  "setMute",
];
const INBOX_METHODS = ["list", "unread", "markRead", "markAllRead"];
const ENTRY = "44444444-4444-4444-8444-444444444444";

const run = (tool, args) =>
  tool.run({ actor: ACTOR, args, requestId: "req-1", state: {} });

test("lock and thread follow the facade convention in group comments", () => {
  const lock = lockFacade({ locks: {}, maxBodyBytes: 1 });
  const thread = threadFacade({ comments: {}, maxBodyBytes: 1 });
  assert.deepEqual(facadeProblems(lock), []);
  assert.deepEqual(facadeProblems(thread), []);
  assert.deepEqual(Object.keys(lock.facade.verbs), [
    "get",
    "acquire",
    "release",
    "request-takeover",
    "answer",
    "take-over",
  ]);
  assert.deepEqual(Object.keys(thread.facade.verbs), [
    "accept",
    "reject",
    "mark-read",
    "mute",
  ]);
  for (const tool of [lock, thread]) {
    assert.equal(tool.group, "comments");
    assert.equal(tool.annotations.readOnlyHint, false);
    assert.equal(tool.annotations.destructiveHint, false);
    for (const spec of Object.values(tool.facade.verbs))
      for (const code of spec.errors)
        assert.ok(TOOL_ERROR_CODES.includes(code), code);
  }
  // Only the lock read is a read; every other verb is a write for the
  // read-only grace, the budget and the command audit.
  assert.equal(lock.writeFor({ verb: "get", documentId: DOC }), false);
  for (const verb of ["acquire", "release", "take-over"])
    assert.equal(lock.writeFor({ verb, documentId: DOC }), true, verb);
  for (const verb of ["accept", "reject", "mark-read", "mute"])
    assert.equal(thread.writeFor({ verb, threadId: THREAD }), true, verb);
  assert.equal(lock.costFor({ verb: "get", documentId: DOC }), 1);
  assert.equal(lock.costFor({ verb: "acquire", documentId: DOC }), 2);
  assert.equal(thread.costFor({ verb: "accept", threadId: THREAD }), 3);
  assert.equal(thread.costFor({ verb: "mute", threadId: THREAD }), 1);
  assert.equal(lock.cost, 2);
  assert.equal(thread.cost, 3);
  assert.match(lock.description, /- answer \(write\): .*Errors: .*conflict/);
  assert.match(thread.description, /- accept \(write\): .*suggestion-stale/);
});

test("each verb's arguments are its own and validated before any call", () => {
  const lock = compileInput(
    lockFacade({ locks: {}, maxBodyBytes: 1 }).inputSchema,
  ).validate;
  const thread = compileInput(
    threadFacade({ comments: {}, maxBodyBytes: 1 }).inputSchema,
  ).validate;
  assert.equal(lock({ verb: "get", documentId: DOC }), true);
  assert.equal(lock({ verb: "get" }), false);
  assert.equal(lock({ verb: "get", documentId: "not-a-uuid" }), false);
  // answer needs requestedBy and handOver; no other verb takes them.
  assert.equal(
    lock({ verb: "answer", documentId: DOC, handOver: true }),
    false,
  );
  assert.equal(
    lock({
      verb: "answer",
      documentId: DOC,
      requestedBy: PERSON,
      handOver: "yes",
    }),
    false,
  );
  assert.equal(
    lock({ verb: "acquire", documentId: DOC, handOver: true }),
    false,
  );
  assert.equal(lock({ verb: "unlock", documentId: DOC }), false);
  assert.equal(thread({ verb: "mute", threadId: THREAD }), false);
  assert.equal(thread({ verb: "mute", threadId: THREAD, muted: false }), true);
  assert.equal(thread({ verb: "accept", threadId: THREAD, note: "no" }), false);
  assert.equal(thread({ verb: "reject", threadId: THREAD, note: null }), true);
  assert.equal(
    thread({ verb: "reject", threadId: THREAD, note: "x".repeat(4001) }),
    false,
  );
});

test("lock verbs call the lock adapter as the key's person", async () => {
  const { adapter, calls } = recorder(LOCK_METHODS, { release: null });
  const lock = lockFacade({ locks: adapter, maxBodyBytes: 1 });
  assert.deepEqual(await run(lock, { verb: "get", documentId: DOC }), {
    verb: "get",
    name: "get",
  });
  await run(lock, { verb: "acquire", documentId: DOC });
  assert.deepEqual(await run(lock, { verb: "release", documentId: DOC }), {
    verb: "release",
    documentId: DOC,
    released: true,
  });
  await run(lock, { verb: "request-takeover", documentId: DOC });
  await run(lock, {
    verb: "answer",
    documentId: DOC,
    requestedBy: PERSON,
    handOver: false,
  });
  await run(lock, { verb: "take-over", documentId: DOC });
  assert.deepEqual(calls, [
    ["get", { actor: ACTOR, documentId: DOC }],
    ["acquire", { actor: ACTOR, documentId: DOC, requestId: "req-1" }],
    ["release", { actor: ACTOR, documentId: DOC, requestId: "req-1" }],
    ["requestTakeover", { actor: ACTOR, documentId: DOC }],
    [
      "answer",
      {
        actor: ACTOR,
        documentId: DOC,
        requestedBy: PERSON,
        handOver: false,
        requestId: "req-1",
      },
    ],
    ["takeover", { actor: ACTOR, documentId: DOC, requestId: "req-1" }],
  ]);
});

test("thread verbs call the comment adapter; accept is an MCP revision", async () => {
  const state = { lastReadAt: null, muted: true };
  const { adapter, calls } = recorder(THREAD_METHODS, {
    markRead: state,
    setMute: state,
  });
  const thread = threadFacade({ comments: adapter, maxBodyBytes: 1 });
  await run(thread, { verb: "accept", threadId: THREAD });
  await run(thread, { verb: "reject", threadId: THREAD });
  await run(thread, { verb: "reject", threadId: THREAD, note: "Not now." });
  assert.deepEqual(await run(thread, { verb: "mark-read", threadId: THREAD }), {
    verb: "mark-read",
    threadId: THREAD,
    ...state,
  });
  await run(thread, { verb: "mute", threadId: THREAD, muted: true });
  assert.deepEqual(calls, [
    [
      "acceptSuggestion",
      { actor: ACTOR, threadId: THREAD, requestId: "req-1", via: "mcp" },
    ],
    [
      "rejectSuggestion",
      { actor: ACTOR, threadId: THREAD, requestId: "req-1" },
    ],
    [
      "rejectSuggestion",
      { actor: ACTOR, threadId: THREAD, requestId: "req-1", note: "Not now." },
    ],
    ["markRead", { actor: ACTOR, threadId: THREAD }],
    ["setMute", { actor: ACTOR, threadId: THREAD, muted: true }],
  ]);
});

test("failures map through the routes' own mappers", () => {
  const lock = lockFacade({ locks: {}, maxBodyBytes: 1 });
  const thread = threadFacade({ comments: {}, maxBodyBytes: 1 });
  assert.equal(lock.mapErrorFor({ verb: "acquire" }), lockError);
  assert.equal(thread.mapErrorFor({ verb: "accept" }), commentError);
  const forbidden = lockError(new StoreError("forbidden"));
  assert.deepEqual(
    [forbidden.status, forbidden.code, forbidden.message],
    [403, "forbidden", "You may not edit this document."],
  );
  const stale = commentError(new StoreError("suggestion-stale"));
  assert.deepEqual([stale.status, stale.code], [409, "suggestion-stale"]);
});

test("composition offers each facade only with its adapter; mcpAdapter fails closed", () => {
  const envelope = (bytes) => bytes + 16 * 1024;
  assert.deepEqual(
    collaborationTools({ envelope }).map((tool) => tool.name),
    [],
  );
  assert.deepEqual(
    collaborationTools({ envelope, locks: {}, comments: {} }).map((tool) => [
      tool.name,
      tool.maxBodyBytes,
    ]),
    [
      ["lock", 1024 + 16 * 1024],
      ["thread", 64 * 1024 + 16 * 1024],
    ],
  );
  const base = mcpBase();
  assert.doesNotThrow(() => mcpAdapter(base));
  for (const name of LOCK_METHODS) {
    const locks = recorder(LOCK_METHODS).adapter;
    delete locks[name];
    assert.throws(() => mcpAdapter({ ...base, locks }), /Invalid managed MCP/);
  }
  for (const name of THREAD_METHODS) {
    const comments = { ...base.comments };
    delete comments[name];
    assert.throws(
      () => mcpAdapter({ ...base, comments }),
      /Invalid managed MCP/,
      name,
    );
  }
});

test("inbox follows the facade convention in group comments", () => {
  const inbox = inboxFacade({ inbox: {}, maxBodyBytes: 1 });
  assert.deepEqual(facadeProblems(inbox), []);
  assert.equal(inbox.name, "inbox");
  assert.equal(inbox.group, "comments");
  assert.equal(inbox.annotations.destructiveHint, false);
  // DG-488: the Home reads weigh 2, the heaviest verb.
  assert.equal(inbox.cost, 2);
  assert.deepEqual(Object.keys(inbox.facade.verbs), [
    "list",
    "unread",
    "mark-read",
    "mark-all-read",
    // DG-335 E2a: the person's own notification choices.
    "watch",
    "set-watch",
    "settings",
    "set-settings",
    // DG-488: the Home reads.
    "needs",
    "since",
    // DG-493: the person's own pins on Home.
    "pins",
    "set-pins",
    // DG-491: Home's setup facts.
    "setup",
  ]);
  for (const [verb, write, cost = 1] of [
    ["list", false],
    ["unread", false],
    ["mark-read", true],
    ["mark-all-read", true],
    ["watch", false],
    ["set-watch", true],
    ["settings", false],
    ["set-settings", true],
    ["needs", false, 2],
    ["since", false, 2],
    ["pins", false],
    ["set-pins", true],
    ["setup", false],
  ]) {
    assert.equal(inbox.writeFor({ verb }), write, verb);
    assert.equal(inbox.costFor({ verb }), cost, verb);
    for (const code of inbox.facade.verbs[verb].errors)
      assert.ok(TOOL_ERROR_CODES.includes(code), `${verb} ${code}`);
  }
  assert.ok(inbox.facade.verbs["mark-read"].errors.includes("not-found"));
  assert.ok(inbox.facade.verbs.list.errors.includes("invalid-cursor"));
});

test("inbox arguments are validated before any call", async () => {
  const { adapter, calls } = recorder(INBOX_METHODS);
  const tool = inboxFacade({ inbox: adapter, maxBodyBytes: 1 });
  const validate = compileInput(tool.inputSchema).validate;
  assert.equal(validate({ verb: "mark-read", entryId: ENTRY }), true);
  assert.equal(validate({ verb: "mark-read" }), false);
  assert.equal(validate({ verb: "mark-read", entryId: "x" }), false);
  assert.equal(validate({ verb: "unread", entryId: ENTRY }), false);
  assert.equal(validate({ verb: "mark-all-read", limit: 1 }), false);
  assert.equal(validate({ verb: "list", limit: 20 }), true);
  assert.equal(validate({ verb: "list", entryId: ENTRY }), false);
  assert.deepEqual(calls, []);
});

test("inbox verbs call the MCP inbox adapter as the key's person", async () => {
  const { adapter, calls } = recorder(INBOX_METHODS, {
    unread: { unread: 3, more: false },
    markRead: null,
    markAllRead: null,
  });
  const tool = inboxFacade({ inbox: adapter, maxBodyBytes: 1 });
  assert.deepEqual(await run(tool, { verb: "unread" }), {
    verb: "unread",
    unread: 3,
    more: false,
  });
  assert.deepEqual(await run(tool, { verb: "mark-read", entryId: ENTRY }), {
    verb: "mark-read",
    entryId: ENTRY,
    read: true,
  });
  assert.deepEqual(await run(tool, { verb: "mark-all-read" }), {
    verb: "mark-all-read",
    allRead: true,
  });
  assert.deepEqual(calls, [
    ["unread", { actor: ACTOR }],
    ["markRead", { actor: ACTOR, entryId: ENTRY }],
    ["markAllRead", { actor: ACTOR }],
  ]);
});

// DG-488 step 5: the Home reads on the inbox facade.
test("inbox needs and since take bounded arguments, refused before any call", () => {
  const { adapter, calls } = recorder([...INBOX_METHODS, "needs", "since"]);
  const tool = inboxFacade({ inbox: adapter, maxBodyBytes: 1 });
  const validate = compileInput(tool.inputSchema).validate;
  assert.equal(validate({ verb: "needs" }), true);
  assert.equal(validate({ verb: "needs", limit: 5 }), false);
  assert.equal(validate({ verb: "needs", cursor: "c" }), false);
  assert.equal(validate({ verb: "since" }), true);
  assert.equal(validate({ verb: "since", limit: 1 }), true);
  assert.equal(validate({ verb: "since", limit: 20 }), true);
  for (const limit of [0, 21, 100, 2.5, "5", null])
    assert.equal(validate({ verb: "since", limit }), false, String(limit));
  assert.equal(validate({ verb: "since", cursor: "c" }), false);
  assert.equal(validate({ verb: "since", entryId: ENTRY }), false);
  // The since bound narrows limit for since alone: list keeps 1 to 100.
  assert.equal(validate({ verb: "list", limit: 100 }), true);
  assert.equal(validate({ verb: "list", limit: 101 }), false);
  assert.deepEqual(calls, []);
});

test("inbox needs and since call the adapter's Home reads as the key's person", async () => {
  const needsPage = { items: [], total: 0 };
  const sincePage = { items: [], since: "2026-11-30T00:00:00.000Z", total: 0 };
  const { adapter, calls } = recorder([...INBOX_METHODS, "needs", "since"], {
    needs: needsPage,
    since: sincePage,
  });
  const tool = inboxFacade({ inbox: adapter, maxBodyBytes: 1 });
  assert.deepEqual(await run(tool, { verb: "needs" }), {
    verb: "needs",
    ...needsPage,
  });
  assert.deepEqual(await run(tool, { verb: "since" }), {
    verb: "since",
    ...sincePage,
  });
  await run(tool, { verb: "since", limit: 12 });
  assert.deepEqual(calls, [
    ["needs", { actor: ACTOR }],
    ["since", { actor: ACTOR, limit: 5 }],
    ["since", { actor: ACTOR, limit: 12 }],
  ]);
  // An adapter without the Home reads answers as the routes without it: 503.
  const bare = inboxFacade({
    inbox: recorder(INBOX_METHODS).adapter,
    maxBodyBytes: 1,
  });
  for (const verb of ["needs", "since"])
    await assert.rejects(run(bare, { verb }), { code: "unavailable" });
});

test("the MCP inbox adapter reads Home with apiKey true and never moves the mark", async () => {
  const calls = [];
  const service = (name) => async (input) => {
    calls.push([name, input]);
    return { name };
  };
  const home = {
    needs: { needs: service("needs") },
    since: { since: service("since"), markSeen: service("markSeen") },
  };
  const paging = { pagination: { begin() {}, page() {} }, tenantId: "t" };
  const inbox = recorder(INBOX_METHODS).adapter;
  const adapter = mcpInboxAdapter({ inbox, ...paging, home });
  assert.equal(adapter.markSeen, undefined);
  await adapter.needs({ actor: ACTOR });
  await adapter.since({ actor: ACTOR, limit: 7 });
  const tool = inboxFacade({ inbox: adapter, maxBodyBytes: 1 });
  await run(tool, { verb: "needs" });
  await run(tool, { verb: "since" });
  assert.deepEqual(calls, [
    ["needs", { actor: ACTOR, apiKey: true }],
    ["since", { actor: ACTOR, limit: 7, apiKey: true }],
    ["needs", { actor: ACTOR, apiKey: true }],
    ["since", { actor: ACTOR, limit: 5, apiKey: true }],
  ]);
  assert.ok(!calls.some(([name]) => name === "markSeen"));
  // Without home, or with only one of the two reads, neither verb is carried.
  for (const partial of [
    undefined,
    { needs: home.needs },
    { since: home.since },
  ]) {
    const without = mcpInboxAdapter({ inbox, ...paging, home: partial });
    assert.equal(without.needs, undefined);
    assert.equal(without.since, undefined);
  }
});

// DG-491 step 2: Home's setup facts on the inbox facade.
test("inbox setup takes no argument and calls the adapter's setup read as the key's person", async () => {
  const facts = {
    signedIn: true,
    hasKey: true,
    ownsAsset: false,
    follows: true,
    hidden: false,
  };
  const { adapter, calls } = recorder([...INBOX_METHODS, "setup"], {
    setup: facts,
  });
  const tool = inboxFacade({ inbox: adapter, maxBodyBytes: 1 });
  const validate = compileInput(tool.inputSchema).validate;
  assert.equal(validate({ verb: "setup" }), true);
  for (const extra of [{ limit: 5 }, { cursor: "c" }, { entryId: ENTRY }])
    assert.equal(validate({ verb: "setup", ...extra }), false);
  assert.deepEqual(calls, []);
  assert.deepEqual(await run(tool, { verb: "setup" }), {
    verb: "setup",
    ...facts,
  });
  assert.deepEqual(calls, [["setup", { actor: ACTOR }]]);
  assert.equal(tool.mapErrorFor({ verb: "setup" }), domainError);
  // An adapter without the setup read answers as the route without it: 503.
  const bare = inboxFacade({
    inbox: recorder(INBOX_METHODS).adapter,
    maxBodyBytes: 1,
  });
  await assert.rejects(run(bare, { verb: "setup" }), { code: "unavailable" });
});

test("the MCP inbox adapter reads the setup facts with apiKey true and never hides", async () => {
  const calls = [];
  const service = (name) => async (input) => {
    calls.push([name, input]);
    return { name };
  };
  const setup = { setup: service("setup"), hide: service("hide") };
  const paging = { pagination: { begin() {}, page() {} }, tenantId: "t" };
  const inbox = recorder(INBOX_METHODS).adapter;
  const adapter = mcpInboxAdapter({ inbox, ...paging, setup });
  assert.equal(adapter.hide, undefined);
  await adapter.setup({ actor: ACTOR });
  await run(inboxFacade({ inbox: adapter, maxBodyBytes: 1 }), {
    verb: "setup",
  });
  assert.deepEqual(calls, [
    ["setup", { actor: ACTOR, apiKey: true }],
    ["setup", { actor: ACTOR, apiKey: true }],
  ]);
  // Without the setup services the verb is not carried.
  for (const partial of [undefined, { hide: setup.hide }])
    assert.equal(
      mcpInboxAdapter({ inbox, ...paging, setup: partial }).setup,
      undefined,
    );
});

test("inbox failures map like the /me/inbox routes", () => {
  const inbox = inboxFacade({ inbox: {}, maxBodyBytes: 1 });
  assert.equal(inbox.mapErrorFor({ verb: "list" }), domainError);
  assert.equal(inbox.mapErrorFor({ verb: "unread" }), domainError);
  assert.equal(inbox.mapErrorFor({ verb: "mark-read" }), writeError);
  assert.equal(inbox.mapErrorFor({ verb: "mark-all-read" }), writeError);
  assert.equal(inbox.mapErrorFor({ verb: "needs" }), domainError);
  assert.equal(inbox.mapErrorFor({ verb: "since" }), domainError);
  const missing = writeError(new StoreError("not-found"));
  assert.deepEqual([missing.status, missing.code], [404, "not-found"]);
});

test("composition offers the inbox facade only with its adapter; mcpAdapter fails closed", () => {
  const envelope = (bytes) => bytes + 16 * 1024;
  assert.deepEqual(
    collaborationTools({ envelope, inbox: {} }).map((tool) => tool.name),
    ["inbox"],
  );
  const base = mcpBase();
  const inbox = () => ({
    ...recorder(INBOX_METHODS).adapter,
    pagination: { begin() {}, page() {} },
    tenantId: "tenant",
  });
  assert.doesNotThrow(() => mcpAdapter({ ...base, mcpInbox: inbox() }));
  for (const name of [...INBOX_METHODS, "pagination", "tenantId"]) {
    const partial = inbox();
    delete partial[name];
    assert.throws(
      () => mcpAdapter({ ...base, mcpInbox: partial }),
      /Invalid managed MCP/,
      name,
    );
  }
});

test("the contract lists the three facades with their operations and actions", () => {
  const mcp = contract["x-managed-mcp"];
  const byId = new Map();
  for (const methods of Object.values(contract.paths))
    for (const operation of Object.values(methods))
      if (operation?.operationId) byId.set(operation.operationId, operation);
  for (const name of ["lock", "thread", "inbox"]) {
    const entry = mcp.tools.find((tool) => tool.name === name);
    assert.equal(entry.group, "comments", name);
    assert.deepEqual(entry.actions, [
      "mcp.connect",
      ...new Set(
        entry.operations.map((id) => byId.get(id)["x-authorization-action"]),
      ),
    ]);
  }
  assert.ok(mcp.facades.offered.includes("lock"));
  assert.ok(mcp.facades.offered.includes("thread"));
  assert.ok(mcp.facades.offered.includes("inbox"));
  for (const family of ["locks", "suggestions"])
    assert.ok(!mcp.exclusions.planned.some((e) => e.family === family));
});

/** A minimal valid mcpAdapter configuration with the lock and comment adapters. */
function mcpBase() {
  const any = new Proxy(
    {},
    {
      get: (target, key) =>
        key === "then" ? undefined : key in target ? target[key] : () => {},
    },
  );
  const paged = {
    pagination: { begin() {}, page() {} },
    tenantId: "tenant",
  };
  const pagedAny = new Proxy(paged, {
    get: (target, key) =>
      key === "then" ? undefined : key in target ? target[key] : () => {},
  });
  return {
    authenticateBearer: async () => ({}),
    reads: pagedAny,
    writes: any,
    history: pagedAny,
    deletions: pagedAny,
    personal: pagedAny,
    proposals: pagedAny,
    moves: any,
    comments: {
      ...Object.fromEntries(
        ["listThreads", "createThread", "getThread", "reply", "updateThread"]
          .concat(THREAD_METHODS)
          .map((name) => [name, async () => ({})]),
      ),
    },
    locks: recorder(LOCK_METHODS).adapter,
  };
}
