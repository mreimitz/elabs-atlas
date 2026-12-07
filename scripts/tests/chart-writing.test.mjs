/**
 * DG-559: how a chart is written: a column's format and unit, and the chart's language. What the
 * format accepts, what the figures, dates, sheet and table say, and the edits that set them.
 *
 * Run: node --test scripts/tests/chart-writing.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as edit from "../../src/chart/chart-edit.mjs";
import {
  designOptionsFor,
  designSpec,
} from "../../src/chart/chart-design-options.mjs";
import { chartDataCsv, chartDataTable } from "../../src/chart/chart-frame.mjs";
import {
  chartSheetModel,
  sheetHover,
  sheetXTexts,
  sheetXTicks,
  valueLabelRoom,
  writesApart,
} from "../../src/chart/chart-sheet-model.mjs";
import { uploadData } from "../../src/chart/chart-upload.mjs";
import {
  chartWords,
  writeChartDate,
  writeChartNumber,
} from "../../src/spec/chart-language.mjs";
import { CHART_LANGUAGES } from "../../src/spec/chart-schema.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import {
  chartFigure,
  computeChartValues,
  formatChartNumber,
} from "../../src/spec/chart-values.mjs";

const source = ({ month = {}, sales = {}, ...rest } = {}) =>
  JSON.stringify({
    chart: 1,
    title: "Sales",
    form: "line",
    data: {
      columns: [
        { key: "month", label: "Month", type: "date", ...month },
        { key: "sales", label: "Sales", type: "number", unit: "EUR", ...sales },
        { key: "remark", label: "Remark", type: "text" },
      ],
      rows: [
        ["2026-01", 1234.5, "a"],
        ["2026-03", 23456.25, "b"],
        ["2026-05", 1234567, "c"],
      ],
    },
    encoding: { x: "month", y: ["sales"] },
    text: { headline: { text: "Sales grew" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...rest,
  });
function chartOf(options) {
  const { chart, diagnostics } = loadChart(source(options));
  assert.deepEqual(diagnostics, []);
  return chart;
}
const codes = (options) =>
  loadChart(source(options)).diagnostics.map((item) => [item.code, item.path]);
function ok(result) {
  assert.deepEqual(result.diagnostics, []);
  const again = loadChart(serializeChart(result.chart));
  assert.deepEqual(again.diagnostics, []);
  assert.deepEqual(again.chart, result.chart);
  return result.chart;
}
/** `Intl` separates with no-break spaces; a test reads better with plain ones. */
const plain = (text) => text.replace(/\s/g, " ");

test("the format takes a number style on numbers, a date style on dates, and a known language", () => {
  const chart = chartOf({
    month: { format: { style: "quarter" } },
    sales: { format: { style: "grouped", decimals: 1 } },
    language: "de",
  });
  assert.deepEqual(chart.data.columns[0].format, { style: "quarter" });
  assert.deepEqual(chart.data.columns[1].format, {
    style: "grouped",
    decimals: 1,
  });
  assert.equal(chart.language, "de");
  const without = chartOf();
  assert.ok(!("language" in without));
  assert.ok(!("format" in without.data.columns[1]));
});

test("a format of the other type, too many decimals and an unknown language are refused", () => {
  const at = (column, field) => `data.columns[${column}].format${field}`;
  for (const [options, path] of [
    [{ month: { format: { style: "grouped" } } }, at(0, ".style")],
    [{ sales: { format: { style: "month" } } }, at(1, ".style")],
    [
      { sales: { format: { style: "plain", decimals: 4 } } },
      at(1, ".decimals"),
    ],
    [
      { sales: { format: { style: "plain", decimals: 0.5 } } },
      at(1, ".decimals"),
    ],
    [{ language: "xx" }, "language"],
  ]) {
    const found = codes(options);
    assert.equal(found.length, 1, JSON.stringify([options, found]));
    assert.equal(found[0][1], path);
  }
  const text = JSON.parse(source());
  text.data.columns[2].format = { style: "plain" };
  assert.deepEqual(
    loadChart(JSON.stringify(text)).diagnostics.map((item) => item.code),
    ["bad-column-type"],
  );
});

