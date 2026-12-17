/**
 * DG-562: the form `bars` lies and the form `columns` stands, as the chart format says. Lying
 * bars have numbers on their value axis, and a mark on a value is drawn across that axis.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-lying-bars.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { designOptionsFor } from "../../src/chart/chart-design-options.mjs";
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

// ── Lying bars grow with their rows ────────────────────────────────────────

/** `count` depots with one value per series, drawn as `form`. */
const depots = (form, count, series = 1, rest = {}) => {
  const keys = ["web", "shop", "phone"].slice(0, series);
  return chartOf(form, {
    data: {
      columns: [
        { key: "depot", label: "Depot", type: "text" },
        ...keys.map((key) => ({ key, label: key, type: "number" })),
      ],
      rows: Array.from({ length: count }, (_, i) => [
        `Depot ${i + 1}`,
        ...keys.map((_key, at) => 100 + i + 40 * at),
      ]),
    },
    encoding: { x: "depot", y: series === 1 ? keys[0] : keys },
    marks: [],
    ...rest,
  });
};
/** The height of the drawing, its thinnest bar and the names it writes beside the bars. */
const room = (drawing) => ({
  height: Number(drawing.querySelector("svg").getAttribute("height")),
  thinnest: Math.min(...thickness("height")(drawing)),
  names: [...drawing.querySelectorAll("span:not(.sr-only)")].filter((item) =>
    /^Depot \d+$/.test(item.textContent),
  ).length,
});

for (const width of [342, 900])
  test(`lying bars at ${width} px: every row has its name and bars to see`, async () => {
    for (const [count, series] of [
      [12, 1],
      [30, 1],
      [30, 3],
    ]) {
      const drawn = await readDrawing(
        depots("bars", count, series),
        width,
        room,
      );
      const said = `${count} rows of ${series}: ${JSON.stringify(drawn)}`;
      assert.equal(drawn.names, count, said);
      assert.ok(drawn.thinnest >= 5, said);
    }
  });

test("a few lying bars, and standing bars however many, keep the usual height", async () => {
  const usual = (await readDrawing(depots("columns", 3), 900, room)).height;
  for (const chart of [
    depots("bars", 3),
    depots("bars", 10),
    depots("columns", 30),
  ])
    assert.equal((await readDrawing(chart, 900, room)).height, usual);
});

test("lying bars stop growing: a very long list stays a drawing, not a scroll", async () => {
  const drawn = await readDrawing(depots("bars", 400), 900, room);
  assert.equal(drawn.height, 1200);
});

test("grouped lying bars have room for the group names too", async () => {
  const rows = Array.from({ length: 24 }, (_, i) => [
    `Depot ${i + 1}`,
    `Region ${1 + (i % 8)}`,
    100 + i,
  ]);
  const grouped = (design) =>
    depots("bars", 24, 1, {
      data: {
        columns: [
          { key: "depot", label: "Depot", type: "text" },
          { key: "region", label: "Region", type: "text" },
          { key: "web", label: "web", type: "number" },
        ],
        rows,
      },
      ...(design ? { design } : {}),
    });
  const plain = await readDrawing(grouped(), 900, room);
  const drawn = await readDrawing(grouped({ groupBy: "region" }), 900, room);
  assert.equal(drawn.names, 24, JSON.stringify(drawn));
  assert.equal(drawn.height - plain.height, 8 * 22);
});

// ── A waterfall lies, and has its changes in order ─────────────────────────

const STEPS = ["Harbour", "Airport", "Old Town", "Total"];
const changes = (design, more = 0) =>
  chartOf("waterfall", {
    data: {
      columns: [
        { key: "depot", label: "Step", type: "text" },
        { key: "orders", label: "Change", type: "number" },
      ],
      rows: [
        ["Harbour", 100],
        ["Airport", -40],
        ["Old Town", 60],
        ...Array.from({ length: more }, (_, i) => [`Depot ${i + 5}`, 5]),
        ["Total", 120 + 5 * more],
      ],
    },
    marks: [],
    ...(design ? { design } : {}),
  });
/** The names of the steps as they stand, and how high the drawing is. */
const steps = (drawing) => ({
  names: [...drawing.querySelectorAll("span:not(.sr-only)")]
    .filter((item) => STEPS.includes(item.textContent))
    .map((item) => item.textContent),
  lies: drawing.querySelector("span.text-end") !== null,
  height: Number(drawing.querySelector("svg").getAttribute("height")),
});

test("a waterfall stands, or lies with a row for every change", async () => {
  const offered = designOptionsFor(changes()).map(({ id }) => id);
  assert.ok(offered.includes("bar-direction"));
  assert.ok(offered.includes("waterfall-order"));
  const read = (design, more) => readDrawing(changes(design, more), 900, steps);
  const standing = await read(undefined, 40);
  assert.equal(standing.lies, false);
  const lying = { orientation: "horizontal" };
  const few = await read(lying);
  assert.equal(few.lies, true);
  assert.equal(few.height, standing.height, "a few rows keep the usual height");
  const many = await read(lying, 40);
  assert.ok(many.height >= 44 * 22, `${many.height} px for 44 rows`);
});

test("a waterfall puts the increases or the decreases first, its total last", async () => {
  const order = async (sort) =>
    (await readDrawing(changes({ sort }), 900, steps)).names;
  assert.deepEqual(await order("data"), STEPS);
  assert.deepEqual(await order("increasesFirst"), [
    "Harbour",
    "Old Town",
    "Airport",
    "Total",
  ]);
  assert.deepEqual(await order("decreasesFirst"), [
    "Airport",
    "Harbour",
    "Old Town",
    "Total",
  ]);
});

test("a waterfall that goes below zero keeps its bars over the names of the steps", async () => {
  // The lowest end of the bars, and of the drawing they stand in.
  const ends = (drawing) => ({
    bars: Math.max(
      ...[
        ...drawing.querySelectorAll('[data-slot="waterfall-chart-step"]'),
      ].flatMap((bar) =>
        // The last number of every command but `H` is a y.
        [...bar.getAttribute("d").matchAll(/[MVA]([^A-Z]*)/g)].map(
          ([, numbers]) => Number(numbers.trim().split(" ").at(-1)),
        ),
      ),
    ),
    plot: Number(
      drawing.querySelector("svg > g > rect").getAttribute("height"),
    ),
  });
  const { bars, plot } = await readDrawing(
    changes({ sort: "decreasesFirst" }),
    900,
    ends,
  );
  assert.ok(bars > 0 && bars < plot, `bars to ${bars} of ${plot}`);
});
