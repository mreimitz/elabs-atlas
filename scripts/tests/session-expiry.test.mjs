/**
 * DG-278 (owner decision 2026-10-29, "Bring them back"): a signed-in page whose session ended
 * goes to the sign-in screen once, keeps the person's unsaved editor text in this tab, and gives
 * it back as unsaved changes after the same person signs in again. Covers the session-end
 * handler (src/managed/session-end.ts), the kept-edit rules (src/managed/editing/kept-edits.ts)
 * and the managed editor's keep/restore (src/managed/editing/managed-editing.ts), driven through
 * the real managed client over a scripted fetch. No network, no server, no DOM.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  respond,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const end = await load("scripts/tests/fixtures/session-expiry-entry.ts");
const {
  armSessionEnd,
  beginSignInMove,
  clearAllKeptEdits,
  clearKeptEdit,
  createManagedClient,
  createManagedEditing,
  discardOtherAccounts,
  holdSessionEnd,
  keepEdit,
  managedPath,
  noteAuthRefusal,
  onSessionEnded,
  pauseSessionEnd,
  registerSessionEndKeeper,
  reportSessionEnded,
  resetSessionEndForTests,
  sessionEnded,
  signInMoveKept,
  takeKeptEdit,
  watchFetch,
} = end;

const ME = "tenant-1:subject-me";
const SOMEONE = "tenant-1:subject-other";
const ORIGIN = "https://atlas.example";
const DELAY = 800;
const V1 =
  'diagram: "1"\ntitle: "Payments"\nnodes:\n  - id: api\n    type: service\n';
const V2 = V1.replace("Payments", "Payments v2");

beforeEach(() => resetSessionEndForTests());

/** An in-memory `Storage`. */
function memoryStorage() {
  const map = new Map();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (name) => (map.has(name) ? map.get(name) : null),
    setItem: (name, value) => void map.set(name, String(value)),
    removeItem: (name) => void map.delete(name),
  };
}

const authRequired = () =>
  respond(401, errorBody("authentication-required", "Sign in."));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settleAll() {
  for (let i = 0; i < 10; i++) await settle();
}

// ---- the handler ----------------------------------------------------------------------------

test("the session ends once per page, only for 401 authentication-required, after the gate armed it", () => {
  const order = [];
  registerSessionEndKeeper(() => (order.push("keep"), true));
  onSessionEnded(() => order.push("sign-in"));

  noteAuthRefusal(401, "authentication-required");
  assert.equal(sessionEnded(), false, "nothing before the gate armed it");
  assert.deepEqual(order, []);

  armSessionEnd();
  noteAuthRefusal(403, "authentication-required");
  noteAuthRefusal(401, "forbidden");
  noteAuthRefusal(401, null);
  noteAuthRefusal(503, "service-unavailable");
  assert.equal(sessionEnded(), false, "other refusals are not a session end");
  assert.deepEqual(order, []);

  noteAuthRefusal(401, "authentication-required");
  assert.equal(sessionEnded(), true);
  assert.deepEqual(order, ["keep", "sign-in"], "text is kept before leaving");

  noteAuthRefusal(401, "authentication-required");
  reportSessionEnded();
  assert.deepEqual(order, ["keep", "sign-in"], "fires once only");
});

test("a deliberate sign-out pauses the handler; a failed one resumes it", () => {
  let shown = 0;
  onSessionEnded(() => shown++);
  armSessionEnd();
  const resume = pauseSessionEnd();
  noteAuthRefusal(401, "authentication-required");
  assert.equal(shown, 0);
  assert.equal(sessionEnded(), false);
  resume();
  resume(); // idempotent: one pause, one resume
  noteAuthRefusal(401, "authentication-required");
  assert.equal(shown, 1);
});

test("a hold defers the session end until its release, then shows sign-in once", () => {
  let shown = 0;
  onSessionEnded(() => shown++);
  armSessionEnd();
  const first = holdSessionEnd();
  const second = holdSessionEnd();
  noteAuthRefusal(401, "authentication-required");
  noteAuthRefusal(401, "authentication-required");
  assert.equal(shown, 0, "nothing while something shown once is on screen");
  assert.equal(sessionEnded(), false);
  first();
  first(); // idempotent
  assert.equal(shown, 0, "still held by the second");
  second();
  assert.equal(shown, 1, "the sign-in screen shows at the last release");
  assert.equal(sessionEnded(), true);

  // A hold released without a session end changes nothing.
  resetSessionEndForTests();
  let again = 0;
  onSessionEnded(() => again++);
  armSessionEnd();
  holdSessionEnd()();
  assert.equal(again, 0);
  assert.equal(sessionEnded(), false);
  noteAuthRefusal(401, "authentication-required");
  assert.equal(again, 1, "an unheld end shows at once");
});

