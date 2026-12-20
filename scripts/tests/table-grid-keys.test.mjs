/**
 * DG-585 (slice: grid editing): the grid a reader sees and the grid an editor sees, and the
 * wiring that turns the library's batches into writes. Static rendering and source checks, no
 * browser; the keyboard in a real page is the walk's job (not run in this slice).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => readFileSync(`${root}${file}`, "utf8");
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const grid = await load("src/managed/tables/table-grid.tsx");

const COLUMNS = [
  { key: "no", label: "Order", type: "text" },
  { key: "days", label: "Days", type: "number" },
];

function editing(ticked = []) {
  return {
    onCellEdit() {},
    onCellSelectionChange() {},
    notePaste() {},
    unsaved: new Set(),
    undo() {},
    redo() {},
    gesture: { current: "edit" },
    rowSelection: Object.fromEntries(ticked.map((id) => [id, true])),
    setRowSelection() {},
    ticked: new Set(ticked),
    addRowFromText: async () => true,
    setForTicked() {},
    clearTicks() {},
  };
}

const render = (canEdit, ticked = []) =>
  renderToStaticMarkup(
    h(grid.TableGrid, {
      columns: COLUMNS,
      rows: [
        { id: "r-1", version: 1, cells: { no: "A", days: 5 } },
        { id: "r-2", version: 1, cells: { no: "B", days: 7 } },
      ],
      canEdit,
      editing: editing(ticked),
      loading: false,
      hasMore: false,
      loadingMore: false,
      onLoadMore() {},
    }),
  );

test("a reader gets no new-row line, no tick bar and no tick column", () => {
  const markup = render(false, ["r-1"]);
  assert.doesNotMatch(markup, /table-new-row/);
  assert.doesNotMatch(markup, /table-ticked-bar/);
  assert.doesNotMatch(markup, /Type here to add a row/);
});

test("an editor gets the new-row line; ticking rows shows the bar with their count and the same change for all", () => {
  const plain = render(true);
  assert.match(plain, /data-slot="table-new-row"/);
  assert.match(plain, /Type here to add a row/);
  assert.doesNotMatch(plain, /table-ticked-bar/);
  const ticked = render(true, ["r-1", "r-2"]);
  assert.match(ticked, /data-slot="table-ticked-bar"/);
  assert.match(ticked, /2 rows ticked/);
  assert.match(ticked, /Set for ticked rows/);
  assert.match(ticked, /Clear ticks/);
  assert.match(render(true, ["r-1"]), /1 row ticked/);
});

test("the wiring: edits go to the writes, the history is the person's own, offline keeps the typed value, and only an editor gets the editing props", () => {
  const source = read("src/managed/tables/table-grid.tsx");
  // Writes carry the version through the managed transport.
  assert.match(source, /patchRows\(tableId, rows, transport\)/);
  // The library's own history never runs: Ctrl+Z and Ctrl+Y are intercepted in the capture phase.
  assert.match(source, /onKeyDownCapture/);
  assert.match(source, /event\.stopPropagation\(\)/);
  // Offline: the typed value is shown, the refusal is the toast, nothing is sent.
  assert.match(source, /navigator\.onLine === false/);
  assert.match(source, /refuseOffline\(/);
  assert.match(source, /canEdit\s*\?\s*\{\s*onCellEdit: editing\.onCellEdit/);
  const view = read("src/managed/tables/table-asset-view.tsx");
  assert.match(view, /fetchRowCount\(/);
  assert.match(view, /resolveView\(/);
  assert.doesNotMatch(view, /globalThis\.fetch|[^.\w]fetch\(/);
});

test("a later page that fails keeps the rows already read and offers a retry in the footer", () => {
  const view = read("src/managed/tables/table-asset-view.tsx");
  // The failure of `loadMore` sets the footer's flag and returns to ready; it never sets "failed".
  const more = view.slice(view.indexOf("const fetchMore"));
  const handler = more.slice(more.indexOf(".catch"), more.indexOf("[cursor"));
  assert.match(handler, /setMoreFailed\(true\)/);
  assert.match(handler, /setStatus\("ready"\)/);
  assert.doesNotMatch(handler, /setStatus\("failed"\)/);
  assert.match(view, /moreFailed=\{moreFailed\}/);
  assert.match(view, /onRetryMore=\{fetchMore\}/);
});

test("no word a person reads says relation, lookup, rollup or field", () => {
  for (const file of [
    "src/managed/tables/labels.ts",
    "src/managed/tables/table-paste.ts",
    "src/managed/tables/table-writes.ts",
  ]) {
    const shown = [...read(file).matchAll(/"([^"\n]{4,})"|`([^`\n]{4,})`/g)]
      .map((m) => m[1] ?? m[2])
      .filter((t) => t.includes(" "))
      .join("\n")
      .toLowerCase();
    for (const word of ["relation", "lookup", "rollup", "field"])
      assert.ok(!shown.includes(word), `${file}: ${word}`);
  }
});

test("a reader gets the status bar with the range sum too; selecting is not editing", () => {
  const source = read("src/managed/tables/table-grid.tsx");
  assert.doesNotMatch(source, /showStatusBar=\{/);
  assert.match(source, /^\s*showStatusBar$/m);
});

test("the library status bar's own row count is hidden, so the footer shows the count once; selection count and stats stay", async () => {
  const { JSDOM } = await import("jsdom");
  const wrapper = render(false).match(
    /data-slot="table-grid"[^>]*? class="([^"]*)"/,
  );
  assert.ok(wrapper, "wrapper class found");
  const token = wrapper[1]
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .split(" ")
    .find((t) => t.includes("data-table-status-bar"));
  assert.ok(token, "the wrapper hides part of the status bar");
  const m = token.match(/^\[&_(.*)\]:hidden$/);
  assert.ok(m, "a descendant variant that sets hidden");
  const selector = m[1];
  const { document } = new JSDOM(
    `<div data-slot="data-table-status-bar"><div class="flex items-center gap-3"><span id="count">2 rows</span><span id="sel">1 selected</span><dl id="stats"><dt>Sum</dt><dd>12</dd></dl></div></div>`,
  ).window;
  assert.equal(document.querySelector(selector)?.id, "count");
  assert.equal(document.querySelectorAll(selector).length, 1);
  assert.ok(!document.querySelector("#sel").matches(selector));
  assert.ok(!document.querySelector("#stats").matches(selector));
});

test("the grid fills the room above the new-row line and its body shrinks to fit, so the new-row line never lies over the footer", async () => {
  const { JSDOM } = await import("jsdom");
  const { document } = new JSDOM(render(true)).window;
  const wrapper = document.querySelector('[data-slot="table-grid"]');
  const root = wrapper.querySelector('[data-slot="data-grid"]');
  assert.ok(root, "the library grid is drawn");
  // A flex item of the wrapper that fills what is left and may shrink below its content.
  for (const c of ["flex", "flex-col", "flex-1", "min-h-0"])
    assert.ok(root.classList.contains(c), `the grid has ${c}`);
  // Its scroll body is a flex item that scrolls (an overflow box shrinks to fit).
  const body = root.querySelector(':scope > [role="group"]');
  assert.ok(body, "the scroll body is the grid's own child");
  assert.ok(body.classList.contains("overflow-auto"));
  // The new-row line keeps its own height.
  const newRow = wrapper.querySelector('[data-slot="table-new-row"]');
  assert.ok(newRow.classList.contains("shrink-0"));
});

test("grouped, the tick cell keeps no indent, so the tick box stays in its column; the name cell's indent stays", async () => {
  const { JSDOM } = await import("jsdom");
  const wrapper = render(true).match(
    /data-slot="table-grid"[^>]*? class="([^"]*)"/,
  );
  assert.ok(wrapper, "wrapper class found");
  const token = wrapper[1]
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .split(" ")
    .find((t) => t.includes("data-column=select"));
  assert.ok(token, "the wrapper sets the tick cell's indent");
  const m = token.match(/^\[&_(.*)\]:ps-0!$/);
  assert.ok(
    m,
    "a descendant variant that sets the start padding to 0, important",
  );
  const selector = m[1];
  // A grouped leaf row as the library draws it (data-table.tsx, `renderBodyCell`): the row's
  // first cell, here the tick cell, wraps its content in a div indented by an inline padding.
  const { document } = new JSDOM(
    `<table><tbody><tr>
      <td data-column="select"><div id="tick" style="padding-inline-start:2.5rem"><button data-slot="data-table-select-cell"></button></div></td>
      <td data-column="no"><div id="name" style="padding-inline-start:2.5rem">A</div></td>
    </tr></tbody></table>`,
  ).window;
  assert.deepEqual(
    [...document.querySelectorAll(selector)].map((e) => e.id),
    ["tick"],
  );
});

test("a value typed offline is held as not saved and sent when the browser is back or with the next edit", () => {
  const source = read("src/managed/tables/table-grid.tsx");
  assert.match(source, /pending\.current\.set\(/);
  assert.match(source, /addEventListener\("online"/);
  // The next edit sends them first, as a write of their own (not inside its entry).
  assert.match(source, /await sendHeldRef\.current\(\)/);
});

test("held offline edits go as their own write and undo step, are held again on failure, and a rows-only paste still says its message", () => {
  const source = read("src/managed/tables/table-grid.tsx");
  assert.match(source, /sendHeldRef\.current = async/);
  assert.match(source, /await sendHeldRef\.current\(\)/);
  assert.doesNotMatch(source, /edits = \[\.\.\.held/);
  assert.match(source, /hold\(result\.outcome\.failed\)/);
  assert.match(
    source,
    /catch \(error\) \{\s*update\(showEdits\(rowsRef\.current, held/,
  );
  assert.match(source, /batchMessage\("paste", extra\.cells, extra\.marked\)/);
  // Paste reads strictly, a typed edit takes the first match.
  assert.match(source, /gesture\.current === "paste" \? "pasted" : "typed"/);
});

test("a group heading row is as tall as every row at each row height, and fits its words inside that height", () => {
  // DG-585 walk carry-over (2), reviewer FIX: the grid scrolls by the fixed rowHeight and never
  // measures a row, so a heading of its own height shifts every row below it (scroll jumps, a blank
  // band at the end). The heading takes the chosen height; its cells and expander shrink to fit.
  // The library hands rowClassName each row, the heading included.
  const body = { getIsGrouped: () => false };
  const heading = { getIsGrouped: () => true };
  const expected = { 30: "h-7.5", 36: "h-9", 52: "h-13" };
  for (const height of [30, 36, 52]) {
    const props = grid.rowHeightProps(height);
    assert.equal(
      props.rowHeight,
      height,
      `the scroll estimate stays ${height}`,
    );
    assert.equal(props.rowClassName(body), expected[height], `body ${height}`);
    const classes = props.rowClassName(heading).split(" ");
    assert.equal(
      classes[0],
      expected[height],
      `heading ${height} takes the row height`,
    );
    assert.deepEqual(
      classes.filter((name) => name.startsWith("h-")),
      [expected[height]],
      `heading ${height} carries one height`,
    );
  }
  // Short: no cell padding, a 20 px expander and caption words (4 + 24 + 4 px overflowed 30).
  const short = grid.rowHeightProps(30).rowClassName(heading).split(" ");
  assert.ok(short.includes("[&>td]:py-0"), "Short drops the cell padding");
  assert.ok(
    short.includes("[&_[data-slot=data-table-row-expander]]:size-5"),
    "Short expander",
  );
  assert.ok(
    short.includes("[&_[data-slot=data-table-group-label]]:text-caption"),
    "Short words",
  );
  // Medium: 4 px padding (8 + 24 + 8 px overflowed 36).
  assert.ok(
    grid
      .rowHeightProps(36)
      .rowClassName(heading)
      .split(" ")
      .includes("[&>td]:py-1"),
  );
  // Tall fits as drawn: only the height.
  assert.equal(grid.rowHeightProps(52).rowClassName(heading), "h-13");
  // The heading's own height is gone.
  assert.equal(grid.GROUP_HEADING_CLASS, undefined);
});

test("Row height sizes the drawn rows: Short, Medium and Tall each set their height class (and Short the compact cells), not only the scroll estimate", async () => {
  const labels = await load("src/managed/tables/labels.ts");
  const expected = { 30: "h-7.5", 36: "h-9", 52: "h-13" };
  // The grid passes the props to the library, not just the estimate.
  assert.match(
    read("src/managed/tables/table-grid.tsx"),
    /\{\.\.\.rowHeightProps\(rowHeight\)\}/,
  );
  assert.deepEqual(
    labels.ROW_HEIGHT_CHOICES.map((c) => c.height),
    [30, 36, 52],
  );
  for (const { height } of labels.ROW_HEIGHT_CHOICES) {
    const props = grid.rowHeightProps(height);
    assert.equal(props.rowHeight, height, "the scroll estimate matches");
    assert.equal(props.rowClassName({}), expected[height]);
    assert.equal(props.density, height === 30 ? "compact" : "default");
    // The library draws a body row with these props: its <tr> and the cell padding carry them. (The
    // virtualized grid draws no rows without a measured viewport, so the unvirtualized grid shows it.)
    const { DataGrid } = await import("@elabs-ai/components-data");
    const drawn = { density: props.density, rowClassName: props.rowClassName };
    const markup = renderToStaticMarkup(
      h(DataGrid, {
        columns: [{ id: "no", accessorKey: "no", header: "Order" }],
        data: [{ id: "r-1", no: "A" }],
        getRowId: (row) => row.id,
        enableRowVirtualization: false,
        enablePagination: false,
        ...drawn,
      }),
    );
    const rows = markup.split("<tr").filter((t) => t.includes("group/row"));
    assert.ok(rows.length > 0, "a body row is drawn");
    assert.ok(
      rows.every((t) => t.split(">")[0].includes(expected[height])),
      `every drawn body row carries ${expected[height]} at ${height}px`,
    );
    assert.equal(
      /\bpy-1\b/.test(markup),
      height === 30,
      "Short draws compact cells",
    );
  }
});
