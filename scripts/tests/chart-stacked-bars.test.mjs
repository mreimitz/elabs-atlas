/**
 * DG-557: how bars can stand: lying down, on both sides of a middle line, and with their values
 * written in a stack. What an old chart drew this way keeps its look in a chart of its own.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-stacked-bars.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import { designOptionsFor } from "../../src/chart/chart-design-options.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";
import {
  GROWN,
  chartFrom,
  numbersIn,
  readBlock,
  readDrawing,
} from "./helpers/chart-sheet-mount.mjs";

const ANSWERS = [
  ["Tools", 12, 18, 40, 30],
  ["Pay", 30, 35, 25, 10],
  ["Team", 4, 1, 45, 50],
];
const chartOf = (design, { rows = ANSWERS, ...rest } = {}) =>
  chartFrom({
    chart: 1,
    title: "Answers",
    form: "stacked-bars",
    data: {
      columns: [
        { key: "topic", label: "Topic", type: "text" },
        { key: "never", label: "Never", type: "number" },
        { key: "rarely", label: "Rarely", type: "number" },
        { key: "often", label: "Often", type: "number" },
        { key: "always", label: "Always", type: "number" },
      ],
      rows,
    },
    encoding: { x: "topic", y: ["never", "rarely", "often", "always"] },
    text: { headline: { text: "Pay divides" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...(design ? { design } : {}),
    ...rest,
  });
const model = (chart, options) => chartSheetModel(chart, options);
const panelOf = (chart, options) => model(chart, options).plot.panels[0];

/** The bars of a drawing, in the order they are drawn: series after series. */
const bars = (drawing) =>
  [...drawing.querySelectorAll("svg rect[rx]")].map((bar) =>
    Object.fromEntries(
      ["x", "y", "width", "height"].map((name) => [
        name,
        Number.parseFloat(bar.getAttribute(name)),
      ]),
    ),
  );
const written = (drawing) =>
  [...drawing.querySelectorAll("svg text.text-chart-value")].map((node) =>
    node.textContent.trim(),
  );
const axis = (drawing) => drawing.querySelector('[data-slot="bar-value-axis"]');

test("stacked bars offer a direction, a middle line and values; other forms only their own", () => {
  const offered = (chart) => designOptionsFor(chart).map(({ id }) => id);
  const ids = offered(chartOf());
  for (const id of ["value-labels", "stack-middle", "bar-direction"])
    assert.ok(ids.includes(id), id);
  const grouped = offered(chartOf(undefined, { form: "grouped-bars" }));
  assert.ok(grouped.includes("bar-direction"));
  assert.ok(!grouped.includes("stack-middle"));
  const single = offered(
    chartOf(undefined, {
      form: "columns",
      encoding: { x: "topic", y: "never" },
    }),
  );
  assert.ok(!single.includes("bar-direction"), "columns stand, bars lie");
  assert.ok(
    !offered(chartOf({ shares: true })).includes("stack-middle"),
    "shares fill the whole, so they have no middle line",
  );
});

test("the value axis from a middle line holds the larger sum of each side", () => {
  const { range } = panelOf(chartOf({ diverging: true }));
  // Pay: 30 + 35 on the near side; Team: 45 + 50 on the far side.
  assert.ok(range[0] <= -65 && range[0] >= -100, `${range}`);
  assert.ok(range[1] >= 95 && range[1] <= 120, `${range}`);
  assert.equal(panelOf(chartOf()).range[0], 0);
});

test("a step keeps every series on its own side of the line", () => {
  const steps = [
    { id: "good", title: "Good", state: { series: ["often", "always"] } },
  ];
  const chart = chartOf({ diverging: true }, { steps });
  const whole = panelOf(chart);
  const step = panelOf(chart, { step: "good" });
  assert.deepEqual(step.range, whole.range);
  assert.deepEqual(
    step.series.map((item) => item.name),
    ["Often", "Always"],
  );
  assert.deepEqual(
    step.library.series.map((item) => item.label),
    ["Never", "Rarely", "Often", "Always"],
    "the drawing still knows the series left out",
  );
  assert.deepEqual(
    step.library.series.map((item) => item.color),
    whole.library.series.map((item) => item.color),
  );
  for (const row of step.library.data)
    assert.deepEqual([row.Never, row.Rarely], [null, null]);
});

