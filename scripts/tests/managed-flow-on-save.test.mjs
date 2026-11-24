/**
 * DG-122 B (owner decision): saved hosted diagrams with the old fixed nested zone `direction`
 * stay as stored; the next save, from the editor or the assistant, stores the relative `flow`
 * key instead, as a normal new revision. Nothing converts on open or read.
 *
 * The editor half drives src/managed/editing/managed-editing.ts through the real managed client
 * over a scripted fetch, a stand-in text store and manual timers; the assistant half runs the
 * hosted MCP diagram_write and diagram_create tools over stub services with the real upgrader.
 * No network, no server, no DOM.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  documentBody,
  errorBody,
  managedValidator,
  respond,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient } = await load("src/managed/client.ts");
const { createManagedEditing, flowOnSave } = await load(
  "src/managed/editing/managed-editing.ts",
);
const { flowFromDirectionText } = await load("src/spec/dialect/upgrade.ts");

const DELAY = 800;
/** A stored revision written before DG-122: an outer zone that runs top to bottom. */
const LEGACY = `diagram: "1"
title: Flow
direction: LR
zones:
  - id: outer
    title: Outer
    owner: customer
    direction: TB # keep this comment
    children:
      - { id: a, title: A }
      - { id: b, title: B }
flows:
  - a -> b
`;
const CONVERTED = LEGACY.replace("direction: TB #", "flow: across #");
const edit = (text, title) => text.replace("title: Flow", `title: ${title}`);
/** No nested direction at all: stored byte for byte. */
const PLAIN = `diagram: "1"
title: Plain
direction: TB
zones:
  - id: outer
    owner: customer
    children:
      - { id: a, title: A }
`;
/** An anchored nested direction: the upgrader keeps it, so the text is stored as sent. */
const ANCHORED = `diagram: "1"
title: Anchored
zones:
  - { id: a, owner: customer, direction: &axis TB, children: [{ id: x }] }
  - { id: b, owner: customer, direction: *axis, children: [{ id: y }] }
`;

test("flowOnSave converts a nested direction, only on its line, and is idempotent", () => {
  assert.equal(flowOnSave(LEGACY), CONVERTED);
  assert.equal(flowOnSave(CONVERTED), CONVERTED);
  assert.equal(flowOnSave(PLAIN), PLAIN);
  assert.equal(flowOnSave(ANCHORED), ANCHORED);
  assert.equal(
    flowOnSave('diagram: "1"\ntitle: [unclosed\n'),
    'diagram: "1"\ntitle: [unclosed\n',
  );
  const before = LEGACY.split("\n");
  const after = CONVERTED.split("\n");
  assert.equal(after.length, before.length, "the line count never changes");
  assert.deepEqual(
    before.flatMap((line, i) => (line === after[i] ? [] : [i])),
    [7],
    "only the direction line differs",
  );
});

// ── The editor ──────────────────────────────────────────────────────────────────────────

function fakeText() {
  let state = { text: "", path: null };
  const listeners = new Set();
  const log = [];
  const emit = () => listeners.forEach((listener) => listener());
  return {
    log,
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(text, path) {
      state = { text, path };
      log.push(["load", text]);
      emit();
    },
    markPersisted(text) {
      log.push(["persisted", text]);
    },
    replace(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    rewrite(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    flush: () => true,
    type(text) {
      state = { ...state, text };
      emit();
    },
  };
}

function manualTimers() {
  const pending = new Map();
  let next = 0;
  return {
    set(callback, ms) {
      pending.set(++next, { callback, ms });
      return next;
    },
    clear(handle) {
      pending.delete(handle);
    },
    size: () => pending.size,
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const t of due) t.callback();
    },
  };
}

