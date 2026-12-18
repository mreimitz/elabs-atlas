/**
 * DG-541 durable recovery: a whiteboard's unsaved edits survive a reload, a crash and a closed
 * tab. The store's rules (src/whiteboard/pending-edits.ts) over an in-memory record store, and
 * what a page does with them (src/whiteboard/pending-recovery.ts) through the real editing session
 * and managed client over a scripted server that checks If-Match and retired IDs as the real one
 * does. A "reload" is a new editing session and a new store over the same records. The browser's
 * IndexedDB and Web Locks are proved by the walk step `whiteboardDurableRecoveryWalk`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  respond,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";
import { whiteboardIdChain } from "./helpers/whiteboard-id-chain.mjs";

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
const { createManagedEditing } = await load(
  "src/managed/editing/managed-editing.ts",
);
const { createPendingEdits, PENDING_DAYS, PENDING_WRITE_MS } = await load(
  "src/whiteboard/pending-edits.ts",
);
const { createPendingRecovery } = await load(
  "src/whiteboard/pending-recovery.ts",
);

const BOARD = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const says = (words) => BOARD.replace("Latency budget is 200 ms", words);
assert.notEqual(says("x"), BOARD);

const DAY = 24 * 60 * 60 * 1000;
const turns = async (n = 12) => {
  for (let i = 0; i < n; i++) await new Promise((done) => setTimeout(done, 0));
};

/** The device: its records, and which pages hold which boards open with unsaved edits. */
function device() {
  const rows = new Map();
  const holders = new Map();
  let broken = false;
  const check = () => {
    if (broken) throw new Error("storage is blocked");
  };
  return {
    rows,
    break: () => (broken = true),
    records: {
      get: async (key) => (check(), structuredClone(rows.get(key))),
      put: async (record) => {
        check();
        rows.set(record.key, structuredClone(record));
      },
      delete: async (key) => {
        check();
        rows.delete(key);
      },
      all: async () => (check(), [...rows.values()]),
    },
    presence: (page) => ({
      hold(key) {
        const set = holders.get(key) ?? new Set();
        holders.set(key, set.add(page));
        return () => set.delete(page);
      },
      heldElsewhere: async (key) =>
        [...(holders.get(key) ?? [])].some((other) => other !== page),
    }),
    /** The page ends: the browser releases its locks. */
    end: (page) => holders.forEach((set) => set.delete(page)),
  };
}

/** Time that moves only when told to; due timers run. */
function clock() {
  let at = 1_800_000_000_000;
  let next = 0;
  const timers = new Map();
  return {
    now: () => at,
    set(run, ms) {
      timers.set(++next, { run, due: at + ms });
      return next;
    },
    clear: (handle) => timers.delete(handle),
    advance(ms) {
      at += ms;
      for (const [handle, timer] of [...timers])
        if (timer.due <= at && timers.delete(handle)) timer.run();
    },
  };
}

// ── The store ──────────────────────────────────────────────────────────────

const edit = (text, documentId = "board-1") => ({
  documentId,
  baseRevisionId: "r1",
  conflict: false,
  text,
});

function storeOn(dev, time, writer) {
  return createPendingEdits({
    records: dev.records,
    presence: dev.presence(writer),
    writer,
    now: time.now,
    timers: time,
  });
}

test("the first edit is written at once, the next ones at most once a second, with the newest text", async () => {
  const dev = device();
  const time = clock();
  const store = storeOn(dev, time, "page-1");
  const text = () => [...dev.rows.values()][0]?.text;
  let asked = 0;
  const note = (words) =>
    store.note("ann", "board-1", () => (asked++, edit(words)));
  note("a");
  await turns();
  assert.equal(text(), "a");
  for (const words of ["b", "c", "d"]) {
    time.advance(100);
    note(words);
  }
  await turns();
  assert.equal(text(), "a", "nothing within the second");
  time.advance(PENDING_WRITE_MS);
  await turns();
  assert.equal(text(), "d");
  assert.equal(asked, 2, "the board is read only for a write");
  time.advance(10);
  note("e");
  store.flush();
  await turns();
  assert.equal(text(), "e", "a page being left writes what waits");
});