test("numbers: separators and short forms follow the style and the language", () => {
  const write = (style, language, decimals = 1) =>
    plain(
      writeChartNumber(1234567.25, { format: { style }, language, decimals }),
    );
  assert.equal(write("plain", "en"), "1234567.3");
  assert.equal(write("grouped", "en"), "1,234,567.3");
  assert.equal(write("short", "en"), "1.2M");
  assert.equal(write("plain", "de"), "1234567,3");
  assert.equal(write("grouped", "de"), "1.234.567,3");
  assert.equal(write("short", "de"), "1,2 Mio.");
  assert.equal(write("grouped", "fr"), "1 234 567,3");
  // Four digits are grouped too, also where the language would leave them together.
  for (const language of CHART_LANGUAGES)
    assert.equal(
      writeChartNumber(1234, {
        format: { style: "grouped" },
        language,
        decimals: 0,
      }).length,
      5,
      language,
    );
  // Neither a format nor a language: as charts were written before them.
  assert.equal(writeChartNumber(1234.5, { decimals: 2 }), "1234.50");
});

test("dates: a format writes less of a date, never more than the cell holds", () => {
  const write = (text, style, language) =>
    writeChartDate(text, { format: style && { style }, language });
  assert.equal(write("2026-06-12"), "12 Jun 2026");
  assert.equal(write("2026-06-12", "month"), "Jun 2026");
  assert.equal(write("2026-06-12", "quarter"), "Q2 2026");
  assert.equal(write("2026-06-12", "quarter", "fr"), "T2 2026");
  assert.equal(write("2026-06-12", "year"), "2026");
  assert.equal(write("2026-06", "day"), "Jun 2026");
  assert.equal(write("2026-05", undefined, "de"), "Mai 2026");
  assert.equal(write("not a date", "year"), "not a date");
});

test("every language has every word, with the same places to fill", () => {
  const places = (text) => (text.match(/\{[a-z]+\}/gi) ?? []).sort().join();
  const english = chartWords("en");
  for (const language of CHART_LANGUAGES) {
    const words = chartWords(language);
    assert.deepEqual(Object.keys(words), Object.keys(english), language);
    for (const [name, text] of Object.entries(words))
      assert.equal(places(text), places(english[name]), `${language} ${name}`);
  }
});

test("a key figure and the hover are written in the column's format and the language", () => {
  const chart = chartOf({
    month: { format: { style: "quarter" } },
    sales: { format: { style: "grouped", decimals: 0 } },
    language: "de",
  });
  const figure = chartFigure(chart, "latest", { series: "sales" });
  assert.match(plain(JSON.stringify(figure)), /1\.234\.567 EUR/);
  const model = chartSheetModel(chart);
  const hover = plain(JSON.stringify(sheetHover(model, 1)));
  assert.match(hover, /Q1 2026/);
  assert.match(hover, /23\.456/);
  assert.equal(formatChartNumber(-1234.5, computeChartValues(chart)), "−1.235");
});

test("value columns with different units: each value has its own, the axis has none", () => {
  const two = (share) => {
    const input = JSON.parse(source({ form: "columns" }));
    input.data.columns[2] = {
      key: "share",
      label: "Share",
      type: "number",
      ...share,
    };
    input.data.rows = [
      ["2026-01", 1200, 40],
      ["2026-03", 1500, 60],
    ];
    input.encoding.y = ["sales", "share"];
    const { chart, diagnostics } = loadChart(JSON.stringify(input));
    assert.deepEqual(diagnostics, []);
    return chart;
  };
  const texts = (chart) =>
    sheetHover(chartSheetModel(chart), 1).panels[0].rows.map((row) =>
      plain(row.text),
    );
  const percent = two({ unit: "%" });
  assert.deepEqual(texts(percent), ["1500 EUR", "60 %"]);
  assert.equal(chartSheetModel(percent).plot.unit, null);
  assert.match(chartSheetModel(percent).plot.panels[0].description, /60 %/);
  assert.equal(
    writesApart(chartSheetModel(percent).plot.panels[0].series),
    true,
  );
  assert.equal(plain(chartFigure(percent, "lowest-last").value), "60 %");
  assert.equal(plain(chartFigure(percent, "highest-last").value), "1500 EUR");
  assert.equal(plain(chartFigure(percent, "average-last").value), "780");
  // A column without a unit does not borrow the first one's.
  assert.deepEqual(texts(two({})), ["1500 EUR", "60"]);
  const same = two({ unit: "EUR" });
  assert.deepEqual(texts(same), ["1500 EUR", "60 EUR"]);
  assert.equal(chartSheetModel(same).plot.unit, "EUR");
  assert.equal(writesApart(chartSheetModel(same).plot.panels[0].series), false);
});

