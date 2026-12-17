/**
 * DG-557: what an older chart wrote, a converted one can write too. A line writes its values and
 * its name at its end, also when it is the only one; two dates close together are not written over
 * each other; a missing value is a gap, a 0 or joined across; its axis holds 0 where the chart asks for it; the grid lines of shares stand at their labels; a ranking has no key beside names.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-line-labels.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  designAxisOptions,
  designOptionsFor,
  designSpec,
} from "../../src/chart/chart-design-options.mjs";
import {
  chartSheetModel,
  spacedDates,
} from "../../src/chart/chart-sheet-model.mjs";
import { GROWN, chartFrom, readSheet } from "./helpers/chart-sheet-mount.mjs";

const chartOf = (form, design, { x = "text", y = "orders", rows } = {}) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form,
    data: {
      columns: [
        { key: "when", label: "When", type: x },
        {
          key: "orders",
          label: "Orders",
          type: "number",
          format: { style: "grouped" },
        },
        { key: "returns", label: "Returns", type: "number" },
      ],
      rows: rows ?? [
        ["Jan", 1210, 330],
        ["Feb", 3170, 210],
        ["Mar", 2430, 470],
      ],
    },
    encoding: { x: "when", y },
    text: { headline: { text: "February leads" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...(design ? { design } : {}),
  });
/** The texts a reader sees on the sheet, each as it was written. */
const texts = (sheet) =>
  [...sheet.querySelectorAll("*")]
    .filter((node) => node.childElementCount === 0)
    .filter((node) => !node.closest(".sr-only"))
    .map((node) => node.textContent.trim());
const read = (chart, width = 900) => readSheet(chart, width, texts, GROWN);
const both = { y: ["orders", "returns"] };

test("a line writes the values the setting names, in their column's number format", async () => {
  const values = (placement) => ({ labels: { values: { placement } } });
  const written = async (design) =>
    (await read(chartOf("line", design))).filter((text) =>
      ["1,210", "3,170", "2,430"].includes(text),
    );
  assert.deepEqual(await written(undefined), []);
  assert.deepEqual(await written(values("last")), ["2,430"]);
  assert.deepEqual((await written(values("all"))).sort(), [
    "1,210",
    "2,430",
    "3,170",
  ]);
});

test("a line chart that starts at 0 draws that grid line and keeps its 0 off the x axis", async () => {
  const drawn = (design, more) =>
    readSheet(
      chartOf("line", design, more),
      900,
      (sheet) => {
        const line = sheet.querySelector('[data-part="chart-zero-line"] line');
        return line
          ? {
              flat: line.getAttribute("y1") === line.getAttribute("y2"),
              dashes: line.getAttribute("stroke-dasharray"),
              below:
                Number(line.closest("svg").getAttribute("height")) -
                Number(line.getAttribute("y1")),
            }
          : null;
      },
      GROWN,
    );
  const zero = { axes: { y: { zero: true } } };
  // Over the drawing stand 12 pixels, and 42 under its base: 10 more than a line chart had.
  assert.deepEqual(await drawn(zero), {
    flat: true,
    dashes: "4,4",
    below: 12 + 42,
  });
  // An axis that starts elsewhere has no base to show, and a chart without grid lines has none.
  const away = [
    ["Jan", 1210, 330],
    ["Feb", 1250, 210],
  ];
  assert.equal(await drawn(undefined, { rows: away }), null);
  for (const gridMode of ["ticks", "off"])
    assert.equal(await drawn({ axes: { y: { zero: true, gridMode } } }), null);
});

