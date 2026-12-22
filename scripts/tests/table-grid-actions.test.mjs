/**
 * DG-585 (grid actions): the plain parts of Show only, Shift+Enter, Duplicate and the paste that
 * has values for no column: where a row made below another goes (the same position the server
 * would compute), the cells a copy takes, the condition Show only adds, the words, which key
 * makes a row below, and the ticked bar's Duplicate button.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-grid-actions.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import * as tableRows from "../../server/managed/table-rows.mjs";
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

const actions = await load("src/managed/tables/table-grid-actions.ts");
const paste = await load("src/managed/tables/table-paste.ts");
const state = await load("src/managed/tables/table-view-state.ts");
const labels = await load("src/managed/tables/labels.ts");
const client = await load("src/managed/tables/table-client.ts");
const editors = await load("src/managed/tables/table-cell-editors.tsx");
const grid = await load("src/managed/tables/table-grid.tsx");

const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "days", label: "Days", type: "number" },
  { key: "weight", label: "Weight", type: "formula", formula: "days * 2" },
];
const row = (id, position, cells = {}) => ({
  id,
  version: 1,
  ...(position === undefined ? {} : { position }),
  cells,
});

// --- Positions ---------------------------------------------------------------------------------

test("a position between two rows is the one the server computes", () => {
  const pairs = [
    [null, null],
    ["1", "2"],
    ["1", "1.1"],
    [null, "0.5"],
    ["3", null],
    ["-2", "-1"],
    ["0.25", "0.5"],
    ["7", "7.000001"],
    ["-0.5", null],
  ];
  for (const [before, after] of pairs)
    assert.equal(
      actions.positionBetween(before, after),
      tableRows.positionBetween(before, after),
      `${before} .. ${after}`,
    );
});

test("no position when the server would refuse it: neighbours out of order, unreadable, or too long", () => {
  assert.equal(actions.positionBetween("2", "1"), null);
  assert.equal(actions.positionBetween("2", "2"), null);
  assert.equal(actions.positionBetween("1e3", null), null);
  assert.equal(actions.positionBetween(null, "x"), null);
  // The rows API takes at most 64 characters.
  const long = `1.${"0".repeat(61)}1`;
  assert.equal(long.length, 64);
  assert.equal(actions.positionBetween("1", long), null);
  assert.equal(actions.MAX_POSITION_LENGTH, 64);
});

test("a row made below another goes between it and the loaded row that comes next, in position order", () => {
  const rows = [row("a", "1"), row("c", "3"), row("b", "2"), row("z")];
  assert.equal(actions.positionBelow(rows[0], rows), "1.5");
  assert.equal(actions.positionBelow(rows[2], rows), "2.5");
  // The last loaded row: halfway to the next whole step, so a row not loaded yet stays after it.
  assert.equal(actions.positionBelow(rows[1], rows), "3.5");
  // A row the server gave no position: the new row goes to the end.
  assert.equal(actions.positionBelow(rows[3], rows), null);
  // Between neighbours of different scale.
  assert.equal(
    actions.positionBelow(row("p", "1.25"), [row("p", "1.25"), row("q", "2")]),
    "1.625",
  );
});

// --- Copies and conditions ---------------------------------------------------------------------

test("a copy takes the editable cells that hold a value; a value marked as not fitting goes as typed", () => {
  const source = row("r", "1", {
    name: "Alder",
    status: { v: "Maybe", bad: true },
    days: 0,
    weight: 0,
    gone: "x",
  });
  assert.deepEqual(actions.copiedCells(source, COLUMNS), {
    name: "Alder",
    status: "Maybe",
    days: 0,
  });
  assert.deepEqual(
    actions.copiedCells(row("e", "1", { name: "", days: null }), COLUMNS),
    {},
  );
});

// Revert note: copy a link cell as it is held and the deleted row's id goes along, which the
// server refuses for a cell that did not hold it.
test("a copy links the rows the source links, and keeps a deleted one as its name", () => {
  const links = [{ key: "sup", label: "Supplier", type: "link", many: true }];
  assert.deepEqual(
    actions.copiedCells(
      row("a", "1", {
        sup: [
          { id: "s1", text: "Alder & Co" },
          { id: "s2", text: "Delta Works", deleted: true },
          { text: "Brightlne" },
        ],
      }),
      links,
    ),
    {
      sup: [
        { id: "s1", text: "Alder & Co" },
        { text: "Delta Works" },
        { text: "Brightlne" },
      ],
    },
  );
  assert.deepEqual(actions.copiedCells(row("b", "2", {}), links), {});
});

test("Show only is offered on a text or choice cell that holds a value, with the condition 'is'", () => {
  const [name, status, days, weight] = COLUMNS;
  assert.deepEqual(actions.filterToValue(status, "Open"), {
    key: "status",
    op: "is",
    value: "Open",
  });
  assert.deepEqual(actions.filterToValue(name, "Alder & Co"), {
    key: "name",
    op: "is",
    value: "Alder & Co",
  });
  assert.equal(actions.filterToValue(name, ""), null);
  assert.equal(actions.filterToValue(name, "  "), null);
  assert.equal(actions.filterToValue(name, undefined), null);
  assert.equal(actions.filterToValue(days, 5), null);
  assert.equal(actions.filterToValue(weight, "10"), null);
});

// Revert note: drop the MAX_VALUE_LENGTH check in filterToValue and the 201-character value is
// offered (its condition would be cut to 200 and match other rows).
test("Show only is not offered for a text longer than a condition holds (200 characters)", () => {
  const [name] = COLUMNS;
  const most = "x".repeat(state.MAX_VALUE_LENGTH);
  assert.equal(state.MAX_VALUE_LENGTH, 200);
  assert.deepEqual(actions.filterToValue(name, most), {
    key: "name",
    op: "is",
    value: most,
  });
  assert.equal(actions.filterToValue(name, `${most}x`), null);
});

// Revert note: make showOnlyItem ignore `full` and the entry is on, without the reason.
test("Show only is offered off, with the reason, while the person holds the most conditions", () => {
  const filter = { key: "status", op: "is", value: "Open" };
  const picked = [];
  const on = grid.showOnlyItem(filter, false, (f) => picked.push(f));
  assert.equal(on.disabled, false);
  assert.equal(on.label, "Show only “Open”");
  on.onSelect();
  assert.deepEqual(picked, [filter]);
  const off = grid.showOnlyItem(filter, true, () => {});
  assert.equal(off.disabled, true);
  const words = renderToStaticMarkup(h("span", null, off.label));
  assert.match(words, /Show only “Open”/);
  assert.match(words, /Up to 10 conditions/);
  assert.equal(labels.showOnlyFull, `Up to ${state.MAX_CONDITIONS} conditions`);
});

test("Show only replaces a condition on the same column, keeps the others, and a full list stays as it is", () => {
  const start = {
    ...state.emptyViewState(),
    filters: [
      { key: "status", op: "is", value: "Done" },
      { key: "days", op: "gt", value: "3" },
    ],
  };
  const next = state.reduceView(
    start,
    { type: "showOnly", filter: { key: "status", op: "is", value: "Open" } },
    COLUMNS,
  );
  assert.deepEqual(next.filters, [
    { key: "days", op: "gt", value: "3" },
    { key: "status", op: "is", value: "Open" },
  ]);
  const long = state.reduceView(
    state.emptyViewState(),
    {
      type: "showOnly",
      filter: { key: "name", op: "is", value: "x".repeat(500) },
    },
    COLUMNS,
  );
  assert.equal(long.filters[0].value.length, state.MAX_VALUE_LENGTH);
  const full = {
    ...state.emptyViewState(),
    filters: Array.from({ length: state.MAX_CONDITIONS }, (_, i) => ({
      key: `k${i}`,
      op: "is",
      value: "v",
    })),
  };
  assert.equal(
    state.reduceView(
      full,
      { type: "showOnly", filter: { key: "name", op: "is", value: "A" } },
      COLUMNS,
    ),
    full,
  );
  // One on the same column still replaces it when the list is full.
  const replaced = state.reduceView(
    full,
    { type: "showOnly", filter: { key: "k0", op: "is", value: "B" } },
    COLUMNS,
  );
  assert.equal(replaced.filters.length, state.MAX_CONDITIONS);
  assert.equal(replaced.filters.at(-1).value, "B");
});

test("the words are the prototype's", () => {
  assert.equal(labels.showOnlyLabel("Open"), "Show only “Open”");
  assert.equal(
    labels.showOnlyLabel("A very long supplier name indeed"),
    "Show only “A very long supplier nam…”",
  );
  assert.equal(labels.rowsDuplicated(1), "1 row duplicated");
  assert.equal(labels.rowsDuplicated(3), "3 rows duplicated");
  assert.equal(labels.noColumnMessage(1), "1 value had no column to go to");
  assert.equal(labels.noColumnMessage(2), "2 values had no column to go to");
  assert.equal(labels.TABLE_LABELS.duplicateTicked, "Duplicate");
});

// --- A paste with values for no column (prototype check P8) ------------------------------------

test("values past the last shown column, or onto a computed one, are counted; empty ones never", () => {
  const rows = [row("r-1"), row("r-2")];
  const shown = COLUMNS.slice(0, 3);
  const count = (text, columnId, list = shown, rowId = "r-1") =>
    paste.pasteWithoutColumn(
      text,
      rows,
      list,
      { rowId, columnId },
      editors.isEditableColumn,
    );
  assert.equal(count("Alder & Co\textra", "days"), 1);
  assert.equal(count("a\tb\tc\td\te", "name"), 2);
  assert.equal(count("a\t\t", "days"), 0, "empty values are not counted");
  assert.equal(count("99", "weight", COLUMNS), 1, "a computed column");
  assert.equal(count("1\t2", "days", COLUMNS), 1);
  assert.equal(count("a\tb", "name"), 0);
  // Below the loaded rows, the values fill the editable columns from the selected one.
  assert.equal(count("1\n2\textra", "days", shown, "r-2"), 1);
  assert.equal(count("1\n2\t3", "days", COLUMNS, "r-2"), 1);
  assert.equal(count("x", "days", shown, "gone"), 0);
  assert.equal(
    paste.pasteWithoutColumn("x\ty", rows, shown, null, () => true),
    0,
  );
});

// --- The rows API keeps positions --------------------------------------------------------------

test("the rows client reads each row's position and sends one for a new row", async () => {
  const sent = [];
  const fetcher = async (path, init = {}) => {
    if (path === "/api/auth/csrf")
      return Response.json({ token: "t".repeat(40) });
    sent.push(init.body ? JSON.parse(init.body) : null);
    return Response.json({
      seq: 1,
      rows: [
        { id: "n-1", version: 1, position: "1.5" },
        { id: "n-2", version: 1 },
      ],
    });
  };
  const made = await client.createRows(
    "t-1",
    [{ cells: { name: "A" }, position: "1.5" }, { cells: {} }],
    client.createTableTransport(fetcher),
  );
  assert.deepEqual(sent.at(-1).rows, [
    { cells: { name: "A" }, position: "1.5" },
    { cells: {} },
  ]);
  assert.deepEqual(made, [
    { id: "n-1", version: 1, position: "1.5" },
    { id: "n-2", version: 1 },
  ]);
});

// --- Shift+Enter and the Duplicate button ------------------------------------------------------

test("Shift+Enter on a body cell of a loaded row makes a row below it; the tick-box column, a modifier or plain Enter do not", () => {
  const rows = [row("r-1", "1"), row("r-2", "2")];
  const cell = (rowId, col) => {
    const el = document.createElement("div");
    el.setAttribute("data-grid-row", rowId);
    el.setAttribute("data-grid-col", col);
    document.body.append(el);
    return el;
  };
  const key = (target, mods = {}) => ({
    key: "Enter",
    target,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: true,
    ...mods,
  });
  assert.deepEqual(grid.rowToAddBelow(key(cell("r-2", "days")), rows), {
    rowId: "r-2",
    columnId: "days",
  });
  assert.equal(grid.rowToAddBelow(key(cell("r-2", "select")), rows), null);
  assert.equal(grid.rowToAddBelow(key(cell("gone", "name")), rows), null);
  assert.equal(
    grid.rowToAddBelow(key(cell("r-1", "name"), { shiftKey: false }), rows),
    null,
  );
  for (const mod of ["ctrlKey", "metaKey", "altKey"])
    assert.equal(
      grid.rowToAddBelow(key(cell("r-1", "name"), { [mod]: true }), rows),
      null,
    );
  assert.equal(grid.rowToAddBelow(key(document.body), rows), null);
  for (const el of document.querySelectorAll("[data-grid-row]")) el.remove();
});

test("the ticked bar's Duplicate is a labelled secondary button that copies the ticked rows", async () => {
  let duplicated = 0;
  const editing = {
    ticked: new Set(["r-1", "r-2"]),
    setForTicked: () => {},
    clearTicks: () => {},
    duplicateTicked: async () => {
      duplicated += 1;
    },
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(h(grid.TickedBar, { editing, columns: COLUMNS })),
  );
  try {
    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Duplicate",
    );
    assert.ok(button, "a Duplicate button");
    await act(async () => button.click());
    assert.equal(duplicated, 1);
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});

// --- Pick once for a range ---------------------------------------------------------------------

const RANGE_COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "stage", label: "Stage", type: "choice", options: ["A", "B"] },
  { key: "days", label: "Days", type: "number" },
  { key: "owner", label: "Owner", type: "person" },
];
const RANGE_ROWS = [
  row("r-1", "1", { name: "One", status: "Open" }),
  row("r-2", "2", { name: "Two" }),
  row("r-3", "3", { name: "Three", status: "Done" }),
];
const range = (
  anchorRowId,
  anchorColumnId,
  focusRowId,
  focusColumnId,
  operation,
) => ({
  anchorRowId,
  anchorColumnId,
  focusRowId,
  focusColumnId,
  ...(operation ? { operation } : {}),
});
const ROW_ORDER = ["r-1", "r-2", "r-3"];
const COLUMN_ORDER = ["select", "name", "status", "stage", "days", "owner"];
const cellIds = (cells) => cells.map((c) => `${c.rowId}/${c.key}`);

test("a selection's cells are the box between anchor and focus in the drawn order, each once", () => {
  // Drawn order, not the anchor's side: the focus above and left of the anchor covers the same box.
  assert.deepEqual(
    cellIds(
      actions.cellsOfSelection(
        [range("r-2", "days", "r-1", "status")],
        ROW_ORDER,
        COLUMN_ORDER,
      ),
    ),
    [
      "r-1/status",
      "r-1/stage",
      "r-1/days",
      "r-2/status",
      "r-2/stage",
      "r-2/days",
    ],
  );
  // The person's own column order decides what lies between: "days" moved before "status".
  assert.deepEqual(
    cellIds(
      actions.cellsOfSelection(
        [range("r-1", "name", "r-1", "status")],
        ROW_ORDER,
        ["select", "name", "days", "status", "stage", "owner"],
      ),
    ),
    ["r-1/name", "r-1/days", "r-1/status"],
  );
  // Two overlapping ranges count their shared cells once; an exclude range takes its box out.
  assert.deepEqual(
    cellIds(
      actions.cellsOfSelection(
        [
          range("r-1", "status", "r-2", "status"),
          range("r-2", "status", "r-3", "status"),
        ],
        ROW_ORDER,
        COLUMN_ORDER,
      ),
    ).sort(),
    ["r-1/status", "r-2/status", "r-3/status"],
  );
  assert.deepEqual(
    cellIds(
      actions.cellsOfSelection(
        [
          range("r-1", "status", "r-3", "status"),
          range("r-2", "status", "r-2", "status", "exclude"),
        ],
        ROW_ORDER,
        COLUMN_ORDER,
      ),
    ).sort(),
    ["r-1/status", "r-3/status"],
  );
  // A range naming a row or a column that is not drawn is left out.
  assert.deepEqual(
    actions.cellsOfSelection(
      [range("gone", "status", "r-2", "status")],
      ROW_ORDER,
      COLUMN_ORDER,
    ),
    [],
  );
  assert.deepEqual(
    actions.cellsOfSelection(
      [range("r-1", "hidden", "r-2", "status")],
      ROW_ORDER,
      COLUMN_ORDER,
    ),
    [],
  );
});

test("a selection holds many cells when it has two ranges or one wider than a cell", () => {
  assert.equal(actions.selectsMany([]), false);
  const one = (focusRowId, focusColumnId) => [
    range("r-1", "status", focusRowId, focusColumnId),
  ];
  assert.equal(actions.selectsMany(one("r-1", "status")), false);
  assert.equal(actions.selectsMany(one("r-2", "status")), true);
  assert.equal(actions.selectsMany(one("r-1", "days")), true);
  assert.equal(
    actions.selectsMany([
      range("r-1", "status", "r-1", "status"),
      range("r-3", "status", "r-3", "status"),
    ]),
    true,
  );
});

test("grouped, the drawn rows are each group's heading then its rows, groups in the order their first row comes; a closed group's rows are not drawn", () => {
  const rows = [
    row("a", "1", { status: "Done" }),
    row("b", "2", { status: "Open" }),
    row("c", "3", { status: "Done" }),
    row("d", "4", {}),
  ];
  const headings = new Map([
    ["Done", "Done (2)"],
    ["Open", "Open (1)"],
    [null, "No value (1)"],
  ]);
  const grouping = (closed) => ({
    key: "status",
    valueOf: (r) => state.groupValue(r.cells.status),
    headingOf: (value) => headings.get(value) ?? "",
    closed: new Set(closed),
  });
  assert.deepEqual(actions.drawnRowIds(rows, null), ["a", "b", "c", "d"]);
  assert.deepEqual(actions.drawnRowIds(rows, grouping([])), [
    state.groupRowId("status", "Done (2)"),
    "a",
    "c",
    state.groupRowId("status", "Open (1)"),
    "b",
    state.groupRowId("status", "No value (1)"),
    "d",
  ]);
  assert.deepEqual(actions.drawnRowIds(rows, grouping(["Open"])), [
    state.groupRowId("status", "Done (2)"),
    "a",
    "c",
    state.groupRowId("status", "Open (1)"),
    state.groupRowId("status", "No value (1)"),
    "d",
  ]);
  // A range across a closed group does not reach its rows.
  const order = actions.drawnRowIds(rows, grouping(["Open"]));
  const shown = ["select", "status"];
  assert.deepEqual(
    cellIds(
      actions.cellsOfSelection(
        [range("a", "status", "d", "status")],
        order,
        shown,
      ),
    ).filter((id) => !id.startsWith("status:")),
    ["a/status", "c/status", "d/status"],
  );
});

test("a word picked inside a range goes into every cell of the picker's column in it; other columns are left alone and counted", () => {
  // Rows 1..3, Name..Days: 3 status cells set; 3 name and 3 days cells not a choice column, 3
  // stage cells another choice column; the tick-box column is not a cell.
  const cells = actions.cellsOfSelection(
    [range("r-1", "select", "r-3", "days")],
    ROW_ORDER,
    COLUMN_ORDER,
  );
  const set = (rowId, previousValue) => ({
    rowId,
    columnId: "status",
    value: "Done",
    previousValue,
  });
  const pick = actions.rangePick(
    cells,
    { rowId: "r-2", key: "status" },
    "Done",
    RANGE_COLUMNS,
    RANGE_ROWS,
  );
  assert.deepEqual(pick, {
    changes: [set("r-1", "Open"), set("r-2", null), set("r-3", "Done")],
    notChoice: 6,
    otherChoice: 3,
  });
  // Null clears every cell of the column in the range.
  const cleared = actions.rangePick(
    cells,
    { rowId: "r-1", key: "status" },
    null,
    RANGE_COLUMNS,
    RANGE_ROWS,
  );
  assert.deepEqual(
    cleared.changes.map((c) => c.value),
    [null, null, null],
  );
  // A grouped selection's heading rows and a row no longer loaded are not cells.
  const loaded = RANGE_ROWS.filter((r) => r.id !== "r-3");
  const grouped = actions.rangePick(
    [
      { rowId: "status:Open", key: "status" },
      { rowId: "r-1", key: "status" },
      { rowId: "r-3", key: "status" },
      { rowId: "r-1", key: "days" },
    ],
    { rowId: "r-1", key: "status" },
    "Done",
    RANGE_COLUMNS,
    loaded,
  );
  assert.deepEqual(
    grouped.changes.map((c) => c.rowId),
    ["r-1"],
  );
  assert.equal(grouped.notChoice, 1);
  assert.equal(grouped.otherChoice, 0);
});

test("a pick stays a one-cell pick: one cell selected, the picked cell outside the range, or a person column", () => {
  const one = [{ rowId: "r-1", key: "status" }];
  assert.equal(
    actions.rangePick(one, one[0], "Done", RANGE_COLUMNS, RANGE_ROWS),
    null,
  );
  const column = actions.cellsOfSelection(
    [range("r-1", "status", "r-2", "status")],
    ROW_ORDER,
    COLUMN_ORDER,
  );
  const outside = { rowId: "r-3", key: "status" };
  assert.equal(
    actions.rangePick(column, outside, "Done", RANGE_COLUMNS, RANGE_ROWS),
    null,
  );
  const people = actions.cellsOfSelection(
    [range("r-1", "owner", "r-3", "owner")],
    ROW_ORDER,
    COLUMN_ORDER,
  );
  const person = { rowId: "r-1", key: "owner" };
  assert.equal(
    actions.rangePick(people, person, "u-1", RANGE_COLUMNS, RANGE_ROWS),
    null,
  );
});

test("the words of a pick over a range", () => {
  assert.equal(
    labels.rangePickMessage(6, 2),
    "Set 6 cells; 2 skipped: not a choice column",
  );
  assert.equal(labels.rangePickMessage(1, 0), "Set 1 cell");
  assert.equal(labels.rangePickMessage(4, 0), "Set 4 cells");
  assert.equal(
    labels.rangePickMessage(1, 1, 1),
    "Set 1 cell; 1 skipped: not a choice column; 1 skipped: another choice column",
  );
  assert.equal(
    labels.rangePickMessage(3, 0, 2),
    "Set 3 cells; 2 skipped: another choice column",
  );
});