test("only the account that wrote the edits reads them, for 14 days; another account's stay unnamed", async () => {
  const dev = device();
  const time = clock();
  storeOn(dev, time, "page-1").note("ann", "board-1", () => edit("a"));
  await turns();
  dev.end("page-1");
  const later = storeOn(dev, time, "page-2");
  assert.equal(await later.read("bob", "board-1"), null);
  assert.equal(await later.read("ann", "board-2"), null);
  const changedAt = time.now();
  time.advance(PENDING_DAYS * DAY);
  assert.deepEqual(await later.read("ann", "board-1"), {
    ...edit("a"),
    changedAt,
  });
  time.advance(1);
  assert.equal(await later.read("ann", "board-1"), null);
  assert.equal(dev.rows.size, 0, "and an old entry is gone");
});

test("a page still open with the edits keeps them to itself; its save never clears another page's", async () => {
  const dev = device();
  const time = clock();
  const first = storeOn(dev, time, "page-1");
  const second = storeOn(dev, time, "page-2");
  first.note("ann", "board-1", () => edit("first"));
  await turns();
  assert.equal(await second.read("ann", "board-1"), null);
  second.note("ann", "board-1", () => edit("second"));
  await turns();
  first.saved("ann", "board-1");
  await turns();
  assert.equal([...dev.rows.values()][0].text, "second");
  second.saved("ann", "board-1");
  await turns();
  assert.equal(dev.rows.size, 0);
});

test("sign-out removes the account's edits, the sweep old and damaged ones, and a write asked before neither brings back", async () => {
  const dev = device();
  const time = clock();
  const store = storeOn(dev, time, "page-1");
  store.note("ann", "board-1", () => edit("a"));
  store.note("bob", "board-1", () => edit("b"));
  time.advance(1);
  store.note("ann", "board-1", () => edit("a2"));
  await store.forget("ann");
  time.advance(PENDING_WRITE_MS);
  await turns();
  assert.deepEqual(
    [...dev.rows.values()].map((row) => row.account),
    ["bob"],
  );
  dev.rows.set("odd", { key: "odd", text: 5 });
  time.advance(PENDING_DAYS * DAY + 1);
  await store.sweep();
  assert.equal(dev.rows.size, 0);
  store.note("ann", "board-1", () => edit("a"));
  await store.forget(null);
  assert.equal(dev.rows.size, 0, "no known account: every entry goes");
});

test("blocked storage never breaks editing: nothing is offered and nothing throws", async () => {
  const dev = device();
  dev.break();
  const store = storeOn(dev, clock(), "page-1");
  store.note("ann", "board-1", () => edit("a"));
  assert.equal(await store.read("ann", "board-1"), null);
  store.saved("ann", "board-1");
  await store.drop("ann", "board-1");
  await store.sweep();
  await store.forget("ann");
});

// ── A page ─────────────────────────────────────────────────────────────────

/** One board on a stand-in server. `down`: every save answers 500. */
function boardServer(yaml = BOARD) {
  const ids = whiteboardIdChain();
  const first = revision({ yaml });
  const document = documentBody({
    kind: "whiteboard",
    headRevisionId: first.id,
  });
  first.documentId = document.id;
  ids.store(first.id, yaml);
  const server = { document, head: first, stored: [], down: false, etag: 1 };
  const store = (text) => {
    const saved = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml: text,
    });
    ids.store(saved.id, text, server.head.id);
    saved.highestRetiredIds = ids.highest(saved.id);
    server.head = saved;
    server.document = { ...server.document, headRevisionId: saved.id };
    server.etag += 1;
    server.stored.push(saved);
    return saved;
  };
  server.theirSave = store;
  server.fetcher = async (input, init = {}) => {
    const url = String(input);
    if ((init.method ?? "GET") === "GET") {
      if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
      if (url === `/api/v1/documents/${document.id}`)
        return respond(200, server.document, { ETag: `"${server.etag}"` });
      if (url.endsWith(`/revisions/${server.head.id}`))
        return respond(200, server.head);
      return respond(404, errorBody("not-found"));
    }
    if (server.down) return respond(500, errorBody("internal"));
    if (new Headers(init.headers).get("If-Match") !== `"${server.etag}"`)
      return respond(412, errorBody("precondition-failed"));
    const body = JSON.parse(init.body);
    const refusal = ids.refusal(
      body.yaml,
      server.head.id,
      body.returnedFromRevisionIds,
    );
    if (refusal) return respond(refusal.status, refusal.body);
    return respond(201, store(body.yaml), { ETag: `"${server.etag}"` });
  };
  return server;
}

