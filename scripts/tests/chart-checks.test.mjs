/**
 * DG-561 (milestone 1): the chart checks (src/chart/chart-checks.mjs, contract
 * docs/chart-checks.md). One case where each check fires and one where it stays quiet, the shape
 * of every result (severity, one-sentence message, a route the editor can follow), and the colour
 * maths it shares with the colour-vision preview (src/chart/chart-colour-vision.mjs).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadChart } from "../../src/spec/chart-source.mjs";
import {
  CHART_FORM_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { chartSeries } from "../../src/spec/chart-values.mjs";
import { DESIGN_OPTIONS } from "../../src/chart/chart-design-options.mjs";
import {
  CHART_CHECKS,
  CHART_CHECK_LIMITS,
  CHART_CHECK_SEVERITIES,
  checkChart,
  mapRegionFindings,
} from "../../src/chart/chart-checks.mjs";
import { mapRowValues } from "../../src/chart/chart-map-model.mjs";
import { matchMapRegions } from "../../src/geography/match-map-regions.ts";
import {
  SIMULATED_VISIONS,
  VISION_MATRICES,
  colourDistance,
  seenColour,
} from "../../src/chart/chart-colour-vision.mjs";

/** Colours every reader tells apart, colour blind or not (blue, orange, ...). */
const CLEAR = [
  "#1f5fbf",
  "#e8890c",
  "#111111",
  "#bbbbbb",
  "#7a1fa2",
  "#00a3a3",
];

/** A chart built from plain values; JSON is YAML, so `loadChart` reads it as an author's file. */
function build({
  form = "bars",
  columns = [
    { key: "k", label: "Name", type: "text" },
    { key: "v", label: "Value", type: "number" },
  ],
  rows = [
    ["Alpha", 3],
    ["Beta", 5],
  ],
  encoding = { x: "k", y: "v" },
  headline = "Beta leads",
  source = "Source: sample data.",
  ...rest
} = {}) {
  const doc = {
    chart: 1,
    title: "Sample",
    form,
    data: { columns, rows },
    encoding,
    text: {
      headline: typeof headline === "string" ? { text: headline } : headline,
      source: typeof source === "string" ? { text: source } : source,
    },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...rest,
  };
  const { chart, diagnostics } = loadChart(JSON.stringify(doc, null, 1));
  assert.deepEqual(diagnostics, [], "the sample chart loads cleanly");
  return chart;
}

/** A chart with one series per name, over three months. */
function seriesChart(names, extra = {}) {
  return build({
    columns: [
      { key: "month", label: "Month", type: "date" },
      { key: "region", label: "Region", type: "text" },
      { key: "v", label: "Value", type: "number" },
    ],
    rows: names.flatMap((name, i) =>
      ["2026-01", "2026-02", "2026-03"].map((month, m) => [
        month,
        name,
        i + m + 1,
      ]),
    ),
    encoding: { x: "month", y: "v", series: "region" },
    ...extra,
  });
}

const names = (count) =>
  Array.from({ length: count }, (_, i) => `Region ${i + 1}`);
const ids = (chart, options = { palette: CLEAR }) =>
  checkChart(chart, options).results.map((item) => item.id);
const find = (chart, id, options = { palette: CLEAR }) =>
  checkChart(chart, options).results.find((item) => item.id === id);
const categories = (count, prefix = "Shop") =>
  Array.from({ length: count }, (_, i) => [
    `${prefix} ${String.fromCharCode(65 + i)}`,
    i + 1,
  ]);

// The catalogue --------------------------------------------------------------------------------

