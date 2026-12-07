/**
 * DG-562 (milestone 4): the linked parts of a combined chart. One colour per series in every part
 * and one colour key (src/chart/chart-linked.mjs, chart-sheet-model.mjs), the key figures of one
 * series (latest, change, peak, total), the figures at the x value a reader points at, a reader's
 * highlight, and the colour checks that follow the shared colours.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { chartFigure, figureSeriesKey } from "../../src/spec/chart-values.mjs";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import {
  LINKED_SERIES_MAX,
  linkedSeries,
} from "../../src/chart/chart-linked.mjs";
import {
  chartSheetModel,
  sheetFiguresAt,
  sheetXIndex,
} from "../../src/chart/chart-sheet-model.mjs";

const COLUMNS = [
  { key: "month", label: "Month", type: "date" },
  { key: "web", label: "Web", type: "number", unit: "k" },
  { key: "shop", label: "Shop", type: "number", unit: "k" },
  { key: "phone", label: "Phone", type: "number" },
];
const ROWS = [
  ["2026-01", 10, 30, 5],
  ["2026-02", 14, 28, null],
  ["2026-03", 22, 25, 7],
  ["2026-04", 20, 24, 6],
];
const WHOLE = { id: "whole", kind: "chart", width: "half" };
const SHOP = {
  id: "shop-bars",
  kind: "chart",
  width: "half",
  form: "columns",
  series: "shop",
};
const figure = (series, value = "latest") => ({
  id: `${value}-${series}`,
  kind: "figure",
  value,
  series,
});

const load = (parts, rest = {}) =>
  loadChart(
    JSON.stringify({
      chart: 1,
      title: "Sales",
      form: "line",
      data: { columns: COLUMNS, rows: ROWS },
      encoding: { x: "month", y: ["web", "shop", "phone"] },
      text: {
        headline: { text: "{highest.name} leads" },
        source: { text: "Source: sample data." },
      },
      parts,
      ...rest,
    }),
  );
function build(parts, rest) {
  const { chart, diagnostics } = load(parts, rest);
  assert.deepEqual(diagnostics, []);
  return chart;
}
const codes = (parts) => load(parts).diagnostics.map((item) => item.code);

test("a figure names its series only with a value that is about one", () => {
  assert.deepEqual(codes([figure("shop", "peak"), WHOLE]), []);
  assert.deepEqual(codes([figure("nowhere"), WHOLE]), ["unknown-reference"]);
  assert.deepEqual(codes([figure("shop", "lowest-last"), WHOLE]), [
    "unknown-prop",
  ]);
});

test("latest, change, peak and total of one series; without a series, of the first", () => {
  const chart = build([WHOLE]);
  const read = (name, series) => chartFigure(chart, name, { series });
  assert.deepEqual(read("latest", "shop"), {
    value: "24 k",
    label: "Shop, Apr 2026",
  });
  assert.deepEqual(read("change", "shop"), {
    value: "−6 k",
    label: "Shop, change Jan–Apr 2026",
  });
  assert.deepEqual(read("peak", "web"), {
    value: "22 k",
    label: "Web, peak (Mar 2026)",
  });
  assert.deepEqual(read("total", "phone"), {
    value: "18",
    label: "Phone, total Jan–Apr 2026",
  });
  assert.deepEqual(read("latest"), read("latest", "web"));
  assert.equal(figureSeriesKey(chart, "latest"), "web");
  assert.equal(figureSeriesKey(chart, "latest", { series: "shop" }), "shop");
});

test("a span of time names its year once, two years each", () => {
  const change = (from, to) =>
    chartFigure(
      build([WHOLE], {
        data: {
          columns: COLUMNS,
          rows: [
            [from, 1, 1, 1],
            [to, 2, 2, 2],
          ],
        },
      }),
      "change",
    ).label;
  assert.equal(change("2025-11", "2026-02"), "Web, change Nov 2025–Feb 2026");
  assert.equal(
    change("2026-01-03", "2026-02-12"),
    "Web, change 3 Jan–12 Feb 2026",
  );
});

test("a figure at the x value a reader points at: as if the data ended there", () => {
  const chart = build([WHOLE]);
  const at = (name, series, x) => chartFigure(chart, name, { series, at: x });
  assert.equal(at("latest", "web", "2026-02").value, "14 k");
  assert.equal(at("change", "web", "2026-02").value, "+4 k");
  assert.equal(at("peak", "web", "2026-02").value, "14 k");
  assert.equal(at("total", "web", "2026-02").value, "24 k");
  // A gap has no value, and no change leads to it.
  assert.equal(at("latest", "phone", "2026-02").value, null);
  assert.equal(at("change", "phone", "2026-02").value, null);
  // The lowest there may be another series than the lowest at the end.
  assert.equal(at("highest-last", undefined, "2026-01").value, "30 k");
  assert.equal(
    figureSeriesKey(chart, "lowest-last", { at: "2026-02" }),
    "web",
    "Phone has no value in February",
  );
});

test("colours are linked when a reader matches a series across parts", () => {
  const colours = (parts, rest) =>
    linkedSeries(build(parts, rest))?.map((item) => [item.key, item.color]) ??
    null;
  const shared = [
    ["web", "var(--chart-1)"],
    ["shop", "var(--chart-2)"],
    ["phone", "var(--chart-3)"],
  ];
  assert.deepEqual(colours([WHOLE, SHOP]), shared, "two charts");
  assert.deepEqual(
    colours([figure("shop"), WHOLE]),
    shared,
    "figure and chart",
  );
  assert.equal(colours([WHOLE]), null, "one chart keeps its look");
  assert.equal(
    colours([{ id: "f", kind: "figure", value: "average-last" }, WHOLE]),
    null,
    "a figure about no single series",
  );
  assert.equal(
    colours(
      [WHOLE, SHOP].map(({ series: _series, ...part }) => part),
      {
        encoding: { x: "month", y: "web" },
      },
    ),
    null,
    "one series",
  );
});

test("a chart coloured by a column does not count as coloured by series", () => {
  const byColumn = {
    form: "columns",
    design: { colorBy: { key: "phone" } },
  };
  const { form: _form, ...sameForm } = SHOP;
  assert.equal(linkedSeries(build([WHOLE, sameForm], byColumn)), null);
  assert.equal(
    linkedSeries(
      build([WHOLE, { ...SHOP, form: "line" }, figure("web")], byColumn),
    )?.length,
    3,
    "a part with a form of its own draws without that option",
  );
});

test("past the theme's twelve colours nothing is linked", () => {
  const wide = (count) => {
    const keys = Array.from({ length: count }, (_, index) => `s${index + 1}`);
    return linkedSeries(
      build([WHOLE, { id: "second", kind: "chart", width: "half" }], {
        data: {
          columns: [
            COLUMNS[0],
            ...keys.map((key) => ({ key, label: key, type: "number" })),
          ],
          rows: [
            ["2026-01", ...keys.map(() => 1)],
            ["2026-02", ...keys.map(() => 2)],
          ],
        },
        encoding: { x: "month", y: keys },
      }),
    );
  };
  assert.equal(wide(LINKED_SERIES_MAX).length, LINKED_SERIES_MAX);
  assert.equal(wide(LINKED_SERIES_MAX + 1), null);
});

test("every part draws a series in its one colour, a part of one series too", () => {
  const model = chartSheetModel(build([figure("shop"), WHOLE, SHOP]));
  const drawn = (plot) =>
    plot.panels[0].series.map((item) => [item.key, item.color, item.tone]);
  const part = (id) => model.parts.find((item) => item.id === id);
  assert.deepEqual(drawn(model.plot), [
    ["web", "var(--chart-1)", "plain"],
    ["shop", "var(--chart-2)", "plain"],
    ["phone", "var(--chart-3)", "plain"],
  ]);
  const bars = part("shop-bars").view.plot;
  assert.deepEqual(drawn(bars), [["shop", "var(--chart-2)", "plain"]]);
  assert.equal(bars.title, "Shop");
  assert.equal(part("latest-shop").color, "var(--chart-2)");
  // An unlinked chart names no colours.
  const alone = chartSheetModel(build([WHOLE]));
  assert.equal(alone.linked, null);
  assert.equal(alone.sharesHover, false);
  assert.equal(alone.plot.panels[0].series[0].color, null);
  // A text has nothing to show for the x value a reader points at.
  const words = { id: "words", kind: "text", text: "Web overtakes." };
  assert.equal(chartSheetModel(build([WHOLE, words])).sharesHover, false);
});

test("one colour key: a line, unless the figures name every series", () => {
  const some = chartSheetModel(build([figure("web"), WHOLE]));
  assert.equal(some.linked.keyLine, true);
  const all = chartSheetModel(
    build([figure("web"), figure("shop"), figure("phone"), WHOLE]),
  );
  assert.equal(all.linked.keyLine, false);
  assert.equal(all.sharesHover, true);
});

test("a reader's highlight greys the other series in every part and changes no claim", () => {
  const chart = build([figure("shop"), WHOLE, SHOP]);
  const rest = chartSheetModel(chart);
  const model = chartSheetModel(chart, { highlight: "web" });
  assert.equal(model.linked.highlight, "web");
  assert.deepEqual(
    model.linked.series.map((item) => item.tone),
    ["emphasis", "context", "context"],
  );
  const part = (id) => model.parts.find((item) => item.id === id);
  assert.equal(
    part("shop-bars").view.plot.panels[0].series[0].tone,
    "context",
    "a part without the highlighted series is all context",
  );
  assert.equal(part("latest-shop").tone, "context");
  assert.equal(
    part("latest-shop").value,
    rest.parts.find((item) => item.id === "latest-shop").value,
  );
  assert.equal(model.headline.text, rest.headline.text);
  // A series that is gone, or a chart without linked colours, has no highlight.
  assert.equal(
    chartSheetModel(chart, { highlight: "gone" }).linked.highlight,
    null,
  );
  assert.equal(
    chartSheetModel(build([WHOLE]), { highlight: "web" }).plot.emphasis.key,
    null,
  );
});

test("pointing at an x value gives every figure its value there", () => {
  const chart = build([
    figure("web"),
    { id: "low", kind: "figure", value: "lowest-last" },
    WHOLE,
  ]);
  const model = chartSheetModel(chart);
  const at = sheetFiguresAt(chart, model, "2026-02");
  assert.deepEqual([...at.keys()], ["latest-web", "low"]);
  assert.equal(at.get("latest-web").value, "14 k");
  assert.equal(at.get("low").seriesKey, "web");
  assert.equal(at.get("low").color, "var(--chart-1)");
  // The library names a value by itself or, on a time axis, as a date.
  assert.equal(sheetXIndex(model.plot, "2026-03"), 2);
  assert.equal(sheetXIndex(model.plot, new Date("2026-03")), 2);
  assert.equal(sheetXIndex(model.plot, "2027-01"), -1);
  assert.equal(sheetXIndex(model.plot, null), -1);
});

test("the colour checks read shared colours once, lines included, at each series' place", () => {
  // Web and Phone are near equal; Shop, between them, is not.
  const palette = ["#3366aa", "#e8890c", "#3467ab"];
  const colours = (chart, options = { palette }) =>
    checkChart(chart, options).results.filter(
      (item) => item.id === "colours-distinct",
    );
  const found = colours(build([WHOLE, SHOP]));
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].detail.things, ["Web", "Phone"]);
  assert.deepEqual(found[0].route, {
    view: "chart",
    select: { kind: "series", id: "phone" },
  });
  assert.deepEqual(
    checkChart(build([WHOLE, SHOP])).notRun.map((item) => item.reason),
    ["no-palette", "no-palette"],
  );
  assert.deepEqual(colours(build([WHOLE])), [], "a line alone has one ink");
  assert.deepEqual(
    colours(build([WHOLE, SHOP], { emphasis: { mode: "pick", pick: "web" } })),
    [],
    "an emphasised series stands against grey",
  );
});
