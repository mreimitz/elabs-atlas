// DG-556: what an edit on the drawing means, without a drawing.
import assert from "node:assert/strict";
import test from "node:test";
import {
  lastShownPoint,
  showEmphasis,
  showMark,
  showPeriod,
} from "../../src/chart/chart-edit.mjs";
import { seriesNameRuns } from "../../src/chart/chart-linked.mjs";
import { markKeyPatch, valueStep } from "../../src/chart/chart-mark-keys.mjs";
import { CHART_FORMS } from "../../src/spec/chart-schema.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { markKinds } from "../../src/spec/chart-values.mjs";

const chartOf = (more = {}) => {
  const { chart, diagnostics } = loadChart(
    JSON.stringify({
      chart: 1,
      title: "Orders",
      form: "line",
      data: {
        columns: [
          { key: "month", label: "Month", type: "date" },
          { key: "north", label: "North", type: "number" },
          { key: "south", label: "South", type: "number" },
        ],
        rows: [
          ["2026-01", 20, 90],
          ["2026-02", 30, 80],
          ["2026-03", null, 70],
          ["2026-04", 50, 60],
        ],
      },
      encoding: { x: "month", y: ["north", "south"] },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
      steps: [
        { id: "all", title: "All" },
        { id: "late", title: "Late", state: { marks: [] } },
      ],
      ...more,
    }),
  );
  assert.ok(chart, JSON.stringify(diagnostics));
  return chart;
};
const stepOf = (chart, id) => chart.steps.find((step) => step.id === id).state;
const edited = (result) => {
  assert.ok(result.chart, JSON.stringify(result));
  return result.chart;
};

test("a text is cut at the names of series: whole words, the longest first", () => {
  const named = (text, names) =>
    seriesNameRuns(text, names).flatMap((run) => (run.name ? [run.text] : []));
  const text = "North passes North East; Northern and south do not.";
  assert.deepEqual(named(text, ["North", "North East", "South"]), [
    "North",
    "North East",
  ]);
  assert.equal(
    seriesNameRuns(text, ["North", "North East"])
      .map((run) => run.text)
      .join(""),
    text,
    "nothing is lost",
  );
  assert.deepEqual(named("Plan A (old) and A", ["A", "A (old)"]), ["A (old)"]);
  assert.deepEqual(named("Österreich wächst", ["Österreich", "wächs"]), [
    "Österreich",
  ]);
  assert.deepEqual(seriesNameRuns("No name", []), [
    { text: "No name", name: null },
  ]);
});

test("an arrow key moves a reference line by one readable step", () => {
  const chart = chartOf();
  const line = { id: "l", kind: "reference-line", value: 40 };
  const step = valueStep(chart);
  assert.equal(step, 1);
  assert.deepEqual(markKeyPatch(chart, line, "ArrowUp"), { value: 41 });
  assert.deepEqual(markKeyPatch(chart, line, "ArrowDown"), { value: 39 });
  assert.equal(markKeyPatch(chart, line, "Enter"), null);
  const zero = markKeyPatch(chart, { ...line, value: 1 }, "ArrowDown").value;
  assert.ok(Object.is(zero, 0), "never a negative zero");
});

test("an arrow key moves what a note points at: along its series, and to the next one", () => {
  const chart = chartOf();
  const note = { id: "n", kind: "note", at: { x: "2026-02", series: "north" } };
  assert.deepEqual(
    markKeyPatch(chart, note, "ArrowRight"),
    { at: { x: "2026-04" } },
    "March has no value",
  );
  assert.deepEqual(markKeyPatch(chart, note, "ArrowUp"), {
    at: { series: "south" },
  });
  assert.equal(markKeyPatch(chart, note, "ArrowDown"), null, "none below");
  assert.equal(
    markKeyPatch(
      chart,
      { ...note, at: { x: "2026-01", series: "north" } },
      "ArrowLeft",
    ),
    null,
  );
});

test("an arrow key moves the end of a range, with Shift its start, never past the other", () => {
  const chart = chartOf();
  const range = {
    id: "r",
    kind: "range",
    axis: "x",
    from: "2026-02",
    to: "2026-03",
  };
  assert.deepEqual(markKeyPatch(chart, range, "ArrowRight"), { to: "2026-04" });
  assert.deepEqual(markKeyPatch(chart, range, "ArrowLeft", true), {
    from: "2026-01",
  });
  const single = { ...range, to: "2026-02" };
  assert.equal(markKeyPatch(chart, single, "ArrowLeft"), null);
  assert.equal(markKeyPatch(chart, single, "ArrowRight", true), null);
  const band = { ...range, axis: "y", from: 10, to: 11 };
  assert.deepEqual(markKeyPatch(chart, band, "ArrowUp"), { to: 12 });
  assert.equal(markKeyPatch(chart, band, "ArrowDown"), null);
});