test("every check has an id, a group, a severity from the list and words for the panel", () => {
  assert.deepEqual(CHART_CHECK_SEVERITIES, ["blocking", "warning", "hint"]);
  const seen = new Set();
  for (const check of CHART_CHECKS) {
    assert.match(check.id, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(!seen.has(check.id), `${check.id} is listed once`);
    seen.add(check.id);
    assert.ok(CHART_CHECK_SEVERITIES.includes(check.severity), check.id);
    assert.ok(check.group && check.label && check.applies, check.id);
    assert.equal(typeof check.palette, "boolean");
  }
  assert.deepEqual(
    Object.fromEntries(CHART_CHECKS.map((check) => [check.id, check.severity])),
    {
      "bars-from-zero": "warning",
      "pie-negative": "blocking",
      "shares-negative": "blocking",
      "middle-negative": "blocking",
      "tree-adds-up": "blocking",
      "links-drawn": "warning",
      "source-missing": "warning",
      "screen-reader-description": "warning",
      "colours-distinct": "warning",
      "colours-colour-blind": "warning",
      "too-many-series": "warning",
      "pie-too-many-slices": "warning",
      "scale-rows": "warning",
      "emphasis-whole-series": "warning",
      "line-unordered-categories": "warning",
      "phone-categories": "warning",
      "table-too-wide": "warning",
      "map-rows-unmatched": "warning",
      "phone-long-labels": "hint",
    },
  );
});

test("the starters pass every check, the map's rows against the world borders Atlas serves", () => {
  // DG-566: the shipped world layer, as the editor loads it for the map starter's check.
  const world = JSON.parse(
    readFileSync(
      new URL(
        "../../public/assets/map-boundaries/v1/world.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  for (const [name, text] of Object.entries({
    ...CHART_STARTERS,
    ...CHART_FORM_STARTERS,
    ...CHART_CARD_STARTERS,
  })) {
    const { chart } = loadChart(text);
    const regions =
      chart.form === "filled-map"
        ? mapRegionFindings(matchMapRegions(world, mapRowValues(chart)))
        : undefined;
    assert.deepEqual(
      checkChart(chart, { palette: CLEAR, regions }),
      { results: [], notRun: [] },
      name,
    );
  }
});

// One positive and one negative case per check --------------------------------------------------

test("bars-from-zero: a waterfall zoomed to its changes is warned about, not blocked; one from zero passes", () => {
  const waterfall = (design) =>
    build({ form: "waterfall", ...(design ? { design } : {}) });
  const found = find(waterfall({ zoomToDifferences: true }), "bars-from-zero");
  // The zoom is an offered choice the library draws honestly: a warning, so it may publish.
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.route, { view: "chart", setting: "waterfall-zoom" });
  assert.ok(!ids(waterfall()).includes("bars-from-zero"));
  assert.ok(
    !ids(waterfall({ zoomToDifferences: false })).includes("bars-from-zero"),
  );
  // Bars never read the zoom option, so writing it does not move their axis.
  assert.ok(
    !ids(build({ design: { zoomToDifferences: true } })).includes(
      "bars-from-zero",
    ),
  );
});

test("bars-from-zero stays complete: no bar option can move the value axis off zero", () => {
  // The library always draws a bar axis from zero; the only way off it today is the waterfall
  // zoom. An option that set the bar axis range would need this check to read it too.
  for (const option of DESIGN_OPTIONS.filter((item) =>
    item.draws.includes("bar"),
  )) {
    const [first, axis, field] = option.path;
    assert.notEqual(first, "zoomToDifferences", option.id);
    if (first === "axes" && axis === "y")
      assert.ok(
        ["title", "gridMode"].includes(field),
        `${option.id} sets ${option.path.join(".")}`,
      );
  }
});

test("pie-negative: a pie with a negative value is blocked; all positive passes", () => {
  const pie = (value) =>
    build({
      form: "pie",
      rows: [
        ["Alpha", 3],
        ["Beta", value],
        ["Gamma", 2],
      ],
    });
  const found = find(pie(-4), "pie-negative");
  assert.equal(found?.severity, "blocking");
  assert.match(found.message, /“Beta”/);
  assert.deepEqual(found.route, { view: "chart", section: "form" });
  assert.ok(!ids(pie(4)).includes("pie-negative"));
});

