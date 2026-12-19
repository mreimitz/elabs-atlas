/**
 * DG-563: what a reader sees of an emphasis that sets apart single values, with the chart library
 * drawing for real. A value set apart keeps its colour and every other mark takes the context grey;
 * on a line it gets a dot of its own. The model behind it is tested in `chart-sheet-model.test.mjs`
 * and `chart-values.test.mjs`.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-emphasis-drawing.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { setsValuesApart } from "../../src/spec/chart-schema.mjs";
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
/** The heat grid draws its cells once they are in view; jsdom has no such observer. */
class InView {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
globalThis.IntersectionObserver = InView;
installDom();
window.ResizeObserver = Sized;
window.IntersectionObserver = InView;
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
const chartOf = (form, emphasis, more = {}) => {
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
      emphasis,
      parts: [{ id: "chart", kind: "chart", width: "full" }],
      ...more,
    }),
  );
  assert.deepEqual(diagnostics, []);
  return chart;
};

/** The sheet once the library has drawn, at a step of the walkthrough; a copy without React. */
async function drawn(chart, stepId = null) {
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
          h(ChartSheet, { chart, stepId, width: "full" }),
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

/** How many marks of the drawing stand in each selection state. */
function states(page) {
  const count = { associated: 0, excluded: 0, none: 0 };
  for (const mark of page.querySelectorAll(
    '[data-slot="chart-selection-mark"]',
  ))
    count[mark.getAttribute("data-selection") ?? "none"] += 1;
  return count;
}
const pointDots = (page) =>
  [...page.querySelectorAll('[data-part="chart-point-dots"] circle')].map(
    (dot) => `${dot.getAttribute("data-series")} ${dot.getAttribute("data-x")}`,
  );

test("one bar set apart keeps its colour, every other bar is greyed", async () => {
  const page = await drawn(
    chartOf("columns", {
      mode: "pick",
      picks: [{ series: "South", x: "2026-02" }],
    }),
  );
  assert.deepEqual(states(page), { associated: 1, excluded: 11, none: 0 });
  assert.ok(page.querySelector('[data-part="chart-auto"][data-sets-apart]'));
});

test("an x value set apart keeps every bar there", async () => {
  const page = await drawn(
    chartOf("columns", { mode: "pick", picks: [{ x: "2026-03" }] }),
  );
  assert.deepEqual(states(page), { associated: 3, excluded: 9, none: 0 });
});

test("a whole series set apart is drawn by its colours alone", async () => {
  const page = await drawn(
    chartOf("columns", { mode: "pick", picks: [{ series: "West" }] }),
  );
  assert.equal(states(page).excluded, 0);
  assert.equal(
    page.querySelector('[data-part="chart-auto"][data-sets-apart]'),
    null,
  );
});

test("a value set apart on a line gets a dot; an x value one on every line", async () => {
  const one = await drawn(
    chartOf("line", {
      mode: "pick",
      picks: [{ series: "North", x: "2026-02" }],
    }),
  );
  assert.deepEqual(pointDots(one), ["North 2026-02"]);
  const every = await drawn(
    chartOf("line", { mode: "pick", picks: [{ x: "2026-03" }] }),
  );
  assert.deepEqual(pointDots(every), [
    "North 2026-03",
    "South 2026-03",
    "West 2026-03",
  ]);
  const none = await drawn(
    chartOf("line", { mode: "pick", picks: [{ series: "North" }] }),
  );
  assert.deepEqual(pointDots(none), []);
});

/** A chart of one series over names, for the forms that draw one value per name. */
const namesOf = (form, emphasis) => {
  const { chart, diagnostics } = loadChart(
    stringify({
      chart: 1,
      title: "Orders",
      form,
      data: {
        columns: [
          { key: "shop", label: "Shop", type: "text" },
          { key: "orders", label: "Orders", type: "number" },
        ],
        rows: [
          ["North", 30],
          ["South", 20],
          ["West", 10],
          ["East", 5],
        ],
      },
      encoding: { x: "shop", y: "orders" },
      emphasis,
      parts: [{ id: "chart", kind: "chart", width: "full" }],
    }),
  );
  assert.deepEqual(diagnostics, []);
  return chart;
};

test("the forms of VALUE_DRAWS set one value apart; an area colours whole series only", async () => {
  const point = { mode: "pick", picks: [{ series: "South", x: "2026-02" }] };
  assert.ok(setsValuesApart("stacked-bars"));
  assert.deepEqual(states(await drawn(chartOf("stacked-bars", point))), {
    associated: 1,
    excluded: 11,
    none: 0,
  });
  for (const form of ["pie", "treemap", "unit-chart"]) {
    assert.ok(setsValuesApart(form), form);
    assert.deepEqual(
      states(
        await drawn(namesOf(form, { mode: "pick", picks: [{ x: "South" }] })),
      ),
      { associated: 1, excluded: 3, none: 0 },
      form,
    );
  }
  // The area is drawn whole: no mark of it stands alone, so nothing is greyed (a check says so).
  assert.ok(!setsValuesApart("area"));
  assert.equal(states(await drawn(chartOf("area", point))).excluded, 0);
});

test("a selected value's toolbar makes it the story, adds it to one, and ends it", async () => {
  const { chartTools } = await server.ssrLoadModule(
    `${root}src/chart/chart-editor-toolbar.tsx`,
  );
  const { valueSelectionId } = await server.ssrLoadModule(
    `${root}src/chart/chart-sheet-shared.ts`,
  );
  const shownTools = (tools, context) =>
    tools
      .filter((tool) => tool.isShown?.(context) ?? true)
      .map((tool) => tool.id);
  /** The toolbar of one value, run against a chart that each edit replaces. */
  const editor = (chart, series, x) => {
    const context = {
      chart,
      selection: { kind: "value", id: valueSelectionId(series, x) },
      stepId: null,
      apply(edit) {
        const result = edit(context.chart);
        assert.deepEqual(result.diagnostics, []);
        context.chart = result.chart;
        return null;
      },
      onSelect() {},
      onAddMark() {},
      onField() {},
      onType() {},
      narrow: false,
    };
    const tools = chartTools(chart, context.selection, false);
    const run = (id) => tools.find((tool) => tool.id === id).run(context);
    return { context, tools, run };
  };

  const one = editor(chartOf("columns", undefined), "South", "2026-02");
  // Columns take no notes; a line's value offers one beside the story.
  assert.deepEqual(shownTools(one.tools, one.context), ["story"]);
  const line = editor(chartOf("line", undefined), "South", "2026-02");
  assert.deepEqual(shownTools(line.tools, line.context), ["story", "note"]);
  one.run("story");
  assert.deepEqual(one.context.chart.emphasis.picks, [
    { series: "South", x: "2026-02" },
  ]);
  assert.equal(
    one.tools.find((tool) => tool.id === "story").isActive(one.context),
    true,
  );
  // Another value of a chart that has a story: it can join it or replace it.
  const two = editor(one.context.chart, "West", "2026-04");
  assert.deepEqual(shownTools(two.tools, two.context), ["story", "story-add"]);
  two.run("story-add");
  assert.deepEqual(two.context.chart.emphasis.picks, [
    { series: "South", x: "2026-02" },
    { series: "West", x: "2026-04" },
  ]);
  // Pressed again, the toggle takes the value out; the last one out ends the story.
  two.run("story");
  assert.deepEqual(two.context.chart.emphasis.picks, [
    { series: "South", x: "2026-02" },
  ]);
  const last = editor(two.context.chart, "South", "2026-02");
  last.run("story");
  assert.equal(last.context.chart.emphasis.mode, "off");

  // A chart of one series names the x value alone.
  const single = editor(namesOf("pie", undefined), "orders", "South");
  single.run("story");
  assert.deepEqual(single.context.chart.emphasis.picks, [
    { series: null, x: "South" },
  ]);
  // An area sets apart whole series only: its values get no story tools.
  const area = editor(chartOf("area", undefined), "South", "2026-02");
  assert.ok(!area.tools.some((tool) => tool.id.startsWith("story")));
});

test("the inspector lists the picked values and takes one out", async () => {
  const { ChartInspector } = await server.ssrLoadModule(
    `${root}src/chart/chart-editor-inspector.tsx`,
  );
  let chart = chartOf("columns", {
    mode: "pick",
    picks: [
      { series: "South", x: "2026-02" },
      { series: "West", x: "2026-04" },
    ],
  });
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const props = () => ({
    chart,
    selection: null,
    stepId: null,
    apply(edit) {
      const result = edit(chart);
      assert.deepEqual(result.diagnostics, []);
      chart = result.chart;
      return null;
    },
    onSelect() {},
  });
  const render = () =>
    act(async () =>
      view.render(
        h(
          ThemeProvider,
          null,
          h(TooltipProvider, null, h(ChartInspector, props())),
        ),
      ),
    );
  try {
    await render();
    const list = host.querySelector("[data-emphasis-picks]");
    assert.ok(list, "the picked values are listed");
    assert.deepEqual(
      [...list.querySelectorAll("li")].map((item) => item.textContent),
      ["South · 2026-02", "West · 2026-04"],
    );
    const out = () =>
      list.querySelector('button[aria-label="Take out of the story"]');
    await act(async () => out().click());
    assert.deepEqual(chart.emphasis.picks, [{ series: "West", x: "2026-04" }]);
    await render();
    await act(async () =>
      host
        .querySelector(
          '[data-emphasis-picks] button[aria-label="Take out of the story"]',
        )
        .click(),
    );
    assert.equal(chart.emphasis.mode, "off");
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});

test("a second click on a selected line selects a month of the data, on a date axis too", async () => {
  const { valueSelectionId } = await server.ssrLoadModule(
    `${root}src/chart/chart-sheet-shared.ts`,
  );
  const chosen = [];
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const wait = (time) =>
    act(() => new Promise((done) => setTimeout(done, time)));
  try {
    await act(async () =>
      view.render(
        h(
          ThemeProvider,
          null,
          h(
            TooltipProvider,
            null,
            h(ChartSheet, {
              chart: chartOf("line", undefined),
              width: "full",
              selected: { kind: "series", id: "North" },
              onSelect: (selection) => chosen.push(selection),
            }),
          ),
        ),
      ),
    );
    for (
      let turn = 0;
      turn < 1000 && !host.querySelector('[data-part="chart-plot-probe"]');
      turn += 1
    )
      await wait(10);
    await wait(200);
    const probe = host.querySelector('[data-part="chart-plot-probe"]');
    assert.ok(probe, "the line form reports its plot while edited");
    // Every box of this page stands at 0,0 and is as wide as the page: the stage reads a pixel of
    // the screen as that share of the plot's own width.
    const toScreen = (px) => (px * WIDTH) / Number(probe.getAttribute("width"));
    const toScreenY = (py) =>
      (py * HEIGHT) / Number(probe.getAttribute("height"));
    // North's dot at its last value, April: a point of its line.
    const [north] = host.querySelectorAll(
      '[data-part="chart-end-dots"] circle',
    );
    const stage = host.querySelector('[data-part="chart-plot-stage"]');
    await act(async () =>
      stage.dispatchEvent(
        new window.MouseEvent("click", {
          bubbles: true,
          detail: 1,
          clientX: toScreen(Number(north.getAttribute("cx"))),
          clientY: toScreenY(Number(north.getAttribute("cy"))),
        }),
      ),
    );
    // The month as the data writes it, not a day the axis could stand for: the editor keeps a
    // value selected only while its x value is in the data.
    assert.deepEqual(chosen, [
      { kind: "value", id: valueSelectionId("North", "2026-04") },
    ]);
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});

/**
 * What the marks set apart stand for: a heat grid's cell (its column and its row), a waterfall's step
 * (its place among the steps, in the order of the data).
 */
const setApart = (page) => {
  const marks = [
    ...page.querySelectorAll('[data-slot="chart-selection-mark"]'),
  ];
  return marks.flatMap((mark, at) =>
    mark.getAttribute("data-selection") === "associated"
      ? [
          mark
            .querySelector("[data-heatmap-cell]")
            ?.getAttribute("data-heatmap-cell") ?? at,
        ]
      : [],
  );
};

test("a heat grid sets one cell apart, a waterfall one step (DG-563)", async () => {
  // A cell is one value: South in February, the second column and the second row.
  assert.ok(setsValuesApart("heat-grid"));
  const heat = await drawn(
    chartOf("heat-grid", {
      mode: "pick",
      picks: [{ series: "South", x: "2026-02" }],
    }),
  );
  assert.deepEqual(states(heat), { associated: 1, excluded: 11, none: 0 });
  assert.deepEqual(setApart(heat), ["1:1"]);
  // A step is one value of the one series: South's, the second step.
  assert.ok(setsValuesApart("waterfall"));
  const steps = await drawn(
    namesOf("waterfall", { mode: "pick", picks: [{ x: "South" }] }),
  );
  assert.deepEqual(states(steps), { associated: 1, excluded: 3, none: 0 });
  assert.deepEqual(setApart(steps), [1]);
});

test("a walkthrough step sets apart other marks than the chart (DG-563)", async () => {
  const chart = chartOf(
    "heat-grid",
    { mode: "pick", picks: [{ series: "South", x: "2026-02" }] },
    {
      steps: [
        {
          id: "west",
          title: "West in April",
          state: {
            emphasis: {
              mode: "pick",
              picks: [
                { series: "West", x: "2026-04" },
                { series: "North", x: "2026-01" },
              ],
            },
          },
        },
      ],
    },
  );
  assert.deepEqual(setApart(await drawn(chart)), ["1:1"]);
  const step = await drawn(chart, "west");
  assert.deepEqual(states(step), { associated: 2, excluded: 10, none: 0 });
  // North in January and West in April: column and row, counted from 0.
  assert.deepEqual(setApart(step), ["0:0", "3:2"]);
});

test("a second click on a heat grid's cell selects its value, with a place for its toolbar (DG-563)", async () => {
  const { valueSelectionId } = await server.ssrLoadModule(
    `${root}src/chart/chart-sheet-shared.ts`,
  );
  const chosen = [];
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const wait = (time) =>
    act(() => new Promise((done) => setTimeout(done, time)));
  try {
    await act(async () =>
      view.render(
        h(
          ThemeProvider,
          null,
          h(
            TooltipProvider,
            null,
            h(ChartSheet, {
              chart: chartOf("heat-grid", undefined),
              width: "full",
              selected: { kind: "series", id: "South" },
              onSelect: (selection) => chosen.push(selection),
            }),
          ),
        ),
      ),
    );
    const cell = () => host.querySelector('[data-heatmap-cell="1:1"]');
    for (let turn = 0; turn < 1000 && !cell(); turn += 1) await wait(10);
    await wait(200);
    // The grid has no plot of its own: the drawing as a whole is where the toolbar is placed.
    assert.ok(
      host.querySelector('[data-part="chart-selection-anchor"]'),
      "the selected row has a place for its toolbar",
    );
    await act(async () =>
      cell().dispatchEvent(
        new window.MouseEvent("click", { bubbles: true, detail: 1 }),
      ),
    );
    assert.deepEqual(chosen, [
      { kind: "value", id: valueSelectionId("South", "2026-02") },
    ]);
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});
