/**
 * DG-589: the browser's part of live changes without a page. `table-live-rows.ts`: what changes do
 * to loaded rows and what waits for Show. `table-live-grid.ts`: changes against this page's own
 * writes and against pages read meanwhile. `table-live-client.ts`: the stream, the ten-second
 * fallback, and what ends them.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-live-changes.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const live = await load("src/managed/tables/table-live-rows.ts");
const { createLiveGrid } = await load("src/managed/tables/table-live-grid.ts");
const client = await load("src/managed/tables/table-live-client.ts");
const words = await load("src/managed/tables/table-live-labels.ts");

const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "days", label: "Days", type: "number" },
];
const row = (id, cells, version = 1, position = String(id.charCodeAt(0))) => ({
  id,
  version,
  position,
  cells,
});
const set = (seq, rowId, values, over = {}) => ({
  seq,
  rowId,
  op: "set",
  keys: Object.keys(values),
  author: "u-cyril",
  version: seq,
  values,
  position: null,
  ...over,
});
const LOOK = {
  filters: [],
  sort: null,
  group: null,
  hidden: [],
  rowHeight: 36,
};
const judge = (look = {}, conditions = [], find = "") => ({
  look: { ...LOOK, ...look },
  conditions,
  columns: COLUMNS,
  find,
  textOf: (v) => (v === null || v === undefined ? "" : String(v)),
});
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

// --- The rows ------------------------------------------------------------------------------

test("a change writes its cells once: one already in the row read, or older than this page's own write of the cell, is passed over", () => {
  const rows = [row("r1", { name: "A", days: 1 }, 5), row("r2", { name: "B" })];
  const book = live.newBook();
  const old = live.layChanges(rows, [set(4, "r1", { days: 9 })], book);
  assert.equal(old.rows, rows, "the row was read later than that change");
  const done = live.layChanges(rows, [set(6, "r1", { days: 7 })], book);
  assert.equal(done.rows[0].cells.days, 7);
  assert.equal(done.rows[0].version, 6);
  assert.equal(done.rows[1], rows[1], "other rows are the same objects");
  assert.deepEqual(done.cells, [
    { rowId: "r1", key: "days", author: "u-cyril" },
  ]);
  book.own.set(live.cellId("r1", "name"), 8);
  const mine = live.layChanges(
    done.rows,
    [set(7, "r1", { name: "theirs", days: null })],
    book,
  );
  assert.equal(mine.rows[0].cells.name, "A", "my later write of it stays");
  assert.ok(!("days" in mine.rows[0].cells), "null empties the cell");
});

test("in a sorted or filtered view a row whose place would change waits, and takes it back when it no longer would", () => {
  const sorted = judge({ sort: { key: "days", desc: false } });
  const a = row("r1", { name: "A", days: 1 });
  const b = row("r2", { name: "B", days: 2 });
  const later = { ...a, cells: { ...a.cells, days: 9 } };
  let w = live.noteWaiting(
    live.NONE_WAITING,
    [a, b],
    [later, b],
    new Map(),
    sorted,
  );
  assert.equal(live.waitingCount(w), 1);
  assert.equal(w.placed.get("r1"), a.cells, "placed by the cells it had");
  const named = { ...later, cells: { ...later.cells, name: "A2" } };
  assert.equal(
    live.noteWaiting(w, [later, b], [named, b], new Map(), sorted),
    w,
    "a cell that places nothing changes nothing here",
  );
  w = live.noteWaiting(w, [later, b], [a, b], new Map(), sorted);
  assert.equal(live.waitingCount(w), 0);
  const open = judge(
    { filters: [{ key: "status", op: "is", value: "Open" }] },
    [{ key: "status", op: "is", value: "Open" }],
  );
  const o = row("r1", { status: "Open" });
  const d = { ...o, cells: { status: "Done" } };
  w = live.noteWaiting(live.NONE_WAITING, [o], [d], new Map(), open);
  assert.equal(live.waitingCount(w), 1);
  assert.deepEqual(
    live.showWaiting([d], w, open, false),
    [],
    "Show: it leaves",
  );
});

test("a row placed by its position goes between its neighbours; past the last loaded row it is left to a later page", () => {
  const rows = [row("r1", {}, 1, "2"), row("r2", {}, 1, "4")];
  const ids = (list) => list.map((r) => r.id);
  assert.deepEqual(
    ids(live.placeByPosition(rows, [row("n", {}, 1, "3")], true)),
    ["r1", "n", "r2"],
  );
  assert.deepEqual(
    ids(live.placeByPosition(rows, [row("n", {}, 1, "5")], true)),
    ["r1", "r2"],
  );
  assert.deepEqual(
    ids(live.placeByPosition(rows, [row("n", {}, 1, "5")], false)),
    ["r1", "r2", "n"],
  );
});

// --- The grid ------------------------------------------------------------------------------

function gridOf(rows, over = {}) {
  const log = {
    waiting: live.NONE_WAITING,
    cells: [],
    reloads: 0,
    stale: 0,
    asked: [],
  };
  const state = { rows, judge: judge(), server: new Map(), unsent: new Set() };
  const grid = createLiveGrid({
    rows: () => state.rows,
    lay: (next) => (state.rows = next),
    judge: () => state.judge,
    hasMore: () => false,
    columns: () => COLUMNS,
    held: () => new Map(),
    unsent: (id) => state.unsent.has(id),
    fetchRows: async (ids) => {
      log.asked.push([...ids]);
      return {
        rows: ids.flatMap((id) => state.server.get(id) ?? []),
        nextCursor: null,
        people: {},
        unsortableColumns: [],
        changeSeq: 99,
      };
    },
    onWaiting: (w) => (log.waiting = w),
    onCells: (c) => log.cells.push(...c),
    onPeople() {},
    onReload: () => (log.reloads += 1),
    onStale: () => (log.stale += 1),
    ...over,
  });
  return { grid, state, log };
}
const pageOf = (rows, changeSeq = 1) => ({
  rows,
  nextCursor: null,
  people: {},
  unsortableColumns: [],
  changeSeq,
});

test("the grid lays a change over the rows, waits while a write is on its way, and never lets it undo that write", async () => {
  const { grid, state, log } = gridOf([]);
  grid.adopt(pageOf([row("r1", { name: "A", days: 1 })]));
  grid.receive([set(2, "r1", { days: 5 })]);
  assert.equal(state.rows[0].cells.days, 5);
  assert.equal(grid.isLaid(state.rows[0].cells), true);
  assert.equal(grid.authorOf("r1", "days"), "u-cyril");
  assert.equal(grid.authorOf("r1", "name"), undefined);

  grid.setBusy(true);
  // My own write shows at once; the server puts it after Cyril's change 3, as version 4.
  state.rows = [{ ...state.rows[0], cells: { name: "mine", days: 5 } }];
  grid.receive([set(3, "r1", { name: "theirs", days: 6 })]);
  assert.equal(state.rows[0].cells.name, "mine", "held back while I write");
  state.rows = [{ ...state.rows[0], version: 4 }];
  grid.landed([{ rowId: "r1", key: "name" }], new Map([["r1", 4]]));
  grid.setBusy(false);
  await tick();
  assert.equal(state.rows[0].cells.name, "mine");
  assert.equal(state.rows[0].cells.days, 6, "the other cell came in");
  assert.ok(log.stale > 0);
});

test("changes that arrive while a page is read are laid over it; the page's own are not laid twice", () => {
  const { grid, state } = gridOf([]);
  grid.adopt(pageOf([row("r1", { days: 1 })]));
  grid.empty();
  state.rows = [];
  grid.receive([set(5, "r1", { days: 5 }), set(6, "r1", { days: 6 })]);
  assert.deepEqual(state.rows, [], "no rows are here to change");
  grid.adopt(pageOf([row("r1", { days: 5 }, 5)], 5));
  assert.equal(state.rows[0].cells.days, 6);
});

test("an unsorted view shows a new row at its place and drops a deleted one; a sorted one waits for Show", async () => {
  const { grid, state, log } = gridOf([]);
  const ids = () => state.rows.map((r) => r.id);
  grid.adopt(pageOf([row("a", { days: 1 }), row("c", { days: 3 })]));
  state.server.set("b", row("b", { days: 9 }, 2));
  grid.receive([set(2, "b", { days: 9 }, { op: "add", position: "98" })]);
  await tick();
  assert.deepEqual(ids(), ["a", "b", "c"]);
  assert.equal(live.waitingCount(log.waiting), 0);
  grid.receive([set(3, "a", {}, { op: "delete", version: null })]);
  assert.deepEqual(ids(), ["b", "c"]);

  state.judge = judge({ sort: { key: "days", desc: false } });
  grid.adopt(pageOf([row("c", { days: 3 }), row("b", { days: 9 }, 2)], 3));
  state.server.set("d", row("d", { days: 5 }, 4));
  grid.receive([
    set(4, "d", { days: 5 }, { op: "add", position: "100" }),
    set(5, "c", {}, { op: "delete", version: null }),
    set(6, "b", { name: "B" }),
  ]);
  await tick();
  assert.deepEqual(ids(), ["c", "b"], "nothing moves");
  assert.equal(state.rows[1].cells.name, "B", "values update in place");
  assert.equal(
    live.waitingCount(log.waiting),
    2,
    "the new and the deleted one",
  );
  grid.show();
  assert.deepEqual([...ids()].sort(), ["b", "d"]);
  assert.equal(live.waitingCount(log.waiting), 0);
});

// --- The stream ----------------------------------------------------------------------------

function streamOf() {
  let out;
  const body = new ReadableStream({ start: (c) => (out = c) });
  const send = (text) => out.enqueue(new TextEncoder().encode(text));
  return {
    response: new Response(body, {
      headers: { "Content-Type": "text/event-stream" },
    }),
    send,
    frame: (event, data, id) =>
      send(
        `${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
      ),
    end: () => out.close(),
  };
}

function opened(fetcher, read = async () => ({ changes: [], changeSeq: 1 })) {
  const log = {
    changes: [],
    here: [],
    modes: [],
    revisions: [],
    reloads: 0,
    gone: 0,
  };
  const asked = [];
  const reads = [];
  let hidden = false;
  let turn = () => {};
  const handle = client.openTableLive({
    tableId: "t-1",
    after: 1,
    fetcher: async (url, init) => {
      asked.push(url);
      return fetcher(url, init, asked.length);
    },
    transport: { read: async (url) => (reads.push(url), read(url)) },
    page: {
      hidden: () => hidden,
      onChange: (listener) => ((turn = listener), () => {}),
    },
    handlers: {
      onChanges: (c) => log.changes.push(...c),
      onHere: (v) => log.here.push(v),
      onMode: (m) => log.modes.push(m),
      onRevision: (r) => log.revisions.push(r),
      onReload: () => (log.reloads += 1),
      onGone: () => (log.gone += 1),
    },
  });
  return { handle, log, asked, reads, hide: (v) => ((hidden = v), turn()) };
}

test("the stream gives changes, people and the definition's revision, and carries on from its last number", async () => {
  const first = streamOf();
  const second = streamOf();
  const { handle, log, asked } = opened(async (url, init, n) => {
    assert.equal(init.headers.Accept, "text/event-stream");
    return n === 1 ? first.response : second.response;
  });
  try {
    await tick();
    first.send("retry: 3000\n");
    first.frame("open", { changeSeq: 1, revisionId: "rev-1", erased: 0 }, 1);
    // A frame in two pieces is one frame.
    const text = `id: 4\nevent: changes\ndata: ${JSON.stringify({ changes: [set(4, "r1", { days: 2 })], people: [], changeSeq: 4 })}\n\n`;
    first.send(text.slice(0, 30));
    await tick();
    assert.equal(log.changes.length, 0);
    first.send(text.slice(30));
    first.frame("here", { here: [{ id: "u", displayName: "Cyril Frei" }] });
    first.send("id: 7\n\n");
    await tick();
    assert.deepEqual(
      log.changes.map((c) => c.seq),
      [4],
    );
    assert.equal(log.here.at(-1)[0].displayName, "Cyril Frei");
    assert.deepEqual(log.revisions, ["rev-1"]);
    first.frame("end", { reason: "lifetime" });
    await tick();
    assert.match(asked[1], /after=7$/, "from the last number it was told");
    assert.equal(log.here.at(-1), null, "nobody is shown while it is away");
    second.frame("end", { reason: "access" });
    await tick();
    assert.equal(log.gone, 1);
    assert.equal(asked.length, 2, "it does not come back");
  } finally {
    handle.close();
  }
});

test("too many people: the line is said and the page is asked for; switched off: the page is asked for without a word", async () => {
  const refuse = (status, code) => async () =>
    new Response(JSON.stringify({ code }), { status });
  const read = async () => ({
    changes: [set(3, "r1", { days: 3 })],
    changeSeq: 3,
    more: false,
    erased: 0,
  });
  for (const [status, code, mode] of [
    [429, "capacity-exceeded", "paused"],
    [503, "table-live-disabled", undefined],
  ]) {
    const { handle, log } = opened(refuse(status, code), read);
    await tick();
    assert.equal(log.modes.at(-1), mode);
    handle.close();
  }
  assert.equal(client.POLL_MS, 10_000);
});

test("a hidden page asks for nothing", async () => {
  const original = globalThis.document;
  const asked = [];
  const handle = client.openTableLive({
    tableId: "t-1",
    after: 1,
    fetcher: async (url) => (
      asked.push(url),
      new Response("{}", { status: 503 })
    ),
    transport: { read: async (url) => (asked.push(url), {}) },
    page: { hidden: () => true, onChange: () => () => {} },
    handlers: {
      onChanges() {},
      onHere() {},
      onMode() {},
      onRevision() {},
      onReload() {},
      onGone() {},
    },
  });
  await tick();
  handle.close();
  assert.deepEqual(asked, []);
  assert.equal(globalThis.document, original);
});

// --- The words -----------------------------------------------------------------------------

test("the words are the plan's", () => {
  assert.equal(words.changedByOthers(1), "1 row changed by others");
  assert.equal(words.changedByOthers(2), "2 rows changed by others");
  assert.equal(
    words.clashSentence("Cyril Frei", "Call the harbour"),
    "Cyril Frei changed this to “Call the harbour” while you were typing.",
  );
  assert.equal(words.theirsLabel("Cyril Frei"), "Use Cyril’s");
  assert.equal(words.theirsLabel(null), "Use theirs");
  assert.equal(
    words.LIVE_LABELS.paused,
    "Live changes paused: many people are working here. Updating every 10 seconds.",
  );
});
