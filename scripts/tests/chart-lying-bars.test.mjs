/**
 * DG-562: the form `bars` lies and the form `columns` stands, as the chart format says. Lying
 * bars have numbers on their value axis, and a mark on a value is drawn across that axis.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-lying-bars.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chartFrom,
  numbersIn,
  readDrawing,
} from "./helpers/chart-sheet-mount.mjs";

const chartOf = (form, rest = {}) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form,
    data: {
      columns: [
        { key: "depot", label: "Depot", type: "text" },
        { key: "orders", label: "Orders", type: "number" },
      ],
      rows: [
        ["Harbour", 100],
        ["Airport", 240],
        ["Old Town", 310],
      ],
    },
    encoding: { x: "depot", y: "orders" },
    text: { headline: { text: "Old Town leads" } },
    marks: [
      { id: "goal", kind: "reference-line", value: 200, label: "Goal" },
      { id: "usual", kind: "range", axis: "y", from: 90, to: 150 },
    ],
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...rest,
  });

const VALUE_AXIS = '[data-slot="bar-value-axis"]';
/** What tells the direction: the value axis under the bars, and how the marks run. */
const direction = (drawing) => {
  const axis = drawing.querySelector(VALUE_AXIS);
  const line = drawing.querySelector(
    '[data-slot="chart-annotations-line"] line',
  );
  const range = drawing.querySelector(
    '[data-slot="chart-annotations-range"] rect',
  );
  const size = (name) => Number(range?.getAttribute(name));
  return {
    below: axis ? numbersIn(axis) : null,
    upright: line ? line.getAttribute("x1") === line.getAttribute("x2") : null,
    tall: range ? size("height") > size("width") : null,
    text: drawing.textContent,
  };
};

/** How thick each bar is drawn, in pixels: `side` is the bar's short side. */
const thickness = (side) => (drawing) =>
  [...drawing.querySelectorAll("svg rect[rx]")].map((bar) =>
    Number.parseFloat(bar.getAttribute(side)),
  );

for (const width of [342, 900])
  test(`bars lie at ${width} px: values along the bottom, marks upright`, async () => {
    const drawn = await readDrawing(chartOf("bars"), width, direction);
    assert.ok(drawn.below, "the value axis is under the bars");
    assert.ok(drawn.below.length >= 3, `${drawn.below}`);
    assert.ok(drawn.below.includes(0) && Math.max(...drawn.below) >= 300);
    assert.equal(drawn.upright, true, "the reference line stands");
    assert.equal(drawn.tall, true, "the value range stands");
    for (const name of ["Harbour", "Airport", "Old Town"])
      assert.ok(drawn.text.includes(name), `${name} is written`);
  });

test("columns stand: no value axis under them, marks across", async () => {
  const drawn = await readDrawing(chartOf("columns"), 900, direction);
  assert.equal(drawn.below, null);
  assert.equal(drawn.upright, false);
  assert.equal(drawn.tall, false);
});

test("a chart part drawn as bars lies in a chart of another form", async () => {
  const drawn = await readDrawing(
    chartOf("columns", {
      parts: [{ id: "chart", kind: "chart", width: "full", form: "bars" }],
    }),
    900,
    direction,
  );
  assert.ok(drawn.below, "the value axis is under the bars");
});

/** The bars lie in the height of the chart and the columns stand in its width. */
for (const [form, side] of [
  ["bars", "height"],
  ["columns", "width"],
  ["grouped-bars", "width"],
])
  test(`${form}: thirty x values of three series are all drawn on a phone`, async () => {
    const depots = Array.from({ length: 30 }, (_, i) => `Depot ${i + 1}`);
    const sizes = await readDrawing(
      chartOf(form, {
        data: {
          columns: [
            { key: "depot", label: "Depot", type: "text" },
            { key: "web", label: "Web", type: "number" },
            { key: "shop", label: "Shop", type: "number" },
            { key: "phone", label: "Phone", type: "number" },
          ],
          rows: depots.map((name, i) => [name, 100 + i, 200 - i, 50]),
        },
        encoding: { x: "depot", y: ["web", "shop", "phone"] },
        marks: [],
      }),
      342,
      thickness(side),
    );
    assert.equal(sizes.length, 90);
    assert.ok(Math.min(...sizes) >= 1, `${Math.min(...sizes)} px`);
  });