test("the move to sign-in asks no 'Leave site?' only after the click, with everything kept", () => {
  armSessionEnd();
  beginSignInMove();
  assert.equal(signInMoveKept(), false, "no session end, no planned move");
  resetSessionEndForTests();

  armSessionEnd();
  registerSessionEndKeeper(() => true);
  reportSessionEnded();
  assert.equal(signInMoveKept(), false, "not before the sign-in click");
  beginSignInMove();
  assert.equal(signInMoveKept(), true);

  resetSessionEndForTests();
  armSessionEnd();
  registerSessionEndKeeper(() => true);
  registerSessionEndKeeper(() => false);
  reportSessionEnded();
  beginSignInMove();
  assert.equal(signInMoveKept(), false, "text left behind keeps the prompt");

  resetSessionEndForTests();
  armSessionEnd();
  registerSessionEndKeeper(() => {
    throw new Error("storage blocked");
  });
  let shown = 0;
  onSessionEnded(() => shown++);
  reportSessionEnded();
  beginSignInMove();
  assert.equal(shown, 1, "a failing keeper still shows sign-in");
  assert.equal(signInMoveKept(), false);
});

test("the fetch watcher reports a same-origin /api/ 401 authentication-required and returns it intact", async () => {
  const answers = [];
  const scope = {
    fetch: async (input) => {
      answers.push(String(input));
      const url = new URL(String(input), ORIGIN);
      if (url.pathname === "/api/forbidden")
        return respond(401, errorBody("forbidden"));
      if (url.pathname === "/api/empty") return respond(401, undefined);
      return authRequired();
    },
  };
  const original = scope.fetch;
  const uninstall = watchFetch(scope, ORIGIN);
  assert.notEqual(scope.fetch, original);
  armSessionEnd();
  let shown = 0;
  onSessionEnded(() => shown++);

  for (const url of [
    "https://elsewhere.example/api/x",
    "/assets/x.json",
    "/api/forbidden",
    "/api/empty",
  ]) {
    await scope.fetch(url);
    await settleAll();
  }
  assert.equal(shown, 0, "other origins, non-API paths and codes are ignored");

  const response = await scope.fetch(new URL("/api/v1/stats", ORIGIN));
  assert.equal(response.status, 401);
  assert.deepEqual(
    await response.json(),
    errorBody("authentication-required", "Sign in."),
  );
  await settleAll();
  assert.equal(shown, 1);
  await scope.fetch("/api/v1/comments");
  await settleAll();
  assert.equal(shown, 1, "once per page");

  uninstall();
  assert.equal(scope.fetch, original);
});

test("a managed client refusal 401 authentication-required ends the session", async () => {
  armSessionEnd();
  let shown = 0;
  onSessionEnded(() => shown++);
  const client = createManagedClient(async () => authRequired());
  await assert.rejects(
    client.getDocument(uuid()),
    (error) => error.status === 401,
  );
  assert.equal(shown, 1);
});

// ---- the kept-edit rules --------------------------------------------------------------------

const edit = (overrides = {}) => ({
  documentId: "doc-1",
  baseRevisionId: "rev-1",
  conflict: false,
  text: V2,
  ...overrides,
});

test("kept text comes back once for the same account and is gone after", () => {
  const storage = memoryStorage();
  assert.equal(keepEdit(storage, ME, edit()), true);
  assert.equal(takeKeptEdit(storage, ME, "doc-2"), null);
  assert.deepEqual(takeKeptEdit(storage, ME, "doc-1"), edit());
  assert.equal(takeKeptEdit(storage, ME, "doc-1"), null, "taken once");
  assert.equal(storage.length, 0);
  // DG-534: with the revisions a whiteboard's save names; a damaged list is no kept edit.
  const named = edit({ returnedFromRevisionIds: ["rev-0"] });
  keepEdit(storage, ME, named);
  assert.deepEqual(takeKeptEdit(storage, ME, "doc-1"), named);
  keepEdit(storage, ME, edit({ returnedFromRevisionIds: [7] }));
  assert.equal(takeKeptEdit(storage, ME, "doc-1"), null);

  keepEdit(storage, ME, edit());
  clearKeptEdit(storage, "doc-1");
  assert.equal(takeKeptEdit(storage, ME, "doc-1"), null, "a save clears it");

  keepEdit(storage, ME, edit());
  keepEdit(storage, ME, edit({ documentId: "doc-2" }));
  storage.setItem("unrelated", "x");
  clearAllKeptEdits(storage);
  assert.deepEqual(
    [...storage.map.keys()],
    ["unrelated"],
    "sign-out clears all",
  );
});

test("another person's kept text is discarded, never restored", () => {
  const storage = memoryStorage();
  keepEdit(storage, SOMEONE, edit());
  assert.equal(takeKeptEdit(storage, ME, "doc-1"), null);
  assert.equal(storage.length, 0, "discarded unread");

  keepEdit(storage, SOMEONE, edit());
  assert.equal(
    takeKeptEdit(storage, null, "doc-1"),
    null,
    "no account, no text",
  );
  assert.equal(storage.length, 0);

  keepEdit(storage, SOMEONE, edit());
  keepEdit(storage, ME, edit({ documentId: "doc-2" }));
  storage.setItem("atlas.kept-edit.v1:doc-3", "{damaged");
  storage.setItem("atlas.managed.recent.v1:x", "kept");
  discardOtherAccounts(storage, ME);
  assert.deepEqual([...storage.map.keys()].sort(), [
    "atlas.kept-edit.v1:doc-2",
    "atlas.managed.recent.v1:x",
  ]);

  const full = {
    ...memoryStorage(),
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  assert.equal(keepEdit(full, ME, edit()), false);
});

// ---- the editor keeps and restores ----------------------------------------------------------

function fakeText() {
  let state = { text: "", path: null };
  const listeners = new Set();
  const emit = () => listeners.forEach((listener) => listener());
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(text, path) {
      state = { text, path };
      emit();
    },
    markPersisted() {},
    replace(text) {
      state = { ...state, text };
      emit();
    },
    rewrite(text) {
      state = { ...state, text };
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
    clear: (handle) => pending.delete(handle),
    size: () => pending.size,
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const t of due) t.callback();
    },
  };
}

