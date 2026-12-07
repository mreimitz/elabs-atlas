/**
 * DG-534 (product call P10): the browser save loop's retry key and a whiteboard's retrying save,
 * driven through the real managed client over a scripted fetch, a stand-in text store and
 * manual timers. The stand-in server dedupes a save by its Idempotency-Key before the If-Match
 * check, as DG-343's `retryFor` does (server/managed/content-services.mjs): the same key and body
 * answer the first revision again, the same key with another body is 409 idempotency-conflict.
 * No network, no server, no DOM.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  managedValidator,
  respond,
  revision,
  SUBJECT,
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
const { createManagedClient } = await load("src/managed/client.ts");
const {
  createManagedEditing,
  retryDelayMs,
  FAILURES_BEFORE_BANNER,
  WHITEBOARD_EDITING_LABELS,
} = await load("src/managed/editing/managed-editing.ts");
const accounts = await load("src/managed/account-storage.ts");
const { WHITEBOARD_SAVE_LABELS, SAVE_LABELS, statusWords, saveLabels } =
  await load("src/managed/editing/save-status.tsx");

const DELAY = 800;
/** Another person's subject ID. */
const SOMEONE = "99999999-9999-4999-8999-999999999999";
/** The test's n-th retry key: a canonical UUID, as the client and the route require. */
const minted = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const B1 =
  'whiteboard: 1\ntitle: "Architecture review"\nobjects:\n  - id: t1\n    type: text\n    text: "Ingest"\n';
const B2 = B1.replace('"Ingest"', '"Ingest path"');
const B3 = B1.replace('"Ingest"', '"Fan-out"');

/** The text store as the editor would drive it. */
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

/** Timers that fire only when asked. */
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
    delays: () => [...pending.values()].map((t) => t.ms),
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const t of due) t.callback();
    },
  };
}

/**
 * One document on a stand-in server that keeps a revision chain and dedupes saves by key.
 * `faults` is a queue for the save route: "lost" stores the save and drops the answer,
 * "drop" drops the request before the server sees it, a number answers that status.
 */