function setup(yaml = LEGACY) {
  const head = revision({ yaml });
  const document = documentBody({
    visibility: "shared",
    headRevisionId: head.id,
  });
  head.documentId = document.id;
  const server = { document, head, etag: '"doc-1"', revisions: [head] };
  const saves = [];
  const answers = [];
  /** Resolves a held save when called (a save in flight). */
  let hold = null;
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: "c".repeat(43) });
    if (method === "GET" && url === `/api/v1/documents/${document.id}`)
      return respond(200, server.document, { ETag: server.etag });
    if (
      method === "GET" &&
      url.startsWith(`/api/v1/documents/${document.id}/revisions/`)
    ) {
      const found = server.revisions.find((r) => r.id === url.split("/").pop());
      return found ? respond(200, found) : respond(404, errorBody("not-found"));
    }
    if (
      method === "POST" &&
      url === `/api/v1/documents/${document.id}/revisions`
    ) {
      const body = JSON.parse(init.body);
      saves.push(body);
      if (hold) await new Promise((resolve) => (hold.release = resolve));
      const answer = answers.shift();
      if (answer) return answer(body);
      return accept(body);
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  function accept(body) {
    const saved = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml: body.yaml,
      summary: body.summary,
    });
    server.head = saved;
    server.revisions.push(saved);
    server.document = { ...server.document, headRevisionId: saved.id };
    server.etag = `"doc-${server.revisions.length}"`;
    return respond(201, saved, { ETag: server.etag });
  }
  function theirSave(yaml) {
    const saved = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml,
    });
    server.head = saved;
    server.revisions.push(saved);
    server.document = { ...server.document, headRevisionId: saved.id };
    server.etag = '"doc-theirs"';
    return saved;
  }
  const client = createManagedClient(fetcher);
  const text = fakeText();
  const timers = manualTimers();
  const editing = createManagedEditing({
    client: () => client,
    text,
    delayMs: DELAY,
    timers,
  });
  editing.open({ document, etag: server.etag, head });
  return {
    editing,
    text,
    timers,
    server,
    saves,
    answers,
    theirSave,
    holdNext: () => (hold = {}),
    release: () => {
      const h = hold;
      hold = null;
      h?.release?.();
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function quiet() {
  for (let i = 0; i < 15; i++) await settle();
}

test("opening a stored legacy revision converts nothing and sends nothing", async () => {
  const { editing, text, saves, timers } = setup();
  await quiet();
  assert.equal(text.get().text, LEGACY);
  assert.deepEqual(text.log, [["load", LEGACY]]);
  assert.equal(saves.length, 0);
  assert.equal(timers.size(), 0);
  assert.equal(editing.dirty(), false);
});

test("the next save stores flow, the editor shows it and autosave does not save again", async () => {
  const { editing, text, timers, saves, server } = setup();
  const typed = edit(LEGACY, "Flow v2");
  text.type(typed);
  timers.fire();
  await quiet();
  assert.equal(saves.length, 1);
  assert.equal(managedValidator("SaveRevision")(saves[0]), true);
  assert.equal(saves[0].yaml, edit(CONVERTED, "Flow v2"));
  // The editor took exactly the sent text before the request, as one replace (one undo step).
  assert.deepEqual(text.log.at(-2), ["replace", edit(CONVERTED, "Flow v2")]);
  assert.equal(text.log.filter(([kind]) => kind === "replace").length, 1);
  assert.equal(text.get().text, server.head.yaml);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(editing.store.get().savedText, server.head.yaml);
  assert.equal(editing.dirty(), false);
  // No loop: nothing scheduled, nothing more sent.
  assert.equal(timers.size(), 0);
  await editing.saveNow();
  await quiet();
  assert.equal(saves.length, 1);
  // History keeps the earlier revision exactly as it was stored.
  assert.equal(server.revisions[0].yaml, LEGACY);
  assert.equal(server.revisions.length, 2);
});

test("an idempotent second save: the converted text is stored as typed", async () => {
  const { text, timers, saves } = setup();
  text.type(edit(LEGACY, "One"));
  timers.fire();
  await quiet();
  text.type(edit(CONVERTED, "Two"));
  timers.fire();
  await quiet();
  assert.equal(saves.length, 2);
  assert.equal(saves[1].yaml, edit(CONVERTED, "Two"));
  assert.notDeepEqual(text.log.at(-1)[0], "replace");
});

test("typing during the save is kept as typed; the following save converts it", async () => {
  const { editing, text, timers, saves, holdNext, release, server } = setup();
  holdNext();
  text.type(edit(LEGACY, "First"));
  timers.fire();
  await quiet();
  assert.equal(editing.store.get().status.kind, "saving");
  // Typing goes on while the save is in flight.
  text.type(edit(LEGACY, "Second"));
  release();
  await quiet();
  assert.equal(saves[0].yaml, edit(CONVERTED, "First"));
  // The conversion was taken before the request (DG-137); the newer typing is kept as typed.
  assert.equal(text.get().text, edit(LEGACY, "Second"));
  assert.equal(
    text.log.filter(([kind]) => kind === "replace").length,
    1,
    "one replace, before the typing; none while the person typed on",
  );
  assert.equal(editing.dirty(), true);
  timers.fire();
  await quiet();
  assert.equal(saves.length, 2);
  assert.equal(saves[1].yaml, edit(CONVERTED, "Second"));
  assert.equal(text.get().text, edit(CONVERTED, "Second"));
  assert.equal(text.get().text, server.head.yaml);
  assert.equal(timers.size(), 0);
});

test("undoing the conversion stores nothing and leaves the undone text alone", async () => {
  const { editing, text, timers, saves } = setup();
  const typed = edit(LEGACY, "Undo");
  text.type(typed);
  timers.fire();
  await quiet();
  assert.equal(saves.length, 1);
  // ⌘Z brings the unconverted text back: the server already has its conversion.
  text.type(typed);
  assert.equal(editing.store.get().status.kind, "pending");
  timers.fire();
  await quiet();
  assert.equal(saves.length, 1, "no duplicate revision");
  assert.equal(text.get().text, typed, "the undo stays undone");
  assert.deepEqual(text.log.at(-1), ["persisted", typed]);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(editing.dirty(), false);
  assert.equal(timers.size(), 0);
});

test("a document without a nested direction, or one the upgrader keeps, is stored byte for byte", async () => {
  for (const yaml of [PLAIN, ANCHORED]) {
    const { text, timers, saves } = setup(yaml);
    const typed = yaml.replace(/^title: (\w+)/m, "title: $1 edited");
    assert.notEqual(typed, yaml);
    text.type(typed);
    timers.fire();
    await quiet();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].yaml, typed);
    assert.equal(text.get().text, typed);
    assert.deepEqual(text.log.at(-1), ["persisted", typed]);
  }
});

