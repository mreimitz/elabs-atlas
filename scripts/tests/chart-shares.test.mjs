/**
 * DG-557: a stacked chart as shares of 100 % (`design.shares: true`): the shares worked out from
 * the amounts (src/spec/chart-shares.mjs), what figures, parts and the hover read of them, the
 * option and the check, and the two drawings with the chart library drawing for real.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-shares.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksForShares, sharesChart } from "../../src/spec/chart-shares.mjs";
import { chartFigure, windowChart } from "../../src/spec/chart-values.mjs";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import {
  designOptionsFor,
  designSpec,
} from "../../src/chart/chart-design-options.mjs";
import {
  chartSheetModel,
  partChart,
  sheetHover,
} from "../../src/chart/chart-sheet-model.mjs";
import { chartFrom, readDrawing } from "./helpers/chart-sheet-mount.mjs";

const COLUMNS = [
  { key: "year", label: "Year", type: "number" },
  { key: "solar", label: "Solar", type: "number", unit: "GWh" },
  { key: "wind", label: "Wind", type: "number", unit: "GWh" },
];
const ROWS = [
  [2021, 20, 60],
  [2022, 30, 30],
  [2023, 90, 10],
];
const wide = (rows = ROWS, more = {}) =>
  chartFrom({
    chart: 1,
    title: "Power",
    form: "stacked-area",
    data: { columns: COLUMNS, rows },
    encoding: { x: "year", y: ["solar", "wind"] },
    design: { shares: true },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...more,
  });
const cells = (chart) =>
  sharesChart(chart).data.rows.map((row) => row.slice(1));

// ------------------------------------------------------------------ the shares

test("each period becomes shares of its own sum, in percent, beside the amounts", () => {
  const chart = wide();
  const shares = sharesChart(chart);
  assert.deepEqual(cells(chart), [
    [25, 75],
    [50, 50],
    [90, 10],
  ]);
  assert.deepEqual(
    shares.data.columns.slice(1).map(({ unit, format }) => [unit, format]),
    [
      ["%", { style: "plain", decimals: 0 }],
      ["%", { style: "plain", decimals: 0 }],
    ],
  );
  assert.equal(shares.data.columns[0], chart.data.columns[0]);
  assert.deepEqual(shares.amounts.data, chart.data);
  assert.equal(asksForShares(shares.amounts), false);
  assert.equal(sharesChart(shares), shares, "worked out once");
  assert.deepEqual(chart.data.rows, ROWS, "the authored chart is untouched");
});

test("shares that are not whole numbers have one decimal", () => {
  const shares = sharesChart(wide([[2021, 1, 2]]));
  assert.equal(shares.data.columns[1].format.decimals, 1);
  assert.ok(Math.abs(shares.data.rows[0][1] - 100 / 3) < 1e-9);
});

test("a series named in a column is divided by period too, the last of two rows counts", () => {
  const chart = wide(undefined, {
    data: {
      columns: [
        { key: "year", label: "Year", type: "number" },
        { key: "kind", label: "Kind", type: "text" },
        { key: "power", label: "Power", type: "number" },
      ],
      rows: [
        [2021, "Solar", 999],
        [2021, "Solar", 20],
        [2021, "Wind", 60],
        [2022, "Wind", 5],
      ],
    },
    encoding: { x: "year", y: "power", series: "kind" },
  });
  assert.deepEqual(
    sharesChart(chart).data.rows.map((row) => row[2]),
    [null, 25, 75, 100],
  );
});

test("a name written twice is two stacks, in the drawing and in what is read of them", () => {
  const twice = [
    ["Q1", 20, 60],
    ["Q2", 30, 30],
    ["Q1", 90, 10],
  ];
  const shares = [
    [25, 75],
    [50, 50],
    [90, 10],
  ];
  const named = (type, rows, more = {}) =>
    wide(rows, {
      form: "stacked-bars",
      data: {
        columns: [{ key: "year", label: "Quarter", type }, ...COLUMNS.slice(1)],
        rows,
      },
      ...more,
    });
  const chart = named("text", twice);
  assert.deepEqual(cells(chart), shares);
  const drawn = chartSheetModel(chart).plot.panels[0].library.data;
  assert.deepEqual(
    drawn.map((row) => [row.Solar, row.Wind]),
    shares,
  );
  const peak = chartFigure(sharesChart(chart), "peak", { series: "wind" });
  assert.equal(peak.value, "75 %");
  const seen = named("text", twice, { window: { from: "Q1", to: "Q1" } });
  assert.deepEqual(
    windowChart(seen).data.rows.map((row) => row.slice(1)),
    [shares[0], shares[2]],
  );
  // Two rows for one number on the axis stay one place: there the last one counts.
  assert.deepEqual(
    cells(
      named("number", [
        [1, 20, 60],
        [1, 90, 10],
      ]),
    ),
    [
      [null, null],
      [90, 10],
    ],
  );
});

test("a missing amount leaves the others the whole; nothing or zero alone is a gap", () => {
  assert.deepEqual(
    cells(
      wide([
        [2021, null, 8],
        [2022, 0, 0],
        [2023, null, null],
        [2024, 0, 4],
      ]),
    ),
    [
      [null, 100],
      [null, null],
      [null, null],
      [0, 100],
    ],
  );
});

test("a negative amount has no share: the amounts are drawn and the check says so", () => {
  const chart = wide([
    [2021, 20, -60],
    [2022, 30, 30],
  ]);
  assert.equal(sharesChart(chart), chart);
  const model = chartSheetModel(chart);
  assert.equal(model.form.shares, false);
  assert.equal(model.plot.unit, "GWh");
  const found = checkChart(chart).results.filter(
    ({ id }) => id === "shares-negative",
  );
  assert.equal(found.length, 1);
  assert.match(found[0].message, /Wind/);
  assert.ok(
    !checkChart(wide()).results.some(({ id }) => id === "shares-negative"),
  );
});

test("only stacked forms have shares", () => {
  for (const form of ["line", "bars", "area"]) {
    const chart = wide(ROWS, { form });
    assert.equal(sharesChart(chart), chart);
    assert.ok(
      !designOptionsFor(chart).some(({ id }) => id === "stack-shares"),
      form,
    );
  }
});

// ----------------------------------------------------------- what reads shares

test("figures are read in percent, the total is the one of the amounts", () => {
  const chart = wide();
  assert.equal(chartFigure(chart, "highest-last").value, "90 %");
  assert.equal(
    chartFigure(chart, "total").value,
    chartFigure(sharesChart(chart).amounts, "total").value,
  );
  assert.match(chartFigure(chart, "total").value, /140 GWh/);
});

test("a window keeps shares and amounts together", () => {
  const windowed = windowChart(
    wide(ROWS, { window: { from: 2022, to: 2023 } }),
  );
  assert.deepEqual(
    windowed.data.rows.map((row) => row.slice(1)),
    [
      [50, 50],
      [90, 10],
    ],
  );
  assert.deepEqual(
    windowed.amounts.data.rows.map((row) => row[0]),
    [2022, 2023],
  );
});

test("the axis ends at 100 and the hover names the amount behind a share", () => {
  const model = chartSheetModel(wide());
  assert.equal(model.form.shares, true);
  assert.deepEqual(model.plot.panels[0].range, [0, 100]);
  const [solar, wind] = sheetHover(model, 0).panels[0].rows;
  assert.equal(solar.text, "25 % (20 GWh)");
  assert.equal(wind.text, "75 % (60 GWh)");
});

test("a step that leaves a series out keeps the other's share and the axis", () => {
  const chart = wide(ROWS, {
    steps: [{ id: "solar", title: "Solar", state: { series: ["solar"] } }],
  });
  const { panels } = chartSheetModel(chart, { step: "solar" }).plot;
  assert.deepEqual(
    panels[0].data.map((row) => row.s0),
    [25, 50, 90],
  );
  assert.deepEqual(panels[0].range, [0, 100]);
});

test("a part with its own form draws the amounts, without the marks in percent", () => {
  const chart = wide(ROWS, {
    marks: [
      { id: "half", kind: "reference-line", value: 50, label: "Half" },
      {
        id: "start",
        kind: "range",
        axis: "x",
        from: 2021,
        to: 2022,
        label: "Start",
      },
    ],
  });
  const own = partChart(sharesChart(chart), {
    id: "lines",
    kind: "chart",
    width: "half",
    form: "line",
  });
  assert.deepEqual(own.data.rows, ROWS);
  assert.deepEqual(
    own.marks.map((mark) => mark.id),
    ["start"],
  );
  const same = partChart(sharesChart(chart), {
    id: "solar",
    kind: "chart",
    width: "half",
    series: "solar",
  });
  assert.equal(same.marks.length, 2);
  assert.deepEqual(chartSheetModel(same).plot.panels[0].range, [0, 100]);
});

// ------------------------------------------------------------------ the option

test("the option is a switch of the stacked forms; what it makes meaningless is not offered", () => {
  const ids = (chart) => designOptionsFor(chart).map(({ id }) => id);
  for (const form of ["stacked-area", "stacked-bars"]) {
    const amounts = ids(wide(ROWS, { form, design: undefined }));
    const shares = ids(wide(ROWS, { form }));
    assert.ok(
      amounts.includes("stack-shares") && amounts.includes("value-format"),
    );
    assert.ok(
      shares.includes("stack-shares") && !shares.includes("value-format"),
    );
  }
  const stored = wide(ROWS, {
    design: { shares: true, valueFormat: "currency" },
  });
  assert.deepEqual(designSpec(stored), {}, "the library is told neither");
});

// ---------------------------------------------------------------- the drawings

const ticksOf = (drawing) =>
  [
    ...drawing.querySelectorAll('[data-slot="y-axis"] [style*="translateY"]'),
  ].map((node) => node.textContent);
/** Where a value stands in the plot, read off the lines of the grid: from 0 to 100. */
function plotScale(drawing) {
  const lines = [...drawing.querySelectorAll("[data-grid-mode] line")].map(
    (line) => Number(line.getAttribute("y1")),
  );
  const [top, bottom] = [Math.min(...lines), Math.max(...lines)];
  assert.ok(bottom > top);
  return (y) => ((bottom - y) / (bottom - top)) * 100;
}
const pathsOf = (band) =>
  [...band.querySelectorAll('[data-slot="area-band"] path')]
    .map((path) => path.getAttribute("d") ?? "")
    .filter(Boolean);
