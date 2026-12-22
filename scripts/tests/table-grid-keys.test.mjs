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
  assert.doesNotMatch(markup, /placeholder="New row"/);
});

test("an editor gets the new-row line; ticking rows shows the bar with their count and the same change for all", () => {
  const plain = render(true);
  assert.match(plain, /data-slot="table-new-row"/);
  assert.match(plain, /placeholder="New row"/);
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

/** The sheet's own style rules, for a rule that no unit test of the markup can see. */
const SHEET_CSS = read("src/managed/tables/table-sheet.css").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const sheetRules = [...SHEET_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
  (m) => ({
    selector: m[1].trim(),
    body: m[2],
  }),
);

test("the library status bar's row counts are hidden, so the footer shows the count once; the sums of the selected cells stay", async () => {
  const { JSDOM } = await import("jsdom");
  const rule = sheetRules.find(
    (r) =>
      r.selector.includes("data-table-status-bar") &&
      /display:\s*none/.test(r.body),
  );
  assert.ok(rule, "a rule hides part of the status bar");
  const bar = (stats) =>
    new JSDOM(
      `<div data-slot="table-grid"><div data-slot="data-table-status-bar"><div id="counts"><span>2 rows</span></div>${stats}</div></div>`,
    ).window.document;
  const withSums = bar('<dl id="stats"><dt>Sum</dt><dd>12</dd></dl>');
  assert.deepEqual(
    [...withSums.querySelectorAll(rule.selector)].map((e) => e.id),
    ["counts"],
    "only the counts are hidden while cells are summed",
  );
  const without = bar("");
  assert.ok(
    without
      .querySelector('[data-slot="data-table-status-bar"]')
      .matches(rule.selector),
    "with nothing to sum the whole bar is hidden",
  );
});

test("the grid is as tall as its rows and shrinks to fit, so the new-row line sits below the last row and never over the footer", async () => {
  const { JSDOM } = await import("jsdom");
  const { document } = new JSDOM(render(true)).window;
  const wrapper = document.querySelector('[data-slot="table-grid"]');
  const root = wrapper.querySelector('[data-slot="data-grid"]');
  assert.ok(root, "the library grid is drawn");
  // A flex item of the wrapper that takes its rows' height and may shrink below it.
  for (const c of ["flex", "flex-col", "flex-initial", "min-h-0"])
    assert.ok(root.classList.contains(c), `the grid has ${c}`);
  assert.ok(!root.classList.contains("flex-1"));
  // Its scroll body is a flex item that scrolls (an overflow box shrinks to fit).
  const body = root.querySelector(':scope > [role="group"]');
  assert.ok(body, "the scroll body is the grid's own child");
  assert.ok(body.classList.contains("overflow-auto"));
  // The new-row line keeps its own height, and the room left over is below it.
  const newRow = wrapper.querySelector('[data-slot="table-new-row"]');
  assert.ok(newRow.classList.contains("shrink-0"));
  assert.ok(newRow.nextElementSibling?.classList.contains("flex-1"));
});

test("a short list drawn in full still scrolls on a low window: the box around its scroll region shrinks with it", async () => {
  const { JSDOM } = await import("jsdom");
  // A short list (movable rows) as the library draws it: the scroll region in a box of its own.
  const { document } = new JSDOM(
    '<div data-slot="table-grid"><div data-slot="data-grid"><div id="box"><div id="region" data-slot="data-table-scroll-region"><table></table></div></div></div></div>',
  ).window;
  const bodyOf = (id) =>
    sheetRules
      .filter((r) => document.getElementById(id).matches(r.selector))
      .map((r) => r.body)
      .join("");
  assert.match(bodyOf("box"), /display:\s*flex/);
  assert.match(bodyOf("box"), /flex-direction:\s*column/);
  assert.match(bodyOf("box"), /min-height:\s*0/);
  assert.match(bodyOf("region"), /min-height:\s*0/);
});

test("the header plus is an editor's, only once the grid is drawn; it adds after the last column shown", async () => {
  const props = {
    columns: COLUMNS,
    rows: [{ id: "r-1", version: 1, cells: { no: "A", days: 5 } }],
    editing: editing([]),
    hasMore: false,
    loadingMore: false,
    onLoadMore() {},
    onAddColumn() {},
  };
  const drawn = (more) =>
    renderToStaticMarkup(h(grid.TableGrid, { ...props, ...more }));
  const plus = /data-slot="table-add-column"/;
  assert.match(drawn({ canEdit: true, loading: false }), plus);
  assert.doesNotMatch(drawn({ canEdit: true, loading: true }), plus);
  assert.doesNotMatch(drawn({ canEdit: false, loading: false }), plus);
  assert.match(
    read("src/managed/tables/table-grid.tsx"),
    /onAddColumn\(shownList\[shownList\.length - 1\]!\.key\)/,
  );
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
  const expected = { 24: "h-6", 28: "h-7", 44: "h-11" };
  for (const height of [24, 28, 44]) {
    const props = grid.rowHeightProps(height);
    assert.equal(
      props.rowHeight,
      height,
      `the scroll estimate stays ${height}`,
    );
    assert.equal(
      props.rowClassName(body),
      `${expected[height]} table-sheet-row`,
      `body ${height}`,
    );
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
  // Short and Medium: no cell padding, a 20 px expander and caption words (24 px fills them).
  for (const height of [24, 28])
    for (const fit of [
      "[&>td]:py-0",
      "[&_[data-slot=data-table-row-expander]]:size-5",
      "[&_[data-slot=data-table-group-label]]:text-caption",
    ])
      assert.ok(
        grid
          .rowHeightProps(height)
          .rowClassName(heading)
          .split(" ")
          .includes(fit),
        `${fit} at ${height}`,
      );
  // Tall fits as drawn: only the height.
  assert.equal(grid.rowHeightProps(44).rowClassName(heading), "h-11");
  // The heading's own height is gone.
  assert.equal(grid.GROUP_HEADING_CLASS, undefined);
});

test("Row height sizes the drawn rows: Short, Medium and Tall each set their height class (and the two lower ones the compact cells), not only the scroll estimate", async () => {
  const labels = await load("src/managed/tables/labels.ts");
  const expected = { 24: "h-6", 28: "h-7", 44: "h-11" };
  // The grid passes the props to the library, not just the estimate.
  assert.match(
    read("src/managed/tables/table-grid.tsx"),
    /\{\.\.\.rowHeightProps\(rowHeight, colourOf\)\}/,
  );
  assert.deepEqual(
    labels.ROW_HEIGHT_CHOICES.map((c) => c.height),
    [24, 28, 44],
  );
  for (const { height } of labels.ROW_HEIGHT_CHOICES) {
    const props = grid.rowHeightProps(height);
    assert.equal(props.rowHeight, height, "the scroll estimate matches");
    assert.equal(props.rowClassName({}), `${expected[height]} table-sheet-row`);
    assert.equal(props.density, height === 44 ? "default" : "compact");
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
      height !== 44,
      "Short and Medium draw compact cells",
    );
  }
});

test("nothing overrides the row class, so a drawn row is as high as the grid scrolls by", () => {
  const source = read("src/managed/tables/table-grid.tsx");
  assert.equal(source.match(/\browClassName[=:]/g)?.length, 1);
});

/** A rule's selectors, split at the commas that stand in no bracket. */
const alternatives = (selector) => {
  let depth = 0;
  const out = [""];
  for (const c of selector) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) out.push("");
    else out[out.length - 1] += c;
  }
  return out;
};