test("a conflict keeps today's behaviour; keeping mine stores the converted text on top", async () => {
  const { editing, text, timers, saves, answers, theirSave, server } = setup();
  const theirs = edit(LEGACY, "Theirs");
  answers.push(() => {
    theirSave(theirs);
    return respond(412, errorBody("precondition-failed"));
  });
  const mine = edit(LEGACY, "Mine");
  text.type(mine);
  timers.fire();
  await quiet();
  assert.equal(saves[0].yaml, edit(CONVERTED, "Mine"));
  const { status } = editing.store.get();
  assert.equal(status.kind, "conflict");
  assert.equal(status.theirs.yaml, theirs, "their revision is shown as stored");
  // The buffer equals what was sent (DG-137): the conversion was taken before the request.
  assert.equal(text.get().text, edit(CONVERTED, "Mine"));
  await editing.keepMine();
  await quiet();
  assert.equal(saves.length, 2);
  assert.equal(saves[1].yaml, edit(CONVERTED, "Mine"));
  assert.equal(text.get().text, server.head.yaml);
  assert.equal(
    server.revisions.find((r) => r.yaml === theirs)?.yaml,
    theirs,
    "theirs stays in history unconverted",
  );
});

// ── The assistant (hosted MCP) ──────────────────────────────────────────────────────────

const ACTOR = { id: "actor" };
function mcpWorld({
  flow = flowAdapter({ loadEngine: () => ({ flowFromDirectionText }) }),
} = {}) {
  const stored = [];
  const writes = {
    saveRevision: async ({ input }) => {
      stored.push(input.yaml);
      return {
        value: { id: `r${stored.length}`, yaml: input.yaml },
        etag: `"e${stored.length}"`,
      };
    },
    createDocument: async ({ input }) => {
      stored.push(input.yaml);
      return { value: { id: "d1", kind: input.kind }, etag: '"d"' };
    },
  };
  const tools = createManagedTools({
    reads: {},
    writes,
    history: {},
    deletions: {},
    personal: {},
    proposals: {},
    moves: {},
    ...(flow ? { flow } : {}),
  });
  const run = (name, args) =>
    tools
      .find((t) => t.name === name)
      .run({ actor: ACTOR, args, requestId: "req", state: {} });
  return { tools, stored, run };
}
const writeArgs = (yaml) => ({
  documentId: "00000000-0000-4000-8000-000000000001",
  etag: '"e0"',
  expectedRevisionId: "00000000-0000-4000-8000-000000000002",
  yaml,
  schemaVersion: "1",
});