function setup({
  kind = "whiteboard",
  text: first = B1,
  retryKey = undefined,
  person = () => SUBJECT,
  addedPins = undefined,
} = {}) {
  const head = revision({ yaml: first });
  const document = documentBody({ kind, headRevisionId: head.id });
  head.documentId = document.id;
  const server = {
    document,
    head,
    etag: '"doc-1"',
    stored: [],
    rereads: 0,
  };
  /**
   * Every save request as sent: its body, its Idempotency-Key and how the server answered
   * (`stored`, `replayed`, `stale` for 412 or 409, `refused`, or `dropped`).
   */
  const saves = [];
  const faults = [];
  /** The same for a re-read of the document: "drop" loses it. */
  const reads = [];
  /** key -> { fingerprint, revision, etag } */
  const byKey = new Map();
  let etags = 1;
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers ?? {});
    const url = String(input);
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    if (method === "GET" && url === `/api/v1/documents/${document.id}`) {
      server.rereads += 1;
      if (reads.shift() === "drop") throw new TypeError("Failed to fetch");
      return respond(200, server.document, { ETag: server.etag });
    }
    if (
      method === "GET" &&
      url.startsWith(`/api/v1/documents/${document.id}/revisions/`)
    ) {
      const id = url.split("/").pop();
      if (id === server.head.id) return respond(200, server.head);
      return respond(404, errorBody("not-found"));
    }
    if (
      method === "POST" &&
      url === `/api/v1/documents/${document.id}/revisions`
    ) {
      const body = JSON.parse(init.body);
      const key = headers.get("Idempotency-Key");
      const entry = { body, key, outcome: "dropped" };
      saves.push(entry);
      const fault = faults.shift();
      if (fault === "drop") throw new TypeError("Failed to fetch");
      entry.outcome = "refused";
      if (typeof fault === "number")
        return respond(fault, errorBody(fault >= 500 ? "internal" : "nope"));
      // DG-343: a key seen before is answered before the If-Match check.
      const fingerprint = JSON.stringify([document.id, body]);
      if (key !== null && byKey.has(key)) {
        const first = byKey.get(key);
        if (first.fingerprint !== fingerprint)
          return respond(409, errorBody("idempotency-conflict"));
        entry.outcome = "replayed";
        return respond(201, first.revision, { ETag: first.etag });
      }
      entry.outcome = "stale";
      if (headers.get("If-Match") !== server.etag)
        return respond(412, errorBody("precondition-failed"));
      if (body.expectedRevisionId !== server.head.id)
        return respond(409, errorBody("conflict"));
      const saved = revision({
        documentId: document.id,
        parentRevisionId: server.head.id,
        yaml: body.yaml,
        summary: body.summary,
        actorId: SUBJECT,
      });
      server.head = saved;
      server.document = { ...server.document, headRevisionId: saved.id };
      server.etag = `"doc-${++etags}"`;
      server.stored.push(saved);
      entry.outcome = "stored";
      if (key !== null)
        byKey.set(key, { fingerprint, revision: saved, etag: server.etag });
      // The write landed; the answer never arrives.
      if (fault === "lost") throw new TypeError("Failed to fetch");
      return respond(201, saved, { ETag: server.etag });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  /** Someone else saves `yaml` directly on the server, in the editor too unless `over` says. */
  function theirSave(yaml, over = {}) {
    const saved = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml,
      summary: "Edited in Atlas",
      actorId: SOMEONE,
      ...over,
    });
    server.head = saved;
    server.document = { ...server.document, headRevisionId: saved.id };
    server.etag = '"doc-theirs"';
    return saved;
  }
  const client = createManagedClient(fetcher);
  const text = fakeText();
  const timers = manualTimers();
  let count = 0;
  const editing = createManagedEditing({
    client: () => client,
    text,
    delayMs: DELAY,
    timers,
    retryKey: retryKey ?? (() => minted(++count)),
    person,
    addedPins: addedPins && (() => addedPins(client, document.id)),
  });
  editing.open({ document, etag: server.etag, head });
  return { editing, text, timers, server, saves, faults, reads, theirSave };
}

/** Let the client's promise chain settle (fetch, json, state). */
const settle = async () => {
  for (let i = 0; i < 12; i++)
    await new Promise((resolve) => setTimeout(resolve, 0));
};
const status = (editing) => editing.store.get().status;

test("E9: a save whose answer is lost is retried with the same key and body, and stored once", async () => {
  const { editing, text, timers, server, saves, faults } = setup();
  faults.push("lost");
  text.type(B2);
  timers.fire();
  await settle();
  assert.equal(saves.length, 1);
  assert.equal(server.stored.length, 1, "the server stored the first send");
  // The answer never came: the whiteboard keeps its changes and tries again by itself.
  assert.deepEqual(status(editing), { kind: "pending" });
  assert.deepEqual(timers.delays(), [1000]);
  timers.fire();
  // An automatic retry leaves the status line as it is.
  assert.deepEqual(status(editing), { kind: "pending" });
  await settle();
  assert.equal(saves.length, 2);
  assert.equal(saves[1].key, saves[0].key, "the retry sends the same key");
  assert.deepEqual(saves[1].body, saves[0].body, "and the same body");
  assert.deepEqual(
    saves.map((s) => s.outcome),
    ["stored", "replayed"],
    "the server answers the retry with the first revision, not a stale save",
  );
  assert.equal(server.rereads, 0, "no conflict re-read");
  assert.equal(server.stored.length, 1, "exactly one stored revision");
  assert.deepEqual(status(editing), { kind: "saved" });
  const state = editing.store.get();
  assert.equal(state.loaded.head.id, server.stored[0].id);
  assert.equal(state.loaded.etag, server.etag);
  assert.equal(state.savedText, B2);
  assert.equal(editing.dirty(), false);
  assert.deepEqual(timers.delays(), []);
});

