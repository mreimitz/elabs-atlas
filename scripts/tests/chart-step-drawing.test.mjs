/**
 * DG-558 (milestone 1): what a reader sees of a library drawing while a step narrows it, with the
 * chart library drawing for real. The model behind it is tested in `chart-step-data.test.mjs`.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-step-drawing.test.mjs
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
const chartOf = (form, more = {}) => {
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
        rows: MONTHS.flatMap((month, at) => [
          [month, "North", 10 + at * 10],
          [month, "South", 90 - at * 10],
          [month, "West", 30 + at * 10],
        ]),
      },
      encoding: { x: "month", y: "orders", series: "shop" },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
      steps: [{ id: "one", title: "One", state: { series: ["North"] } }],
      ...more,
    }),
  );
  assert.deepEqual(diagnostics, []);
  return chart;
};

/** The sheet at `step` once the library has drawn; a copy without React. */
async function drawn(chart, stepId) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render(
      h(
        ThemeProvider,
        null,
        h(
          TooltipProvider,
          null,
          h(ChartSheet, { chart, width: "full", stepId }),
        ),
      ),
    ),
  );
  const wait = (time) =>
    act(() => new Promise((done) => setTimeout(done, time)));
  // The drawing is loaded on first use, then measures itself and adds its axes.
  for (
    let turn = 0;
    turn < 1000 && !host.querySelector('[data-slot="y-axis"] span');
    turn += 1
  )
    await wait(10);
  await wait(200);
  const page = host.cloneNode(true);
  await act(async () => view.unmount());
  host.remove();
  return page;
}

/** The value axis of a drawing: where a value stands, read off its labels. */
function valueAxis(page) {
  const ticks = [
    ...page.querySelectorAll('[data-slot="y-axis"] [style*="translateY"]'),
  ].map((node) => [
    Number(node.textContent),
    Number(/translateY\(([\d.]+)px\)/.exec(node.getAttribute("style"))[1]),
  ]);
  const [[low, bottom], [high, top]] = [ticks[0], ticks.at(-1)];
  assert.ok(high > low && bottom > top, "the axis has labels");
  return {
    ticks,
    at: (value) => bottom + ((value - low) / (high - low)) * (top - bottom),
    bottom,
  };
}
/** Where the upper edge of each area starts and ends, on the same measure as the axis. */
function edges(page, bottom) {
  const plot = Number(
    page.querySelector("[data-grid-mode] line").getAttribute("y1"),
  );
  return [...page.querySelectorAll('path[fill="transparent"]')].map((path) => {
    const numbers = path.getAttribute("d").match(/-?[\d.]+/g);
    return [Number(numbers[1]), Number(numbers.at(-1))].map(
      (y) => y + bottom - plot,
    );
  });
}
const near = (found, wanted, why) =>
  assert.ok(Math.abs(found - wanted) < 1, `${why}: ${found}, not ${wanted}`);

test("a stacked area stands on the axis beside it, whole and at a step", async () => {
  const chart = chartOf("stacked-area");
  const whole = await drawn(chart, null);
  const step = await drawn(chart, "one");
  const axis = valueAxis(whole);
  assert.deepEqual(valueAxis(step).ticks, axis.ticks, "the axis stays");

  // January holds 10, 90 and 30; April 40, 60 and 60.
  const stack = edges(whole, axis.bottom);
  assert.equal(stack.length, 3);
  const highest = Math.min(...stack.map(([start]) => start));
  near(highest, axis.at(130), "the stack of January");
  near(Math.min(...stack.map(([, end]) => end)), axis.at(160), "of April");

  const alone = edges(step, axis.bottom);
  assert.equal(alone.length, 1);
  near(alone[0][0], axis.at(10), "North alone in January");
  near(alone[0][1], axis.at(40), "North alone in April");
});

test("a series drawn alone at a step still says which one it is", async () => {
  for (const form of ["area", "stacked-area", "columns", "scatter"]) {
    const page = await drawn(chartOf(form), "one");
    const names = [
      ...page.querySelectorAll(
        '[data-slot="series-end-label"], [data-slot="chart-legend"] button',
      ),
    ].map((node) => node.textContent);
    assert.deepEqual(names, ["North"], form);
  }
});

test("the values of an area are read out with the name of their series", async () => {
  const page = await drawn(chartOf("area"), null);
  const said = [
    ...page.querySelectorAll('[data-slot="chart-datapoint-layer-target"]'),
  ].map((node) => node.getAttribute("aria-label"));
  assert.equal(said.length, 12);
  for (const name of ["North", "South", "West"])
    assert.equal(said.filter((text) => text.startsWith(`${name}, `)).length, 4);
});

test("the colour key over several parts names the series the step shows", async () => {
  const chart = chartOf("line", {
    parts: [
      { id: "chart", kind: "chart", width: "half" },
      { id: "columns", kind: "chart", width: "half", form: "columns" },
    ],
  });
  const named = (page) =>
    [
      ...page.querySelectorAll(
        '[data-part="chart-colour-key"] [data-part="chart-swatch"]',
      ),
    ].map((node) => node.parentElement.textContent);
  assert.deepEqual(named(await drawn(chart, null)), ["North", "South", "West"]);
  assert.deepEqual(named(await drawn(chart, "one")), ["North"]);
});