test("scale-rows: a row without a start and a higher end is named; long names are fine", () => {
  const scale = (rows) =>
    build({
      form: "scale",
      columns: [
        { key: "k", label: "Range", type: "text" },
        { key: "from", label: "From", type: "number" },
        { key: "to", label: "To", type: "number" },
      ],
      rows,
      encoding: { x: "k", y: ["from", "to"] },
    });
  const good = ["Included in the plan you have today", 0, 10];
  const found = find(
    scale([good, ["Extra", 10, null], ["Back", 30, 20]]),
    "scale-rows",
  );
  assert.equal(found?.severity, "warning");
  assert.match(found.message, /^2 rows are not drawn/);
  assert.deepEqual(found.route, { view: "data", column: "to" });
  assert.deepEqual(ids(scale([good, ["Extra", 10, 20]])), []);
});

test("tree-adds-up (DG-565): a parent's own value off what its items make blocks; an empty parent is worked out", () => {
  const tree = (profit) =>
    build({
      form: "driver-tree",
      columns: [
        { key: "item", label: "Item", type: "text" },
        { key: "parent", label: "Parent", type: "text" },
        { key: "op", label: "Operator", type: "text" },
        { key: "y2024", label: "2024", type: "number" },
        { key: "y2025", label: "2025", type: "number" },
      ],
      rows: [
        ["Profit", "", "", ...profit],
        ["Revenue", "Profit", "+", null, null],
        ["Costs", "Profit", "-", 60, 70],
        ["Units", "Revenue", "", 100, 110],
        ["Price", "Revenue", "x", 1.2, 1.25],
      ],
      encoding: { x: "item", y: ["y2024", "y2025"] },
      tree: { parent: "parent", operator: "op" },
      headline: "Profit grew",
    });
  // Revenue is 120 then 137.5, so Profit is 60 then 67.5; 68 is 0.74 % off, past the 0.5 %.
  const found = find(tree([60, 68]), "tree-adds-up");
  assert.equal(found?.severity, "blocking");
  assert.match(found.message, /“Profit” in 2025 is 68, its items make 67\.5/);
  assert.deepEqual(found.route, { view: "data", column: "y2025" });
  assert.deepEqual(found.detail.mismatches, [
    { row: 0, name: "Profit", period: "y2025", own: 68, made: 67.5 },
  ]);
  // Within the tolerance, or left empty for the tree to work out: nothing to fix.
  assert.ok(!ids(tree([60, 67.6])).includes("tree-adds-up"));
  assert.ok(!ids(tree([null, null])).includes("tree-adds-up"));
});

test("source-missing: no source line, or one hidden, is flagged; a shown source passes", () => {
  const found = find(build({ source: "" }), "source-missing");
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.route, { view: "chart", select: { kind: "source" } });
  assert.ok(
    ids(build({ source: { text: "Source: x.", show: false } })).includes(
      "source-missing",
    ),
  );
  assert.ok(!ids(build()).includes("source-missing"));
});

test("source-missing reads key-figure cards too, and they get no other check", () => {
  const [name, text] = Object.entries(CHART_CARD_STARTERS)[0];
  const { chart } = loadChart(text);
  assert.deepEqual(ids(chart), [], name);
  const bare = {
    ...chart,
    text: {
      ...chart.text,
      headline: { text: "", show: true },
      source: { text: "", show: true },
    },
  };
  assert.deepEqual(ids(bare), ["source-missing"]);
});

test("screen-reader-description: a chart with neither a headline nor a description is flagged", () => {
  const found = find(build({ headline: "" }), "screen-reader-description");
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.route, {
    view: "chart",
    section: "screen-readers",
  });
  const described = (description) =>
    ids(
      build({
        text: {
          headline: { text: "" },
          source: { text: "Source: sample data." },
          description: { text: description },
        },
      }),
    );
  assert.deepEqual(described("Beta is two ahead of Alpha."), []);
  assert.deepEqual(described("  "), ["screen-reader-description"]);
  assert.ok(
    ids(build({ headline: { text: "Beta leads", show: false } })).includes(
      "screen-reader-description",
    ),
  );
  assert.ok(!ids(build()).includes("screen-reader-description"));
});