test("the sheet hands the library the column's number format, over the chart-wide one", () => {
  const design = { valueFormat: "currency", currency: "USD" };
  const own = chartOf({
    form: "columns",
    design,
    sales: { format: { style: "short" } },
  });
  const { valueFormat, currency } = chartSheetModel(own).form.design;
  assert.equal(currency, undefined);
  assert.equal(valueFormat.abbreviate, true);
  assert.equal(
    chartSheetModel(chartOf({ form: "columns", design })).form.design
      .valueFormat,
    "currency",
  );
});

test("an option a column's format decides is neither offered nor read", () => {
  const ids = (chart) => designOptionsFor(chart).map((option) => option.id);
  const design = { valueFormat: "compact" };
  const free = chartOf({ form: "columns", design });
  assert.ok(ids(free).includes("value-format"));
  assert.equal(designSpec(free).valueFormat, "compact");
  const own = chartOf({
    form: "columns",
    design,
    sales: { format: { style: "grouped" } },
  });
  assert.ok(!ids(own).includes("value-format"));
  assert.ok(!ids(own).includes("currency"));
  assert.ok(!("valueFormat" in designSpec(own)));
  const area = (style) =>
    ids(chartOf({ form: "area", month: style && { format: { style } } }));
  assert.ok(area().includes("date-format"));
  assert.ok(area("quarter").includes("date-format"));
  assert.ok(!area("year").includes("date-format"));
});

test("dates on an axis: one label per quarter; bars keep dates that would read the same", () => {
  const plot = (style) =>
    chartSheetModel(chartOf({ form: "columns", month: { format: { style } } }))
      .plot;
  assert.deepEqual(sheetXTicks(plot("quarter"), 6), ["2026-01", "2026-05"]);
  // January and March are both Q1 2026: as bars they would be drawn as one, so each is whole.
  assert.deepEqual(sheetXTexts(plot("quarter")), [
    "Jan 2026",
    "Mar 2026",
    "May 2026",
  ]);
  assert.deepEqual(sheetXTexts(plot("month")), [
    "Jan 2026",
    "Mar 2026",
    "May 2026",
  ]);
});

test("a small panel names its first and its last month, so the two stand apart", () => {
  const months = Array.from(
    { length: 12 },
    (_, index) => `2026-${String(index + 1).padStart(2, "0")}`,
  );
  const x = { type: "date", values: months };
  assert.deepEqual(sheetXTicks({ x, split: true }, 2), ["2026-01", "2026-12"]);
  assert.deepEqual(sheetXTicks({ x, split: false }, 2), ["2026-01", "2026-07"]);
  const one = { type: "date", values: ["2026-01"] };
  assert.deepEqual(sheetXTicks({ x: one, split: true }, 2), ["2026-01"]);
});

test("months without a format are written as months, on bars and on a line", () => {
  const { plot } = chartSheetModel(chartOf({ form: "columns" }));
  const months = ["Jan 2026", "Mar 2026", "May 2026"];
  assert.deepEqual(sheetXTexts(plot), months);
  // The library would write "Jan 1" for a month.
  assert.deepEqual(sheetXTicks(plot, 6), ["2026-01", "2026-03", "2026-05"]);
  const days = { x: { type: "date", values: ["2026-01-05", "2026-01-06"] } };
  assert.deepEqual(sheetXTexts(days), ["5 Jan 2026", "6 Jan 2026"]);
  assert.equal(sheetXTicks(days, 6), null, "days stay with the library");
  const names = { x: { type: "text", values: ["2026-01"] } };
  assert.equal(sheetXTexts(names), null);
});

test("the difference of two percents is in percentage points", () => {
  const percent = (language) => ({
    ...chartOf({ form: "line", sales: { unit: "%" } }),
    ...(language ? { language } : {}),
  });
  const end = (chart, name) => chartFigure(chart, name).value.split(" ").pop();
  for (const name of ["largest-gain", "change"]) {
    assert.equal(end(percent(), name), "pp", name);
    assert.equal(end(percent("de"), name), "%-Punkte", name);
    const euros = chartOf({ form: "line", sales: { unit: "EUR" } });
    assert.equal(end(euros, name), "EUR", name);
  }
  assert.equal(end(percent(), "latest"), "%");
});

