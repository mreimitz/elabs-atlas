/**
 * A stacked area stands on the value axis beside it, on a chart's own sheet and in a chart block
 * written in a document: the height of a stack is compared with the axis labels, with the chart
 * library drawing for real. It needs both halves of the fix: the range Atlas gives the axis
 * (`stackDomain`) and the patch of the chart library that draws the stack on that axis
 * (docs/brand-ui-updates.md).
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-stacked-area.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { designOptionsFor } from "../../src/chart/chart-design-options.mjs";
import { stackDomain } from "../../src/chart/chart-value-scale.mjs";
import {
  chartFrom,
  readBlock,
  readDrawing,
} from "./helpers/chart-sheet-mount.mjs";

const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04"];
/** January holds 10, 90 and 30, together 130; April 40, 60 and 60, together 160. */
const GROWING = MONTHS.map((month, at) => [
  month,
  10 + at * 10,
  90 - at * 10,
  30 + at * 10,
]);
/** January ends at 100 - 40 + 20 = 80 over a lowest edge of 60; April at 50 - 80 + 10 = -20. */
const FALLING = [
  ["2026-01", 100, -40, 20],
  ["2026-02", 80, -50, 20],
  ["2026-03", 60, -60, 10],
  ["2026-04", 50, -80, 10],
];

const sheetOf = (rows, more = {}) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form: "stacked-area",
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "north", label: "North", type: "number" },
        { key: "south", label: "South", type: "number" },
        { key: "west", label: "West", type: "number" },
      ],
      rows,
    },
    encoding: { x: "month", y: ["north", "south", "west"] },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...more,
  });

/** Where a value stands on the axis (read off its labels), and where each area's edge runs. */
function measure(drawing) {
  const ticks = [
    ...drawing.querySelectorAll('[data-slot="y-axis"] [style*="translateY"]'),
  ].map((node) => [
    Number(node.textContent.replace(/[−–]/, "-")),
    Number(/translateY\(([\d.]+)px\)/.exec(node.getAttribute("style"))[1]),
  ]);
  assert.ok(ticks.length > 1, "the axis has labels");
  const [[low, bottom], [high, top]] = [ticks[0], ticks.at(-1)];
  assert.ok(high > low && bottom > top, "the labels go up");
  // The labels stand in the chart's box, the areas in its plot: the lines of the grid join them.
  const lines = [...drawing.querySelectorAll("[data-grid-mode] line")].map(
    (line) => Number(line.getAttribute("y1")),
  );
  const margin = bottom - Math.max(...lines);
  const edges = [...drawing.querySelectorAll('path[fill="transparent"]')].map(
    (path) => {
      const numbers = path.getAttribute("d").match(/-?[\d.]+/g);
      return [Number(numbers[1]), Number(numbers.at(-1))];
    },
  );
  const valueAt = (y) =>
    low + ((bottom - margin - y) / (bottom - top)) * (high - low);
  return {
    highest: high,
    /** The value on the axis at the start and the end of each area's upper edge. */
    edges: edges.map((edge) => edge.map(valueAt)),
  };
}
const near = (found, wanted) =>
  assert.ok(
    found.length === wanted.length &&
      found.every((edge, at) =>
        edge.every((value, end) => Math.abs(value - wanted[at][end]) < 1),
      ),
    `${JSON.stringify(found)} on the axis, not ${JSON.stringify(wanted)}`,
  );

/** The upper edge of each series, in January and in April: what is under it, added up. */
const GROWING_EDGES = [
  [10, 40],
  [100, 100],
  [130, 160],
];
const FALLING_EDGES = [
  [100, 50],
  [60, -30],
  [80, -20],
];

const csv = (rows) =>
  ["Month,North,South,West", ...rows.map((row) => row.join(","))].join("\n");
const SURFACES = {
  "a chart's sheet": (rows, line) =>
    readDrawing(
      sheetOf(
        rows,
        line
          ? {
              marks: [
                {
                  id: "target",
                  kind: "reference-line",
                  value: line,
                  label: "Target",
                },
              ],
            }
          : {},
      ),
      900,
      measure,
      300,
    ),
  "a chart block in a document": (rows, line) =>
    readBlock(
      {
        type: "area",
        head: {
          direction: { stacking: "stacked" },
          ...(line ? { reference: [{ value: line, label: "Target" }] } : {}),
        },
        csv: csv(rows),
      },
      900,
      measure,
      300,
    ),
};

for (const [name, draw] of Object.entries(SURFACES)) {
  test(`${name}: the top of a stack stands at its sum on the axis`, async () => {
    near((await draw(GROWING)).edges, GROWING_EDGES);
  });

  test(`${name}: a target line above the stack keeps the stack on the axis`, async () => {
    const { edges, highest } = await draw(GROWING, 300);
    assert.ok(highest >= 300, `the axis reaches the target: ${highest}`);
    near(edges, GROWING_EDGES);
  });

  test(`${name}: values below zero are taken off the stack`, async () => {
    near((await draw(FALLING)).edges, FALLING_EDGES);
  });
}

/** DG-556: the highest label of the value axis beside standing bars. */
const stackHeights = (drawing) => ({
  highest: Math.max(
    ...[
      ...drawing.querySelectorAll('[data-slot="y-axis"] [style*="translateY"]'),
    ].map((node) => Number(node.textContent)),
  ),
});
test("stacked bars: the axis reaches the top of the highest stack, on a sheet and in a document", async () => {
  const sheet = await readDrawing(
    { ...sheetOf(GROWING), form: "stacked-bars" },
    900,
    stackHeights,
    300,
  );
  // April is 160 high; an axis made for the single values ends below 100.
  assert.ok(sheet.highest >= 150, `the sheet's axis ends at ${sheet.highest}`);
  const block = (direction) =>
    readBlock(
      { type: "bar", head: { direction }, csv: csv(GROWING) },
      900,
      stackHeights,
      300,
    );
  const { highest } = await block({ stacking: "stacked" });
  assert.ok(highest >= 150, `the block's axis ends at ${highest}`);
  const grouped = await block({});
  assert.ok(grouped.highest < 120, "bars side by side keep the library's axis");
});

test("a document's chart block drawn for print stands on its axis too", async () => {
  const { edges } = await readBlock(
    {
      type: "area",
      head: { direction: { stacking: "stacked" } },
      csv: csv(GROWING),
      paper: true,
    },
    900,
    measure,
    300,
  );
  near(edges, GROWING_EDGES);
});

test("a stack is linear: a stored scale is not read and none is offered", async () => {
  for (const scale of ["log", "sqrt"]) {
    const chart = sheetOf(GROWING, { design: { axes: { y: { scale } } } });
    near((await readDrawing(chart, 900, measure, 300)).edges, GROWING_EDGES);
    const offered = designOptionsFor(chart).map((option) => option.id);
    assert.ok(!offered.includes("value-scale"), "not offered on a stack");
  }
  const plain = { ...sheetOf(GROWING), form: "area" };
  assert.ok(
    designOptionsFor(plain).some((option) => option.id === "value-scale"),
    "still offered on an area",
  );
});

test("the range holds every partial sum, zero and the marks", () => {
  assert.deepEqual(
    stackDomain([
      [10, 90, 30],
      [40, 60, 60],
    ]),
    [0, 200],
  );
  assert.deepEqual(stackDomain([[10, 90, 30]], [300]), [0, 300]);
  const [low, high] = stackDomain([[50, -80, 10]]);
  assert.ok(low <= -80 && high >= 60);
  assert.deepEqual(
    stackDomain([[null, "n/a", Number.NaN]], [undefined]),
    [0, 1],
  );
});