test("every kind's save carries a retry key; new text takes a new key", async () => {
  for (const [kind, v1, v2, v3] of [
    ["whiteboard", B1, B2, B3],
    [
      "diagram",
      'diagram: "1"\ntitle: "Payments"\n',
      'diagram: "1"\ntitle: "Payments v2"\n',
      'diagram: "1"\ntitle: "Payments v3"\n',
    ],
  ]) {
    const { editing, text, saves } = setup({ kind, text: v1 });
    text.type(v2);
    await editing.saveNow();
    text.type(v3);
    await editing.saveNow();
    assert.equal(saves.length, 2, kind);
    assert.equal(managedValidator("SaveRevision")(saves[0].body), true);
    assert.equal(saves[0].key, minted(1), kind);
    assert.equal(saves[1].key, minted(2), `${kind}: new text, new key`);
  }
});

test("the default retry key is a random UUID", async () => {
  const head = revision({ yaml: B1 });
  const document = documentBody({
    kind: "whiteboard",
    headRevisionId: head.id,
  });
  const keys = [];
  const client = createManagedClient(async (input, init = {}) => {
    if (String(input) === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    keys.push(new Headers(init.headers).get("Idempotency-Key"));
    const saved = revision({ documentId: document.id, yaml: B2 });
    return respond(201, saved, { ETag: '"doc-2"' });
  });
  const text = fakeText();
  const editing = createManagedEditing({
    client: () => client,
    text,
    delayMs: DELAY,
    timers: manualTimers(),
  });
  editing.open({ document, etag: '"doc-1"', head });
  text.type(B2);
  await editing.saveNow();
  assert.equal(keys.length, 1);
  assert.match(keys[0], UUID);
});

test("Try again after a failure reuses the key; a diagram does not retry by itself", async () => {
  const { editing, text, timers, saves, faults, server } = setup({
    kind: "diagram",
    text: 'diagram: "1"\ntitle: "Payments"\n',
  });
  faults.push("drop");
  text.type('diagram: "1"\ntitle: "Payments v2"\n');
  await editing.saveNow();
  // Other kinds are unchanged: the failure shows at once and nothing is scheduled.
  assert.equal(status(editing).kind, "failed");
  assert.deepEqual(timers.delays(), []);
  assert.equal(saves[0].key, minted(1), "the first send carries a key");
  await editing.saveNow(); // Try again
  assert.equal(saves.length, 2);
  assert.equal(saves[1].key, saves[0].key);
  assert.deepEqual(saves[1].body, saves[0].body);
  assert.equal(server.stored.length, 1);
  assert.deepEqual(status(editing), { kind: "saved" });
});

test("Try again after a lost answer is answered with the first revision, not a stale-save conflict", async () => {
  const { editing, text, saves, faults, server } = setup({
    kind: "diagram",
    text: 'diagram: "1"\ntitle: "Payments"\n',
  });
  faults.push("lost");
  text.type('diagram: "1"\ntitle: "Payments v2"\n');
  await editing.saveNow();
  assert.equal(status(editing).kind, "failed");
  await editing.saveNow();
  assert.equal(saves[1].key, saves[0].key);
  assert.deepEqual(
    saves.map((s) => s.outcome),
    ["stored", "replayed"],
  );
  assert.equal(server.rereads, 0);
  assert.equal(server.stored.length, 1);
  assert.deepEqual(status(editing), { kind: "saved" });
  assert.equal(editing.store.get().loaded.head.id, server.stored[0].id);
});

/** The server's head as the page re-reads it when the server announces a change. */
const announced = (server) => ({
  document: server.document,
  etag: server.etag,
  head: server.head,
});

test("E9: an edit made after a lost answer is saved on top of the stored save, with no conflict", async () => {
  const { editing, text, timers, server, saves, faults } = setup();
  faults.push("lost");
  text.type(B2);
  timers.fire();
  await settle();
  text.type(B3); // before the automatic retry
  timers.fire();
  await settle();
  assert.deepEqual(
    saves.map((s) => s.outcome),
    ["stored", "stale", "stored"],
  );
  assert.deepEqual(
    server.stored.map((r) => r.yaml),
    [B2, B3],
  );
  assert.deepEqual(status(editing), { kind: "saved" });
  assert.equal(text.get().text, B3);
  assert.equal(editing.dirty(), false);
});

test("E9: the announced head is this editor's own lost save: the newer edit stays and is saved", async () => {
  const { editing, text, timers, server, faults } = setup();
  faults.push("lost");
  text.type(B2);
  timers.fire();
  await settle();
  text.type(B3);
  editing.open(announced(server));
  assert.deepEqual(status(editing), { kind: "pending" });
  assert.equal(text.get().text, B3, "the newer edit stays");
  timers.fire();
  await settle();
  assert.deepEqual(
    server.stored.map((r) => r.yaml),
    [B2, B3],
  );
  assert.deepEqual(status(editing), { kind: "saved" });
});

test("E9: an undo after a lost answer is kept when the lost save is announced", async () => {
  const { editing, text, timers, server, faults } = setup();
  faults.push("lost");
  text.type(B2);
  timers.fire();
  await settle();
  text.type(B1); // back to the text before the lost save
  editing.open(announced(server));
  assert.equal(text.get().text, B1, "the undo stays");
  timers.fire();
  await settle();
  assert.equal(server.head.yaml, B1);
  assert.deepEqual(status(editing), { kind: "saved" });
});

test("E9: the announced lost save settles without a second send, and the back-off starts again", async () => {
  const { editing, text, timers, server, saves, faults } = setup();
  faults.push("lost");
  text.type(B2);
  timers.fire();
  await settle();
  editing.open(announced(server));
  assert.deepEqual(status(editing), { kind: "saved" });
  assert.deepEqual(timers.delays(), [], "no retry is left");
  assert.equal(saves.length, 1);
  faults.push("drop");
  text.type(B3);
  timers.fire();
  await settle();
  assert.deepEqual(timers.delays(), [1000], "the first failure in a row");
});

test("another person's save on top of a lost save is still a conflict", async () => {
  for (const path of ["announced", "refused"]) {
    const { editing, text, timers, server, faults, theirSave } = setup();
    faults.push("lost");
    text.type(B2);
    timers.fire();
    await settle();
    const theirs = theirSave(B1.replace('"Ingest"', '"Theirs"'));
    text.type(B3);
    if (path === "announced") editing.open(announced(server));
    else timers.fire();
    await settle();
    assert.equal(status(editing).kind, "conflict", path);
    assert.equal(status(editing).theirs.id, theirs.id, path);
    assert.equal(server.head.id, theirs.id, `${path}: nothing is overwritten`);
    assert.equal(text.get().text, B3, path);
  }
});

test("a head that is not this editor's own lost save is never overwritten, whatever its text", async () => {
  const own = { actorId: SUBJECT };
  for (const [name, over, options] of [
    ["another person", {}],
    ["a restore", { ...own, restoredFromRevisionId: minted(900) }],
    ["a save made elsewhere", { ...own, summary: "Changed through MCP" }],
    ["a save on another parent", { ...own, parentRevisionId: minted(901) }],
    ["an unknown person", own, { person: () => null }],
    ["the person's other tab", { ...own, yaml: `${B1}# other tab\n` }],
  ])
    for (const path of ["announced", "refused"]) {
      const at = `${name}, ${path}`;
      const { editing, text, timers, server, saves, faults, theirSave } =
        setup(options);
      faults.push("drop"); // B2 never reaches the server
      text.type(B2);
      timers.fire();
      await settle();
      const theirs = theirSave(B2, over);
      text.type(B3);
      if (path === "announced") editing.open(announced(server));
      timers.fire();
      await settle();
      assert.equal(status(editing).kind, "conflict", at);
      assert.equal(server.head.id, theirs.id, at);
      assert.ok(!saves.some((s) => s.outcome === "stored"), at);
      assert.equal(text.get().text, B3, at);
    }
});

test("another person's save of the text this page undid is taken, not undone", async () => {
  for (const path of ["announced", "read by the page"]) {
    const { editing, text, timers, server, saves, faults, theirSave } = setup();
    faults.push("drop");
    text.type(B2);
    timers.fire();
    await settle();
    text.type(B1);
    const theirs = theirSave(B2);
    if (path === "announced") editing.open(announced(server));
    timers.fire();
    await settle();
    assert.equal(server.head.id, theirs.id, path);
    assert.equal(saves.length, 1, `${path}: nothing is sent`);
    assert.equal(text.get().text, B2, path);
    assert.deepEqual(status(editing), { kind: "saved" }, path);
  }
});

test("an undo after a lost answer is not saved until the server holds it", async () => {
  const { editing, text, timers, server, faults } = setup();
  faults.push("lost");
  text.type(B2);
  timers.fire();
  await settle();
  text.type(B1);
  assert.deepEqual(status(editing), { kind: "pending" });
  assert.equal(editing.dirty(), true);
  assert.equal(await editing.settle(), null, "leaving the page saves it first");
  assert.deepEqual(
    server.stored.map((r) => r.yaml),
    [B2, B1],
  );
  assert.deepEqual(status(editing), { kind: "saved" });
  assert.equal(editing.dirty(), false);
});

test("an undo after a save that never arrived stores nothing and settles", async () => {
  const { editing, text, timers, server, saves, faults } = setup();
  faults.push("drop");
  text.type(B2);
  timers.fire();
  await settle();
  text.type(B1);
  timers.fire();
  await settle();
  assert.equal(server.rereads, 1);
  assert.equal(saves.length, 1);
  assert.deepEqual(server.stored, []);
  assert.deepEqual(status(editing), { kind: "saved" });
  assert.equal(editing.dirty(), false);
  assert.deepEqual(timers.delays(), []);
});

test("an undone save that never arrived stores nothing for a diagram a save would convert", async () => {
  // A nested zone `direction` is rewritten by the next save of the diagram (DG-122 B).
  const old =
    'diagram: "1"\ntitle: Flow\ndirection: LR\nzones:\n  - id: outer\n    owner: customer\n    direction: TB\n    children:\n      - { id: a, title: A }\n';
  for (const other of [false, true]) {
    const at = other ? "another person saved" : "nobody saved";
    const { editing, text, timers, server, saves, faults, theirSave } = setup({
      kind: "diagram",
      text: old,
    });
    faults.push("drop");
    text.type(old.replace("title: Flow", "title: Typed"));
    timers.fire();
    await settle();
    assert.match(saves[0].body.yaml, /flow: across/, "a save converts it");
    const theirs = other ? theirSave(`${old}# theirs\n`) : null;
    text.type(old);
    timers.fire();
    await settle();
    assert.equal(saves.length, 1, `${at}: nothing is sent`);
    assert.deepEqual(server.stored, [], at);
    assert.equal(text.get().text, theirs?.yaml ?? old, at);
    assert.deepEqual(status(editing), { kind: "saved" }, at);
  }
});

test("typing the editor has not reported yet survives the read after an undo", async () => {
  const first = "# One {#one}\n\nText.\n";
  const typed = first.replace("Text.", "Text. A new sentence.");
  const { editing, text, timers, server, saves, faults, theirSave } = setup({
    kind: "doc",
    text: first,
  });
  // The visual document editor reports typing after a pause; `flush` reports it at once, and a
  // replaced text drops what was not reported.
  let deferred = null;
  text.flush = () => {
    const now = deferred;
    deferred = null;
    if (now !== null) text.type(now);
    return true;
  };
  const replace = text.replace;
  text.replace = (next) => {
    deferred = null;
    replace(next);
  };
  faults.push("drop");
  text.type(first.replace("Text.", "Text a."));
  timers.fire();
  await settle();
  text.type(first);
  const theirs = theirSave(`${first}\nTheirs.\n`);
  timers.fire(); // the read starts
  deferred = typed;
  await settle();
  assert.equal(text.get().text, typed);
  assert.equal(status(editing).kind, "conflict");
  assert.equal(server.head.id, theirs.id);
  assert.equal(saves.length, 1, "nothing is sent over the other save");
});

test("an editor that cannot report its typing is not replaced by the read after an undo", async () => {
  const { editing, text, timers, server, saves, faults, theirSave } = setup();
  faults.push("drop");
  text.type(B2);
  timers.fire();
  await settle();
  text.type(B1);
  const theirs = theirSave(B3);
  timers.fire(); // the read starts
  text.flush = () => false;
  await settle();
  assert.equal(text.get().text, B1);
  assert.equal(status(editing).kind, "conflict");
  assert.equal(server.head.id, theirs.id);
  assert.equal(saves.length, 1);
});

test("a save that failed before it was sent leaves nothing to confirm after an undo", async () => {
  const { editing, text, timers, server, saves, reads } = setup({
    kind: "diagram",
    text: 'diagram: "1"\ntitle: "P"\n',
    // The pins are read before the save is sent; that read fails.
    addedPins: (client, id) => client.getDocument(id).then(() => []),
  });
  reads.push("drop");
  text.type('diagram: "1"\ntitle: "Q"\n');
  timers.fire();
  await settle();
  assert.equal(status(editing).kind, "failed");
  assert.equal(saves.length, 0);
  text.type('diagram: "1"\ntitle: "P"\n');
  assert.deepEqual(status(editing), { kind: "saved" });
  assert.equal(server.rereads, 1, "only the failed read of the pins");
});

test("the signed-in person is the subject a revision names as its author", () => {
  accounts.setStorageAccount({ tenantId: minted(1), id: SUBJECT });
  assert.equal(accounts.currentSubjectId(), SUBJECT);
  accounts.setStorageAccount(null);
  assert.equal(accounts.currentSubjectId(), null);
});

test("the read after an undo fails: a whiteboard tries again with back-off", async () => {
  const { editing, text, timers, server, faults, reads } = setup();
  faults.push("lost");
  text.type(B2);
  timers.fire();
  await settle();
  text.type(B1);
  reads.push("drop");
  timers.fire();
  await settle();
  assert.deepEqual(status(editing), { kind: "pending" });
  assert.deepEqual(timers.delays(), [2000]);
  timers.fire();
  await settle();
  assert.equal(server.head.yaml, B1);
  assert.deepEqual(status(editing), { kind: "saved" });
});

test("an undo after a lost answer is a conflict once another person saved on top", async () => {
  for (const path of ["announced", "read by the page"]) {
    const { editing, text, timers, server, faults, theirSave } = setup();
    faults.push("lost");
    text.type(B2);
    timers.fire();
    await settle();
    text.type(B1);
    const theirs = theirSave(B3);
    if (path === "announced") editing.open(announced(server));
    timers.fire();
    await settle();
    assert.equal(status(editing).kind, "conflict", path);
    assert.equal(text.get().text, B1, `${path}: the undo stays`);
    assert.equal(server.head.id, theirs.id, path);
  }
});

test("a lost save whose ids the editor does not show is no conflict with itself", async () => {
  const doc = "# One {#one}\n\nText.\n";
  const diagram = 'diagram: "1"\ntitle: "P"\nnodes:\n  - id: a\n    label: A\n';
  for (const [kind, first, typed] of [
    ["doc", doc, `${doc}\n## Two\n\nMore.\n`],
    [
      "diagram",
      diagram,
      `${diagram}story:\n  steps:\n    - title: "S"\n      focus: [a]\n`,
    ],
  ]) {
    const { editing, text, server, saves, faults } = setup({
      kind,
      text: first,
    });
    text.undone = () => true; // the save does not write its ids into the editor
    faults.push("lost");
    text.type(typed);
    await editing.saveNow();
    assert.notEqual(saves[0].body.yaml, typed, `${kind}: the save adds ids`);
    editing.open(announced(server));
    assert.deepEqual(status(editing), { kind: "saved" }, kind);
    assert.equal(text.get().text, typed, `${kind}: the shown text stays`);
    assert.equal(editing.dirty(), false, kind);
    await editing.saveNow();
    assert.equal(saves.length, 1, `${kind}: nothing is sent again`);
  }
});

test("editing that stopped stays stopped when the lost save is announced", async () => {
  const { editing, text, timers, server, faults } = setup();
  faults.push("lost");
  text.type(B2);
  timers.fire();
  await settle();
  text.type(B3);
  faults.push(403);
  timers.fire();
  await settle();
  assert.equal(status(editing).kind, "read-only");
  editing.open(announced(server));
  assert.equal(status(editing).kind, "read-only");
  assert.deepEqual(timers.delays(), []);
  assert.equal(text.get().text, B3);
});

test("Keep mine after a conflict sends a new key", async () => {
  const { editing, text, saves, theirSave, server } = setup();
  text.type(B2);
  await editing.saveNow();
  const first = saves[0].key;
  const theirs = theirSave(B3);
  text.type(B2.replace("Ingest path", "Ingest path, kept"));
  await editing.saveNow();
  await settle();
  assert.equal(status(editing).kind, "conflict");
  const refused = saves.at(-1).key;
  assert.notEqual(refused, first);
  await editing.keepMine();
  await settle();
  const kept = saves.at(-1);
  assert.notEqual(kept.key, refused, "Keep mine is a new request: a new key");
  assert.equal(kept.body.expectedRevisionId, theirs.id);
  assert.equal(server.head.id, server.stored.at(-1).id);
  assert.deepEqual(status(editing), { kind: "saved" });
});

test("a whiteboard retries with back-off; the banner shows after the third failure in a row", async () => {
  const { editing, text, timers, saves, faults, server } = setup();
  faults.push(503, "drop", 500, 502);
  text.type(B2);
  timers.fire();
  await settle();
  assert.deepEqual(status(editing), { kind: "pending" });
  assert.equal(
    statusWords(status(editing), "whiteboard"),
    "Unsaved changes",
    "fewer than three failures: Unsaved changes",
  );
  assert.deepEqual(timers.delays(), [1000]);
  timers.fire();
  await settle();
  assert.deepEqual(status(editing), { kind: "pending" });
  assert.deepEqual(timers.delays(), [2000]);
  timers.fire();
  await settle();
  assert.equal(FAILURES_BEFORE_BANNER, 3);
  assert.deepEqual(status(editing), {
    kind: "failed",
    message: WHITEBOARD_EDITING_LABELS.unexpected,
  });
  assert.equal(
    statusWords(status(editing), "whiteboard"),
    "Not saved. This whiteboard could not be saved. Your changes are still here.",
  );
  assert.deepEqual(timers.delays(), [4000]);
  // A retry while the banner shows leaves it until the save lands.
  timers.fire();
  assert.equal(status(editing).kind, "failed");
  await settle();
  assert.deepEqual(timers.delays(), [8000]);
  timers.fire();
  await settle();
  assert.deepEqual(status(editing), { kind: "saved" });
  assert.deepEqual(timers.delays(), []);
  assert.equal(saves.length, 5);
  assert.equal(new Set(saves.map((s) => s.key)).size, 1, "one key throughout");
  assert.equal(server.stored.length, 1);

  // A later failure starts counting again.
  faults.push("drop");
  text.type(B3);
  timers.fire();
  await settle();
  assert.deepEqual(status(editing), { kind: "pending" });
  assert.deepEqual(timers.delays(), [1000]);
});

test("the back-off doubles from 1 s and stops at 30 s", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 20].map(retryDelayMs),
    [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000],
  );
});

