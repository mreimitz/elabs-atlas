/**
 * DG-563: small charts of a form the chart library draws, with the library drawing for real. An
 * area, bar or pie chart with panels draws one library drawing per series, each in the colour that
 * series has on the whole chart. A line chart's two colours against a reference line fill each
 * panel between its line and the reference line. The model behind it is tested in `chart-sheet-model.test.mjs`.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-panels-drawing.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const WIDTH = 800;
const HEIGHT = 360;
const BOX = {
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: WIDTH,
  bottom: HEIGHT,
  width: WIDTH,
  height: HEIGHT,
};
/** jsdom lays nothing out; the library draws once it is told a size. */
class Sized {
  constructor(call) {
    this.call = call;
  }
  observe(target) {
    const size = [{ inlineSize: WIDTH, blockSize: HEIGHT }];
    queueMicrotask(() =>
      this.call(
        [
          {
            target,
            contentRect: BOX,
            borderBoxSize: size,
            contentBoxSize: size,
          },
        ],
        this,
      ),
    );
  }
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = Sized;
installDom();
window.ResizeObserver = Sized;
window.Element.prototype.getBoundingClientRect = () => BOX;
window.SVGElement.prototype.getTotalLength = () => WIDTH;
window.SVGElement.prototype.getPointAtLength = () => ({ x: 0, y: 0 });

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const { ChartSheet } = await server.ssrLoadModule(
  `${root}src/chart/chart-sheet.tsx`,
);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04"];
const SHOPS = ["North", "South", "West"];
const chartOf = (
  form,
  panels = { by: "shop", order: "data", sharedScale: true },
  more = {},
) => {
  const { chart, diagnostics } = loadChart(
    stringify({
      chart: 1,
      title: "Orders",
      form,
      data: {
        columns: [
          { key: "month", label: "Month", type: "date" },
          { key: "shop", label: "Shop", type: "text" },
          { key: "orders", label: "Orders", type: "number" },
        ],
        rows: MONTHS.flatMap((month, at) =>
          SHOPS.map((shop, index) => [month, shop, 10 + at * 10 + index * 5]),
        ),
      },
      encoding: { x: "month", y: "orders", series: "shop" },
      panels,
      ...more,
      parts: [{ id: "chart", kind: "chart", width: "full" }],
    }),
  );
  assert.deepEqual(diagnostics, []);
  return chart;
};

/** The sheet once every panel's drawing has drawn; a copy without React. */
async function drawn(chart) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render(
      h(
        ThemeProvider,
        null,
        h(TooltipProvider, null, h(ChartSheet, { chart, width: "full" })),
      ),
    ),
  );
  const wait = (time) =>
    act(() => new Promise((done) => setTimeout(done, time)));
  const ready = () => {
    const panels = host.querySelectorAll('[data-part="chart-panel"]');
    return (
      panels.length > 0 &&
      [...panels].every((panel) => panel.querySelector("svg path, svg rect"))
    );
  };
  for (let turn = 0; turn < 1000 && !ready(); turn += 1) await wait(10);
  await wait(200);
  const page = host.cloneNode(true);
  await act(async () => view.unmount());
  host.remove();
  return page;
}

const panelsOf = (page) => [
  ...page.querySelectorAll('[data-part="chart-panel"]'),
];
/** The fills a panel's drawing paints its marks with, in the series' colours. */
const fills = (panel, selector) => [
  ...new Set(
    [...panel.querySelectorAll(selector)]
      .map((mark) => mark.getAttribute("fill"))
      .filter((fill) => fill?.startsWith("var(--chart-")),
  ),
];
const ticks = (panel) =>
  [...panel.querySelectorAll('[data-slot="y-axis"] span')].map(
    (tick) => tick.textContent,
  );

test("bars in panels draw one library drawing per shop, on one scale, each in its colour", async () => {
  const panels = panelsOf(await drawn(chartOf("columns")));
  assert.deepEqual(
    panels.map((panel) => panel.getAttribute("data-panel")),
    SHOPS,
  );
  for (const panel of panels)
    assert.ok(panel.querySelector('[data-part="chart-auto"]'));
  assert.deepEqual(
    panels.map((panel) => fills(panel, "rect")),
    [["var(--chart-1)"], ["var(--chart-2)"], ["var(--chart-3)"]],
  );
  const scale = ticks(panels[0]);
  assert.ok(scale.length > 1);
  for (const panel of panels) assert.deepEqual(ticks(panel), scale);
});

test("pies in panels draw one pie per shop, without an axis", async () => {
  const panels = panelsOf(await drawn(chartOf("pie")));
  assert.equal(panels.length, SHOPS.length);
  for (const panel of panels) {
    assert.ok(panel.querySelector('[data-part="chart-auto"] svg path'));
    assert.deepEqual(ticks(panel), []);
  }
});

