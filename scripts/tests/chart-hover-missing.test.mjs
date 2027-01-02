/**
 * DG-557: a missing value is not a 0 in a chart's hover box. The bar forms and shares drawn as
 * areas say "No value" in the chart's language; a real 0 stays 0, and the other rows of the box
 * read as the library writes them.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-hover-missing.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";
import { chartWords } from "../../src/spec/chart-language.mjs";
import {
  chartFrom,
  loadSource,
  numbersIn,
  readSheet,
} from "./helpers/chart-sheet-mount.mjs";

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { ChartSheet } = await loadSource("src/chart/chart-sheet.tsx");

const NONE = chartWords("en").noValue;
const FULL = [
  ["x", 10, 4],
  ["y", 11, 6],
  ["z", 12, 0],
];
const GAP = [FULL[0], ["y", null, 6], FULL[2]];

const source = (
  form,
  {
    rows = GAP,
    y = ["a", "b"],
    unit = "GWh",
    format,
    extra = [],
    ...rest
  } = {},
) => ({
  chart: 1,
  title: "Orders",
  form,
  data: {
    columns: [
      { key: "c", label: "Cat", type: "text" },
      ...[
        { key: "a", label: "Alpha" },
        { key: "b", label: "Beta" },
        ...extra,
      ].map((column) => ({
        ...column,
        type: "number",
        ...(unit ? { unit } : {}),
        ...(format ? { format } : {}),
      })),
    ],
    rows,
  },
  encoding: { x: "c", y },
  text: { headline: { text: "Orders" } },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
  ...rest,
});

/** Points at every part of the plot and gives each hover box met: `{ [x]: { [label]: value } }`. */
async function hoverBoxes(raw, stepId = null, dots = null) {
  const chart = chartFrom(raw);
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  const pause = (time = 60) =>
    act(() => new Promise((done) => setTimeout(done, time)));
  const boxes = {};
  try {
    await act(async () =>
      mounted.render(
        h(ThemeProvider, null, h(ChartSheet, { chart, stepId, width: "full" })),
      ),
    );
    const plot = () =>
      host.querySelectorAll('[data-part="chart-auto"] svg rect');
    for (let tries = 0; tries < 200 && plot().length === 0; tries += 1)
      await pause();
    // The library answers the pointer only after its bars have grown.
    await pause(1500);
    const targets = [...plot()].filter(
      (rect) => rect.getAttribute("fill") === "transparent",
    );
    for (let x = 30; x <= 330; x += 30)
      for (let y = 20; y <= 240; y += 5) {
        await act(async () => {
          for (const target of targets)
            target.dispatchEvent(
              new window.MouseEvent("mousemove", {
                bubbles: true,
                clientX: x,
                clientY: y,
              }),
            );
        });
        await pause(20);
        // The colours of the dots the library puts on the bars, in the order of the series.
        const drawn = [
          ...document.querySelectorAll(
            'svg[data-chart-export="exclude"] circle',
          ),
        ].map((dot) => dot.getAttribute("fill"));
        if (dots && drawn.length > 0) dots.push(drawn);
        for (const label of document.querySelectorAll(
          "span.text-chart-tooltip-muted",
        )) {
          const row = label.closest(".justify-between");
          const title = row.parentElement.previousElementSibling.textContent;
          (boxes[title] ??= {})[label.textContent] =
            row.lastElementChild.textContent;
        }
      }
    return boxes;
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
}

for (const form of [
  "columns",
  "bars",
  "ranked-bars",
  "grouped-bars",
  "stacked-bars",
  "bars-against-reference",
])
  test(`${form}: the hover says "No value" for a missing value and 0 for a real one`, async () => {
    const boxes = await hoverBoxes(source(form));
    assert.deepEqual(
      boxes.y,
      { Alpha: NONE, Beta: "6 GWh" },
      JSON.stringify(boxes),
    );
    assert.deepEqual(boxes.z, { Alpha: "12 GWh", Beta: "0 GWh" });
  });

test("the words are those of the chart's language", async () => {
  const boxes = await hoverBoxes(source("columns", { language: "de" }));
  assert.equal(boxes.y.Alpha, chartWords("de").noValue);
  assert.notEqual(boxes.y.Alpha, NONE);
});

// The rows of an x value without a gap are the same with and without a gap elsewhere: the
// unit, the format and the currency or percent writing are not lost when the rows are made here.
for (const [name, options] of [
  ["a unit", {}],
  ["a currency", { unit: "EUR" }],
  ["a percent", { unit: "%" }],
  ["decimals", { format: { style: "plain", decimals: 2 } }],
])
  test(`a gap elsewhere changes no other row: ${name}`, async () => {
    const whole = await hoverBoxes(
      source("columns", { ...options, rows: FULL }),
    );
    const gappy = await hoverBoxes(source("columns", options));
    assert.equal(Object.keys(whole.x).length, 2, JSON.stringify(whole));
    assert.deepEqual(gappy.x, whole.x);
    assert.deepEqual(gappy.z, whole.z);
    assert.equal(gappy.y.Beta, whole.y.Beta);
    assert.equal(gappy.y.Alpha, NONE);
  });

test("a target and a comparison stay in the box beside a gap", async () => {
  const options = {
    y: ["a"],
    extra: [
      { key: "t", label: "Plan" },
      { key: "p", label: "Last year" },
    ],
    marks: [{ id: "goal", kind: "target", column: "t" }],
    design: { comparison: { key: "p" } },
  };
  const rows = [
    ["x", 10, 4, 13, 9],
    ["y", 11, 6, 8, 7],
    ["z", 12, 0, null, null],
  ];
  const whole = await hoverBoxes(source("columns", { ...options, rows }));
  const gappy = await hoverBoxes(
    source("columns", {
      ...options,
      rows: [rows[0], ["y", null, 6, 8, 7], rows[2]],
    }),
  );
  assert.equal(Object.keys(whole.x).length, 3, JSON.stringify(whole));
  assert.deepEqual(gappy.x, whole.x);
  assert.deepEqual(gappy.y, { ...whole.y, Alpha: NONE });
  // No target at an x value is no missing value; a comparison without a number is one.
  assert.deepEqual(gappy.z, { Alpha: "12 GWh", "Last year": NONE });
});

// A comparison and a target are written in their own column's unit, never the chart's.
for (const [name, units] of [
  ["series that write their values apart", ["GWh", "MWh", "MWh", "MWh"]],
  ["series in one unit", ["GWh", "GWh", "MWh", "MWh"]],
  ["columns without a unit", ["GWh", "GWh", undefined, undefined]],
])
  test(`${name} keep the target and the comparison in their own units`, async () => {
    const raw = source("grouped-bars", {
      extra: [
        { key: "t", label: "Plan" },
        { key: "p", label: "Last year" },
      ],
      rows: [
        ["x", 10, 4, 13, 9],
        ["y", null, 6, 8.5, 7],
        ["z", 12, 0, 9, 3],
      ],
      marks: [{ id: "goal", kind: "target", column: "t" }],
      design: { comparison: { key: "p" } },
    });
    units.forEach((unit, at) => {
      raw.data.columns[at + 1].unit = unit;
      if (unit === undefined) delete raw.data.columns[at + 1].unit;
    });
    const boxes = await hoverBoxes(raw);
    const said = (value, unit) => (unit ? `${value} ${unit}` : value);
    const expected = (a, b, plan, last) => ({
      Alpha: a,
      Beta: said(b, units[1]),
      Plan: said(plan, units[2]),
      "Last year": said(last, units[3]),
    });
    assert.deepEqual(boxes.y, expected(NONE, "6", "8.5", "7"));
    assert.deepEqual(boxes.x, expected("10 GWh", "4", "13", "9"));
  });

// The library colours a dot by the place of its row, so a series without a row shifts them.
test("no dot takes another series' colour when a step leaves a series out", async () => {
  const raw = source("stacked-bars", {
    y: ["a", "b", "d"],
    extra: [{ key: "d", label: "Gamma" }],
    rows: [
      ["x", 10, 4, 3],
      ["y", 11, 6, 2],
    ],
    design: { diverging: true },
    steps: [{ id: "one", title: "One", state: { series: ["b", "d"] } }],
  });
  const whole = [];
  await hoverBoxes(raw, null, whole);
  assert.ok(whole.length > 0, "a chart with every series has its dots");
  const [, beta] = whole[0];
  const left = [];
  const boxes = await hoverBoxes(raw, "one", left);
  assert.deepEqual(boxes.y, { Beta: "6 GWh", Gamma: "2 GWh" });
  assert.deepEqual(
    left.filter((dots) => dots[1] !== beta),
    [],
    `Beta is ${beta}`,
  );
});

test("a target in the chart's unit and another number format is written in its own", async () => {
  const raw = source("columns", {
    y: ["a"],
    extra: [{ key: "t", label: "Plan" }],
    rows: [
      ["x", 10, 4, 13],
      ["y", null, 6, 8.5],
    ],
    marks: [{ id: "goal", kind: "target", column: "t" }],
  });
  raw.data.columns[3].format = { style: "plain", decimals: 2 };
  const boxes = await hoverBoxes(raw);
  assert.deepEqual(boxes.x, { Alpha: "10 GWh", Plan: "13.00 GWh" });
  assert.deepEqual(boxes.y, { Alpha: NONE, Plan: "8.50 GWh" });
});

// On shares the value axis is percent, and so is what stands on it.
test("a target on shares is written in percent, like the axis", async () => {
  const boxes = await hoverBoxes(
    source("stacked-bars", {
      extra: [
        { key: "t", label: "Plan" },
        { key: "p", label: "Last year" },
      ],
      rows: [
        ["x", 10, 10, 50, 40],
        ["y", null, 6, 80, 70],
      ],
      marks: [{ id: "goal", kind: "target", column: "t" }],
      design: { shares: true, comparison: { key: "p" } },
    }),
  );
  assert.equal(boxes.x?.Plan, "50 %", JSON.stringify(boxes));
  assert.equal(boxes.y.Plan, "80 %");
  assert.equal(boxes.y.Alpha, NONE);
  // A chart of shares reads no comparison column, so it has no row.
  assert.deepEqual(Object.keys(boxes.x).sort(), ["Alpha", "Beta", "Plan"]);
});

test("a series a step leaves out has no row in bars from a middle line", async () => {
  const boxes = await hoverBoxes(
    source("stacked-bars", {
      design: { diverging: true },
      steps: [{ id: "one", title: "One", state: { series: ["a"] } }],
    }),
    "one",
  );
  assert.deepEqual(boxes.y, { Alpha: NONE });
  assert.deepEqual(boxes.z, { Alpha: "12 GWh" });
});

for (const form of ["stacked-bars", "stacked-area"])
  test(`${form} as shares: a series without a share keeps its row`, async () => {
    const boxes = await hoverBoxes(source(form, { design: { shares: true } }));
    assert.equal(boxes.y.Alpha, NONE);
    assert.match(boxes.y.Beta, /^100(\.0)?\s?% \(6 GWh\)$/);
    assert.match(boxes.z.Beta, /^0(\.0)?\s?% \(0 GWh\)$/);
  });

// The drawing's rows hold the stacked edges: a series above others must not read as its edge.
// Shares have no `nulls` setting (the design options ignore it), so a gap stays a gap.
for (const nulls of [undefined, "zero"])
  test(`a missing share above another series says so (nulls ${nulls ?? "unset"})`, async () => {
    const boxes = await hoverBoxes(
      source("stacked-area", {
        rows: [FULL[0], ["y", 11, null], FULL[2]],
        design: { shares: true, ...(nulls ? { nulls } : {}) },
      }),
    );
    assert.equal(boxes.y.Beta, NONE);
    assert.match(boxes.y.Alpha, /^100(\.0)?\s?% \(11 GWh\)$/);
  });

// A period without any amount above 0 has no shares: a real 0 is still read as its amount.
for (const form of ["stacked-bars", "stacked-area"])
  for (const [name, y, said] of [
    ["all amounts 0", ["y", 0, 0], { Alpha: "0 GWh", Beta: "0 GWh" }],
    [
      "a 0 beside an empty cell",
      ["y", 0, null],
      { Alpha: "0 GWh", Beta: NONE },
    ],
  ])
    test(`${form} as shares, ${name}: the amount, never a share`, async () => {
      const boxes = await hoverBoxes(
        source(form, {
          rows: [FULL[0], y, FULL[2]],
          design: { shares: true },
        }),
      );
      assert.deepEqual(boxes.y, said, JSON.stringify(boxes));
    });

test('an area drawn with `nulls: "zero"` still says 0 for a missing value', async () => {
  const boxes = await hoverBoxes(
    source("stacked-area", { design: { nulls: "zero" } }),
  );
  assert.match(boxes.y.Alpha, /^0( GWh)?$/);
});

test("a line plot without any value writes no number on its axis", async () => {
  const raw = source("line", {
    y: ["a"],
    rows: [
      ["x", null, 4],
      ["y", null, 6],
    ],
  });
  const chart = chartFrom(raw);
  assert.deepEqual(chartSheetModel(chart).plot.panels[0].y.ticks, []);
  const written = await readSheet(chart, 600, (sheet) =>
    numbersIn(sheet.querySelector('[data-part="chart-plot"]') ?? sheet),
  );
  assert.deepEqual(written, []);
});

test("a line plot without any value writes no unit on its axis either", async () => {
  const raw = source("line", {
    y: ["a"],
    rows: [
      ["x", null, 4],
      ["y", null, 6],
    ],
  });
  const text = await readSheet(
    chartFrom(raw),
    600,
    (sheet) => sheet.querySelector('[data-part="chart-plot"]').textContent,
  );
  assert.doesNotMatch(text, /GWh/, text);
});