test("a whiteboard refusal is shown at once and not retried", async () => {
  for (const [code, expected] of [
    [
      403,
      {
        kind: "read-only",
        message: "You no longer have edit access to this whiteboard.",
      },
    ],
    [413, { kind: "failed", message: WHITEBOARD_EDITING_LABELS.tooLarge }],
    // A 404 on a board that still reads (this stand-in answers its re-read) is the server's
    // sanitized refusal of a Reader's save: edit access was withdrawn (product call 2026-12-06).
    // A board that no longer reads keeps the Trash wording (whiteboard-save-states.test.mjs).
    [
      404,
      {
        kind: "read-only",
        message: WHITEBOARD_EDITING_LABELS.forbidden,
      },
    ],
    [422, { kind: "invalid", message: WHITEBOARD_EDITING_LABELS.refused }],
  ]) {
    const { editing, text, timers, faults } = setup();
    faults.push(code);
    text.type(B2);
    timers.fire();
    await settle();
    assert.deepEqual(status(editing), expected, String(code));
    assert.deepEqual(timers.delays(), [], String(code));
  }
});

test("a whiteboard's save that fails on a fault in the page is shown at once, not retried", async () => {
  // Not a network failure and not the server's answer (the client turns a fetch failure into
  // status 0 "network"): a fault in the page itself, here the key source, is never retried.
  const { editing, text, timers, saves } = setup({
    retryKey: () => {
      throw new Error("a fault in the page");
    },
  });
  text.type(B2);
  timers.fire();
  await settle();
  assert.equal(saves.length, 0);
  assert.deepEqual(status(editing), {
    kind: "failed",
    message: WHITEBOARD_EDITING_LABELS.unexpected,
  });
  assert.deepEqual(timers.delays(), [], "no automatic retry");
});