test("an arrow key moves an end outside the period to the next value shown, never across the chart", () => {
  const early = chartOf({ window: { to: "2026-02" } });
  const late = chartOf({ window: { from: "2026-03" } });
  const range = {
    id: "r",
    kind: "range",
    axis: "x",
    from: "2026-01",
    to: "2026-04",
  };
  assert.equal(markKeyPatch(early, range, "ArrowRight"), null);
  assert.deepEqual(markKeyPatch(early, range, "ArrowLeft"), { to: "2026-02" });
  assert.equal(markKeyPatch(late, range, "ArrowLeft", true), null);
  assert.deepEqual(markKeyPatch(late, range, "ArrowRight", true), {
    from: "2026-03",
  });
  const after = { ...range, from: "2026-03" };
  assert.equal(
    markKeyPatch(early, after, "ArrowLeft"),
    null,
    "the end stays behind a start that is not shown",
  );
  const note = { id: "n", kind: "note", at: { x: "2026-04", series: "south" } };
  assert.equal(markKeyPatch(early, note, "ArrowRight"), null);
  assert.deepEqual(markKeyPatch(early, note, "ArrowLeft"), {
    at: { x: "2026-02" },
  });
});

test("an edit on the chart writes to the step that is shown, else to the chart", () => {
  const chart = chartOf();
  const pick = { mode: "pick", pick: "south" };
  const whole = edited(showEmphasis(chart, null, pick));
  assert.equal(whole.emphasis.pick, "south");
  const step = edited(showEmphasis(chart, "all", pick));
  assert.notEqual(step.emphasis.pick, "south");
  assert.equal(stepOf(step, "all").emphasis.pick, "south");

  const period = { from: "2026-02", to: "2026-04" };
  const windowed = edited(showPeriod(chart, null, period));
  assert.equal(windowed.window.from, "2026-02");
  assert.equal(
    windowed.window.to ?? null,
    null,
    "open at the edge of the data",
  );
  const timed = edited(showPeriod(chart, "all", period));
  assert.equal(timed.window ?? null, null);
  assert.equal(stepOf(timed, "all").period.from, "2026-02");
});

test("a new mark shows in the step it was made in", () => {
  const chart = chartOf({
    marks: [{ id: "goal", kind: "reference-line", value: 40, label: "Goal" }],
  });
  const listed = edited(showMark(chart, "late", "note"));
  assert.deepEqual(stepOf(listed, "late").marks, [listed.marks[1].id]);
  const open = edited(showMark(chart, "all", "note"));
  assert.equal(
    stepOf(open, "all").marks ?? null,
    null,
    "a step that shows every mark goes on doing so",
  );
});

test("a note on a series points at its last value that is shown", () => {
  const chart = chartOf();
  assert.equal(lastShownPoint(chart, null, "north").x, "2026-04");
  const early = edited(
    showPeriod(chart, null, { from: "2026-01", to: "2026-03" }),
  );
  assert.equal(lastShownPoint(early, null, "north").x, "2026-02");
  assert.equal(lastShownPoint(chart, null, "gone"), null);
});

test("the marks each form draws", () => {
  const drawn = Object.fromEntries(
    CHART_FORMS.map((form) => form.id ?? form)
      .map((form) => [form, markKinds(form)])
      .filter(([, kinds]) => kinds.length > 0),
  );
  const both = ["reference-line", "range"];
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(drawn).map(([form, kinds]) => [form, kinds.toSorted()]),
    ),
    Object.fromEntries(
      [
        ["line", [...both, "note", "target"]],
        ...["area", "stacked-area", "area-against-threshold", "scale"].map(
          (form) => [form, both],
        ),
        ...[
          "columns",
          "bars",
          "ranked-bars",
          "grouped-bars",
          "stacked-bars",
          "bars-against-reference",
        ].map((form) => [form, [...both, "target"]]),
        ["stream", ["range"]],
        ["filled-map", ["note"]],
      ].map(([form, kinds]) => [form, kinds.toSorted()]),
    ),
  );
});
