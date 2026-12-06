/**
 * DG-555: what the chart Create step decides (src/chart/chart-create-model.mjs). A form is
 * found by a common name; pasted data marks the forms that fit it, with the reason; the new
 * chart's text is the chosen arrangement in the chosen form, on the author's data when pasted,
 * and always a valid chart.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formFit,
  newChartText,
  readPasted,
  searchForms,
} from "../../src/chart/chart-create-model.mjs";
import { CHART_FORMS } from "../../src/spec/chart-schema.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";

const REGIONS = "Region,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85";
const MONTHS =
  "Month\tSales\tCost\n2026-01\t10\t5\n2026-02\t12\t6\n2026-03\t9\t7";
const DAYS =
  "Day,Team,Score\n2026-01-01,A,3\n2026-01-01,B,4\n2026-01-02,A,5\n2026-01-02,B,2";
const profileOf = (text) => readPasted(text).profile;

test("a form is found by its common names, not only by its label", () => {
  assert.deepEqual(
    searchForms("cascade").map((form) => form.id),
    ["waterfall", "bridge-subtotals"],
  );
  assert.ok(searchForms("bridge").some((form) => form.id === "waterfall"));
  assert.deepEqual(
    searchForms("spider").map((form) => form.id),
    ["radar"],
  );
  assert.deepEqual(
    searchForms("Dumbbell").map((form) => form.id),
    ["two-point-rows"],
  );
  // A label match comes before a match on another name.
  assert.equal(searchForms("pie")[0].id, "pie");
  assert.equal(searchForms("").length, CHART_FORMS.length);
  assert.deepEqual(searchForms("no such chart"), []);
});

test("pasted data marks the forms that fit it, with the reason in plain words", () => {
  const months = profileOf(MONTHS);
  assert.deepEqual(formFit("line", months), {
    fits: true,
    reason:
      "Your data has one date column and two number columns, 3 rows: line fits.",
  });
  assert.deepEqual(formFit("pie", months), {
    fits: false,
    reason:
      "Pie may not fit: it needs a text column, a number column and at most 8 rows. Your data has one date column and two number columns, 3 rows.",
  });
  const regions = profileOf(REGIONS);
  assert.equal(formFit("bars", regions).fits, true);
  assert.equal(formFit("grouped-bars", regions).fits, true);
  assert.equal(formFit("line", regions).fits, false);
  assert.equal(formFit("radar", regions).fits, false);
  // A long table counts the series of its group column.
  const days = profileOf(DAYS);
  assert.equal(days.series, 2);
  assert.equal(formFit("stacked-area", days).fits, true);
  assert.equal(formFit("calendar", days).fits, true);
  assert.equal(formFit("calendar", months).fits, false);
  // No mark where the question does not apply.
  assert.equal(formFit("slope", regions).fits, null);
  assert.equal(formFit("line", null).fits, null);
  assert.match(
    formFit("target-bullet", regions).reason,
    /pasted data is not used/,
  );
});

test("pasted data that cannot make a chart is refused with the reason", () => {
  assert.deepEqual(readPasted("  "), { table: null, profile: null, error: "" });
  assert.match(readPasted("Value\n3\n5").error, /two columns or more/);
  assert.match(readPasted("Region,Total").error, /no rows of values/);
  assert.match(
    newChartText({ form: "bars", pasted: "Value\n3\n5" }).error,
    /two columns or more/,
  );
});

test("without data the arrangement is kept as written, under the chart's name", () => {
  const made = newChartText({ form: "line", name: "Delivery by region" });
  assert.equal(made.error, "");
  const loaded = loadChart(made.text);
  assert.deepEqual(loaded.diagnostics, []);
  assert.equal(loaded.chart.title, "Delivery by region");
  assert.deepEqual(loaded.chart, {
    ...loadChart(CHART_STARTERS["chart-only"]).chart,
    title: "Delivery by region",
  });
  const bars = loadChart(
    newChartText({ form: "bars", start: "figures-above", name: "N" }).text,
  ).chart;
  assert.equal(bars.form, "bars");
  assert.equal(bars.parts.filter((part) => part.kind === "figure").length, 4);
});

test("on pasted data the sample's target, steps, panels and note words are gone", () => {
  const made = newChartText({
    form: "bars",
    start: "figures-and-note",
    pasted: REGIONS,
    name: "Revenue by region",
  });
  assert.equal(made.error, "");
  const { chart, diagnostics } = loadChart(made.text);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    chart.data.columns.map((column) => column.label),
    ["Region", "2024", "2025"],
  );
  assert.deepEqual(chart.encoding, {
    x: "region",
    y: ["c_2024", "c_2025"],
    series: null,
  });
  assert.deepEqual(chart.marks, []);
  assert.deepEqual(chart.steps ?? [], []);
  assert.equal(chart.panels ?? null, null);
  assert.equal(chart.emphasis.mode, "off");
  assert.equal(chart.text.headline.text, "Revenue by region");
  assert.equal(chart.text.subheader.text, "2024 and 2025 by Region.");
  assert.equal(chart.text.source.text, "Source: pasted data.");
  assert.doesNotMatch(made.text, /South is the only region|below-count|target/);
});

test("every form that can be created makes a valid chart from every arrangement and data", () => {
  for (const form of CHART_FORMS) {
    for (const start of Object.keys(CHART_STARTERS)) {
      for (const pasted of ["", REGIONS, MONTHS, DAYS]) {
        const made = newChartText({ form: form.id, start, pasted, name: "C" });
        if (!form.valid) {
          assert.match(made.error, /cannot be created yet/, form.id);
          continue;
        }
        assert.equal(made.error, "", `${form.id} ${start}`);
        const loaded = loadChart(made.text);
        assert.deepEqual(loaded.diagnostics, [], `${form.id} ${start}`);
        assert.equal(loaded.chart.form, form.id);
        assert.equal(loaded.chart.title, "C");
      }
    }
  }
});

test("a house template replaces the arrangement and takes the chosen form", () => {
  const template = CHART_STARTERS["figures-above"].replace(
    "title: On-time delivery 2026",
    "title: House template",
  );
  const same = newChartText({ form: "line", template, name: "Mine" });
  assert.deepEqual(loadChart(same.text).chart, {
    ...loadChart(template).chart,
    title: "Mine",
  });
  const other = loadChart(
    newChartText({ form: "columns", template, name: "Mine" }).text,
  ).chart;
  assert.equal(other.form, "columns");
  assert.equal(other.parts.filter((part) => part.kind === "figure").length, 4);
  assert.match(
    newChartText({ form: "line", template: "chart: 1\n", name: "x" }).error,
    /./,
  );
});