test("colours-distinct: two series in near-equal colours are flagged; clear colours pass", () => {
  const chart = seriesChart(["North", "South"]);
  const found = find(chart, "colours-distinct", {
    palette: ["#3366aa", "#3467ab"],
  });
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.detail.things, ["North", "South"]);
  assert.equal(found.detail.vision, "normal");
  assert.ok(found.detail.distance < CHART_CHECK_LIMITS.colourDistance);
  // A series named by a column leaves the chart with its rows.
  assert.deepEqual(found.route, { view: "data", column: "region" });
  const wide = build({
    columns: [
      { key: "k", label: "Name", type: "text" },
      { key: "old", label: "Old", type: "number" },
      { key: "new", label: "New", type: "number" },
    ],
    rows: [
      ["Alpha", 3, 4],
      ["Beta", 5, 6],
    ],
    encoding: { x: "k", y: ["old", "new"] },
  });
  assert.deepEqual(
    find(wide, "colours-distinct", { palette: ["#3366aa", "#3467ab"] })?.route,
    { view: "chart", select: { kind: "series", id: "new" } },
  );
  assert.ok(!ids(chart).includes("colours-distinct"));
});

test("colours-distinct: a palette shorter than the series repeats a colour", () => {
  const chart = seriesChart(["North", "South", "East"]);
  const found = find(chart, "colours-distinct", { palette: CLEAR.slice(0, 2) });
  assert.deepEqual(found?.detail.things, ["North", "East"]);
  assert.equal(found.detail.distance, 0);
});

test("colours-colour-blind: red and green are flagged for deuteranopia; blue and orange pass", () => {
  const chart = seriesChart(["North", "South"]);
  const palette = ["#d62728", "#2ca02c"];
  assert.ok(
    !ids(chart, { palette }).includes("colours-distinct"),
    "red and green differ to most readers",
  );
  const found = find(chart, "colours-colour-blind", { palette });
  assert.equal(found?.severity, "warning");
  assert.ok(SIMULATED_VISIONS.includes(found.detail.vision));
  assert.match(found.message, /colour blindness/);
  assert.ok(
    !ids(chart, { palette: ["#1f5fbf", "#e8890c"] }).includes(
      "colours-colour-blind",
    ),
  );
});

test("colour checks read slices and colour-by columns, and are listed as not run without a palette", () => {
  const pie = build({
    form: "pie",
    rows: [
      ["Alpha", 3],
      ["Beta", 4],
    ],
  });
  const slices = find(pie, "colours-distinct", {
    palette: ["#3366aa", "#3467ab"],
  });
  assert.deepEqual(slices?.route, { view: "chart", setting: "slices-kept" });
  const byColumn = build({
    columns: [
      { key: "k", label: "Name", type: "text" },
      { key: "g", label: "Group", type: "text" },
      { key: "v", label: "Value", type: "number" },
    ],
    rows: [
      ["Alpha", "Old", 3],
      ["Beta", "New", 4],
    ],
    design: { colorBy: { key: "g", scale: "categorical" } },
  });
  const grouped = find(byColumn, "colours-distinct", {
    palette: ["#3366aa", "#3467ab"],
  });
  assert.deepEqual(grouped?.detail.things, ["Old", "New"]);
  assert.deepEqual(grouped.route, { view: "chart", setting: "colour-by" });

  const chart = seriesChart(["North", "South"]);
  assert.deepEqual(checkChart(chart).notRun, [
    { id: "colours-distinct", reason: "no-palette" },
    { id: "colours-colour-blind", reason: "no-palette" },
  ]);
  assert.deepEqual(
    checkChart(chart, { palette: ["var(--x)"] }).notRun.map(
      (item) => item.reason,
    ),
    ["palette-unread", "palette-unread"],
  );
  // One series has nothing to tell apart: nothing to run.
  assert.deepEqual(checkChart(build()).notRun, []);
});

