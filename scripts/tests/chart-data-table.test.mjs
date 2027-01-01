/**
 * DG-554: a chart's numbers as a table, for a reader of its page: what each cell says, and the
 * switch in the page's bar that shows the table in place of the drawing.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-data-table.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chartDataTable, rowPage } from "../../src/chart/chart-frame.mjs";
import {
  CHART_CARD_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { chartFrom, loadSource } from "./helpers/chart-sheet-mount.mjs";
import { ROWS_NOT_LOADED, TABLE_CHART } from "./helpers/table-chart.mjs";

const SOURCE = {
  chart: 1,
  title: "Orders on time",
  form: "line",
  data: {
    columns: [
      { key: "month", label: "Month", type: "date" },
      { key: "share", label: "Share", type: "number", unit: "%" },
      { key: "change", label: "Change", type: "number" },
      { key: "remark", label: "Remark", type: "text" },
    ],
    rows: [
      ["2026-01", 91.1234, -0.5, "2026-01"],
      ["2026-02", 92, null, "None"],
      ["2026-03", 93.5, 1234567, "Storm"],
    ],
  },
  encoding: { x: "month", y: ["share"] },
  text: {
    headline: { text: "Deliveries recovered" },
    source: { text: "Source: order system" },
  },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
};

test("a number keeps its digits, a date reads as on the chart, a gap stays empty", () => {
  const table = chartDataTable(chartFrom(SOURCE));
  assert.deepEqual(
    table.columns.map((column) => [
      column.label,
      column.numeric,
      column.rowHeader,
    ]),
    [
      ["Month", false, true],
      ["Share (%)", true, false],
      ["Change", true, false],
      ["Remark", false, false],
    ],
  );
  assert.deepEqual(table.rows, [
    ["Jan 2026", "91.1234", "−0.5", "2026-01"],
    ["Feb 2026", "92.0000", "", "None"],
    ["Mar 2026", "93.5000", "1234567.0", "Storm"],
  ]);
});

test("filling up decimals never changes a digit", () => {
  const rows = [123456789.1, 0.1234567891, 1e-7, 1e21].map((value, at) => [
    `r${at}`,
    value,
  ]);
  const table = chartDataTable({
    data: {
      columns: [
        { key: "name", label: "Name", type: "text" },
        { key: "value", label: "Value", type: "number" },
      ],
      rows,
    },
    encoding: { x: "name", y: ["value"], series: null },
  });
  assert.deepEqual(
    table.rows.map((row) => row[1]),
    ["123456789.1000000000", "0.1234567891", "1e-7", "1e+21"],
  );
});

test("every starter has a table with all its rows and columns", () => {
  for (const [id, text] of Object.entries({
    ...CHART_STARTERS,
    ...CHART_CARD_STARTERS,
  })) {
    const { chart } = loadChart(text);
    assert.ok(chart, id);
    const table = chartDataTable(chart);
    assert.equal(table.rows.length, chart.data.rows.length, id);
    assert.equal(table.columns.length, chart.data.columns.length, id);
  }
});

test("the bar's switch shows the table in place of the drawing, and only while a chart is read", async () => {
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ThemeProvider } = await import("@elabs-ai/components-tokens");
  const { default: ChartAssetSheet } = await loadSource(
    "src/managed/charts/chart-asset-sheet.tsx",
  );
  const controls = await loadSource("src/chart/chart-bar-controls.tsx");
  const PATH = "m/doc/one";
  const Bar = () =>
    controls.useChartReaderOpen(PATH)
      ? h(controls.ChartReaderViewControls)
      : null;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (text) =>
    act(async () =>
      root.render(
        h(
          ThemeProvider,
          null,
          h(Bar),
          text === null ? null : h(ChartAssetSheet, { text, path: PATH }),
        ),
      ),
    );
  const choose = (view) =>
    act(async () => host.querySelector(`[data-chart-view="${view}"]`).click());
  const drawn = () => host.querySelector('[data-part="chart-sheet"]') !== null;
  const table = () => host.querySelector('[data-part="chart-data-table"]');
  const choices = () =>
    [...host.querySelectorAll("[data-chart-view]")].map(
      (item) => item.textContent,
    );
  try {
    await show(JSON.stringify(SOURCE));
    assert.deepEqual(choices(), ["Chart", "Data"]);
    assert.ok(drawn() && !table());

    await choose("data");
    assert.ok(!drawn() && table());
    assert.equal(
      table().querySelector("h2").textContent,
      "Deliveries recovered",
    );
    assert.deepEqual(
      [...table().querySelectorAll('thead th[scope="col"]')].map(
        (cell) => cell.textContent,
      ),
      ["Month", "Share (%)", "Change", "Remark"],
    );
    assert.deepEqual(
      [...table().querySelectorAll('tbody th[scope="row"]')].map(
        (cell) => cell.textContent,
      ),
      ["Jan 2026", "Feb 2026", "Mar 2026"],
    );
    assert.equal(
      table().querySelector('[data-part="chart-source"]').textContent,
      "Source: order system",
    );
    assert.ok(table().querySelector("input, button") === null);

    await choose("chart");
    assert.ok(drawn() && !table());

    // Opened again, a chart starts on its drawing.
    await choose("data");
    await show(null);
    assert.deepEqual(choices(), []);
    await show(JSON.stringify(SOURCE));
    assert.ok(drawn() && !table());

    // DG-593: a chart that reads a table says its rows are not loaded, and that is no error.
    await show(TABLE_CHART);
    const note = host.querySelector('[data-slot="chart-rows-not-loaded"]');
    assert.ok(note?.textContent.includes(ROWS_NOT_LOADED));
    assert.ok(!host.querySelector('[data-slot="chart-invalid"]'));
    assert.ok(!drawn() && !table());
    assert.deepEqual(choices(), []);

    // A chart that cannot be drawn has nothing to switch.
    await show("chart: 1\ntitle: Broken\n");
    assert.ok(host.querySelector('[data-slot="chart-invalid"]'));
    assert.deepEqual(choices(), []);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("the pages of a large table cover every row once, whatever its shape", () => {
  for (const [rows, columns, cells] of [
    [0, 3, 2500],
    [1, 3, 2500],
    [500, 5, 2500],
    [501, 5, 2500],
    [5000, 50, 2500],
    [5000, 50, 10000],
  ]) {
    const name = `${rows} x ${columns}`;
    const { size, pages } = rowPage(rows, columns, cells);
    assert.ok(size * columns <= Math.max(cells, 50 * columns), name);
    let next = 0;
    for (let page = 0; page < pages; page += 1) {
      const at = rowPage(rows, columns, cells, page * size);
      assert.equal(at.page, page, name);
      assert.equal(at.from, next, name);
      next = at.to;
    }
    assert.equal(next, rows, name);
  }
  // Rows were removed: the last page that is left.
  assert.deepEqual(rowPage(501, 5, 2500, 4999), {
    size: 500,
    page: 1,
    pages: 2,
    from: 500,
    to: 501,
  });
});

/** Text, number and number; row 1 is "r1". Only the last row has decimals. */
const large = (count) => ({
  ...SOURCE,
  form: "bars",
  data: {
    columns: [
      { key: "month", label: "Name", type: "text" },
      { key: "share", label: "Share", type: "number" },
    ],
    rows: Array.from({ length: count }, (_, at) => [
      `r${at + 1}`,
      at + 1 === count ? 0.25 : at % 10,
    ]),
  },
});

