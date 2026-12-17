/**
 * DG-557: the scale form, one bar cut into named segments. What it draws, where every text stands,
 * and what the chart's checks and settings say about it, without a browser.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import {
  DESIGN_OPTIONS,
  checkDesignValue,
  designOptionsFor,
  scaleDesign,
} from "../../src/chart/chart-design-options.mjs";
import {
  SCALE_BAR_HEIGHT,
  scaleLayout,
  scalePosition,
  scaleRows,
} from "../../src/chart/chart-scale.mjs";
import {
  chartSheetModel,
  sheetDrawMode,
} from "../../src/chart/chart-sheet-model.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_FORM_STARTERS } from "../../src/spec/chart-starters.mjs";

function load(text) {
  const { chart, diagnostics } = loadChart(text);
  assert.deepEqual(diagnostics, []);
  return chart;
}

const scaleText = ({
  rows = ["[Safe, 0, 30, positive]", "[Danger, 30, 60, negative]"],
  marks = [],
  design = "",
  y = "[from, to]",
  language = "",
} = {}) => `chart: 1
title: Answer times
form: scale
${language}data:
  columns:
    - { key: name, label: Range, type: text }
    - { key: from, label: From, type: number, unit: ms }
    - { key: to, label: To, type: number, unit: ms }
    - { key: tone, label: Tone, type: text }
  rows:
${rows.map((row) => `    - ${row}`).join("\n")}
encoding:
  x: name
  y: ${y}
${marks.length ? `marks:\n${marks.map((mark) => `  - ${mark}`).join("\n")}\n` : ""}parts:
  - { id: chart, kind: chart }
${design ? `design:\n${design}\n` : ""}`;

const drawn = (options) => chartSheetModel(load(scaleText(options))).plot.scale;
const starter = () => load(CHART_FORM_STARTERS.scale);

test("the sheet draws a scale, and its sample says all of it in words", () => {
  assert.equal(sheetDrawMode("scale"), "scale");
  const model = chartSheetModel(starter());
  assert.equal(
    model.plot.scale.description,
    "Included in the plan: 0 % to 100 %. Extra use, billed at the end of the month: 100 % to 500 %. At 80 %: First e-mail. Limit at 500 %: No more uploads. The owner is told: 80 % to 100 %. The axis is shortened after 100 %.",
  );
  assert.equal(model.plot.panels[0].description, model.plot.scale.description);
});

test("every row is a segment with its tone; an unknown tone is neutral", () => {
  const { segments } = drawn({
    rows: [
      '[C, 60, 90, "3"]',
      "[A, 0, 30, Positive]",
      '[B, 30, 60, "var(--chart-2)"]',
      '[D, 90, 95, "13"]',
      "[E, 95, 99, green]",
    ],
    design: "  tone: { key: tone }",
  });
  assert.deepEqual(
    segments.map(({ name, tone, fill }) => [name, tone, fill]),
    [
      ["A", "positive", "var(--success)"],
      ["B", "2", "var(--chart-2)"],
      ["C", "3", "var(--chart-3)"],
      ["D", "neutral", "var(--chart-mono-4)"],
      ["E", "neutral", "var(--chart-mono-4)"],
    ],
  );
  assert.equal(segments[0].range, "0 ms – 30 ms");
});

test("with one value column a segment starts where the one before it ends", () => {
  const chart = load(
    scaleText({
      y: "to",
      rows: ["[B, null, 60, x]", "[A, null, 30, x]", "[C, null, 90, x]"],
    }),
  );
  assert.deepEqual(
    scaleRows(chart).segments.map(({ name, from, to }) => [name, from, to]),
    [
      ["A", 0, 30],
      ["B", 30, 60],
      ["C", 60, 90],
    ],
  );
});

test("a row without a start or with an end that is not higher is not drawn, and the check says so", () => {
  const rows = [
    "[Safe, 0, 30, positive]",
    "[Open, null, 60, negative]",
    "[Back, 60, 40, negative]",
  ];
  const chart = load(scaleText({ rows }));
  assert.equal(scaleRows(chart).left, 2);
  const found = checkChart(chart).results.find(({ id }) => id === "scale-rows");
  assert.equal(found.detail.rows, 2);
  assert.match(found.message, /^2 rows are not drawn/);
  assert.ok(
    !checkChart(load(scaleText())).results.some(
      ({ id }) => id === "scale-rows",
    ),
  );
});

test("a long name is no phone problem: it stands under the axis", () => {
  assert.ok(
    !checkChart(starter()).results.some(({ id }) => id.startsWith("phone-")),
  );
  const { scale } = chartSheetModel(starter()).plot;
  assert.deepEqual(scaleLayout(scale, 960).keyed, []);
  assert.deepEqual(scaleLayout(scale, 320).keyed, ["1"]);
});

test("the axis covers every segment, mark and label, and is shortened only inside it", () => {
  assert.deepEqual(drawn().domain, [0, 60]);
  assert.deepEqual(
    drawn({ marks: ["{ id: far, kind: reference-line, value: 200 }"] }).domain,
    [0, 200],
  );
  assert.deepEqual(
    drawn({ rows: ["[Cold, -20, 0, x]", "[Warm, 0, 20, x]"] }).domain,
    [-20, 20],
  );
  assert.equal(
    drawn({ design: "  axes: { y: { shortenAfter: 60 } }" }).shortened,
    null,
  );
  const scale = drawn({ design: "  axes: { y: { shortenAfter: 30 } }" });
  assert.equal(scale.shortened, 30);
  const at = scalePosition(scale, 160);
  // What lies after the break takes 60 % of the room before it.
  assert.deepEqual([at(0), at(30), at(60)], [0, 100, 160]);
});

test("the limit is the highest line, also when two stand at one value", () => {
  const marks = [
    "{ id: low, kind: reference-line, value: 20 }",
    "{ id: first, kind: reference-line, value: 60, label: Alarm }",
    "{ id: last, kind: reference-line, value: 60, label: Stop }",
  ];
  const limits = (design) =>
    drawn({ marks, design })
      .points.filter(({ limit }) => limit)
      .map(({ id }) => id);
  assert.deepEqual(limits("  limit: true"), ["last"]);
  assert.deepEqual(limits(""), []);
});

test("a range marks two values or two segments", () => {
  const { brackets } = drawn({
    marks: [
      "{ id: values, kind: range, from: 10, to: 20, label: Values }",
      "{ id: rows, kind: range, axis: x, from: Safe, to: Danger }",
    ],
  });
  assert.deepEqual(
    brackets.map(({ id, from, to }) => [id, from, to]),
    [
      ["values", 10, 20],
      ["rows", 0, 60],
    ],
  );
});

test("the axis' own labels replace the segment ends", () => {
  const ticks = (design) =>
    drawn({ design }).ticks.map(({ at, text }) => [at, text]);
  assert.deepEqual(ticks(""), [
    [0, "0 ms"],
    [30, "30 ms"],
    [60, "60 ms"],
  ]);
  assert.deepEqual(ticks('  axes: { y: { labels: "60 = too late; 0" } }'), [
    [0, "0 ms"],
    [60, "too late"],
  ]);
});

test("the words and the numbers follow the chart's language", () => {
  const { description } = drawn({
    language: "language: de\n",
    rows: ["[Gut, 0, 1.5, positive]"],
  });
  assert.match(description, /1,5 ms/);
  assert.doesNotMatch(description, / to /);
});

test("a scale without a segment says that there is no data", () => {
  const scale = drawn({ rows: ["[Open, null, null, x]"] });
  assert.equal(typeof scale.empty, "string");
  assert.deepEqual(scale.segments, []);
});

test("no two texts run into each other, at any width", () => {
  const scale = drawn({
    rows: [
      "[First part, 0, 90, positive]",
      '["A part with quite a long name, as people write them", 90, 100, negative]',
    ],
    marks: [
      "{ id: a, kind: reference-line, value: 88, label: The first warning }",
      "{ id: b, kind: reference-line, value: 90, label: The second warning }",
      "{ id: c, kind: reference-line, value: 92, label: The third warning }",
      "{ id: d, kind: reference-line, value: 100, label: Everything stops here }",
      "{ id: e, kind: range, from: 88, to: 92, label: Mails are sent to the owner }",
    ],
    design: "  limit: true",
  });
  for (const width of [280, 360, 600, 960]) {
    const layout = scaleLayout(scale, width);
    const boxes = [...layout.points, ...layout.brackets].map(({ box }) => box);
    for (const [index, box] of boxes.entries()) {
      assert.ok(box.left >= 0 && box.right <= width + 0.5, `inside ${width}`);
      for (const other of boxes.slice(index + 1))
        assert.ok(
          box.right <= other.left ||
            other.right <= box.left ||
            box.far <= other.near ||
            other.far <= box.near,
          `two labels meet at ${width}`,
        );
    }
    assert.equal(layout.bottom - layout.top, SCALE_BAR_HEIGHT);
    assert.ok(boxes.every(({ far }) => far <= layout.top));
    // No name is lost: it is in its segment or in the key.
    for (const { key, lines } of layout.segments)
      assert.ok(lines.length > 0 || layout.keyed.includes(key));
  }
});

test("the settings of a scale are offered for a scale only, and take what they can read", () => {
  const ids = (chart) =>
    designOptionsFor(chart)
      .map(({ id }) => id)
      .filter((id) => id.startsWith("scale-"));
  assert.deepEqual(ids(starter()), [
    "scale-tone",
    "scale-stripes",
    "scale-limit",
    "scale-shorten",
    "scale-labels",
  ]);
  assert.deepEqual(ids({ ...starter(), form: "bars" }), []);
  const option = (id) => DESIGN_OPTIONS.find((item) => item.id === id);
  assert.equal(checkDesignValue(option("scale-shorten"), 1.5), null);
  assert.equal(
    checkDesignValue(option("scale-shorten"), Number.NaN),
    "Type a number.",
  );
  assert.equal(checkDesignValue(option("scale-labels"), "0; 1.5 = half"), null);
  assert.match(checkDesignValue(option("scale-labels"), "half"), /semicolons/);
  assert.deepEqual(scaleDesign(starter()), {
    tone: "tone",
    stripes: null,
    limit: true,
    shorten: 100,
    labels: [
      { value: 0, label: null },
      { value: 100, label: null },
      { value: 500, label: "5 times the plan" },
    ],
  });
});