test("negative amounts draw an ordinary stack, and a check says why", () => {
  const rows = [["Tools", -12, 18, 40, 30], ...ANSWERS.slice(1)];
  const chart = chartOf({ diverging: true }, { rows });
  assert.equal(model(chart).form.middle, false);
  const found = checkChart(chart).results.filter(
    ({ id }) => id === "middle-negative",
  );
  assert.equal(found.length, 1);
  assert.match(found[0].message, /Never/);
  assert.equal(found[0].severity, "blocking");
  assert.deepEqual(found[0].route, { view: "chart", setting: "stack-middle" });
  const fine = chartOf({ diverging: true });
  assert.equal(model(fine).form.middle, true);
  assert.ok(
    !checkChart(fine).results.some(({ id }) => id === "middle-negative"),
  );
});

test("one series has no middle line", () => {
  const chart = chartOf(
    { diverging: true },
    { encoding: { x: "topic", y: "never" } },
  );
  assert.equal(model(chart).form.middle, false);
});

for (const lying of [false, true])
  test(`${lying ? "lying" : "standing"} bars grow to both sides of the line`, async () => {
    const chart = chartOf({
      diverging: true,
      ...(lying ? { orientation: "horizontal" } : {}),
    });
    assert.equal(model(chart).form.lying, lying);
    const read = await readDrawing(
      chart,
      900,
      (drawing) => ({
        bars: bars(drawing),
        below: axis(drawing) && numbersIn(axis(drawing)),
        text: drawing.textContent,
      }),
      GROWN,
    );
    assert.equal(read.bars.length, 12);
    const [start, size] = lying ? ["x", "width"] : ["y", "height"];
    const ends = (bar) => [bar[start], bar[start] + bar[size]];
    // The three rows of each series: Never and Rarely on one side, Often and Always on the other.
    const near = read.bars.slice(0, 6).flatMap(ends);
    const far = read.bars.slice(6).flatMap(ends);
    if (lying)
      assert.ok(Math.max(...near) <= Math.min(...far) + 0.5, "near is left");
    else
      assert.ok(Math.min(...near) >= Math.max(...far) - 0.5, "near is below");
    assert.equal(
      Boolean(read.below),
      lying,
      "lying bars have an axis under them",
    );
    if (lying) {
      assert.ok(
        read.below.every((value) => value >= 0),
        `${read.below}`,
      );
      assert.ok(read.below.length >= 3, `${read.below}`);
    }
    assert.doesNotMatch(read.text, /[−-]\d/, "no amount has a minus sign");
  });

test("grouped and stacked bars lie where the chart asks for it", async () => {
  for (const form of ["grouped-bars", "stacked-bars"]) {
    const read = (design) =>
      readDrawing(
        chartOf(design, { form }),
        900,
        (drawing) => ({
          bars: bars(drawing),
          below: axis(drawing) && numbersIn(axis(drawing)),
        }),
        GROWN,
      );
    const lying = await read({ orientation: "horizontal" });
    assert.ok(lying.below.includes(0), `${form} has its values along x`);
    assert.equal(lying.bars.length, 12, form);
    const rows = new Set(lying.bars.map((bar) => Math.round(bar.y)));
    assert.equal(rows.size, form === "stacked-bars" ? 3 : 12, form);
    assert.equal((await read(undefined)).below, null, `${form} stands`);
    assert.equal((await read({ orientation: "vertical" })).below, null);
  }
});

test("a stack writes the values that have room in their part, and no others", async () => {
  const all = { labels: { values: { placement: "all" } } };
  const read = (design) => readDrawing(chartOf(design), 900, written, GROWN);
  assert.deepEqual(await read(undefined), []);
  for (const design of [
    { orientation: "horizontal" },
    { orientation: "horizontal", diverging: true },
  ]) {
    const texts = await read({ ...all, ...design });
    for (const value of ["30", "35", "45", "50"])
      assert.ok(texts.includes(value), `${value} in ${texts}`);
    assert.ok(!texts.includes("1"), "a part too small for its value has none");
    assert.ok(!texts.some((text) => /[−-]/.test(text)), `${texts}`);
  }
  const standing = await read(all);
  assert.ok(standing.includes("50"), `${standing}`);
  assert.ok(!standing.includes("1"), `${standing}`);
});