test("a baseline stands grey behind the bars of every panel, named once over them", async () => {
  const page = await drawn(chartOf("columns", { baseline: "North" }));
  const panels = panelsOf(page);
  // The baseline has no panel of its own; each other shop keeps its colour on the whole chart.
  assert.deepEqual(
    panels.map((panel) => panel.getAttribute("data-panel")),
    ["South", "West"],
  );
  assert.deepEqual(
    panels.map((panel) => fills(panel, "rect").sort()),
    [
      ["var(--chart-2)", "var(--chart-900)"],
      ["var(--chart-3)", "var(--chart-900)"],
    ],
  );
  const key = page.querySelectorAll('[data-part="chart-panels-baseline"]');
  assert.equal(key.length, 1);
  assert.equal(key[0].textContent, "North");
  // No panel names it again in a legend of its own; only what a screen reader reads says it.
  for (const panel of panels) {
    const seen = panel.cloneNode(true);
    for (const hidden of seen.querySelectorAll(".sr-only")) hidden.remove();
    assert.ok(!seen.textContent.includes("North"));
  }
});

test("two colours against a reference line fill each panel between its line and the value", async () => {
  const target = (shade) => ({
    marks: [{ id: "target", kind: "reference-line", value: 25, shade }],
  });
  const halves = async (shade) =>
    panelsOf(await drawn(chartOf("line", undefined, target(shade)))).map(
      (panel) => {
        const fill = panel.querySelectorAll(
          '[data-part="chart-threshold-fill"]',
        );
        assert.equal(fill.length, 1);
        assert.equal(fill[0].getAttribute("data-mark"), "target");
        // The area is cut to where the line has values: here, all four months.
        const runs = fill[0].querySelectorAll('clipPath[id$="-runs"] rect');
        assert.equal(runs.length, 1);
        assert.ok(Number(runs[0].getAttribute("width")) > 0);
        return [...fill[0].querySelectorAll("[data-side]")].map((half) => ({
          side: half.getAttribute("data-side"),
          good: half.getAttribute("data-good"),
          fill: half
            .querySelector('[data-slot="area-band"] path')
            ?.getAttribute("fill"),
        }));
      },
    );
  const teal = "var(--atlas-wp-teal-ink, var(--chart-accent))";
  const red = "var(--destructive)";
  for (const panel of await halves("good-above"))
    assert.deepEqual(panel, [
      { side: "above", good: "true", fill: teal },
      { side: "below", good: "false", fill: red },
    ]);
  for (const panel of await halves("good-below"))
    assert.deepEqual(panel, [
      { side: "above", good: "false", fill: red },
      { side: "below", good: "true", fill: teal },
    ]);
  // A shade of one colour draws no fill between the lines.
  for (const panel of panelsOf(
    await drawn(chartOf("line", undefined, target("below"))),
  ))
    assert.equal(
      panel.querySelectorAll('[data-part="chart-threshold-fill"]').length,
      0,
    );
});

test("a target per row draws one tick per month in each panel, over lines and over bars", async () => {
  const withGoal = (form) => {
    const { chart, diagnostics } = loadChart(
      stringify({
        chart: 1,
        title: "Orders against goal",
        form,
        data: {
          columns: [
            { key: "month", label: "Month", type: "date" },
            { key: "shop", label: "Shop", type: "text" },
            { key: "orders", label: "Orders", type: "number" },
            { key: "goal", label: "Goal", type: "number" },
          ],
          rows: MONTHS.flatMap((month, at) =>
            SHOPS.map((shop, index) => [
              month,
              shop,
              10 + at * 10 + index * 5,
              20 + index,
            ]),
          ),
        },
        encoding: { x: "month", y: "orders", series: "shop" },
        panels: { by: "shop", order: "data", sharedScale: true },
        marks: [{ id: "goal", kind: "target", column: "goal" }],
        parts: [{ id: "chart", kind: "chart", width: "full" }],
      }),
    );
    assert.deepEqual(diagnostics, []);
    return chart;
  };
  const lines = panelsOf(await drawn(withGoal("line")));
  assert.equal(lines.length, 3);
  lines.forEach((panel, index) => {
    const ticks = [
      ...panel.querySelectorAll('[data-part="chart-target-tick"]'),
    ];
    // Each panel reads its own shop's goal, one tick a month.
    assert.deepEqual(
      ticks.map((tick) => tick.getAttribute("data-value")),
      MONTHS.map(() => String(20 + index)),
    );
    // The name stands once, in the first panel.
    assert.equal(
      panel.querySelectorAll('[data-part="chart-target-label"]').length,
      index === 0 ? 1 : 0,
    );
  });
  // Bars hand the goal to the chart library, which draws it as a tick per bar.
  for (const panel of panelsOf(await drawn(withGoal("columns"))))
    assert.ok(panel.querySelector('[data-slot="bar-chart-overlay"]'));
});