/** The text store a board is held in. */
function heldText() {
  let state = { text: "", path: null };
  const listeners = new Set();
  const put = (next) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    subscribe: (listener) => (
      listeners.add(listener),
      () => listeners.delete(listener)
    ),
    load: (text, path) => put({ text, path }),
    markPersisted() {},
    replace: (text) => put({ text }),
    rewrite: (text) => put({ text }),
    flush: () => true,
  };
}

let pages = 0;
/** A page of `account` showing the server's board, as the app wires it. */
async function openPage(
  server,
  dev,
  time,
  { account = "ann", look = true } = {},
) {
  const name = `page-${++pages}`;
  const text = heldText();
  const who = { account };
  const client = createManagedClient(server.fetcher);
  const editing = createManagedEditing({
    client: () => client,
    text,
    delayMs: 800,
    timers: time,
  });
  const pending = storeOn(dev, time, name);
  const recovery = createPendingRecovery({
    editing,
    pending,
    account: () => who.account,
    subscribeText: text.subscribe,
  });
  const open = () =>
    editing.open({
      document: server.document,
      etag: `"${server.etag}"`,
      head: server.head,
    });
  open();
  if (look) await recovery.look(server.document.id, server.head.yaml);
  return {
    editing,
    recovery,
    who,
    open,
    text: () => text.get().text,
    type: (words) => text.replace(words),
    offer: () => recovery.store.get().offer,
    /** The tab is closed, or crashes: nothing more runs in it. */
    end() {
      recovery.dispose();
      editing.dispose();
      dev.end(name);
    },
    async save() {
      await editing.saveNow().catch(() => {});
      await turns();
    },
  };
}

test("R9: edits whose saves all failed are offered after a reload; restoring them is one revision and ends the offer", async () => {
  const server = boardServer();
  const dev = device();
  const time = clock();
  server.down = true;
  const before = await openPage(server, dev, time);
  before.type(says("one"));
  time.advance(PENDING_WRITE_MS);
  before.type(says("two"));
  time.advance(PENDING_WRITE_MS);
  await turns();
  assert.equal(server.stored.length, 0);
  before.end();

  server.down = false;
  const page = await openPage(server, dev, time);
  assert.equal(page.text(), BOARD, "nothing is put on the board unasked");
  assert.equal(page.offer().text, says("two"));
  assert.equal(await page.recovery.restore(), true);
  assert.equal(page.offer(), null);
  assert.equal(page.text(), says("two"));
  await page.save();
  assert.equal(page.editing.store.get().status.kind, "saved");
  assert.deepEqual(
    server.stored.map((r) => r.yaml),
    [says("two")],
  );
  assert.equal(dev.rows.size, 0, "the save lets the kept edits go");
  page.end();
  const after = await openPage(server, dev, time);
  assert.equal(after.offer(), null);
  after.end();
});

test("R10: another person on this device is offered nothing, and the first one's edits stay", async () => {
  const server = boardServer();
  const dev = device();
  const time = clock();
  const ann = await openPage(server, dev, time);
  ann.type(says("ann's"));
  await turns();
  ann.end();
  const bob = await openPage(server, dev, time, { account: "bob" });
  assert.equal(bob.offer(), null);
  bob.type(says("bob's"));
  await bob.save();
  bob.end();
  const again = await openPage(server, dev, time);
  assert.equal(again.offer().text, says("ann's"));
  again.end();
});