const readArea = (drawing) => {
  const valueAt = plotScale(drawing);
  return {
    ticks: ticksOf(drawing),
    text: drawing.textContent,
    labels: [...drawing.querySelectorAll('[data-part="share-label"]')].map(
      (node) => node.textContent,
    ),
    bands: [...drawing.querySelectorAll('[data-part="share-band"]')].map(
      (band) => ({
        series: band.getAttribute("data-series"),
        pieces: pathsOf(band).join("").split("M").length - 1,
        start: pathsOf(band).map((path) =>
          valueAt(Number(path.match(/-?[\d.]+/g)[1])),
        )[0],
        lone: [...band.querySelectorAll('[data-part="lone-share"]')].map(
          (line) => [
            Math.round(valueAt(Number(line.getAttribute("y1")))),
            Math.round(valueAt(Number(line.getAttribute("y2")))),
          ],
        ),
      }),
    ),
  };
};

test("stacked areas: bands from edge to edge on an axis to 100 %", async () => {
  const { ticks, bands } = await readDrawing(wide(), 900, readArea, 300);
  assert.deepEqual(ticks, ["0 %", "25 %", "50 %", "75 %", "100 %"]);
  assert.deepEqual(
    bands.map(({ series, pieces, start }) => [
      series,
      pieces,
      Math.round(start),
    ]),
    [
      ["Solar", 1, 25],
      ["Wind", 1, 100],
    ],
  );
});