async function mounted(element, run) {
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ThemeProvider } = await import("@elabs-ai/components-tokens");
  const { TooltipProvider } = await import("@elabs-ai/components-ui");
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(h(ThemeProvider, null, h(TooltipProvider, null, element))),
    );
    await run({
      host,
      press: (selector) =>
        act(async () => host.querySelector(selector).click()),
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
}
const pagerText = (host) =>
  host.querySelector('[data-part="chart-row-pager"]')?.textContent ?? null;

test("a reader's large table shows a page of rows, with the decimals of the whole column", async () => {
  const { createElement: h } = await import("react");
  const { ChartDataTable } = await loadSource("src/chart/chart-data-table.tsx");
  const names = (host) =>
    [...host.querySelectorAll('tbody th[scope="row"]')].map(
      (cell) => cell.textContent,
    );
  await mounted(
    h(ChartDataTable, { chart: chartFrom(large(1200)) }),
    async ({ host, press }) => {
      assert.equal(names(host).length, 500);
      assert.equal(host.querySelector("tbody td").textContent, "0.00");
      assert.match(pagerText(host), /1 to 500.*of 1,200/);
      assert.ok(host.querySelector('[data-row-go="previous"]').disabled);
      await press('[data-row-go="next"]');
      await press('[data-row-go="next"]');
      assert.equal(names(host)[0], "r1001");
      assert.equal(names(host).at(-1), "r1200");
      assert.ok(host.querySelector('[data-row-go="next"]').disabled);
    },
  );
  await mounted(
    h(ChartDataTable, { chart: chartFrom(large(500)) }),
    ({ host }) => {
      assert.equal(names(host).length, 500);
      assert.equal(pagerText(host), null);
    },
  );
});

test("the editor's grid edits the row it shows, and a new row's page is shown", async () => {
  const { act, createElement: h, useState } = await import("react");
  const { ChartDataView } = await loadSource("src/chart/chart-editor-data.tsx");
  let latest;
  const Host = () => {
    const [chart, setChart] = useState(() => chartFrom(large(600)));
    latest = chart;
    return h(ChartDataView, {
      chart,
      apply: (edit) => {
        const made = edit(chart);
        if (!made.chart) return made.diagnostics;
        setChart(made.chart);
        return null;
      },
    });
  };
  await mounted(h(Host), async ({ host, press }) => {
    const type = (place, text) =>
      act(async () => {
        const field = host.querySelector(`[data-cell="${place}"]`);
        Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        ).set.call(field, text);
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    const problem = () =>
      host.querySelector('[data-part="chart-data-problem"]').textContent;
    assert.equal(host.querySelectorAll("tbody tr").length, 500);
    await type("r0c1", "much");
    assert.match(problem(), /^Not changed/);
    await press('[data-row-go="next"]');
    assert.equal(problem(), "");
    assert.equal(host.querySelectorAll("tbody tr").length, 100);
    await type("r500c1", "77");
    assert.deepEqual(latest.data.rows[500], ["r501", 77]);
    await press('[data-row-remove="501"]');
    assert.equal(latest.data.rows[501][0], "r503");

    await press('[data-row-go="previous"]');
    await press('[data-data-action="add-row"]');
    assert.equal(latest.data.rows.length, 600);
    assert.ok(host.querySelector('[data-cell="r599c0"]'));
  });
});
