// DG-335 deliverable E2a: the activity and trash facades
// (server/managed/mcp/activity-trash-tools.mjs) and the inbox facade's
// notification choice verbs, reached only through the composed registry and
// the composition. Per verb: the adapter call the route makes, the route's
// error mapper (so a refusal is the route's status and code), and the
// argument bounds; plus the composition wiring and the contract entries. The
// parity with the HTTP routes on PostgreSQL is the DB test
// scripts/integration/managed-mcp-activity-trash.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import {
  facadeProblems,
  TOOL_ERROR_CODES,
} from "../../server/managed/mcp/facades.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { classifyMessage } from "../../server/managed/mcp/protocol.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { NOTIFICATION_EVENTS } from "../../server/managed/notification-services.mjs";
import { viewedBy } from "../../server/managed/mcp/stats-tools.mjs";
import { restoreDeletedFolderError } from "../../server/managed/routes/deleted.mjs";
import {
  domainError,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const ID = (n) =>
  `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const DOC = ID(1);
const OTHER = ID(2);
const FOLDER = ID(3);
const PUBLICATION = ID(4);
const REVISION = ID(5);
const PERSON = ID(7);
const TENANT = ID(8);
const ETAG = '"f-1"';
const ACTOR = Object.freeze({
  id: PERSON,
  credential: "api-key",
  sessionId: "key-1",
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 60_000,
});

const pagination = createCursorPagination(
  createCursorCodec({ keys: [{ id: "unit", key: Buffer.alloc(32, 7) }] }),
);
const paged = { pagination, tenantId: TENANT };
const page = (items) => ({
  items,
  nextPosition: null,
  exhausted: true,
  policyVersion: "1",
});

/** Fake adapters, each method recording its call and answering as the route's adapter. */
function recorder({ fail = {} } = {}) {
  const calls = [];
  const method = (name, value) => async (input) => {
    calls.push([name, input]);
    if (fail[name]) throw fail[name];
    return structuredClone(value);
  };
  return {
    calls,
    activity: {
      assetActivity: method("assetActivity", { documentId: DOC, days: [] }),
      personalActivity: method("personalActivity", { days: [] }),
    },
    viewStats: {
      ...paged,
      forDocuments: method("forDocuments", { window: "30d", items: [] }),
      recent: method("recent", page([{ documentId: DOC }])),
    },
    usedIn: { ...paged, usedIn: method("usedIn", page([{ id: OTHER }])) },
    readerMarks: { visit: method("visit", { first: true, changes: [] }) },
    deletions: {
      ...paged,
      listDeletedFolders: method("listDeletedFolders", page([{ id: FOLDER }])),
      getDeletedFolder: method("getDeletedFolder", {
        value: { id: FOLDER, name: "Old" },
        etag: ETAG,
      }),
      restoreDeletedFolder: method("restoreDeletedFolder", {
        value: { id: FOLDER, name: "Old" },
        etag: '"f-2"',
      }),
    },
    inbox: {
      ...paged,
      list: method("list", page([])),
      unread: method("unread", { unread: 0, more: false }),
      markRead: method("markRead", null),
      markAllRead: method("markAllRead", null),
      watch: method("watch", { state: "default" }),
      setWatch: method("setWatch", { state: "mute" }),
      settings: method("settings", {
        offEvents: [],
        email: "off",
        emailAvailable: false,
      }),
      setSettings: method("setSettings", {
        offEvents: ["mention"],
        email: "daily",
        emailAvailable: true,
      }),
    },
  };
}
const READS = new Proxy(
  {},
  { get: (target, key) => (key === "then" ? undefined : () => ({})) },
);
function tools(adapters) {
  const registry = createManagedTools({
    reads: READS,
    writes: READS,
    activity: adapters.activity,
    viewStats: adapters.viewStats,
    usedIn: adapters.usedIn,
    readerMarks: adapters.readerMarks,
    deletions: adapters.deletions,
    inbox: adapters.inbox,
  });
  const byName = (name) => registry.find((tool) => tool.name === name);
  return {
    activity: byName("activity"),
    trash: byName("trash"),
    inbox: byName("inbox"),
  };
}
const run = (tool, args) =>
  tool.run({ actor: ACTOR, args, requestId: "req-1", state: {} });
const valid = (tool, args) => compileInput(tool.inputSchema).validate(args);
/** The route's answer for `error`: status and code, as the HTTP client sees it. */
const answer = (mapper, error) => {
  const { status, code } = publicError(mapper(error));
  return { status, code };
};

test("activity and trash follow the convention in group documents", () => {
  const all = tools(recorder());
  const expected = {
    activity: ["document", "mine", "views", "used-in", "visit", "recent"],
    trash: ["folders", "folder", "restore-folder"],
  };
  for (const [name, verbs] of Object.entries(expected)) {
    const tool = all[name];
    assert.ok(tool, name);
    assert.deepEqual(facadeProblems(tool), [], name);
    assert.equal(tool.group, "documents");
    assert.equal(groupOf(name), "documents");
    assert.deepEqual(Object.keys(tool.facade.verbs), verbs);
    for (const spec of Object.values(tool.facade.verbs))
      for (const code of spec.errors)
        assert.ok(TOOL_ERROR_CODES.includes(code), `${name} ${code}`);
    assert.equal(tool.annotations.readOnlyHint, false, name);
  }
  // visit records a view and moves the person's marks: a write.
  for (const verb of ["document", "mine", "views", "used-in", "recent"])
    assert.equal(all.activity.writeFor({ verb }), false, verb);
  assert.equal(all.activity.writeFor({ verb: "visit" }), true);
  assert.equal(all.trash.writeFor({ verb: "folders" }), false);
  assert.equal(all.trash.writeFor({ verb: "folder" }), false);
  assert.equal(all.trash.writeFor({ verb: "restore-folder" }), true);
  // DG-488 (4.19.0) appended Home's reads needs and since after them.
  // DG-493 appended pins and set-pins; DG-491 (5.15.0) appended Home's setup
  // facts.
  assert.deepEqual(Object.keys(all.inbox.facade.verbs).slice(-9), [
    "watch",
    "set-watch",
    "settings",
    "set-settings",
    "needs",
    "since",
    "pins",
    "set-pins",
    "setup",
  ]);
  assert.equal(all.inbox.writeFor({ verb: "setup" }), false);
  assert.equal(all.inbox.writeFor({ verb: "needs" }), false);
  assert.equal(all.inbox.writeFor({ verb: "since" }), false);
  assert.equal(all.inbox.writeFor({ verb: "watch" }), false);
  assert.equal(all.inbox.writeFor({ verb: "settings" }), false);
  assert.equal(all.inbox.writeFor({ verb: "set-watch" }), true);
  assert.equal(all.inbox.writeFor({ verb: "set-settings" }), true);
});

test("activity reads call the stats, views and Used in adapters as the routes do", async () => {
  const adapters = recorder();
  const { activity } = tools(adapters);
  assert.deepEqual(
    await run(activity, { verb: "document", documentId: DOC, window: "7d" }),
    { verb: "document", documentId: DOC, days: [] },
  );
  assert.deepEqual(await run(activity, { verb: "mine" }), {
    verb: "mine",
    days: [],
  });
  assert.deepEqual(
    await run(activity, { verb: "views", documentIds: [DOC, OTHER] }),
    { verb: "views", window: "30d", items: [] },
  );
  const usedIn = await run(activity, {
    verb: "used-in",
    documentId: DOC,
    limit: 5,
  });
  assert.deepEqual(usedIn, {
    verb: "used-in",
    items: [{ id: OTHER }],
    nextCursor: null,
  });
  assert.deepEqual(adapters.calls, [
    ["assetActivity", { actor: ACTOR, documentId: DOC, window: "7d" }],
    ["personalActivity", { actor: ACTOR, window: undefined }],
    [
      "forDocuments",
      { actor: ACTOR, documentIds: [DOC, OTHER], window: undefined },
    ],
    ["usedIn", { actor: ACTOR, documentId: DOC, position: null, limit: 5 }],
  ]);
  // DG-593: an empty page that continues keeps its cursor, so it is not the end.
  const continuing = recorder();
  continuing.usedIn.usedIn = async () => ({
    items: [],
    nextPosition: { i: OTHER, t: "YQ" },
    exhausted: false,
    policyVersion: "1",
  });
  const { items, nextCursor } = await run(tools(continuing).activity, {
    verb: "used-in",
    documentId: DOC,
  });
  assert.deepEqual(items, []);
  assert.equal(typeof nextCursor, "string");
  for (const verb of ["document", "mine", "views", "used-in"])
    assert.equal(activity.mapErrorFor({ verb }), domainError, verb);
});

test("activity reads refuse as their routes: not-found, forbidden, unavailable", async () => {
  for (const [verb, method, args] of [
    ["document", "assetActivity", { documentId: DOC }],
    ["mine", "personalActivity", {}],
    ["views", "forDocuments", { documentIds: [DOC] }],
    ["used-in", "usedIn", { documentId: DOC }],
    ["recent", "recent", {}],
  ])
    for (const code of ["not-found", "forbidden", "invalid-input"]) {
      const error = new StoreError(code);
      const adapters = recorder({ fail: { [method]: error } });
      const { activity } = tools(adapters);
      await assert.rejects(run(activity, { verb, ...args }), error);
      assert.deepEqual(
        answer(activity.mapErrorFor({ verb }), error),
        answer(domainError, error),
        `${verb} ${code}`,
      );
    }
  // A composition without an adapter: the route's 503.
  const { activity } = tools({ ...recorder(), viewStats: undefined });
  const missing = await run(activity, {
    verb: "views",
    documentIds: [DOC],
  }).catch((error) => error);
  assert.deepEqual(answer(domainError, missing), {
    status: 503,
    code: "service-unavailable",
  });
});

test("activity arguments are bounded before any call", () => {
  const { activity } = tools(recorder());
  assert.equal(valid(activity, { verb: "document", documentId: DOC }), true);
  assert.equal(valid(activity, { verb: "document", documentId: "d" }), false);
  assert.equal(valid(activity, { verb: "document" }), false);
  assert.equal(valid(activity, { verb: "mine", window: "365d" }), true);
  for (const window of ["0d", "30", "1w", "1000d", "-1d"])
    assert.equal(valid(activity, { verb: "mine", window }), false, window);
  assert.equal(valid(activity, { verb: "views", documentIds: [] }), false);
  assert.equal(
    valid(activity, {
      verb: "views",
      documentIds: Array.from({ length: 101 }, () => DOC),
    }),
    false,
  );
  assert.equal(
    valid(activity, {
      verb: "views",
      documentIds: Array.from({ length: 100 }, () => DOC),
    }),
    true,
  );
  assert.equal(
    valid(activity, { verb: "used-in", documentId: DOC, limit: 0 }),
    false,
  );
  assert.equal(
    valid(activity, { verb: "visit", documentId: DOC, source: "link" }),
    false,
  );
  assert.equal(valid(activity, { verb: "nope" }), false);
});

// DG-487: recent is GET /api/v1/me/recent through the same view statistics adapter, paged with
// the route's sealed cursor (purpose me.recent, bound to kind and by), and it records no view.
test("recent calls the view statistics adapter's recent as GET /me/recent does and records no view", async () => {
  const adapters = recorder();
  const { activity } = tools(adapters);
  assert.deepEqual(await run(activity, { verb: "recent" }), {
    verb: "recent",
    items: [{ documentId: DOC }],
    nextCursor: null,
  });
  await run(activity, {
    verb: "recent",
    kind: "doc",
    by: "assistant",
    limit: 5,
  });
  // Only the adapter's recent: no visit, no view count, nothing else.
  assert.deepEqual(adapters.calls, [
    [
      "recent",
      { actor: ACTOR, kind: null, by: null, position: null, limit: 9 },
    ],
    [
      "recent",
      { actor: ACTOR, kind: "doc", by: "assistant", position: null, limit: 5 },
    ],
  ]);
  assert.equal(activity.mapErrorFor({ verb: "recent" }), domainError);
  // Charts and whiteboards are found again like every other asset; images and
  // story templates are never in the list (owner decision 2026-11-30).
  for (const kind of ["chart", "whiteboard", "story", "doc", "diagram"])
    assert.equal(valid(activity, { verb: "recent", kind }), true, kind);
  for (const kind of ["image", "story-template"])
    assert.equal(valid(activity, { verb: "recent", kind }), false, kind);
  // activity is not a read tool whose answer records an MCP view.
  assert.equal(
    viewedBy("activity", { verb: "recent" }, { items: [{ documentId: DOC }] }),
    null,
  );

  // A continuation keeps the first page's limit and filters; another filter
  // or limit with the same cursor is the route's invalid-cursor.
  const calls = [];
  const more = tools({
    ...recorder(),
    viewStats: {
      ...paged,
      recent: async (input) => {
        calls.push(input);
        return input.position === null
          ? {
              items: [{ documentId: DOC }],
              nextPosition: { us: "1", id: DOC },
              exhausted: false,
              policyVersion: "1",
            }
          : page([{ documentId: OTHER }]);
      },
    },
  }).activity;
  const first = await run(more, { verb: "recent", kind: "doc", limit: 3 });
  assert.equal(typeof first.nextCursor, "string");
  assert.deepEqual(
    await run(more, { verb: "recent", kind: "doc", cursor: first.nextCursor }),
    { verb: "recent", items: [{ documentId: OTHER }], nextCursor: null },
  );
  assert.deepEqual(calls.at(-1), {
    actor: ACTOR,
    kind: "doc",
    by: null,
    position: { us: "1", id: DOC },
    limit: 3,
  });
  for (const args of [
    { kind: "diagram", cursor: first.nextCursor },
    { kind: "doc", by: "assistant", cursor: first.nextCursor },
    { kind: "doc", limit: 4, cursor: first.nextCursor },
  ]) {
    const error = await run(more, { verb: "recent", ...args }).catch(
      (failure) => failure,
    );
    assert.equal(
      answer(domainError, error).code,
      "invalid-cursor",
      JSON.stringify(args),
    );
  }

  // A view statistics adapter without recent (no pagination composed): the route's 503.
  const { activity: without } = tools({
    ...recorder(),
    viewStats: { forDocuments: async () => ({ window: "30d", items: [] }) },
  });
  const missing = await run(without, { verb: "recent" }).catch((e) => e);
  assert.deepEqual(answer(domainError, missing), {
    status: 503,
    code: "service-unavailable",
  });
});

test("recent arguments are bounded before any call", () => {
  const { activity } = tools(recorder());
  assert.equal(valid(activity, { verb: "recent" }), true);
  // limit is the facade's shared paging argument (1 to 100); the service
  // refuses 51 to 100 as invalid-request, as the route does (DB suite
  // managed-recent-work).
  assert.equal(
    valid(activity, {
      verb: "recent",
      limit: 50,
      kind: "doc",
      by: "assistant",
    }),
    true,
  );
  for (const bad of [
    { limit: 0 },
    { limit: 101 },
    { limit: "9" },
    { kind: "folder" },
    // Recent never lists images or brand templates (owner decision 2026-11-30).
    { kind: "image" },
    { kind: "story-template" },
    { by: "me" },
    { cursor: "" },
    { documentId: DOC },
  ])
    assert.equal(
      valid(activity, { verb: "recent", ...bad }),
      false,
      JSON.stringify(bad),
    );
});

test("visit goes through the MCP reader mark adapter with the route's writeError", async () => {
  const adapters = recorder();
  const { activity } = tools(adapters);
  assert.deepEqual(
    await run(activity, {
      verb: "visit",
      documentId: DOC,
      publicationId: PUBLICATION,
    }),
    { verb: "visit", first: true, changes: [] },
  );
  await run(activity, { verb: "visit", documentId: DOC, revisionId: REVISION });
  // Neither id: passed as the route's empty body, which the service refuses.
  await run(activity, { verb: "visit", documentId: DOC });
  assert.deepEqual(adapters.calls, [
    [
      "visit",
      { actor: ACTOR, documentId: DOC, input: { publicationId: PUBLICATION } },
    ],
    [
      "visit",
      { actor: ACTOR, documentId: DOC, input: { revisionId: REVISION } },
    ],
    ["visit", { actor: ACTOR, documentId: DOC, input: {} }],
  ]);
  assert.equal(activity.mapErrorFor({ verb: "visit" }), writeError);
  for (const code of ["not-found", "invalid-input", "forbidden"]) {
    const error = new StoreError(code);
    const { activity: failing } = tools(recorder({ fail: { visit: error } }));
    await assert.rejects(
      run(failing, { verb: "visit", documentId: DOC, revisionId: REVISION }),
      error,
    );
    assert.deepEqual(
      answer(failing.mapErrorFor({ verb: "visit" }), error),
      answer(writeError, error),
      code,
    );
  }
});

test("trash calls the deletion adapter as its routes do", async () => {
  const adapters = recorder();
  const { trash } = tools(adapters);
  assert.deepEqual(await run(trash, { verb: "folders", limit: 3 }), {
    verb: "folders",
    items: [{ id: FOLDER }],
    nextCursor: null,
  });
  assert.deepEqual(await run(trash, { verb: "folder", folderId: FOLDER }), {
    verb: "folder",
    folder: { id: FOLDER, name: "Old" },
    etag: ETAG,
  });
  assert.deepEqual(
    await run(trash, { verb: "restore-folder", folderId: FOLDER, etag: ETAG }),
    {
      verb: "restore-folder",
      folder: { id: FOLDER, name: "Old" },
      etag: '"f-2"',
    },
  );
  assert.deepEqual(adapters.calls, [
    ["listDeletedFolders", { actor: ACTOR, position: null, limit: 3 }],
    ["getDeletedFolder", { actor: ACTOR, folderId: FOLDER }],
    [
      "restoreDeletedFolder",
      {
        actor: ACTOR,
        folderId: FOLDER,
        input: {},
        ifMatch: ETAG,
        requestId: "req-1",
      },
    ],
  ]);
  assert.equal(trash.mapErrorFor({ verb: "folders" }), domainError);
  assert.equal(trash.mapErrorFor({ verb: "folder" }), domainError);
  assert.equal(
    trash.mapErrorFor({ verb: "restore-folder" }),
    restoreDeletedFolderError,
  );
});

test("trash refuses as its routes: not-found, a stale etag, a folder not yours", async () => {
  for (const [verb, method, args] of [
    ["folders", "listDeletedFolders", {}],
    ["folder", "getDeletedFolder", { folderId: FOLDER }],
    [
      "restore-folder",
      "restoreDeletedFolder",
      { folderId: FOLDER, etag: ETAG },
    ],
  ]) {
    const mapper =
      verb === "restore-folder" ? restoreDeletedFolderError : domainError;
    for (const error of [
      new StoreError("not-found"),
      new StoreError("forbidden"),
      new StoreError("precondition-failed"),
      Object.assign(new StoreError("folder-blocked"), { blockers: 2 }),
    ]) {
      const { trash } = tools(recorder({ fail: { [method]: error } }));
      await assert.rejects(run(trash, { verb, ...args }), error);
      assert.deepEqual(
        answer(trash.mapErrorFor({ verb }), error),
        answer(mapper, error),
        `${verb} ${error.code}`,
      );
    }
  }
  const blocked = Object.assign(new StoreError("folder-blocked"), {
    blockers: 2,
  });
  assert.equal(answer(restoreDeletedFolderError, blocked).code, "conflict");
});

test("trash arguments are bounded before any call", () => {
  const { trash } = tools(recorder());
  assert.equal(valid(trash, { verb: "folders" }), true);
  assert.equal(valid(trash, { verb: "folders", limit: 1000 }), false);
  assert.equal(valid(trash, { verb: "folder", folderId: FOLDER }), true);
  assert.equal(valid(trash, { verb: "folder", folderId: "x" }), false);
  assert.equal(
    valid(trash, { verb: "restore-folder", folderId: FOLDER }),
    false,
    "the etag is required",
  );
  assert.equal(
    valid(trash, { verb: "restore-folder", folderId: FOLDER, etag: "v1" }),
    false,
    "a strong etag, quotes included",
  );
});

test("the inbox's notification choices call the MCP inbox adapter with writeError", async () => {
  const adapters = recorder();
  const { inbox } = tools(adapters);
  assert.deepEqual(await run(inbox, { verb: "watch", documentId: DOC }), {
    verb: "watch",
    state: "default",
  });
  assert.deepEqual(
    await run(inbox, { verb: "set-watch", documentId: DOC, state: "mute" }),
    { verb: "set-watch", state: "mute" },
  );
  assert.deepEqual(await run(inbox, { verb: "settings" }), {
    verb: "settings",
    offEvents: [],
    email: "off",
    emailAvailable: false,
  });
  assert.deepEqual(
    await run(inbox, { verb: "set-settings", offEvents: ["mention"] }),
    {
      verb: "set-settings",
      offEvents: ["mention"],
      email: "daily",
      emailAvailable: true,
    },
  );
  // DG-150: the email choice travels only when given.
  await run(inbox, {
    verb: "set-settings",
    offEvents: ["mention"],
    email: "daily",
  });
  assert.deepEqual(adapters.calls, [
    ["watch", { actor: ACTOR, documentId: DOC }],
    ["setWatch", { actor: ACTOR, documentId: DOC, state: "mute" }],
    ["settings", { actor: ACTOR }],
    ["setSettings", { actor: ACTOR, offEvents: ["mention"] }],
    ["setSettings", { actor: ACTOR, offEvents: ["mention"], email: "daily" }],
  ]);
  for (const verb of ["watch", "set-watch", "settings", "set-settings"])
    assert.equal(inbox.mapErrorFor({ verb }), writeError, verb);
  for (const code of ["not-found", "invalid-input"]) {
    const error = new StoreError(code);
    const { inbox: failing } = tools(recorder({ fail: { watch: error } }));
    await assert.rejects(
      run(failing, { verb: "watch", documentId: DOC }),
      error,
    );
    assert.deepEqual(
      answer(failing.mapErrorFor({ verb: "watch" }), error),
      answer(writeError, error),
    );
  }
  // An inbox adapter without the choices: those verbs answer the routes' 503.
  const bare = recorder();
  for (const name of ["watch", "setWatch", "settings", "setSettings"])
    delete bare.inbox[name];
  const missing = await run(tools(bare).inbox, { verb: "settings" }).catch(
    (error) => error,
  );
  assert.deepEqual(answer(writeError, missing), {
    status: 503,
    code: "service-unavailable",
  });
});

test("the notification choice arguments are bounded before any call", () => {
  const { inbox } = tools(recorder());
  for (const state of ["watch", "mute", "default"])
    assert.equal(
      valid(inbox, { verb: "set-watch", documentId: DOC, state }),
      true,
      state,
    );
  assert.equal(
    valid(inbox, { verb: "set-watch", documentId: DOC, state: "loud" }),
    false,
  );
  assert.equal(valid(inbox, { verb: "set-watch", state: "mute" }), false);
  assert.equal(
    valid(inbox, { verb: "set-settings", offEvents: NOTIFICATION_EVENTS }),
    true,
  );
  assert.equal(valid(inbox, { verb: "set-settings", offEvents: [] }), true);
  assert.equal(
    valid(inbox, { verb: "set-settings", offEvents: ["mention", "mention"] }),
    false,
  );
  assert.equal(
    valid(inbox, { verb: "set-settings", offEvents: ["everything"] }),
    false,
  );
  assert.equal(valid(inbox, { verb: "set-settings" }), false);
  for (const email of ["off", "each", "daily"])
    assert.equal(
      valid(inbox, { verb: "set-settings", offEvents: [], email }),
      true,
      email,
    );
  assert.equal(
    valid(inbox, { verb: "set-settings", offEvents: [], email: "weekly" }),
    false,
  );
});

test("composition offers activity and trash over its route adapters", async () => {
  // A store that is never reached by the composition itself; each call
  // reaching it proves the verb's adapter is wired (an absent one answers
  // service-unavailable before any read).
  const store = {
    ready: async () => true,
    read: async () => {
      throw new StoreError("not-found");
    },
    transaction: async () => {
      throw new StoreError("not-found");
    },
    close: async () => {},
  };
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      mcpEnabled: true,
    },
    seams: { store },
  });
  const { protocol } = composed.dependencies.mcp;
  const names = protocol.toolNames();
  assert.ok(names.includes("activity"));
  assert.ok(names.includes("trash"));
  const call = async (name, args) => {
    const response = await protocol.request(
      classifyMessage({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
      {
        actor: ACTOR,
        requestId: "req-1",
        logger: () => {},
        bodyBytes: 256,
        era: "legacy",
        keep: () => {},
      },
    );
    assert.equal(response.result?.isError, true, JSON.stringify(response));
    return JSON.parse(response.result.content[0].text).code;
  };
  for (const [name, args] of [
    ["activity", { verb: "document", documentId: DOC }],
    ["activity", { verb: "mine" }],
    ["activity", { verb: "views", documentIds: [DOC] }],
    ["activity", { verb: "used-in", documentId: DOC }],
    ["activity", { verb: "visit", documentId: DOC, revisionId: REVISION }],
    ["activity", { verb: "recent" }],
    ["trash", { verb: "folders" }],
    ["trash", { verb: "folder", folderId: FOLDER }],
    ["inbox", { verb: "watch", documentId: DOC }],
    ["inbox", { verb: "settings" }],
  ])
    assert.equal(
      await call(name, args),
      "not-found",
      `${name} ${args.verb}: wired to its route's adapter`,
    );
});