/** One document on a scripted server, opened by an editor bound to `storage` as `account`. */
function editorFor(storage, account, { head = revision({ yaml: V1 }) } = {}) {
  const document = documentBody({
    visibility: "private",
    headRevisionId: head.id,
  });
  head.documentId = document.id;
  const saves = [];
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    if (
      method === "POST" &&
      url === `/api/v1/documents/${document.id}/revisions`
    ) {
      const body = JSON.parse(init.body);
      saves.push(body);
      const saved = revision({
        documentId: document.id,
        parentRevisionId: head.id,
        yaml: body.yaml,
      });
      return respond(201, saved, { ETag: '"doc-2"' });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  const client = createManagedClient(fetcher);
  const text = fakeText();
  const timers = manualTimers();
  const editing = createManagedEditing({
    client: () => client,
    text,
    delayMs: DELAY,
    timers,
    kept: {
      take: (id) => takeKeptEdit(storage, account, id),
      clear: (id) => clearKeptEdit(storage, id),
    },
  });
  const open = () => editing.open({ document, etag: '"doc-1"', head });
  return { editing, text, timers, saves, document, head, open };
}

test("the editor hands over its unsaved text, and nothing when it is saved", () => {
  const storage = memoryStorage();
  const { editing, text, document, head, open } = editorFor(storage, ME);
  assert.equal(editing.unsaved(), null, "nothing open");
  open();
  assert.equal(editing.unsaved(), null, "nothing unsaved");
  text.type(V2);
  assert.deepEqual(editing.unsaved(), {
    documentId: document.id,
    baseRevisionId: head.id,
    conflict: false,
    text: V2,
  });
});

test("kept text on the same base comes back as unsaved changes, autosaves, and is cleared", async () => {
  const storage = memoryStorage();
  const { editing, text, timers, saves, document, head, open } = editorFor(
    storage,
    ME,
  );
  keepEdit(storage, ME, {
    documentId: document.id,
    baseRevisionId: head.id,
    conflict: false,
    text: V2,
  });
  open();
  assert.deepEqual(text.get(), { text: V2, path: managedPath(document.id) });
  assert.equal(editing.dirty(), true);
  assert.equal(editing.store.get().status.kind, "pending");
  assert.equal(storage.length, 0, "taken as it is restored");
  assert.equal(timers.size(), 1, "autosave scheduled");

  // A save also clears what is kept (here: kept again while the save was on its way).
  keepEdit(storage, ME, editing.unsaved());
  timers.fire();
  await settleAll();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].yaml, V2);
  assert.equal(saves[0].expectedRevisionId, head.id);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(storage.length, 0, "a successful save clears it");
});

test("kept text whose server copy moved since opens as the ordinary conflict; nothing is sent", async () => {
  for (const kept of [
    { baseRevisionId: "an-older-head", conflict: false },
    { conflict: true },
  ]) {
    const storage = memoryStorage();
    const { editing, text, timers, saves, document, head, open } = editorFor(
      storage,
      ME,
    );
    keepEdit(storage, ME, {
      documentId: document.id,
      baseRevisionId: head.id,
      text: V2,
      ...kept,
    });
    open();
    assert.equal(text.get().text, V2, "the person's text is shown");
    assert.equal(editing.store.get().status.kind, "conflict");
    assert.equal(editing.store.get().status.theirs.id, head.id);
    assert.equal(timers.size(), 0);
    await editing.saveNow().catch(() => {});
    await settleAll();
    assert.equal(saves.length, 0, "nothing sent until the person decides");
  }
});

test("another person's kept text never reaches the editor", () => {
  const storage = memoryStorage();
  const { editing, text, document, head, open } = editorFor(storage, ME);
  keepEdit(storage, SOMEONE, {
    documentId: document.id,
    baseRevisionId: head.id,
    conflict: false,
    text: V2,
  });
  open();
  assert.equal(text.get().text, V1);
  assert.equal(editing.dirty(), false);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(storage.length, 0, "discarded");
});

test("kept text equal to the server copy opens clean", () => {
  const storage = memoryStorage();
  const { editing, text, document, open } = editorFor(storage, ME);
  keepEdit(storage, ME, {
    documentId: document.id,
    baseRevisionId: "an-older-head",
    conflict: false,
    text: V1,
  });
  open();
  assert.equal(text.get().text, V1);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
});