test("the whiteboard's save strings are exact", () => {
  assert.equal(
    WHITEBOARD_EDITING_LABELS.unexpected,
    "This whiteboard could not be saved. Your changes are still here.",
  );
  assert.equal(
    WHITEBOARD_EDITING_LABELS.forbidden,
    "You no longer have edit access to this whiteboard.",
  );
  assert.equal(
    WHITEBOARD_SAVE_LABELS.conflictTitle,
    "Someone else saved this whiteboard while you were editing",
  );
  assert.equal(
    WHITEBOARD_SAVE_LABELS.conflictBody,
    "Your changes are still here and are not saved. Compare the two versions, then keep yours or take theirs. Both stay in the history.",
  );
  assert.equal(WHITEBOARD_SAVE_LABELS.pending, "Unsaved changes");
  assert.equal(saveLabels("whiteboard"), WHITEBOARD_SAVE_LABELS);
  assert.equal(
    statusWords(
      {
        kind: "read-only",
        message: WHITEBOARD_EDITING_LABELS.forbidden,
      },
      "whiteboard",
    ),
    "Editing stopped. You no longer have edit access to this whiteboard.",
  );
  assert.equal(
    statusWords({ kind: "conflict", theirs: revision() }, "whiteboard"),
    "Not saved. Someone else saved this whiteboard while you were editing.",
  );
  // Other kinds keep their wording.
  assert.equal(
    SAVE_LABELS.conflictBody,
    "Your text is still here and is not saved. Compare the two versions, then keep yours or take theirs. Both stay in the history.",
  );
});