test("too-many-series: seven series are flagged; six, or seven lines in small charts, pass", () => {
  const line = { form: "line", emphasis: { mode: "off" } };
  const found = find(seriesChart(names(7), line), "too-many-series");
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.detail, {
    series: 7,
    limit: CHART_CHECK_LIMITS.series,
  });
  assert.deepEqual(found.route, { view: "chart", section: "panels" });
  assert.ok(!ids(seriesChart(names(6), line)).includes("too-many-series"));
  const panels = { by: "region", order: "data", sharedScale: true };
  assert.ok(
    !ids(seriesChart(names(7), { ...line, panels })).includes(
      "too-many-series",
    ),
  );
  // DG-563: bars draw their panels too; a stream's split nothing.
  assert.ok(
    !ids(seriesChart(names(7), { panels })).includes("too-many-series"),
  );
  assert.deepEqual(find(seriesChart(names(7), {}), "too-many-series")?.route, {
    view: "chart",
    section: "panels",
  });
  assert.deepEqual(
    find(seriesChart(names(7), { form: "stream", panels }), "too-many-series")
      ?.route,
    { view: "chart", section: "form" },
  );
});

// Combined charts (DG-562): a part draws its own form, one series, or the chart small ----------

const part = (id, extra = {}) => ({
  id,
  kind: "chart",
  width: "half",
  ...extra,
});

test("a part with its own form is checked as it is drawn, and its findings lead to the part", () => {
  const shops = [
    ["North", 1],
    ["East", 2],
    ["South", 3],
  ];
  const chart = build({
    rows: shops,
    parts: [part("chart"), part("trend", { form: "line" })],
  });
  const found = find(chart, "line-unordered-categories");
  assert.deepEqual(found?.route, {
    view: "chart",
    select: { kind: "part", id: "trend" },
  });
  assert.equal(found.detail.part, "trend");
  // The chart's own form is checked only where a part draws it.
  const onlyBars = build({
    form: "line",
    rows: shops,
    parts: [part("chart", { form: "bars" })],
  });
  assert.ok(!ids(onlyBars).includes("line-unordered-categories"));
});

test("a part that draws one series is checked as one series", () => {
  const one = seriesChart(names(8), {
    parts: [part("chart", { series: "Region 1" })],
  });
  assert.ok(!ids(one).includes("too-many-series"));
  assert.deepEqual(checkChart(one).notRun, [], "one colour: nothing to tell");
  const colours = { palette: ["#3366aa", "#3467ab"] };
  assert.ok(!ids(one, colours).includes("colours-distinct"));
});

test("a small part draws every series together, even when the chart is split into panels", () => {
  const chart = seriesChart(names(7), {
    form: "line",
    emphasis: { mode: "off" },
    panels: { by: "region", order: "data", sharedScale: true },
    parts: [part("chart"), part("small", { width: "third" })],
  });
  const found = checkChart(chart).results.filter(
    (item) => item.id === "too-many-series",
  );
  assert.deepEqual(
    found.map((item) => item.route),
    [{ view: "chart", select: { kind: "part", id: "small" } }],
  );
});

test("two parts that meet the same problem with one fix say it once", () => {
  const chart = build({
    rows: categories(13),
    parts: [part("chart"), part("again", { form: "columns" })],
  });
  assert.deepEqual(ids(chart), ["phone-categories"]);
});

test("the colours of the one part coloured by series are fixed in that part", () => {
  // Two such parts share one colour per series: chart-linked.test.mjs.
  const chart = seriesChart(["North", "South"], {
    form: "heat-grid",
    parts: [part("chart"), part("bars", { form: "columns" })],
  });
  const found = find(chart, "colours-distinct", {
    palette: ["#3366aa", "#3467ab"],
  });
  assert.deepEqual(found?.route, {
    view: "chart",
    select: { kind: "part", id: "bars" },
  });
  assert.match(found.message, /let this part draw one series/);
});

