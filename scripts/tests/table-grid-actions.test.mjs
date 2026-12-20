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