test("the contract lists activity, trash and the inbox choices with their operations", () => {
  const mcp = contract["x-managed-mcp"];
  const byName = (name) => mcp.tools.find((tool) => tool.name === name);
  assert.deepEqual(byName("activity").operations, [
    "getDocumentActivity",
    "getMyActivity",
    "getViewStats",
    "getDocumentUsedIn",
    "visitDocument",
    "listMyRecent",
  ]);
  assert.deepEqual(byName("trash").operations, [
    "listDeletedFolders",
    "getDeletedFolder",
    "restoreDeletedFolder",
  ]);
  // DG-488 (4.19.0) appended Home's reads listNeeds and listSince.
  // DG-493 appended getMyPins and setMyPins; DG-491 (5.15.0) appended Home's
  // setup facts, getMySetup.
  assert.deepEqual(byName("inbox").operations.slice(-9), [
    "getDocumentWatch",
    "setDocumentWatch",
    "getNotificationSettings",
    "setNotificationSettings",
    "listNeeds",
    "listSince",
    "getMyPins",
    "setMyPins",
    "getMySetup",
  ]);
  const covered = new Set(
    ["activity", "trash", "inbox"].flatMap((name) => byName(name).operations),
  );
  const actions = new Map();
  for (const methods of Object.values(contract.paths))
    for (const operation of Object.values(methods))
      if (operation?.operationId)
        actions.set(operation.operationId, operation["x-authorization-action"]);
  for (const name of ["activity", "trash", "inbox"])
    for (const id of byName(name).operations)
      assert.ok(
        byName(name).actions.includes(actions.get(id)),
        `${name} ${id} ${actions.get(id)}`,
      );
  for (const family of [
    "change-awareness",
    "watch-and-notifications",
    "activity",
    "deleted-folders",
  ])
    assert.ok(
      !mcp.exclusions.planned.some((entry) => entry.family === family),
      family,
    );
  for (const entry of mcp.exclusions.planned)
    for (const id of entry.operations) assert.ok(!covered.has(id), id);
  assert.ok(mcp.facades.offered.includes("activity"));
  assert.ok(mcp.facades.offered.includes("trash"));
});
