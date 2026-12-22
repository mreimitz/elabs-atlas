/**
 * DG-585 (grips, resize and widths): the person's own column order and widths, the grid that draws
 * them, the resize grip that leaves a narrow header's text and menu button free, and Escape from a
 * column menu giving the focus back to the header. The drag itself in a real page is the walk's
 * (W70 to W75, scripts/tests/helpers/table-editor-walk.mjs).
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-grid-arrange.test.mjs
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

const arrange = await load("src/managed/tables/table-grid-arrange.ts");
const state = await load("src/managed/tables/table-view-state.ts");
const client = await load("src/managed/tables/table-client.ts");
const save = await load("src/managed/tables/table-view-save.ts");
const grid = await load("src/managed/tables/table-grid.tsx");
const paste = await load("src/managed/tables/table-paste.ts");

const COLUMNS = [
  { key: "name", label: "Name", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open"] },
  { key: "days", label: "Days", type: "number" },
  { key: "paid", label: "Paid", type: "check", width: 300 },
];

// --- The person's order and widths, React free --------------------------------------------------

test("a width is whole and within the format's 40 to 1200; a column starts at its authored width, else by what it holds", () => {
  assert.equal(arrange.clampWidth(12), 40);
  assert.equal(arrange.clampWidth(5000), 1200);
  assert.equal(arrange.clampWidth(150.6), 151);
  assert.equal(arrange.defaultWidth(COLUMNS[0], true), 288);
  // A choice fits its name and its longest option, and a very long option is cut.
  assert.equal(arrange.defaultWidth(COLUMNS[1], false), 116);
  const choice = (options) =>
    arrange.defaultWidth({ ...COLUMNS[1], options }, false);
  assert.ok(choice(["Waiting for approval"]) > 150);
  assert.equal(choice(["x".repeat(300)]), 220);
  // A number is narrow, unless its name needs more. The start leaves room beside the name for the
  // menu button of the header pointed at.
  assert.equal(arrange.defaultWidth(COLUMNS[2], false), 101);
  assert.ok(
    arrange.defaultWidth(
      { ...COLUMNS[2], label: "Days until go-live" },
      false,
    ) > 160,
  );
  assert.equal(arrange.defaultWidth(COLUMNS[3], false), 300);
  // The eye of "Only for us" gets its own room, so a short name does not push it out of the header.
  assert.equal(
    arrange.defaultWidth({ ...COLUMNS[2], internal: true }, false),
    119,
  );
  // A day with its year ("30 Sept 2026": 89 px and the padding) stays on one line.
  assert.ok(
    arrange.defaultWidth({ key: "due", label: "Due", type: "date" }, false) >=
      110,
  );
  assert.deepEqual(arrange.columnSizeFor("days", COLUMNS), {
    size: 101,
    minSize: 40,
    maxSize: 1200,
  });
  assert.deepEqual(arrange.columnSizeFor("select", COLUMNS), {});
});

test("only widths that differ from the column's start are kept: never the tick boxes, a gone column or a start width", () => {
  assert.deepEqual(
    arrange.widthOverrides(
      { select: 60, name: 288, days: 90.4, gone: 300, paid: 3000 },
      COLUMNS,
    ),
    { days: 90, paid: 1200 },
  );
  assert.equal(
    arrange.widthOverrides({ name: 288, paid: 300 }, COLUMNS),
    arrange.NO_WIDTHS,
  );
  // The grid's updater is a function of the widths now.
  assert.deepEqual(
    arrange.nextWidths(
      (old) => ({ ...old, status: 20 }),
      { days: 90 },
      COLUMNS,
    ),
    { status: 40, days: 90 },
  );
});

test("the grid draws the tick boxes first, then the person's order; a moved column leaves a hidden one in its place", () => {
  assert.deepEqual(arrange.gridOrder(COLUMNS, [], true), [
    "select",
    "name",
    "status",
    "days",
    "paid",
  ]);
  // A gone column and a repeat drop out of the kept order.
  assert.deepEqual(
    arrange.gridOrder(
      COLUMNS,
      ["days", "gone", "paid", "name", "days", "status"],
      false,
    ),
    ["days", "paid", "name", "status"],
  );
  // "status" is hidden: the grid draws name, days, paid and moves paid first.
  assert.deepEqual(
    arrange.personOrder(["select", "paid", "name", "days"], COLUMNS, []),
    ["paid", "status", "name", "days"],
  );
  // Back to the authored order: nothing is kept.
  assert.equal(
    arrange.personOrder(["name", "status", "days", "paid"], COLUMNS, [
      "days",
      "name",
      "status",
      "paid",
    ]),
    arrange.NO_ORDER,
  );
});

test("a column added after another lands right after it in the person's own order too, not at the end", () => {
  // The person moved Paid first; then "Add column after" Status adds Due, and after Due, Cost.
  const kept = ["paid", "name", "status", "days"];
  const added = [
    COLUMNS[0],
    COLUMNS[1],
    { key: "due", label: "Due", type: "date" },
    { key: "cost", label: "Cost", type: "number" },
    COLUMNS[2],
    COLUMNS[3],
  ];
  assert.deepEqual(arrange.gridOrder(added, kept, true), [
    "select",
    "paid",
    "name",
    "status",
    "due",
    "cost",
    "days",
  ]);
  // After Paid, which the person moved first: the new column follows Paid there.
  const afterPaid = [...COLUMNS, { key: "note", label: "Note", type: "text" }];
  assert.deepEqual(arrange.gridOrder(afterPaid, kept, false), [
    "paid",
    "note",
    "name",
    "status",
    "days",
  ]);
  // A reload from this browser keeps the same place, and so does the next move of a column.
  assert.deepEqual(arrange.sanitizeOrder(kept, added), [
    "paid",
    "name",
    "status",
    "due",
    "cost",
    "days",
  ]);
  assert.deepEqual(
    arrange.personOrder(
      ["select", "name", "paid", "status", "due", "cost", "days"],
      added,
      kept,
    ),
    ["name", "paid", "status", "due", "cost", "days"],
  );
});

// Revert note: build shownInOrder from the authored columns (columns.filter, without arrangedKeys)
// and the count is 0, the made row holds Days instead of Note.
test("a paste runs over the columns in the person's own order: the count of values with no column and the rows it makes", () => {
  const editable = (c) => c.type !== "formula";
  const rows = [{ id: "r1" }];
  const anchor = { rowId: "r1", columnId: "name" };
  // Authored Name, Days, Cost (a formula, it takes no typing); the person moved Cost before Days.
  const counted = [
    { key: "name", label: "Name", type: "text" },
    { key: "days", label: "Days", type: "number" },
    { key: "cost", label: "Cost", type: "formula", formula: "days * 2" },
  ];
  const countedShown = arrange.shownInOrder(
    counted,
    ["name", "cost", "days"],
    [],
  );
  assert.deepEqual(
    countedShown.map((c) => c.key),
    ["name", "cost", "days"],
  );
  // "b" lands on Cost, as the person sees it: one value had no column.
  assert.equal(
    paste.pasteWithoutColumn("a\tb", rows, countedShown, anchor, editable),
    1,
  );
  // Authored Name, Days, Note; the person moved Note before Days: a line below the last row
  // makes a row whose second value goes to Note.
  const made = [
    { key: "name", label: "Name", type: "text" },
    { key: "days", label: "Days", type: "number" },
    { key: "note", label: "Note", type: "text" },
  ];
  const madeShown = arrange.shownInOrder(made, ["name", "note", "days"], []);
  assert.deepEqual(
    paste.pasteOverflow("a\tb\nx\thello", rows, madeShown, anchor, editable)
      ?.cellsList,
    [{ name: "x", note: "hello" }],
  );
  // A hidden column is left out, and the first authored column stays drawn even when hidden.
  assert.deepEqual(
    arrange
      .shownInOrder(made, ["note", "days", "name"], ["days", "name"])
      .map((c) => c.key),
    ["note", "name"],
  );
});

test("the look holds the order and widths: the reducer, a reload from this browser and Back to the saved view", () => {
  const saved = state.savedViewState(
    { id: "all", name: "All", kind: "grid" },
    COLUMNS,
  );
  assert.equal("widths" in saved, false);
  assert.equal("order" in saved, false);
  let look = state.reduceView(
    saved,
    { type: "setWidths", widths: { days: 90, name: 288 } },
    COLUMNS,
  );
  look = state.reduceView(
    look,
    { type: "setOrder", order: ["select", "days", "name", "status", "paid"] },
    COLUMNS,
  );
  assert.deepEqual(look.widths, { days: 90 });
  assert.deepEqual(look.order, ["days", "name", "status", "paid"]);
  assert.equal(state.isDirty(look, saved), true);
  // Not a change of what the rows are; design A: "Save for everyone" writes them (to the table's
  // columns), so it is offered for them.
  assert.equal(state.shapeDiffers(look, saved), true);
  assert.equal(state.queryDirty(look, saved, COLUMNS), false);
  const ops = save.saveLookOperations("all", look);
  assert.deepEqual(Object.keys(ops[0].set).sort(), [
    "filters",
    "group",
    "hidden",
    "sort",
  ]);
  // Row height alone stays the person's own: nothing to save.
  assert.equal(state.shapeDiffers({ ...saved, rowHeight: 56 }, saved), false);

  const kept = new Map();
  const storage = {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, v),
    removeItem: (k) => kept.delete(k),
  };
  state.storeView(storage, "t-1", "all", look, saved);
  assert.deepEqual(state.loadView(storage, "t-1", "all", COLUMNS, saved), look);
  // Another view of the same table keeps its own (none here).
  assert.deepEqual(
    state.loadView(storage, "t-1", "other", COLUMNS, saved),
    saved,
  );
  // A column gone since: its width and place are dropped, the rest stays.
  const fewer = COLUMNS.filter((c) => c.key !== "days");
  const later = state.loadView(storage, "t-1", "all", fewer, saved);
  assert.equal("widths" in later, false);
  assert.equal("order" in later, false);
  // Back to the saved view forgets both.
  const back = state.reduceView(look, { type: "reset", to: saved }, COLUMNS);
  state.storeView(storage, "t-1", "all", back, saved);
  assert.equal(kept.size, 0);
});

test("the table's authored width is read from its text", () => {
  const definition = client.readTableDefinition(`table: 1
title: T
columns:
  - { key: name, label: Name, type: text, width: 320 }
  - { key: days, label: Days, type: number, width: wide }
views:
  - { id: all, name: All, kind: grid }
`);
  assert.equal(definition.columns[0].width, 320);
  assert.equal("width" in definition.columns[1], false);
});

// Design A. Revert notes: leave `arrangementOperations` out of `saveLookOperations`
// (table-view-save.ts) and the save's operations hold only the view's fields, so the operation
// and saved-text assertions fail; drop the "rearrange" case of `reduceView` (table-view-state.ts)
// and the look keeps an order the table now has itself, so "Save for everyone" stays offered and
// the last assertions fail.
const ARRANGE_YAML = `table: 1
title: T
columns:
  - { key: name, label: Name, type: text }
  - { key: status, label: Status, type: choice, options: [Open] }
  - { key: days, label: Days, type: number }
  - { key: paid, label: Paid, type: check, width: 300 }
views:
  - { id: all, name: All, kind: grid }
`;

test("Save for everyone writes the look's column order and widths to the table's columns in the same revision; after it the look is the saved view again", async () => {
  const define = await load("src/spec/table-define.mjs");
  const before = client.readTableDefinition(ARRANGE_YAML);
  const saved = state.savedViewState(before.views[0], before.columns);
  let look = state.reduceView(
    saved,
    { type: "setOrder", order: ["select", "days", "name", "status", "paid"] },
    before.columns,
  );
  look = state.reduceView(
    look,
    { type: "setWidths", widths: { days: 90, paid: 300 } },
    before.columns,
  );
  const ops = save.saveLookOperations("all", look, before.columns);
  assert.equal(ops[0].op, "setView");
  assert.deepEqual(ops.slice(1), [
    { op: "moveColumn", key: "days", after: null },
    { op: "setColumn", key: "days", set: { width: 90 } },
  ]);
  const { yaml } = define.defineTable(ARRANGE_YAML, ops);
  const after = client.readTableDefinition(yaml);
  assert.deepEqual(
    after.columns.map((c) => [c.key, c.width]),
    [
      ["days", 90],
      ["name", undefined],
      ["status", undefined],
      ["paid", 300],
    ],
  );
  // The reloaded columns: the kept order and width are the table's own now and are dropped.
  const again = state.reduceView(look, { type: "rearrange" }, after.columns);
  assert.equal("order" in again, false);
  assert.equal("widths" in again, false);
  const savedNow = state.savedViewState(after.views[0], after.columns);
  assert.equal(state.shapeDiffers(again, savedNow), false);
  assert.equal(state.isDirty(again, savedNow), false);
  // Nothing changed: the same look comes back, so the page draws nothing again.
  assert.equal(
    state.reduceView(savedNow, { type: "rearrange" }, after.columns),
    savedNow,
  );
});

test("the order goes as the fewest moves from the authored order, and a hidden column never becomes the table's first", () => {
  const apply = (ops) => {
    const keys = COLUMNS.map((c) => c.key);
    for (const op of ops.filter((o) => o.op === "moveColumn")) {
      keys.splice(keys.indexOf(op.key), 1);
      keys.splice(
        op.after === null ? 0 : keys.indexOf(op.after) + 1,
        0,
        op.key,
      );
    }
    return keys;
  };
  assert.deepEqual(arrange.arrangementOperations(COLUMNS, [], {}), []);
  const reversed = arrange.arrangementOperations(
    COLUMNS,
    ["paid", "days", "status", "name"],
    {},
  );
  assert.deepEqual(apply(reversed), ["paid", "days", "status", "name"]);
  assert.equal(reversed.length, 3);
  // Paid moved first, then hidden: the first shown column, Name, stays the table's first.
  const hiddenFirst = arrange.arrangementOperations(
    COLUMNS,
    ["paid", "name", "status", "days"],
    {},
    ["paid"],
  );
  assert.deepEqual(hiddenFirst, [
    { op: "moveColumn", key: "paid", after: "name" },
  ]);
  assert.deepEqual(apply(hiddenFirst), ["name", "paid", "status", "days"]);
  // The first column moved last is one move, not one for each column that went ahead of it.
  // Revert note: the walk that moved every column not yet in its place sends three here.
  const firstLast = arrange.arrangementOperations(
    COLUMNS,
    ["status", "days", "paid", "name"],
    {},
  );
  assert.deepEqual(firstLast, [
    { op: "moveColumn", key: "name", after: "paid" },
  ]);
  assert.deepEqual(apply(firstLast), ["status", "days", "paid", "name"]);
  // Two columns out of place: two moves, and the order comes out right.
  const two = arrange.arrangementOperations(
    COLUMNS,
    ["days", "name", "paid", "status"],
    {},
  );
  assert.equal(two.length, 2);
  assert.deepEqual(apply(two), ["days", "name", "paid", "status"]);
  // Widths only: one `width` per kept width, whole and within the limits.
  assert.deepEqual(
    arrange.arrangementOperations(COLUMNS, [], { status: 2000.4 }),
    [{ op: "setColumn", key: "status", set: { width: 1200 } }],
  );
});

// Revert note: give `sanitizeOrder` (table-grid-arrange.ts) its old check, the kept order against
// the authored one alone, and the look keeps Paid first after the save, so "Save for everyone"
// stays offered for a save that changes nothing and the assertions after the save fail.
test("a look that moved a column first and hid it is the saved view again after Save for everyone", async () => {
  const define = await load("src/spec/table-define.mjs");
  const before = client.readTableDefinition(ARRANGE_YAML);
  const saved = state.savedViewState(before.views[0], before.columns);
  let look = state.reduceView(
    saved,
    { type: "setOrder", order: ["select", "paid", "name", "status", "days"] },
    before.columns,
  );
  look = state.reduceView(
    look,
    { type: "setHidden", key: "paid", hidden: true },
    before.columns,
  );
  assert.deepEqual(look.order, ["paid", "name", "status", "days"]);
  const ops = save.saveLookOperations("all", look, before.columns);
  assert.deepEqual(ops.slice(1), [
    { op: "moveColumn", key: "paid", after: "name" },
  ]);
  const after = client.readTableDefinition(
    define.defineTable(ARRANGE_YAML, ops).yaml,
  );
  assert.deepEqual(
    after.columns.map((c) => c.key),
    ["name", "paid", "status", "days"],
  );
  const again = state.reduceView(look, { type: "rearrange" }, after.columns);
  assert.equal("order" in again, false);
  const savedNow = state.savedViewState(after.views[0], after.columns);
  assert.equal(state.shapeDiffers(again, savedNow), false);
  assert.equal(state.isDirty(again, savedNow), false);
  // A second save writes no move: the look has nothing of its own left.
  assert.deepEqual(
    save.saveLookOperations("all", again, after.columns).slice(1),
    [],
  );
  // The same look kept from before reads back with no order of its own either.
  assert.equal("order" in state.sanitize(look, after.columns), false);
});

// --- The grid ------------------------------------------------------------------------------------

function editing() {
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
  };
}

const ROWS = [
  { id: "r-1", version: 1, cells: { name: "A", status: "Open", days: 5 } },
  { id: "r-2", version: 1, cells: { name: "B", status: "Open", days: 7 } },
];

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
  ...extra,
});

/** The opening tag of each header cell, by its column. */
const headerTags = (markup) =>
  [...markup.matchAll(/<th\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => /data-column="/.test(tag));
const headerOf = (markup, key) =>
  headerTags(markup).find((tag) => tag.includes(`data-column="${key}"`)) ?? "";

test("the grid draws the person's order and widths; a column the person did not size keeps its start", () => {
  const markup = renderToStaticMarkup(
    h(
      grid.TableGrid,
      gridProps({
        order: ["days", "name", "status", "paid"],
        widths: { days: 90 },
      }),
    ),
  );
  assert.deepEqual(
    headerTags(markup)
      .map((tag) => /data-column="([^"]+)"/.exec(tag)[1])
      .filter((key) => key !== "select"),
    ["days", "name", "status", "paid"],
  );
  assert.match(headerOf(markup, "days"), /width:90px/);
  assert.match(headerOf(markup, "status"), /width:116px/);
  assert.match(headerOf(markup, "paid"), /width:300px/);
  assert.match(markup, /data-slot="data-table-resize-handle"/);
});

test("the resize grip fits inside the header's end padding, for a reader too", () => {
  assert.equal(
    arrange.RESIZE_GRIP_CLASS,
    "[&_[data-slot=data-table-resize-handle]]:w-[8px]!",
  );
  const markup = renderToStaticMarkup(
    h(grid.TableGrid, gridProps({ canEdit: false })),
  );
  const wrapper =
    /<div[^>]*data-slot="table-grid"[^>]*>/.exec(markup)?.[0] ?? "";
  assert.ok(
    // The markup escapes the class's "&".
    wrapper.includes(arrange.RESIZE_GRIP_CLASS.replaceAll("&", "&amp;")),
    "the grid's wrapper narrows the library's grip",
  );
  assert.match(markup, /data-slot="data-table-resize-handle"/);
});

// --- Escape from a column menu -------------------------------------------------------------------

const settle = (ms = 30) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
async function until(read, what) {
  for (let tries = 0; tries < 60; tries += 1) {
    if (read()) return;
    await settle();
  }
  assert.fail(`timed out waiting for ${what}`);
}
async function press(target, key, init = {}) {
  await act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
}

test("Escape in a column menu gives the focus back to that column's header", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const mount = createRoot(host);
  await act(async () => {
    mount.render(h(grid.TableGrid, gridProps({ onToggleInternal() {} })));
  });
  try {
    const header = () =>
      [...host.querySelectorAll("[data-grid-header]")].find(
        (el) => el.closest("th")?.getAttribute("data-column") === "days",
      ) ?? null;
    await until(() => header() !== null, "the Days header");
    await act(async () => header().focus());
    await press(header(), "ArrowDown", { altKey: true });
    const menu = () => document.querySelector('[role="menu"]');
    await until(() => menu() !== null, "the column menu");
    await until(
      () => menu().contains(document.activeElement),
      "the focus in the menu",
    );
    await press(document.activeElement, "Escape");
    await until(() => menu() === null, "the menu to close");
    await until(
      () =>
        document.activeElement?.closest("th")?.getAttribute("data-column") ===
        "days",
      "the focus back on the Days header",
    );
  } finally {
    await act(async () => mount.unmount());
    host.remove();
  }
});