test("stacked areas: a period without data is a gap, one that stands alone is a line", async () => {
  const { bands } = await readDrawing(
    wide([
      [2019, 10, 10],
      [2020, 30, 10],
      [2021, null, null],
      [2022, 20, 60],
      [2023, 0, 0],
      [2024, 1, 1],
      [2025, 1, 3],
    ]),
    900,
    readArea,
    300,
  );
  for (const { pieces } of bands) assert.equal(pieces, 3);
  assert.deepEqual(
    bands.map(({ lone }) => lone),
    [[[0, 25]], [[25, 100]]],
  );
});

test("stacked areas: shares are written on the bands where the chart asks for it", async () => {
  const chart = wide(ROWS, {
    design: { shares: true, labels: { values: { placement: "last" } } },
  });
  const { labels } = await readDrawing(chart, 900, readArea, 300);
  assert.deepEqual(labels, ["90 %", "10 %"]);
});

test("a reference line stands at its percentage", async () => {
  for (const form of ["stacked-area", "stacked-bars"]) {
    const { text, ticks } = await readDrawing(
      wide(ROWS, {
        form,
        marks: [
          { id: "half", kind: "reference-line", value: 50, label: "Half" },
        ],
      }),
      900,
      readArea,
      300,
    );
    assert.match(text, /Half 50 %/);
    assert.equal(ticks.at(-1), "100 %");
  }
});

test("stacked bars: every stack fills the axis to 100 %", async () => {
  const { ticks, heights } = await readDrawing(
    wide(ROWS, { form: "stacked-bars" }),
    900,
    (drawing) => {
      const tall = [...drawing.querySelectorAll("svg rect")].map((rect) =>
        Number(rect.getAttribute("height")),
      );
      const whole = plotScale(drawing);
      return {
        ticks: ticksOf(drawing),
        // The last six are the bars; a height read as a share of the plot's.
        heights: tall
          .slice(-6)
          .map((height) => Math.round(whole(0) - whole(height))),
      };
    },
    1500,
  );
  assert.deepEqual(ticks, ["0 %", "25 %", "50 %", "75 %", "100 %"]);
  // Solar's three bars, then Wind's.
  assert.deepEqual(heights, [25, 50, 90, 75, 50, 10]);
});