test("too-many-series: a line that emphasises one series carries up to twelve", () => {
  const line = (count, emphasis) =>
    seriesChart(names(count), { form: "line", emphasis });
  assert.ok(ids(line(8, { mode: "off" })).includes("too-many-series"));
  assert.ok(
    !ids(line(8, { mode: "rule", rule: "highest-last" })).includes(
      "too-many-series",
    ),
  );
  assert.ok(
    ids(line(13, { mode: "rule", rule: "highest-last" })).includes(
      "too-many-series",
    ),
  );
});

test("pie-too-many-slices: seven slices are flagged; six, or seven grouped as Other, pass", () => {
  const pie = (count, design) =>
    build({
      form: "pie",
      rows: categories(count),
      ...(design ? { design } : {}),
    });
  const found = find(pie(7), "pie-too-many-slices");
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.detail, {
    slices: 7,
    limit: CHART_CHECK_LIMITS.pieSlices,
  });
  assert.deepEqual(found.route, { view: "chart", setting: "slices-kept" });
  assert.ok(!ids(pie(6)).includes("pie-too-many-slices"));
  assert.ok(
    !ids(pie(9, { groupSmall: { max: 5 } })).includes("pie-too-many-slices"),
  );
  const donut = build({ form: "donut", rows: categories(7) });
  // DG-557: a donut is drawn as a pie is, so the same setting keeps its slices few.
  assert.deepEqual(find(donut, "pie-too-many-slices")?.route, {
    view: "chart",
    setting: "slices-kept",
  });
});

test("a pie with slices kept checks the slices the library keeps: the largest, then Other", () => {
  // The chart library keeps the largest values and folds the smallest (a tie folds the earlier
  // slice first), keeps the kept ones in data order and draws Other last, in the next colour.
  const pie = (rows, max) =>
    build({ form: "pie", rows, design: { groupSmall: { max } } });
  // Two near colours first, then clear ones: only the slices drawn in them are reported.
  const near = ["#3366aa", "#3467ab", "#e8890c", "#111111"];
  const pair = (chart) =>
    find(chart, "colours-distinct", { palette: near })?.detail.things;
  const smallFirst = pie(
    [
      ["Alpha", 1],
      ["Beta", 2],
      ["Gamma", 50],
      ["Delta", 40],
    ],
    2,
  );
  assert.deepEqual(pair(smallFirst), ["Gamma", "Delta"]);
  // A tie folds the earlier slice: Beta is kept, Alpha goes into Other.
  const tied = pie(
    [
      ["Alpha", 5],
      ["Beta", 5],
      ["Gamma", 9],
    ],
    2,
  );
  assert.deepEqual(pair(tied), ["Beta", "Gamma"]);
  // Two rows of one name are two slices, as drawn.
  const repeated = pie(
    [
      ["Alpha", 9],
      ["Alpha", 8],
      ["Beta", 1],
    ],
    3,
  );
  assert.deepEqual(pair(repeated), ["Alpha", "Alpha"]);
  // Nothing to fold, or no positive total: the slices stay as written.
  const zero = pie(
    [
      ["Alpha", 0],
      ["Beta", 0],
      ["Gamma", 0],
    ],
    1,
  );
  assert.deepEqual(pair(zero), ["Alpha", "Beta"]);
  assert.ok(
    ids(
      pie(
        [
          ["Alpha", 0],
          ["Beta", 0],
          ["Gamma", 0],
          ["Delta", 0],
          ["Echo", 0],
          ["Foxtrot", 0],
          ["Golf", 0],
        ],
        2,
      ),
    ).includes("pie-too-many-slices"),
    "with no positive total nothing is grouped, so seven slices stay seven",
  );
});

