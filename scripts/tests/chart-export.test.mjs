/**
 * DG-560: a chart drawn for a file. The test DOM has no layout and no print, so this reads what
 * stands on the page at the moment the print dialog opens, and that nothing of it is left after.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-export.test.mjs
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-starters.mjs";
import { chartFrom, loadSource } from "./helpers/chart-sheet-mount.mjs";
import { TABLE_CHART } from "./helpers/table-chart.mjs";
import { ROWS_NO_DOWNLOAD } from "../../src/chart/chart-unloaded.ts";

// The export draws outside a test's `act`.
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const SOURCE = {
  chart: 1,
  title: "Orders on time",
  form: "line",
  data: {
    columns: [
      { key: "month", label: "Month", type: "date" },
      { key: "share", label: "Share", type: "number", unit: "%" },
    ],
    rows: [
      ["2026-01", 91],
      ["2026-02", 92],
      ["2026-03", 93.5],
    ],
  },
  encoding: { x: "month", y: ["share"] },
  text: {
    headline: { text: "Deliveries recovered" },
    source: { text: "Source: order system" },
    download: { show: true },
  },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
};

const { chartPrintCss, chartToExport, printChart } = await loadSource(
  "src/managed/charts/chart-export.tsx",
);
const stage = () => document.querySelector('[data-slot="chart-export-stage"]');
const pageRule = () =>
  [...document.head.querySelectorAll("style")]
    .map((style) => style.textContent)
    .find((css) => css.startsWith("@page"));

/** Prints, and returns what `read` gives while the dialog is open. */
async function atPrint(chart, look, read, beforePrint) {
  let seen;
  window.print = () => {
    seen = read();
    window.dispatchEvent(new window.Event("afterprint"));
  };
  await printChart(chart, look, beforePrint);
  return seen;
}

afterEach(() => {
  assert.ok(stage() === null, "the off-screen drawing is gone");
  assert.equal(pageRule(), undefined, "the page rule is gone");
});

test("a PDF is one page of the chart's own size, in the chosen width and theme", async () => {
  for (const [width, pixels, theme] of [
    ["full", 960, "light"],
    ["column", 620, "dark"],
    ["phone", 390, "dark"],
  ]) {
    const before = document.title;
    const seen = await atPrint(chartFrom(SOURCE), { width, theme }, () => ({
      title: document.title,
      css: pageRule(),
      scheme: stage().dataset.colorScheme,
      hidden: stage().hasAttribute("aria-hidden") || stage().inert === true,
      sheet: stage().querySelector('[data-part="chart-sheet"]').dataset.width,
      text: stage().textContent,
      loading: stage().querySelectorAll('[data-part$="-loading"]').length,
      links: stage().querySelectorAll("a, button, input").length,
    }));
    assert.equal(seen.title, "Orders on time");
    assert.equal(document.title, before);
    assert.match(
      seen.css,
      new RegExp(`^@page \\{ size: ${pixels}px \\d+px; margin: 0; \\}`),
    );
    assert.equal(seen.scheme, theme);
    assert.equal(seen.hidden, false, "the PDF's structure has the chart");
    assert.equal(seen.sheet, width);
    assert.match(seen.text, /Deliveries recovered/);
    assert.match(seen.text, /Source: order system/);
    assert.equal(seen.loading, 0);
    // A control means nothing on paper, the data link the author shows included.
    assert.equal(seen.links, 0);
  }
});

test("a chart of cards is printed only when its late parts stand", async () => {
  const chart = chartToExport(Object.values(CHART_CARD_STARTERS)[0]);
  // A part that loads slowly: the page is at rest long before it stands.
  let late = false;
  const watch = new MutationObserver(() => {
    // React clears the host before it draws into it.
    if (!stage()?.firstChild) return;
    watch.disconnect();
    const mark = document.createElement("i");
    mark.dataset.part = "test-loading";
    stage().append(mark);
    setTimeout(() => {
      late = true;
      mark.remove();
    }, 1_000);
  });
  watch.observe(document.body, { childList: true, subtree: true });
  const seen = await atPrint(chart, { width: "full", theme: "light" }, () => ({
    sheet: stage().querySelector('[data-part="chart-sheet"]') !== null,
    left: stage().querySelectorAll('[data-part$="-loading"]').length,
    late,
  }));
  assert.deepEqual(seen, { sheet: true, left: 0, late: true });
});