/**
 * Each row's parts must start where the part before them ends and be as long as their values.
 * `read` holds the bars series after series; amounts below zero stand on the other side of it.
 */
function assertStacked(read, rows, lying, what) {
  const [start, size] = lying ? ["x", "width"] : ["y", "height"];
  assert.equal(read.length, rows.length * 4, what);
  const first = rows[0].slice(1).map((_, at) => read[at * rows.length]);
  const scale =
    first.reduce((sum, bar) => sum + bar[size], 0) /
    rows[0].slice(1).reduce((sum, value) => sum + Math.abs(value), 0);
  // Along the values' direction: to the right, or up.
  const span = (bar) =>
    lying
      ? [bar[start], bar[start] + bar[size]]
      : [-bar[start] - bar[size], -bar[start]];
  const zeros = [];
  rows.forEach(([name, ...values], row) => {
    const ends = { up: null, down: null };
    values.forEach((value, at) => {
      const [low, high] = span(read[at * rows.length + row]);
      const label = `${what}: ${name}, part ${at + 1}`;
      assert.ok(
        Math.abs(high - low - Math.abs(value) * scale) < 1,
        `${label} is ${high - low} long`,
      );
      const [side, near, far] =
        value < 0 ? ["down", high, low] : ["up", low, high];
      if (ends[side] === null) zeros.push(near);
      else
        assert.ok(
          Math.abs(near - ends[side]) < 1,
          `${label} starts at ${near}, the part before ends at ${ends[side]}`,
        );
      ends[side] = far;
    });
  });
  for (const zero of zeros)
    assert.ok(Math.abs(zero - zeros[0]) < 1, `${what}: one zero line`);
}

const BELOW_ZERO = [["Tools", -12, 18, 40, 30], ...ANSWERS.slice(1)];
const VALUES = { labels: { values: { placement: "all" } } };

test("every part of a stack stands on the one before it, as long as its value", async () => {
  for (const lying of [false, true])
    for (const rows of [ANSWERS, BELOW_ZERO])
      for (const labels of [{}, VALUES]) {
        const design = {
          ...labels,
          ...(lying ? { orientation: "horizontal" } : {}),
        };
        const what = `${JSON.stringify(design)} ${rows[0][1]}`;
        const read = await readDrawing(
          chartOf(design, { rows }),
          900,
          bars,
          GROWN,
        );
        assertStacked(read, rows, lying, what);
      }
});

test("a lying stack in a document's own chart block is as long as its values too", async () => {
  const csv = [["Topic", "Never", "Rarely", "Often", "Always"], ...ANSWERS]
    .map((row) => row.join(","))
    .join("\n");
  const read = await readBlock(
    {
      type: "bar",
      head: { direction: { orientation: "horizontal", stacking: "stacked" } },
      csv,
    },
    900,
    bars,
    GROWN,
  );
  assertStacked(read, ANSWERS, true, "the block");
});

test("a value stands in the middle of its own part", async () => {
  for (const orientation of ["vertical", "horizontal"]) {
    const read = await readDrawing(
      chartOf({ ...VALUES, orientation }),
      900,
      (drawing) => ({
        bars: bars(drawing),
        texts: [...drawing.querySelectorAll("svg text.text-chart-value")].map(
          (node) => ({
            text: node.textContent.trim(),
            x: Number(node.getAttribute("x")),
            y: Number(node.getAttribute("y")),
          }),
        ),
      }),
      GROWN,
    );
    // Team's last part: 50, over 4, 1 and 45.
    const part = read.bars[11];
    const label = read.texts.filter(({ text }) => text === "50");
    assert.equal(label.length, 1, orientation);
    assert.ok(
      Math.abs(label[0].x - part.x - part.width / 2) < 1 &&
        Math.abs(label[0].y - part.y - part.height / 2) < 1,
      `${orientation}: ${JSON.stringify([label[0], part])}`,
    );
  }
});