test("a value axis has room for the numbers it writes", () => {
  const plot = { decimals: 1, unit: "EUR", split: false };
  const grouped = { ...plot, format: { style: "grouped" }, language: "de" };
  // "4.000.000 EUR" does not fit in the usual room; "4M EUR" and small numbers do.
  assert.equal(valueLabelRoom(plot, [0, 2e6, 4e6], 48), 56);
  assert.equal(valueLabelRoom({ ...plot, unit: null }, [0, 50, 100], 48), 48);
  assert.equal(valueLabelRoom(grouped, [0, 2e6, 4e6], 48), 105);
  // A panel names its unit in its title, not on the axis.
  assert.equal(
    valueLabelRoom({ ...grouped, split: true }, [0, 2e6, 4e6], 30),
    77,
  );
  assert.equal(
    valueLabelRoom({ ...grouped, unit: "deliveries a month" }, [4e6], 48),
    132,
  );
});

test("the reader's table keeps every digit; only the language changes how it is written", () => {
  const format = { style: "short", decimals: 0 };
  const german = chartOf({
    language: "de",
    sales: { format },
    month: { format: { style: "year" } },
  });
  assert.deepEqual(
    chartDataTable(german).rows.map((row) => row.slice(0, 2)),
    [
      ["Jan. 2026", "1234,50"],
      ["März 2026", "23456,25"],
      ["Mai 2026", "1234567,00"],
    ],
  );
  assert.equal(
    chartDataTable(chartOf({ sales: { format } })).rows[1][1],
    "23456.25",
  );
  assert.equal(chartDataCsv(german), chartDataCsv(chartOf()));
});

test("edit: a column's format and unit, and the chart's language, are set and taken away", () => {
  const chart = chartOf();
  const set = ok(
    edit.setColumnFormat(chart, 1, { format: { style: "short", decimals: 2 } }),
  );
  assert.deepEqual(set.data.columns[1].format, { style: "short", decimals: 2 });
  assert.equal(set.data.columns[1].unit, "EUR", "the unit stays");
  const unit = ok(edit.setColumnFormat(set, 1, { unit: " kg " }));
  assert.equal(unit.data.columns[1].unit, "kg");
  assert.deepEqual(unit.data.columns[1].format, set.data.columns[1].format);
  const bare = ok(edit.setColumnFormat(unit, 1, { format: null, unit: "" }));
  assert.ok(!("format" in bare.data.columns[1]));
  assert.equal(bare.data.columns[1].unit, null);
  assert.equal(ok(edit.setLanguage(chart, "nl")).language, "nl");
  assert.ok(
    !(
      "language" in
      ok(edit.setLanguage(edit.setLanguage(chart, "nl").chart, null))
    ),
  );
  for (const refused of [
    edit.setColumnFormat(chart, 9, { unit: "x" }),
    edit.setColumnFormat(chart, 0, { unit: "x" }),
    edit.setColumnFormat(chart, 2, { format: { style: "plain" } }),
    edit.setLanguage(chart, "xx"),
  ])
    assert.equal(refused.chart, null);
  assert.deepEqual(chart, chartOf(), "the chart given is unchanged");
});

test("edit: another type drops the format; the same columns again keep format and unit", () => {
  const chart = chartOf({
    month: { format: { style: "quarter" } },
    sales: { format: { style: "grouped" } },
  });
  const added = ok(edit.addColumn(chart));
  const at = added.data.columns.length - 1;
  const number = ok(edit.setColumnType(added, at, "number"));
  const formatted = ok(
    edit.setColumnFormat(number, at, { format: { style: "short" } }),
  );
  assert.ok(
    !(
      "format" in ok(edit.setColumnType(formatted, at, "text")).data.columns[at]
    ),
  );
  const pasted = ok(
    edit.replaceDataFromText(
      chart,
      "month\tsales\tremark\n2027-01\t5\tx\n2027-02\t6\ty",
    ),
  );
  assert.deepEqual(
    pasted.data.columns,
    chart.data.columns.map((column) => ({
      ...column,
      label: column.key,
    })),
  );
  const uploaded = ok(
    uploadData(chart, {
      columns: [
        { key: "a", label: "MONTH", type: "date", unit: null },
        { key: "b", label: "Sales", type: "number", unit: null },
      ],
      rows: [["2027-01", 5]],
    }),
  );
  assert.deepEqual(uploaded.data.columns[0].format, { style: "quarter" });
  assert.deepEqual(uploaded.data.columns[1].format, { style: "grouped" });
  assert.equal(uploaded.data.columns[1].unit, "EUR");
});