test("a missing value of a line is a gap, a 0 or joined across, as the chart asks", async () => {
  const rows = [
    ["Jan", 1210, 33],
    ["Feb", null, 31],
    ["Mar", 1240, 37],
    ["Apr", null, 30],
  ];
  const lows = (design, more = { rows }) =>
    chartSheetModel(chartOf("line", design, more)).plot.panels[0].y.domain[0];
  // A line through 0 needs the 0 on its axis; without a missing value nothing moves.
  assert.ok(lows() > 1000 && lows({ nulls: "connect" }) > 1000);
  assert.equal(lows({ nulls: "zero" }), 0);
  const whole = { rows: rows.filter((row) => row[1] !== null) };
  assert.ok(lows({ nulls: "zero" }, whole) > 1000);
  const drawn = (nulls) =>
    readSheet(
      chartOf("line", nulls && { nulls }, { rows }),
      900,
      (sheet) => {
        const dot = sheet.querySelector('[data-part="chart-end-dots"] circle');
        return {
          lines: [...sheet.querySelectorAll("path.visx-linepath")].map((path) =>
            path.getAttribute("d"),
          ),
          dot: {
            x: Number(dot.getAttribute("cx")),
            y: Number(dot.getAttribute("cy")),
          },
          text: sheet.textContent,
        };
      },
      GROWN,
    );
  const gap = await drawn();
  const zero = await drawn("zero");
  const joined = await drawn("connect");
  const yAt = (path) =>
    path.match(/[\d.]+,[\d.]+/g).map((point) => Number(point.split(",")[1]));
  assert.doesNotMatch(gap.lines[0], /L/, "a point alone is joined to nothing");
  assert.equal(yAt(joined.lines[0]).length, 2);
  // 0 is at the foot of the plot, under every value, and not at its top.
  const [jan, feb, mar, apr] = yAt(zero.lines[0]);
  assert.ok(feb > 250 && feb === apr && jan < 100 && mar < 100, zero.lines[0]);
  // The dot stands where the line ends: at April's 0, else at March.
  assert.ok(zero.dot.x > gap.dot.x && joined.dot.x === gap.dot.x);
  assert.equal(zero.dot.y, feb);
  // What is read out stays the data: the last value is March's.
  assert.ok(zero.text.includes("to 1,240 (Mar)"), zero.text);
});

test("a missing value of an area that counts as 0 is drawn at 0, not at the top", async () => {
  const rows = [
    ["Jan", 1210, 33],
    ["Feb", null, 31],
    ["Mar", 1240, 37],
  ];
  const line = await readSheet(
    chartOf("area", { nulls: "zero" }, { rows }),
    900,
    (sheet) => sheet.querySelector("path.visx-linepath").getAttribute("d"),
    GROWN,
  );
  // The end of every curve is the drawn value: January, February, March.
  const ends = line
    .match(/[\d.]+,[\d.]+(?=C|$)/g)
    .map((point) => Number(point.split(",")[1]));
  assert.equal(ends.length, 3, line);
  assert.ok(ends[1] > 200 && ends[0] < 100 && ends[2] < 100, line);
});

test("the Legend setting shows or hides the name at a line's end", async () => {
  const names = async (...args) =>
    (await read(chartOf("line", ...args))).filter((text) =>
      ["Orders", "Returns"].includes(text),
    );
  assert.deepEqual(await names(undefined), [], "one line has none by itself");
  assert.deepEqual(await names({ legend: true }), ["Orders"]);
  assert.deepEqual((await names(undefined, both)).sort(), [
    "Orders",
    "Returns",
  ]);
  assert.deepEqual(await names({ legend: false }, both), []);
  const offered = (chart) => designOptionsFor(chart).map(({ id }) => id);
  const chart = chartOf("line");
  assert.ok(offered(chart).includes("legend"));
  const split = { ...chart, panels: { by: "when" } };
  assert.ok(!offered(split).includes("legend"), "panels always name lines");
});

test("a line's value axis holds 0 where the chart asks for it", async () => {
  const zero = { axes: { y: { zero: true } } };
  const rows = [
    ["Jan", 1210, 33],
    ["Feb", 1270, 31],
    ["Mar", 1240, 37],
  ];
  const lows = (chart, options) =>
    chartSheetModel(chart, options).plot.panels.map(({ y }) => y.domain[0]);
  assert.ok(lows(chartOf("line", undefined, { rows }))[0] > 1000);
  assert.deepEqual(lows(chartOf("line", zero, { rows })), [0]);
  const off = { axes: { y: { zero: false } } };
  assert.ok(lows(chartOf("line", off, { rows }))[0] > 1000);
  // Values below 0 have their axis up to 0.
  const below = chartOf("line", zero, {
    rows: [
      ["Jan", -24, 1],
      ["Feb", -21, 1],
    ],
  });
  assert.equal(chartSheetModel(below).plot.panels[0].y.domain.at(-1), 0);
  // Written on the sheet, and not handed on as an option of the drawing library.
  const written = async (design) =>
    (await read(chartOf("line", design, { rows }))).includes("0");
  assert.deepEqual(
    [await written(undefined), await written(zero)],
    [false, true],
  );
  const chart = chartOf("line", zero, { rows });
  assert.equal(designSpec(chart).axes, undefined);
  // The setting belongs to the value axis of lines, also in panels, and to no other form.
  const offered = (item) =>
    designAxisOptions(item, "value").map(({ id }) => id);
  assert.ok(offered(chart).includes("line-zero"));
  assert.ok(
    offered({ ...chart, panels: { by: "when" } }).includes("line-zero"),
  );
  for (const form of ["columns", "area", "scatter"])
    assert.ok(!offered({ ...chart, form }).includes("line-zero"), form);
});