test("emphasis-whole-series: single values on an area are flagged; on lines and bars, or whole series, they pass", () => {
  const point = { mode: "pick", picks: [{ series: "North", x: "2026-02" }] };
  const area = seriesChart(["North", "South"], {
    form: "area",
    emphasis: point,
  });
  const found = find(area, "emphasis-whole-series");
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.route, { view: "chart", section: "form" });
  assert.match(found.message, /^Drawn as area, this chart/);
  // A point rule sets single values apart too, also from a step.
  assert.ok(
    ids(
      seriesChart(["North", "South"], {
        form: "area",
        emphasis: { mode: "rule", rule: "largest" },
      }),
    ).includes("emphasis-whole-series"),
  );
  assert.ok(
    ids(
      seriesChart(["North", "South"], {
        form: "area",
        steps: [
          {
            id: "one",
            title: "One",
            state: { emphasis: { mode: "pick", picks: [{ x: "2026-03" }] } },
          },
        ],
      }),
    ).includes("emphasis-whole-series"),
  );
  // DG-563: a heat grid greys every cell but the one set apart.
  for (const form of ["line", "columns", "stacked-bars", "heat-grid"])
    assert.ok(
      !ids(seriesChart(["North", "South"], { form, emphasis: point })).includes(
        "emphasis-whole-series",
      ),
      form,
    );
  assert.ok(
    !ids(
      seriesChart(["North", "South"], {
        form: "area",
        emphasis: { mode: "pick", picks: [{ series: "North" }] },
      }),
    ).includes("emphasis-whole-series"),
  );
});

test("line-unordered-categories: a line over names is flagged; over months or dates it passes", () => {
  const line = (labels) =>
    build({ form: "line", rows: labels.map((label, i) => [label, i + 1]) });
  const found = find(
    line(["North", "East", "South"]),
    "line-unordered-categories",
  );
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.route, { view: "chart", section: "form" });
  assert.ok(
    !ids(line(["Jan", "Feb", "Mar"])).includes("line-unordered-categories"),
  );
  assert.ok(
    !ids(line(["Q1", "Q2", "Q3"])).includes("line-unordered-categories"),
  );
  assert.ok(
    !ids(line(["Mon", "Tue", "Wed"])).includes("line-unordered-categories"),
  );
  assert.ok(
    !ids(seriesChart(["North"], { form: "line" })).includes(
      "line-unordered-categories",
    ),
  );
  // Bars over names are what names are for.
  assert.ok(
    !ids(
      build({
        rows: categories(3).map(([, v], i) => [
          ["North", "East", "South"][i],
          v,
        ]),
      }),
    ).includes("line-unordered-categories"),
  );
});

test("phone-categories: thirteen bars are flagged; twelve pass", () => {
  const found = find(build({ rows: categories(13) }), "phone-categories");
  assert.equal(found?.severity, "warning");
  assert.deepEqual(found.detail, {
    categories: 13,
    limit: CHART_CHECK_LIMITS.phoneCategories,
  });
  assert.deepEqual(found.route, { view: "data", column: "k" });
  assert.ok(!ids(build({ rows: categories(12) })).includes("phone-categories"));
});

test("phone-long-labels: a label past twenty characters is a hint; short labels pass", () => {
  const long = "Northern coastal distribution";
  const found = find(
    build({
      rows: [
        [long, 3],
        ["Beta", 5],
      ],
    }),
    "phone-long-labels",
  );
  assert.equal(found?.severity, "hint");
  assert.equal(found.detail.label, long);
  assert.deepEqual(found.route, { view: "data", column: "k" });
  assert.ok(!ids(build()).includes("phone-long-labels"));
  const series = find(seriesChart(["North", long]), "phone-long-labels");
  assert.deepEqual(series?.route, { view: "data", column: "region" });
});

// Result shape ----------------------------------------------------------------------------------

