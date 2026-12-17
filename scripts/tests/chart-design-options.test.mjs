/**
 * DG-555: the drawing options of a chart's `design` (src/chart/chart-design-options.mjs): which
 * forms read which option, the spec fields the sheet hands the library, the edit that writes
 * one (`setDesign`), and the text that edit leaves (comments kept, one line changed).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { CHART_FORMS } from "../../src/spec/chart-schema.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  DESIGN_OPTIONS,
  checkDesignValue,
  designOptionsFor,
  designSpec,
} from "../../src/chart/chart-design-options.mjs";
import { setDesign } from "../../src/chart/chart-edit.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";

function sample(edit = (text) => text) {
  const { chart, diagnostics } = loadChart(
    edit(CHART_STARTERS["figures-and-note"]),
  );
  assert.deepEqual(diagnostics, []);
  return chart;
}
const asForm = (form) =>
  sample((text) => text.replace("form: line", `form: ${form}`));
const ids = (chart) => designOptionsFor(chart).map((option) => option.id);

test("each option names a field, a kind and the forms that read it", () => {
  const seen = new Set();
  for (const option of DESIGN_OPTIONS) {
    assert.ok(!seen.has(option.id), `${option.id} is listed once`);
    seen.add(option.id);
    assert.ok(option.path.length > 0 && option.label.length > 0);
    assert.ok(option.draws.length > 0);
    if (option.kind === "choice") {
      assert.equal(option.choices[0].value, undefined, "Automatic first");
      for (const choice of option.choices)
        assert.equal(checkDesignValue(option, choice.value), null);
    }
  }
  // Every option is offered by at least one buildable form.
  const drawn = new Set(
    CHART_FORMS.filter((form) => form.buildable).map((form) => form.draws),
  );
  for (const option of DESIGN_OPTIONS)
    assert.ok(
      option.draws.some((type) => drawn.has(type)),
      `${option.id} reaches a form`,
    );
});

test("a form is offered only the options its drawing reads", () => {
  // DG-556: the line form has an axis too; a chart in panels has no room for its titles.
  assert.deepEqual(ids(sample()), ["curve", "nulls", "line-zero", "grid"]);
  assert.deepEqual(ids({ ...sample(), panels: null }), [
    "legend",
    "curve",
    "nulls",
    "value-labels",
    "value-axis-title",
    "category-axis-title",
    "line-zero",
    "grid",
  ]);
  const bars = ids(asForm("bars"));
  assert.ok(bars.includes("bar-order") && bars.includes("value-labels"));
  assert.ok(!bars.includes("slice-order") && !bars.includes("curve"));
  assert.ok(ids(asForm("pie")).includes("slice-order"));
  assert.ok(!ids(asForm("pie")).includes("grid"));
  // The sample's x column holds dates: the date labels are offered on a drawn time axis.
  assert.ok(ids(asForm("area")).includes("date-format"));
});

test("the sheet hands the library only what the form reads, as spec fields", () => {
  const chart = {
    ...asForm("area"),
    design: {
      curve: "step",
      axes: { y: { title: "Share on time", position: "right" } },
      valueFormat: "nonsense",
      trend: "linear",
      unknown: 1,
    },
  };
  assert.deepEqual(designSpec(chart), {
    curve: "step",
    axes: { y: { title: "Share on time" } },
  });
  assert.deepEqual(chartSheetModel(chart).form.design, designSpec(chart));
  assert.deepEqual(designSpec({ ...chart, design: null }), {});
});

test("setDesign writes one option, and leaving it out removes empty mappings", () => {
  const chart = asForm("bars");
  const one = setDesign(chart, ["axes", "y", "title"], "Percent");
  assert.deepEqual(one.diagnostics, []);
  assert.deepEqual(one.chart.design, { axes: { y: { title: "Percent" } } });
  const two = setDesign(one.chart, ["sort"], "desc");
  assert.deepEqual(two.chart.design, {
    axes: { y: { title: "Percent" } },
    sort: "desc",
  });
  const back = setDesign(two.chart, ["axes", "y", "title"], undefined);
  assert.deepEqual(back.chart.design, { sort: "desc" });
  assert.equal(setDesign(back.chart, ["sort"], undefined).chart.design, null);
  assert.equal(chart.design, null, "the chart given is never changed");
  const unsafe = setDesign(chart, ["axes", "y", "title"], "<script>x</script>");
  assert.equal(unsafe.chart, null);
  assert.equal(unsafe.diagnostics[0].code, "unsafe-design");
});

test("the text keeps its comments when a drawing option is set", () => {
  const typed = CHART_STARTERS["figures-and-note"].replace(
    "form: line",
    "# Drawn as bars on purpose.\nform: bars",
  );
  const before = loadChart(typed).chart;
  const after = setDesign(before, ["sort"], "desc").chart;
  const out = editChartText(typed, before, after);
  assert.ok(out.includes("# Drawn as bars on purpose."));
  assert.deepEqual(loadChart(out).chart.design, { sort: "desc" });
  assert.equal(serializeChart(loadChart(out).chart), serializeChart(after));
});
