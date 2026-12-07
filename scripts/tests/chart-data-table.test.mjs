/**
 * DG-554: a chart's numbers as a table, for a reader of its page: what each cell says, and the
 * switch in the page's bar that shows the table in place of the drawing.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-data-table.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chartDataTable } from "../../src/chart/chart-frame.mjs";
import {
  CHART_CARD_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { chartFrom, loadSource } from "./helpers/chart-sheet-mount.mjs";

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

    // A chart that cannot be drawn has nothing to switch.
    await show("chart: 1\ntitle: Broken\n");
    assert.ok(host.querySelector('[data-slot="chart-invalid"]'));
    assert.deepEqual(choices(), []);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