test("the panels of a split line chart hold 0 too, on one scale or each on its own", () => {
  const split = (sharedScale, design) =>
    chartFrom({
      chart: 1,
      title: "Orders",
      form: "line",
      data: {
        columns: [
          { key: "when", label: "When", type: "text" },
          { key: "orders", label: "Orders", type: "number" },
          { key: "place", label: "Place", type: "text" },
        ],
        rows: [
          ["Jan", 1910, "North"],
          ["Feb", 1940, "North"],
          ["Jan", 2100, "South"],
          ["Feb", 2400, "South"],
        ],
      },
      encoding: { x: "when", y: "orders" },
      panels: { by: "place", sharedScale },
      text: { headline: { text: "South leads" } },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
      ...(design ? { design } : {}),
    });
  const lows = (...args) =>
    chartSheetModel(split(...args)).plot.panels.map(({ y }) => y.domain[0]);
  const zero = { axes: { y: { zero: true } } };
  assert.ok(lows(false).every((low) => low > 100));
  assert.deepEqual(lows(false, zero), [0, 0]);
  assert.ok(lows(true)[0] > 0);
  assert.deepEqual(lows(true, zero), [0, 0]);
});

test("dates are written by their distance where counted ones would touch", () => {
  const at = (date) => (Date.parse(date) - Date.parse("2026-01-01")) / 86400000;
  const days = ["2026-01-01", "2026-01-08", "2026-02-20", "2026-04-01"];
  assert.equal(
    spacedDates(days, (date) => at(date) * 20, 4),
    null,
    "all have room",
  );
  assert.deepEqual(
    spacedDates(days, (date) => at(date) * 5, 4),
    ["2026-01-01", "2026-02-20", "2026-04-01"],
  );
  assert.deepEqual(
    spacedDates(days, (date) => at(date) * 0.1, 4),
    ["2026-01-01"],
    "no room for a second one",
  );
  assert.equal(spacedDates(["2026-01-01"], at, 4), null);
});

test("two close dates are not both written on a line chart", async () => {
  const rows = [
    ["2026-01-05", 1, 1],
    ["2026-01-12", 2, 1],
    ["2026-02-20", 3, 1],
    ["2026-04-01", 4, 1],
  ];
  const chart = chartOf("line", undefined, { x: "date", rows });
  const written = await read(chart, 520);
  assert.ok(written.includes("Jan 5"), written.join("|"));
  assert.ok(!written.includes("Jan 12"), written.join("|"));
  assert.ok(written.includes("Apr 1"), written.join("|"));
});

for (const form of ["stacked-bars", "stacked-area"])
  test(`the grid lines of ${form} as shares stand at their labels`, async () => {
    const drawn = await readSheet(
      chartOf(form, { shares: true }, both),
      900,
      (sheet) => ({
        labels: texts(sheet).filter((text) => /^\d+ %$/.test(text)),
        lines: sheet.querySelectorAll("svg .visx-rows line").length,
      }),
      GROWN,
    );
    assert.deepEqual(drawn.labels, ["0 %", "25 %", "50 %", "75 %", "100 %"]);
    assert.equal(drawn.lines, 5);
  });

test("a ranking has the names at its lines and no key", async () => {
  const chart = chartFrom({
    chart: 1,
    title: "Ranks",
    form: "rank-over-time",
    data: {
      columns: [
        { key: "year", label: "Year", type: "text" },
        { key: "team", label: "Team", type: "text" },
        { key: "points", label: "Points", type: "number" },
      ],
      rows: [
        ["2025", "Ada", 5],
        ["2025", "Bo", 7],
        ["2026", "Ada", 9],
        ["2026", "Bo", 4],
      ],
    },
    encoding: { x: "year", y: "points", series: "team" },
    text: { headline: { text: "Ada takes the lead" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
  });
  const all = await readSheet(chart, 900, texts, GROWN);
  assert.ok(all.includes("Ada") && all.includes("Bo"), all.join("|"));
  assert.ok(!all.includes("Points"), all.join("|"));
});
