/**
 * DG-585 (row move, screen half): when the row grip shows (owner rule: only small, plain lists, at
 * most 80 rows, never sorted or grouped, an editor wider than a phone), what a move sends (`after`:
 * the row then directly above in the shown list), Alt+Shift+Up/Down on a cell, the grip's words, and
 * review N1 (a column's width is kept in this browser once per drag, not at every step). The write,
 * its refusal and undo run against a scripted server in table-grid-editing.test.mjs; the history's
 * "Moved the row" in table-row-panel.test.mjs; the drag in a real page is the walk's (W130 to W139,
 * scripts/tests/helpers/table-editor-walk.mjs).
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-row-move.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const move = await load("src/managed/tables/table-row-move.ts");
const labels = await load("src/managed/tables/labels.ts");
const arrange = await load("src/managed/tables/table-grid-arrange.ts");
const state = await load("src/managed/tables/table-view-state.ts");
const grid = await load("src/managed/tables/table-grid.tsx");

const COLUMNS = [
  { key: "name", label: "Name", type: "text" },
  { key: "days", label: "Days", type: "number" },
];
const ROWS = [
  { id: "r-1", version: 1, cells: { name: "A", days: 5 } },
  { id: "r-2", version: 1, cells: { name: "B", days: 7 } },
];
const list = (...names) => names.map((id) => ({ id }));

// --- When the grip shows, React free -------------------------------------------------------------

// Revert note: make `rowMoveAllowed` ignore any one of its conditions (or raise ROW_MOVE_LIMIT) and
// the matching assertion fails.
test("the row grip is for an editor on a small, plain list seen whole, wider than a phone", () => {
  const plain = {
    canEdit: true,
    narrow: false,
    sorted: false,
    grouped: false,
    allLoaded: true,
    count: 80,
  };
  assert.equal(move.ROW_MOVE_LIMIT, 80);
  assert.equal(move.rowMoveAllowed(plain), true);
  assert.equal(move.rowMoveAllowed({ ...plain, count: 81 }), false, "> 80");
  assert.equal(move.rowMoveAllowed({ ...plain, sorted: true }), false);
  assert.equal(move.rowMoveAllowed({ ...plain, grouped: true }), false);
  assert.equal(move.rowMoveAllowed({ ...plain, canEdit: false }), false);
  assert.equal(move.rowMoveAllowed({ ...plain, narrow: true }), false);
  assert.equal(move.rowMoveAllowed({ ...plain, allLoaded: false }), false);
});

// Revert note: make `moveOf` take `after` from the full table instead of the shown list, or count
// the moved row itself as the one above, and the `after` assertions fail.
test("a move sends the row then directly above it in the shown list; null puts it first", () => {
  const shown = list("a", "b", "c", "d");
  assert.deepEqual(move.moveOf(shown, 0, 2), {
    rowId: "a",
    after: "c",
    place: 3,
    total: 4,
  });
  assert.deepEqual(move.moveOf(shown, 3, 0), {
    rowId: "d",
    after: null,
    place: 1,
    total: 4,
  });
  assert.equal(move.moveOf(shown, 1, 1), null, "dropped where it was");
  assert.equal(move.moveOf(shown, 1, 9), null);
  // A filtered view shows b and d of a, b, c, d. d moved to the top has no visible row above it, so
  // it goes first; b moved down goes right after d, the visible row now above it.
  const filtered = list("b", "d");
  assert.equal(move.moveOf(filtered, 1, 0).after, null);
  assert.equal(move.moveOf(filtered, 0, 1).after, "d");
  // The server's placement, mirrored on screen: right after `after` in the full order.
  assert.deepEqual(
    move.placeAfter(list("a", "b", "c", "d"), "b", "d").map((r) => r.id),
    ["a", "c", "d", "b"],
  );
  assert.deepEqual(
    move.placeAfter(list("a", "b", "c"), "c", null).map((r) => r.id),
    ["c", "a", "b"],
  );
  const same = list("a", "b");
  assert.equal(move.placeAfter(same, "b", "a"), same, "no move, same list");
  assert.equal(move.placeAfter(same, "x", null), same);
  assert.equal(move.aboveOf(same, "a"), null);
  assert.equal(move.aboveOf(same, "b"), "a");
  assert.equal(move.aboveOf(same, "x"), undefined);
  // One place by the keys; nothing past either end.
  assert.deepEqual(move.stepOf(same, "a", 1), {
    rowId: "a",
    after: "b",
    place: 2,
    total: 2,
  });
  assert.deepEqual(move.stepOf(same, "b", -1), {
    rowId: "b",
    after: null,
    place: 1,
    total: 2,
  });
  assert.equal(move.stepOf(same, "a", -1), null);
  assert.equal(move.stepOf(same, "b", 1), null);
});

// Revert note: drop the Ctrl/Meta or Shift check in `moveKeyStep` and a plain Alt+Up or
// Ctrl+Alt+Shift+Down counts as a move.
test("Alt+Shift+Up and Alt+Shift+Down are the keys, nothing else", () => {
  const key = (k, extra = {}) => ({
    key: k,
    altKey: true,
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    ...extra,
  });
  assert.equal(move.moveKeyStep(key("ArrowUp")), -1);
  assert.equal(move.moveKeyStep(key("ArrowDown")), 1);
  assert.equal(move.moveKeyStep(key("ArrowDown", { shiftKey: false })), null);
  assert.equal(move.moveKeyStep(key("ArrowDown", { altKey: false })), null);
  assert.equal(move.moveKeyStep(key("ArrowDown", { ctrlKey: true })), null);
  assert.equal(move.moveKeyStep(key("ArrowDown", { metaKey: true })), null);
  assert.equal(move.moveKeyStep(key("ArrowLeft")), null);
});

// Revert note: return undefined for `data.table.reorderHandle` in `rowMoveWords` and the grip is
// named by the library's "Reorder A".
test("the grip's words are Atlas's: Move row <name>, said moves name the place", () => {
  assert.equal(
    move.rowMoveWords("data.table.reorderHandle", { name: "A" }),
    "Move row A",
  );
  assert.equal(
    move.rowMoveWords("data.table.reorderDropped", {
      name: "A",
      position: 2,
      total: 3,
    }),
    "Moved “A” to place 2 of 3",
  );
  assert.equal(
    move.rowMoveWords("data.table.reorderColumnHeader"),
    labels.ROW_MOVE_LABELS.column,
  );
  assert.equal(move.rowMoveWords("data.table.columnMenu"), undefined);
});

// --- The grid ------------------------------------------------------------------------------------

function editing(moves = []) {
  return {
    onCellEdit() {},
    onCellSelectionChange() {},
    notePaste() {},
    unsaved: new Set(),
    undo() {},
    redo() {},
    gesture: { current: "edit" },
    rowSelection: {},
    setRowSelection() {},
    ticked: new Set(),
    addRowFromText: async () => true,
    setForTicked() {},
    clearTicks() {},
    moveRow: async (rowId, after) => {
      moves.push([rowId, after]);
      return true;
    },
  };
}

const gridProps = (extra = {}) => ({
  columns: COLUMNS,
  rows: ROWS,
  canEdit: true,
  editing: editing(),
  loading: false,
  hasMore: false,
  loadingMore: false,
  onLoadMore() {},
  onOrder() {},
  onWidths() {},
  rowMove: true,
  ...extra,
});

const GRIP = /data-slot="data-table-row-drag-handle"/;

// Revert note: drop `enableRowReorder` from TableGrid (or keep `enableRowVirtualization` on, which
// silently turns the library's reorder off) and no grip is drawn.
test("a plain list an editor may move draws a grip on every row, named Move row <name>", () => {
  const markup = renderToStaticMarkup(h(grid.TableGrid, gridProps()));
  const grips = [...markup.matchAll(/<[^>]*data-table-row-drag-handle[^>]*>/g)];
  assert.equal(grips.length, 2, "one grip per row");
  assert.match(grips[0][0], /aria-label="Move row A"/);
  assert.match(grips[1][0], /aria-label="Move row B"/);
  assert.match(markup, /Move rows/, "the grip column's name");
  assert.match(markup, /data-slot="table-row-moved"/, "the keys' live region");
});

// Revert note: drop `sort === null` or `group === null` (or `canEdit`) from `movable` in TableGrid
// and the matching case draws a grip.
test("no grip while sorted or grouped, for a reader, or when the page says the list is not movable", () => {
  const cases = {
    sorted: { sort: { key: "days", desc: false } },
    grouped: { group: "name" },
    reader: { canEdit: false },
    "not movable (more than 80, a phone, not all loaded)": { rowMove: false },
  };
  for (const [label, extra] of Object.entries(cases)) {
    const markup = renderToStaticMarkup(h(grid.TableGrid, gridProps(extra)));
    assert.doesNotMatch(markup, GRIP, label);
    assert.doesNotMatch(markup, /Move rows/, label);
    assert.doesNotMatch(markup, /data-slot="table-row-moved"/, label);
  }
});

const settle = (ms = 30) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

async function mountGrid(extra) {
  const host = document.createElement("div");
  document.body.append(host);
  const mount = createRoot(host);
  await act(async () => mount.render(h(grid.TableGrid, gridProps(extra))));
  await settle();
  return {
    host,
    unmount: async () => {
      await act(async () => mount.unmount());
      host.remove();
    },
  };
}

async function press(target, key, init = {}) {
  let event;
  await act(async () => {
    event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
  });
  return event;
}

// Revert note: drop the `moveKeyStep` branch in TableGrid's onKeyDownCapture and no move is asked
// for and the live region stays empty.
test("Alt+Shift+Down on a cell moves its row one place, says so, and asks the page for `after`", async () => {
  const moves = [];
  const page = await mountGrid({ editing: editing(moves) });
  try {
    const cell = page.host.querySelector(
      "[data-grid-row='r-1'][data-grid-col='days']",
    );
    assert.ok(cell, "the cell is drawn");
    const event = await press(cell, "ArrowDown", {
      altKey: true,
      shiftKey: true,
    });
    await settle();
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(moves, [["r-1", "r-2"]]);
    assert.equal(
      page.host.querySelector("[data-slot='table-row-moved']").textContent,
      "Moved “A” to place 2 of 2",
    );
    // Already at the top: Alt+Shift+Up on the first row asks for nothing.
    await press(
      page.host.querySelector("[data-grid-row='r-1'][data-grid-col='name']"),
      "ArrowUp",
      { altKey: true, shiftKey: true },
    );
    await settle();
    assert.equal(moves.length, 1);
  } finally {
    await page.unmount();
  }
});

test("Alt+Shift+Down asks for nothing while the list is sorted or for a reader", async () => {
  for (const extra of [
    { sort: { key: "days", desc: false } },
    { canEdit: false },
  ]) {
    const moves = [];
    const page = await mountGrid({ ...extra, editing: editing(moves) });
    try {
      const cell = page.host.querySelector("[data-grid-row][data-grid-col]");
      if (cell)
        await press(cell, "ArrowDown", { altKey: true, shiftKey: true });
      await settle();
      assert.deepEqual(moves, []);
    } finally {
      await page.unmount();
    }
  }
});

// --- Review N1: a column's width is kept once per drag --------------------------------------------

function fakeTimers() {
  const waiting = new Map();
  let next = 0;
  return {
    timers: {
      set: (fn) => {
        next += 1;
        waiting.set(next, fn);
        return next;
      },
      clear: (handle) => waiting.delete(handle),
    },
    run: () => {
      for (const [handle, fn] of [...waiting]) {
        waiting.delete(handle);
        fn();
      }
    },
    size: () => waiting.size,
  };
}

// Revert note: have `later` write at once (as the asset view's effect did before N1) and the
// storage is written once per step, 20 times.
test("N1: a drag of 20 steps keeps the width in this browser once, when the pointer is let go", () => {
  const writes = [];
  const clock = fakeTimers();
  const store = arrange.createDeferredStore(clock.timers);
  for (let step = 1; step <= 20; step += 1)
    store.later(() => writes.push(100 + step));
  assert.deepEqual(writes, [], "nothing kept during the drag");
  assert.equal(clock.size(), 1, "one waiting write, the newest");
  store.flush();
  assert.deepEqual(writes, [120], "kept once, the last width");
  store.flush();
  assert.deepEqual(writes, [120], "a second let-go keeps nothing more");
  // Keys (Alt+Left/Right): kept once after the quiet delay.
  store.later(() => writes.push(130));
  store.later(() => writes.push(140));
  clock.run();
  assert.deepEqual(writes, [120, 140]);
  // Any other change is kept at once, after what still waited, so the order holds.
  store.later(() => writes.push("width"));
  store.now(() => writes.push("sort"));
  assert.deepEqual(writes.slice(-2), ["width", "sort"]);
  assert.equal(arrange.WIDTH_STORE_DELAY, 250);
});

// Revert note: return `withArrangement(...)` unconditionally in the reducer's `setWidths` and the
// repeat at the drag's end makes a new state (and a store) for nothing.
test("N1: the same widths again change nothing; only a change of widths alone waits", () => {
  const saved = state.savedViewState(
    { id: "all", name: "All", kind: "grid" },
    COLUMNS,
  );
  const sized = state.reduceView(
    saved,
    { type: "setWidths", widths: { name: 300 } },
    COLUMNS,
  );
  assert.notEqual(sized, saved);
  const again = state.reduceView(
    sized,
    { type: "setWidths", widths: { name: 300 } },
    COLUMNS,
  );
  assert.equal(again, sized, "the same state");
  const wider = state.reduceView(
    sized,
    { type: "setWidths", widths: { name: 320 } },
    COLUMNS,
  );
  assert.equal(state.onlyWidthsChanged(sized, wider), true);
  assert.equal(state.onlyWidthsChanged(saved, sized), true);
  assert.equal(state.onlyWidthsChanged(sized, sized), false);
  const sorted = state.reduceView(
    wider,
    { type: "setSort", sort: { key: "days", desc: false } },
    COLUMNS,
  );
  assert.equal(state.onlyWidthsChanged(wider, sorted), false);
});