test("a filled map is printed only once its borders have loaded, with their source under it", async () => {
  // DG-566: the editor loads the border layer; the print waits for it.
  const square = (id, at) => ({
    type: "Feature",
    id,
    properties: { id, name: id, isoA3: id },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [at, 40],
          [at + 5, 40],
          [at + 5, 45],
          [at, 45],
          [at, 40],
        ],
      ],
    },
  });
  const layer = {
    type: "FeatureCollection",
    features: [square("DEU", 8), square("FRA", 0)],
    source: { name: "Natural Earth", tag: "v5.1.2", viewpoint: "de facto" },
  };
  const { fetch } = globalThis;
  globalThis.fetch = () =>
    new Promise((resolve) =>
      setTimeout(
        () => resolve(new Response(JSON.stringify(layer), { status: 200 })),
        1_000,
      ),
    );
  try {
    const chart = chartFrom({
      chart: 1,
      title: "Sales by country",
      form: "filled-map",
      data: {
        columns: [
          { key: "country", type: "text" },
          { key: "sales", type: "number" },
        ],
        rows: [
          ["DEU", 40],
          ["FRA", 25],
        ],
      },
      encoding: { x: "country", y: ["sales"] },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
    });
    const seen = await atPrint(
      chart,
      { width: "full", theme: "light" },
      () => ({
        regions:
          stage().querySelectorAll('[data-part="chart-map"] svg path').length >
          0,
        borders: stage().querySelector('[data-part="chart-map-borders"]')
          ?.textContent,
      }),
    );
    assert.deepEqual(seen, {
      regions: true,
      borders: "Borders: Natural Earth (de facto lines)",
    });
  } finally {
    globalThis.fetch = fetch;
  }
});

test("the print is recorded once the chart is drawn and before the dialog opens", async () => {
  const order = [];
  await atPrint(
    chartFrom(SOURCE),
    { width: "full", theme: "light" },
    () => order.push("dialog"),
    () => {
      assert.ok(stage().querySelector('[data-part="chart-sheet"]'));
      order.push("record");
    },
  );
  assert.deepEqual(order, ["record", "dialog"]);
});

test("one print at a time, and a failed one frees the next", async () => {
  const look = { width: "full", theme: "light" };
  window.print = () => window.dispatchEvent(new window.Event("afterprint"));
  const first = printChart(chartFrom(SOURCE), look);
  await assert.rejects(
    printChart(chartFrom(SOURCE), look),
    (error) => error.name === "PrintBusyError",
  );
  await first;
  // A chart the sheet cannot draw fails at once, with its reason, and not after the time limit.
  const started = Date.now();
  await assert.rejects(printChart({ ...chartFrom(SOURCE), data: null }, look));
  assert.ok(Date.now() - started < 5_000);
  await printChart(chartFrom(SOURCE), look);
});

test("a chart that reads a table says it has no download yet, and no file is made", () => {
  assert.throws(() => chartToExport(TABLE_CHART), {
    message: ROWS_NO_DOWNLOAD,
  });
});

test("a text that is no chart says why", () => {
  assert.throws(
    () => chartToExport("chart: 1\ntitle: Broken\n"),
    (error) => error.message.length > 10,
  );
});

test("only the chart is on the page while it prints", () => {
  const css = chartPrintCss(620, 412);
  assert.match(css, /^@page \{ size: 620px 412px; margin: 0; \}/);
  assert.match(
    css,
    /body > :not\(\[data-slot="chart-export-stage"\]\) \{ display: none !important; \}/,
  );
});

test("the reader tells Export whether the drawing offers its data itself", async () => {
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ThemeProvider } = await import("@elabs-ai/components-tokens");
  const { default: ChartAssetSheet } = await loadSource(
    "src/managed/charts/chart-asset-sheet.tsx",
  );
  const { chartReaderStore } = await loadSource(
    "src/chart/chart-editor-bar.ts",
  );
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (source, path) =>
    act(async () =>
      root.render(
        h(
          ThemeProvider,
          null,
          h(ChartAssetSheet, { text: JSON.stringify(source), path }),
        ),
      ),
    );
  const { download: _, ...silent } = SOURCE.text;
  try {
    await show(SOURCE, "one");
    assert.equal(chartReaderStore.get().dataLink, true);
    await show(SOURCE, "two");
    assert.deepEqual(chartReaderStore.get(), {
      path: "two",
      view: "chart",
      dataLink: true,
    });
    await show({ ...SOURCE, text: silent }, "two");
    assert.equal(chartReaderStore.get().dataLink, false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  }
  assert.equal(chartReaderStore.get().path, null);
});