test("R11: edits made on an older revision come back as the ordinary conflict, never over the newer text", async () => {
  const server = boardServer();
  const dev = device();
  const time = clock();
  const before = await openPage(server, dev, time);
  before.type(says("mine"));
  await turns();
  before.end();
  server.theirSave(says("theirs 1"));
  const theirs = server.theirSave(says("theirs 2"));
  const page = await openPage(server, dev, time);
  assert.notEqual(page.offer().baseRevisionId, theirs.id);
  assert.equal(await page.recovery.restore(), true);
  const { status } = page.editing.store.get();
  assert.equal(status.kind, "conflict");
  assert.equal(status.theirs.id, theirs.id);
  time.advance(60_000);
  await turns();
  assert.equal(server.stored.length, 2, "nothing is sent before the choice");
  await page.editing.keepMine();
  assert.equal(server.stored.length, 3);
  assert.equal(server.head.yaml, says("mine"));
  assert.equal(server.head.parentRevisionId, theirs.id);
  page.end();
});

test("an undecided offer is not replaced by this page's edits; they are saved first when it is restored", async () => {
  const server = boardServer();
  const dev = device();
  const time = clock();
  const before = await openPage(server, dev, time);
  before.type(says("old"));
  await turns();
  before.end();
  const page = await openPage(server, dev, time);
  page.type(says("new"));
  time.advance(PENDING_WRITE_MS);
  await turns();
  assert.equal([...dev.rows.values()][0].text, says("old"));
  await page.save();
  assert.equal(page.offer().text, says("old"), "a save keeps the offer");
  page.type(says("newer"));
  assert.equal(await page.recovery.restore(), true);
  assert.equal(server.head.yaml, says("newer"), "this page's edits are kept");
  assert.equal(page.text(), says("old"));
  assert.equal(page.editing.store.get().status.kind, "conflict");
  page.end();
});

test("Discard drops the offer for good; edits made meanwhile are then kept", async () => {
  const server = boardServer();
  const dev = device();
  const time = clock();
  const before = await openPage(server, dev, time);
  before.type(says("old"));
  await turns();
  before.end();
  const page = await openPage(server, dev, time);
  page.type(says("new"));
  await page.recovery.discard();
  await turns();
  assert.equal(page.offer(), null);
  assert.equal([...dev.rows.values()][0].text, says("new"));
  page.end();
});

test("edits that were saved after all (only the answer was lost) are dropped without a word", async () => {
  const server = boardServer();
  const dev = device();
  const time = clock();
  const before = await openPage(server, dev, time);
  before.type(says("mine"));
  await turns();
  before.end();
  server.theirSave(says("mine"));
  const page = await openPage(server, dev, time);
  assert.equal(page.offer(), null);
  assert.equal(dev.rows.size, 0);
  page.end();
});

test("a session that ends keeps the edits; 'Close without saving' and another document let them go", async () => {
  const server = boardServer();
  const dev = device();
  const time = clock();
  const page = await openPage(server, dev, time);
  page.type(says("mine"));
  await turns();
  page.who.account = null;
  page.editing.discard();
  await turns();
  assert.equal(dev.rows.size, 1, "signed out by the server: kept");
  page.end();

  const back = await openPage(server, dev, time);
  assert.equal(await back.recovery.restore(), true);
  await turns();
  back.editing.discard();
  await turns();
  assert.equal(dev.rows.size, 0, "closed without saving: gone");
  back.end();
});

test("another kind of document keeps nothing here", async () => {
  const server = boardServer();
  server.document = { ...server.document, kind: "doc" };
  const dev = device();
  const page = await openPage(server, dev, clock(), { look: false });
  page.type("# Changed\n");
  await turns();
  assert.equal(dev.rows.size, 0);
  page.end();
});