test("diagram_write stores flow and reports the converted zones; a second save is idempotent", async () => {
  const { run, stored } = mcpWorld();
  const first = await run("diagram_write", writeArgs(LEGACY));
  assert.equal(stored[0], CONVERTED);
  assert.deepEqual(first.converted, [
    { zone: "outer", direction: "TB", flow: "across" },
  ]);
  // DG-343: a write answers the retry key it ran under (generated when none was given).
  assert.match(first.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.deepEqual(Object.keys(first).sort(), [
    "converted",
    "etag",
    "idempotencyKey",
    "revision",
  ]);
  assert.equal(Object.hasOwn(first.revision, "yaml"), false);
  const second = await run("diagram_write", writeArgs(CONVERTED));
  assert.equal(stored[1], CONVERTED);
  assert.equal(Object.hasOwn(second, "converted"), false);
});

test("diagram_write stores the text unchanged when the upgrader refuses or finds nothing", async () => {
  const { run, stored } = mcpWorld();
  for (const yaml of [PLAIN, ANCHORED]) {
    const result = await run("diagram_write", writeArgs(yaml));
    assert.equal(stored.at(-1), yaml);
    assert.equal(Object.hasOwn(result, "converted"), false);
  }
  const refusing = mcpWorld({
    flow: {
      fromDirection: async (text) => ({
        text,
        changed: false,
        changes: [],
        kept: [],
        reason: "drawing-changed",
      }),
    },
  });
  const result = await refusing.run("diagram_write", writeArgs(LEGACY));
  assert.equal(refusing.stored[0], LEGACY);
  assert.equal(Object.hasOwn(result, "converted"), false);
  // Without the adapter the YAML is stored exactly as sent.
  const plain = mcpWorld({ flow: null });
  await plain.run("diagram_write", writeArgs(LEGACY));
  assert.equal(plain.stored[0], LEGACY);
});

test("diagram_create converts diagram and component YAML, never a catalog entry", async () => {
  const { run, stored } = mcpWorld();
  const args = {
    folderId: "00000000-0000-4000-8000-000000000003",
    title: "New",
    yaml: LEGACY,
    schemaVersion: "1",
  };
  const created = await run("diagram_create", args);
  assert.equal(stored[0], CONVERTED);
  assert.deepEqual(created.converted, [
    { zone: "outer", direction: "TB", flow: "across" },
  ]);
  await run("diagram_create", { ...args, kind: "component" });
  assert.equal(stored[1], CONVERTED);
  await run("diagram_create", {
    ...args,
    kind: "catalog-entry",
    catalogSource: {},
  });
  assert.equal(stored[2], LEGACY);
});

test("the write tools say in one sentence that a nested direction is saved as flow", () => {
  const { tools } = mcpWorld();
  for (const name of ["diagram_write", "diagram_create"]) {
    const { description } = tools.find((t) => t.name === name);
    assert.match(
      description,
      /nested zone direction .* saved as the relative flow key/,
    );
  }
  const without = mcpWorld({ flow: null }).tools;
  for (const name of ["diagram_write", "diagram_create"])
    assert.doesNotMatch(
      without.find((t) => t.name === name).description,
      /relative flow key/,
    );
});

test("an engine that cannot load fails the write as unavailable, storing nothing", async () => {
  const { run, stored } = mcpWorld({
    flow: flowAdapter({
      loadEngine: () => Promise.reject(new Error("no engine")),
    }),
  });
  await assert.rejects(
    run("diagram_write", writeArgs(LEGACY)),
    (error) => error instanceof StoreError && error.code === "unavailable",
  );
  assert.deepEqual(stored, []);
  assert.throws(() => flowAdapter({}), /content engine/);
});