test("no style rule asks what a row, a cell or the rows hold: each row drawn while scrolling would test it again", () => {
  // Where `:has` may stand: the box around the table, the header, the status bar and the menus.
  const allowed =
    /div:has\(> table\)|div:has\(> div > table\)|thead|data-table-status-bar|role="menu"/;
  for (const { selector } of sheetRules)
    for (const one of alternatives(selector))
      if (one.includes(":has(")) assert.match(one, allowed);
});

test("the grid says with attributes what its style rules need: tick boxes, a ticked row, the plus", () => {
  assert.match(render(true), /data-ticks/);
  assert.doesNotMatch(render(true), /data-ticked/);
  assert.match(render(true, ["r-1"]), /data-ticked/);
  assert.doesNotMatch(render(false), /data-ticks/);
});

test("scrolling the rows down never measures the page for the plus; scrolling sideways places it once", async () => {
  const { JSDOM } = await import("jsdom");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { AddColumnButton } = await load(
    "src/managed/tables/table-add-column.tsx",
  );
  const { window } = new JSDOM('<div id="root"></div>', {
    pretendToBeVisual: true,
  });
  const frames = [];
  const before = {};
  const globals = {
    window,
    document: window.document,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: (f) => frames.push(f),
    cancelAnimationFrame() {},
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    before[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  }
  const host = window.document.getElementById("root");
  const app = createRoot(host);
  try {
    await act(async () =>
      app.render(
        h(
          "div",
          { "data-slot": "table-grid" },
          h("div", { id: "region" }, h("table")),
          h(AddColumnButton, { onAdd() {} }),
        ),
      ),
    );
    const region = window.document.getElementById("region");
    let measured = 0;
    let left = 0;
    let reads = 0;
    Object.defineProperty(region, "scrollLeft", {
      get: () => (reads++, left),
    });
    window.HTMLElement.prototype.getBoundingClientRect = () => {
      measured++;
      return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
    };
    const scroll = () => region.dispatchEvent(new window.Event("scroll"));
    const frame = () => frames.splice(0).forEach((f) => f());
    scroll();
    scroll();
    assert.equal(reads, 0, "nothing is read inside the scroll event");
    assert.equal(frames.length, 1, "one look per frame");
    frame();
    assert.equal(measured, 0, "down: nothing measured");
    left = 40;
    scroll();
    frame();
    assert.ok(measured > 0, "sideways: the plus is placed again");
  } finally {
    await act(async () => app.unmount());
    for (const [key, was] of Object.entries(before))
      if (was) Object.defineProperty(globalThis, key, was);
      else delete globalThis[key];
  }
});