test("every result is one sentence with a route the editor can follow, the most severe first", () => {
  const charts = [
    build({
      form: "waterfall",
      design: { zoomToDifferences: true },
      headline: "",
      source: "",
    }),
    build({
      form: "pie",
      rows: [...categories(8), ["Northern coastal distribution", -1]],
    }),
    build({ form: "line", rows: categories(14) }),
    seriesChart(names(8), { form: "area" }),
    seriesChart(names(8), {
      form: "line",
      parts: [
        part("chart"),
        part("bars", { form: "columns" }),
        part("small", { width: "quarter" }),
      ],
    }),
  ];
  const kinds = new Set([
    "headline",
    "subheader",
    "source",
    "mark",
    "panel",
    "part",
    "series",
    "axis",
  ]);
  const settings = new Set(DESIGN_OPTIONS.map((option) => option.id));
  const fired = new Set();
  for (const chart of charts) {
    const { results } = checkChart(chart, { palette: ["#3366aa", "#3467ab"] });
    const ranks = results.map((item) =>
      CHART_CHECK_SEVERITIES.indexOf(item.severity),
    );
    assert.deepEqual(
      ranks,
      [...ranks].sort((a, b) => a - b),
      "most severe first",
    );
    for (const item of results) {
      fired.add(item.id);
      const check = CHART_CHECKS.find((entry) => entry.id === item.id);
      assert.equal(item.severity, check.severity);
      assert.equal(item.group, check.group);
      assert.match(
        item.message,
        /^[^\n]+[.]$/,
        "one sentence ending in a full stop",
      );
      assert.equal(
        item.message.split(/[.!?] /).length,
        1,
        `${item.id}: one sentence`,
      );
      const { route } = item;
      assert.ok(["chart", "data"].includes(route.view), item.id);
      if (route.view === "data") {
        if (route.column)
          assert.ok(
            chart.data.columns.some((c) => c.key === route.column),
            item.id,
          );
        assert.deepEqual(
          Object.keys(route).sort(),
          route.column ? ["column", "view"] : ["view"],
        );
        continue;
      }
      const ways = ["select", "section", "setting"].filter(
        (key) => key in route,
      );
      assert.equal(ways.length, 1, `${item.id}: one way to the fix`);
      if (route.select) {
        assert.ok(kinds.has(route.select.kind), item.id);
        if (route.select.kind === "series")
          assert.ok(
            chartSeries(chart).some((s) => s.key === route.select.id),
            item.id,
          );
        if (route.select.kind === "part")
          assert.ok(
            chart.parts.some((p) => p.id === route.select.id),
            item.id,
          );
      }
      if (route.section)
        assert.ok(
          ["form", "panels", "screen-readers"].includes(route.section),
          item.id,
        );
      if (route.setting) assert.ok(settings.has(route.setting), item.id);
    }
  }
  assert.ok(
    fired.size >= 9,
    `most checks fired in the shape test (${[...fired]})`,
  );
});

// Colour maths ----------------------------------------------------------------------------------

test("the colour-vision preview and the checks use the same matrices", () => {
  const preview = readFileSync(
    new URL("../../src/chart/chart-vision.ts", import.meta.url),
    "utf8",
  );
  assert.match(preview, /const MATRICES = VISION_MATRICES;/);
  assert.deepEqual(
    Object.keys(VISION_MATRICES).sort(),
    [...SIMULATED_VISIONS].sort(),
  );
  for (const matrix of Object.values(VISION_MATRICES)) {
    assert.equal(matrix.length, 9);
    for (let row = 0; row < 3; row += 1) {
      const sum = matrix[row * 3] + matrix[row * 3 + 1] + matrix[row * 3 + 2];
      assert.ok(Math.abs(sum - 1) < 0.01, "white stays white");
    }
  }
});

test("colour distance: same colour 0, black and white far, red and green close for deuteranopia", () => {
  assert.equal(colourDistance("#336699", "#336699"), 0);
  assert.ok(colourDistance("#000000", "#ffffff") > 90);
  const [l] = seenColour("#ffffff");
  assert.ok(Math.abs(l - 1) < 0.001);
  const normal = colourDistance("#d62728", "#2ca02c");
  const deut = colourDistance("#d62728", "#2ca02c", "deuteranopia");
  assert.ok(
    normal > 20 && deut < CHART_CHECK_LIMITS.colourDistance,
    `${normal} ${deut}`,
  );
  assert.equal(seenColour("var(--chart-1)"), null);
  assert.equal(colourDistance("#000", "not a colour"), null);
});
