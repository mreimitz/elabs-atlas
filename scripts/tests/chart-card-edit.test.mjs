/**
 * DG-562: the edits the chart editor makes on a key-figure card chart
 * (src/chart/chart-card-edit.mjs, and the edits of src/chart/chart-edit.mjs a card chart
 * shares), on the default and the stressed starter of every card form. Every edit leaves a
 * chart the format accepts, which survives a write and a read, or returns the format's
 * diagnostics and no chart; the chart given is never changed.
 *
 * Run: node --test scripts/tests/chart-card-edit.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { isCardChart } from "../../src/spec/chart-card-source.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { computeCardValues } from "../../src/spec/chart-card-values.mjs";
import { CHART_CARD_FORMS } from "../../src/spec/chart-schema.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import * as edit from "../../src/chart/chart-edit.mjs";
import {
  createHistory,
  recordChart,
  redoChart,
  undoChart,
} from "../../src/chart/chart-history.mjs";

const FORMS = CHART_CARD_FORMS.map((form) => form.id);
const STARTERS = Object.keys(CHART_CARD_STARTERS);

function sample(starter) {
  const { chart, diagnostics } = loadChart(CHART_CARD_STARTERS[starter]);
  assert.deepEqual(diagnostics, [], starter);
  assert.equal(isCardChart(chart), true);
  return chart;
}

/** The edited chart of a result that must have succeeded; it survives a write and a read. */
function ok(result, what = "") {
  assert.deepEqual(result.diagnostics, [], what);
  assert.ok(result.chart, what);
  const again = loadChart(serializeChart(result.chart));
  assert.deepEqual(again.diagnostics, [], what);
  assert.deepEqual(again.chart, result.chart, what);
  return result.chart;
}

/** The codes of a result that must have been refused. */
function refused(result, what = "") {
  assert.equal(result.chart, null, what);
  assert.ok(result.diagnostics.length > 0, what);
  assert.equal(edit.editFailed(result), true);
  for (const item of result.diagnostics) {
    assert.equal(item.severity, "error");
    assert.equal(typeof item.message, "string");
    assert.ok(item.message.length > 0);
  }
  return result.diagnostics.map((item) => item.code);
}

/** Runs `edits` on every starter and checks that none of them changed the chart given. */
function onEveryStarter(run) {
  for (const starter of STARTERS) {
    const chart = sample(starter);
    const before = JSON.stringify(chart);
    run(chart, starter);
    assert.equal(JSON.stringify(chart), before, `${starter} was changed`);
  }
}

const measureOf = (chart, id) => chart.measures.find((item) => item.id === id);
const firstCard = (chart) => chart.parts.find((part) => part.kind === "card");

test("there is a default and a stressed starter of every card form", () => {
  assert.equal(FORMS.length, 12);
  for (const form of FORMS) {
    assert.equal(sample(form).form, form);
    assert.equal(sample(`${form}-stressed`).form, form);
  }
});

test("a card chart as loaded is a chart the edits accept unchanged", () => {
  onEveryStarter((chart, starter) => {
    assert.deepEqual(ok(edit.repairChart(chart), starter), chart, starter);
    assert.deepEqual(ok(edit.finishCardChart(chart), starter), chart, starter);
  });
});

test("the edits a card chart shares with a drawn chart: name, texts, steps, cells", () => {
  onEveryStarter((chart, starter) => {
    assert.equal(ok(edit.setTitle(chart, "Named"), starter).title, "Named");
    assert.deepEqual(refused(edit.setTitle(chart, ""), starter), [
      "out-of-range",
    ]);
    const headline = ok(
      edit.setTextSlot(chart, "headline", "Where we stand in {period.label}"),
      starter,
    );
    assert.equal(
      computeCardValues(headline).text.headline.text,
      `Where we stand in ${chart.period.label}`,
    );
    assert.equal(
      ok(edit.setTextShown(chart, "source", false), starter).text.source.show,
      false,
    );
    const stepped = ok(
      edit.addStep(chart, edit.shownState(chart, null), { title: "First" }),
      starter,
    );
    const step = stepped.steps.at(-1);
    assert.equal(step.title, "First");
    const told = ok(
      edit.setStepNarration(stepped, step.id, "What the cards say."),
      starter,
    );
    assert.equal(told.steps.at(-1).narration, "What the cards say.");
    assert.equal(
      ok(edit.removeStep(told, step.id), starter).steps.length,
      chart.steps.length,
    );
    const cell = chart.data.columns.findIndex((col) => col.type === "number");
    assert.equal(
      ok(edit.setCell(chart, 0, cell, "7"), starter).data.rows[0][cell],
      7,
    );
  });
});

test("a text that names a value the chart does not compute is refused", () => {
  onEveryStarter((chart, starter) => {
    assert.deepEqual(
      refused(edit.setTextSlot(chart, "headline", "{no-such.value}"), starter),
      ["unknown-card-placeholder"],
      starter,
    );
  });
});

test("period: label, as-of and the position; a half position and a bad day are refused", () => {
  onEveryStarter((chart, starter) => {
    const set = ok(
      edit.setPeriod(chart, {
        label: "Q4 (Oct–Dec)",
        asOf: "2026-11-30",
        day: 61,
        days: 92,
      }),
      starter,
    );
    assert.deepEqual(set.period, {
      label: "Q4 (Oct–Dec)",
      asOf: "2026-11-30",
      day: 61,
      days: 92,
    });
    assert.equal(computeCardValues(set).values["period.label"], "Q4 (Oct–Dec)");
    assert.deepEqual(
      refused(edit.setPeriod(chart, { asOf: "yesterday" }), starter),
      ["bad-period"],
    );
    assert.ok(
      refused(edit.setPeriod(chart, { day: 5, days: null }), starter).includes(
        "bad-period",
      ),
    );
    assert.deepEqual(
      refused(edit.setPeriod(chart, { day: 93, days: 92 }), starter),
      ["bad-period"],
    );
    assert.deepEqual(refused(edit.setPeriod(chart, { length: 3 }), starter), [
      "unknown-prop",
    ]);
  });
  // The as-of day may be left out, and so may the position where no measure needs it.
  const streak = sample("streak");
  const cleared = ok(
    edit.setPeriod(streak, { asOf: "", day: null, days: null }),
  );
  assert.equal(cleared.period.asOf, null);
  // A pace of a total that builds up needs the position: clearing it is refused whole.
  assert.ok(
    refused(edit.setPeriod(sample("pace"), { day: null, days: null })).includes(
      "missing-role",
    ),
  );
});

function drawn() {
  return loadChart(CHART_STARTERS["figures-and-note"]).chart;
}

test("a card edit of a drawn chart is refused", () => {
  const chart = drawn();
  for (const result of [
    edit.setPeriod(chart, { label: "Q3" }),
    edit.setMeasure(chart, "revenue", { label: "Revenue" }),
    edit.setCardOption(chart, "top", 3),
    edit.addBaseline(chart, "revenue"),
    edit.setThresholds(chart, "revenue", null),
    edit.setLimit(chart, "revenue", null),
    edit.setTarget(chart, "revenue", 1),
  ])
    assert.deepEqual(refused(result), ["bad-cards"]);
});

test("cards: add, set, move and remove a card and a text", () => {
  onEveryStarter((chart, starter) => {
    const card = firstCard(chart);
    const other = chart.measures.find((item) => item.id !== card.measure);
    // Title, sentence, width, phone and the measure of a card.
    const set = ok(
      edit.setPart(chart, card.id, {
        title: "At a glance",
        sentence: "{label} stands at {value}.",
        width: "half",
        phone: "hide",
      }),
      starter,
    );
    const now = firstCard(set);
    assert.deepEqual(
      [now.title, now.sentence, now.width, now.phone],
      ["At a glance", "{label} stands at {value}.", "half", "hide"],
    );
    const view = computeCardValues(set).cards.find((c) => c.id === card.id);
    assert.equal(view.title, "At a glance");
    assert.deepEqual(view.unresolved, []);
    // Empty again: the measure's label and the form's sentence.
    const back = ok(edit.setPart(set, card.id, { title: "", sentence: "" }));
    assert.equal(firstCard(back).title, "");
    assert.deepEqual(
      refused(edit.setPart(chart, card.id, { width: "huge" }), starter),
      ["not-in-enum"],
    );
    assert.deepEqual(
      refused(edit.setPart(chart, card.id, { value: "lowest-last" }), starter),
      ["unknown-prop"],
    );
    assert.ok(
      refused(edit.setPart(chart, card.id, { measure: "nope" }), starter)
        .length > 0,
    );
    assert.ok(
      refused(
        edit.setPart(chart, card.id, { sentence: "{no-such-value}" }),
        starter,
      ).includes("unknown-card-placeholder"),
    );
    // A text beside the cards.
    const texted = ok(edit.addPart(chart, "text"), starter);
    const text = texted.parts.at(-1);
    assert.equal(text.kind, "text");
    const moved = ok(edit.movePart(texted, text.id, -1), starter);
    assert.equal(moved.parts.at(-2).id, text.id);
    assert.deepEqual(
      ok(edit.removePart(moved, text.id), starter).parts,
      chart.parts,
    );
    assert.deepEqual(refused(edit.addPart(chart, "figure"), starter), [
      "bad-cards",
    ]);
    if (chart.form === "hero-satellites") {
      // One card states the hero; a second card is refused whole.
      assert.ok(
        refused(edit.addPart(chart, "card"), starter).includes("bad-cards"),
      );
      return;
    }
    const added = ok(edit.addPart(chart, "card"), starter);
    assert.equal(added.parts.length, chart.parts.length + 1);
    assert.equal(added.parts.at(-1).kind, "card");
    if (other) {
      const named = ok(
        edit.addPart(chart, "card", { measure: other.id }),
        starter,
      );
      assert.equal(named.parts.at(-1).measure, other.id);
      assert.equal(
        firstCard(ok(edit.setPart(chart, card.id, { measure: other.id })))
          .measure,
        other.id,
      );
    }
  });
});

test("measure: name, unit, decimals, direction, noun and value", () => {
  onEveryStarter((chart, starter) => {
    const id = firstCard(chart).measure;
    const set = ok(
      edit.setMeasure(chart, id, {
        label: "Renamed",
        decimals: 2,
        noun: "depots",
      }),
      starter,
    );
    assert.equal(measureOf(set, id).label, "Renamed");
    assert.equal(measureOf(set, id).decimals, 2);
    assert.equal(measureOf(set, id).noun, "depots");
    assert.equal(computeCardValues(set).measures[id].label, "Renamed");
    const auto = ok(edit.setMeasure(set, id, { decimals: null, noun: "" }));
    assert.equal(measureOf(auto, id).decimals, null);
    assert.equal(measureOf(auto, id).noun, null);
    // Units: a kind, a currency with its code, a duration with what it counts in, a text.
    if (chart.form === "ratio-unit" && measureOf(chart, id).unit === "percent")
      // A rate card reads a percent: another unit is refused whole.
      assert.ok(
        refused(
          edit.setMeasure(chart, id, { unit: "count" }),
          starter,
        ).includes("bad-unit"),
      );
    else {
      assert.deepEqual(
        refused(
          edit.setMeasure(chart, id, { unit: "currency", currency: null }),
        ),
        ["bad-unit"],
      );
      const money = ok(
        edit.setMeasure(chart, id, { unit: "currency", currency: "USD" }),
        starter,
      );
      assert.equal(measureOf(money, id).currency, "USD");
      assert.deepEqual(
        refused(edit.setMeasure(money, id, { currency: "dollars" }), starter),
        ["bad-unit"],
      );
      const time = ok(
        edit.setMeasure(money, id, { unit: "duration", duration: "hours" }),
        starter,
      );
      assert.equal(measureOf(time, id).currency, null);
      assert.equal(measureOf(time, id).duration, "hours");
      const words = ok(edit.setMeasure(time, id, { unit: "tickets" }), starter);
      assert.equal(measureOf(words, id).unit, "tickets");
      assert.equal(measureOf(words, id).duration, null);
      assert.equal(
        measureOf(ok(edit.setMeasure(words, id, { unit: null })), id).unit,
        null,
      );
    }
    assert.deepEqual(
      refused(edit.setMeasure(chart, id, { decimals: 9 }), starter),
      ["out-of-range"],
    );
    assert.ok(
      refused(
        edit.setMeasure(chart, id, { direction: "sideways" }),
        starter,
      ).includes("not-in-enum"),
    );
    assert.deepEqual(
      refused(edit.setMeasure(chart, id, { series: "other" }), starter),
      ["unknown-prop"],
    );
    assert.deepEqual(
      refused(edit.setMeasure(chart, "nope", { label: "x" }), starter),
      ["unknown-measure"],
    );
  });
});

test("measure: an authored value is what the card states, and clearing it reads the data", () => {
  for (const starter of [
    "pace",
    "pace-stressed",
    "target-bullet",
    "hero-satellites",
  ]) {
    const chart = sample(starter);
    const id = firstCard(chart).measure;
    const set = ok(edit.setMeasure(chart, id, { value: 77 }), starter);
    assert.equal(measureOf(set, id).value, 77);
    assert.equal(computeCardValues(set).measures[id].value, 77);
    const cleared = edit.setMeasure(set, id, { value: null });
    // Either the data gives the value, or the format refuses a measure without one.
    if (cleared.chart) assert.equal(measureOf(ok(cleared), id).value, null);
    else refused(cleared, starter);
  }
});

test("direction: turning it is refused whole while the thresholds read the other way", () => {
  const chart = sample("status-threshold");
  const measure = chart.measures.find(
    (item) => item.thresholds?.atRisk != null,
  );
  const turned =
    measure.direction === "higher-better" ? "lower-better" : "higher-better";
  assert.deepEqual(
    refused(edit.setMeasure(chart, measure.id, { direction: turned })),
    ["bad-thresholds"],
  );
  const free = ok(edit.setThresholds(chart, measure.id, { atRisk: null }));
  assert.equal(
    measureOf(
      ok(edit.setMeasure(free, measure.id, { direction: turned })),
      measure.id,
    ).direction,
    turned,
  );
});

test("baselines: add, rename, set and remove; the first of a form with a target is the target", () => {
  onEveryStarter((chart, starter) => {
    const id = firstCard(chart).measure;
    const settings = edit.cardSettings(chart.form);
    const before = measureOf(chart, id).baselines;
    const added = ok(edit.addBaseline(chart, id), starter);
    const baseline = measureOf(added, id).baselines.at(-1);
    assert.equal(measureOf(added, id).baselines.length, before.length + 1);
    assert.equal(baseline.series, null);
    assert.equal(typeof baseline.value, "number");
    assert.ok(!before.some((item) => item.id === baseline.id));
    const set = ok(
      edit.setBaseline(added, id, baseline.id, { label: "Plan", value: 12.5 }),
      starter,
    );
    assert.deepEqual(measureOf(set, id).baselines.at(-1), {
      ...baseline,
      label: "Plan",
      value: 12.5,
    });
    assert.deepEqual(
      refused(edit.setBaseline(added, id, baseline.id, { series: "x" })),
      ["unknown-prop"],
    );
    assert.deepEqual(
      refused(edit.setBaseline(added, id, "nope", { label: "x" }), starter),
      ["unknown-reference"],
    );
    assert.deepEqual(
      ok(edit.removeBaseline(set, id, baseline.id), starter).measures,
      chart.measures,
    );
    assert.deepEqual(refused(edit.removeBaseline(chart, id, "nope")), [
      "unknown-reference",
    ]);
    if (settings.target) {
      // The target of the starter can be set, by its role.
      const target = ok(edit.setTarget(chart, id, 123), starter);
      const role = computeCardValues(target).measures[id].baselines.find(
        (item) => item.role === "target",
      );
      assert.equal(role.value, 123);
    } else
      assert.deepEqual(refused(edit.setTarget(chart, id, 123), starter), [
        "unknown-prop",
      ]);
  });
});

test("target: a measure without one gets it; removing a target the form needs is refused", () => {
  const chart = sample("target-bullet");
  const id = firstCard(chart).measure;
  const role = computeCardValues(chart).measures[id].baselines.find(
    (item) => item.role === "target",
  );
  const before = JSON.stringify(chart);
  const codes = refused(edit.removeBaseline(chart, id, role.id));
  assert.ok(codes.includes("missing-role"), codes.join());
  assert.equal(JSON.stringify(chart), before);
  // Multi-baseline keeps its other baselines; a new one is not the target again.
  const many = sample("multi-baseline");
  const first = firstCard(many).measure;
  const added = ok(edit.addBaseline(many, first));
  assert.notEqual(measureOf(added, first).baselines.at(-1).id, "target");
});

test("thresholds: set one, both, clear the at-risk step, remove; the wrong order is refused", () => {
  onEveryStarter((chart, starter) => {
    const settings = edit.cardSettings(chart.form);
    if (settings.thresholds === "none") return;
    const measure = chart.measures.find((item) => item.thresholds);
    if (!measure) return;
    const { onTrack } = measure.thresholds;
    const up = measure.direction === "higher-better";
    const set = ok(
      edit.setThresholds(chart, measure.id, { atRisk: null }),
      starter,
    );
    assert.deepEqual(measureOf(set, measure.id).thresholds, {
      onTrack,
      atRisk: null,
    });
    if (settings.thresholds === "both") {
      const good = up ? onTrack - 1 : onTrack + 1;
      const both = ok(
        edit.setThresholds(set, measure.id, { atRisk: good }),
        starter,
      );
      assert.deepEqual(measureOf(both, measure.id).thresholds, {
        onTrack,
        atRisk: good,
      });
      assert.deepEqual(
        refused(
          edit.setThresholds(chart, measure.id, {
            atRisk: up ? onTrack + 1 : onTrack - 1,
          }),
          starter,
        ),
        ["bad-thresholds"],
      );
    }
    const none = edit.setThresholds(chart, measure.id, null);
    // A form whose status is its point refuses a measure without thresholds, whole.
    if (none.chart)
      assert.equal(measureOf(ok(none), measure.id).thresholds, null);
    else refused(none, starter);
    assert.deepEqual(
      refused(edit.setThresholds(chart, "nope", { onTrack: 1 }), starter),
      ["unknown-measure"],
    );
  });
});

test("limit: set its value and name, and remove it", () => {
  for (const starter of ["distribution", "distribution-stressed"]) {
    const chart = sample(starter);
    const measure = chart.measures.find((item) => item.limit);
    const set = ok(
      edit.setLimit(chart, measure.id, { value: 50, label: "the promise" }),
      starter,
    );
    assert.deepEqual(measureOf(set, measure.id).limit, {
      value: 50,
      label: "the promise",
    });
    const unnamed = ok(edit.setLimit(set, measure.id, { label: "" }), starter);
    assert.deepEqual(measureOf(unnamed, measure.id).limit, {
      value: 50,
      label: null,
    });
    const none = ok(edit.setLimit(chart, measure.id, null), starter);
    assert.equal(measureOf(none, measure.id).limit, null);
    assert.equal(
      measureOf(ok(edit.setLimit(none, measure.id, { value: 3 })), measure.id)
        .limit.value,
      3,
    );
    assert.ok(
      refused(edit.setLimit(chart, measure.id, { value: "soon" }), starter)
        .length > 0,
    );
  }
});

test("options of the form: set, back to the default, and one the form does not have", () => {
  const cases = {
    pace: ["atRiskDays", 9, 0],
    streak: ["headline", "run", "ratio"],
    forecast: ["window", 3, 4],
    composition: ["mergeBelow", 10, 0],
    movers: ["top", 2, 3],
    distribution: ["percentile", 75, 90],
    "ratio-unit": ["outOf", 20, 10],
  };
  for (const [form, [name, value, fallback]] of Object.entries(cases))
    for (const starter of [form, `${form}-stressed`]) {
      const chart = sample(starter);
      const before = JSON.stringify(chart);
      assert.equal(
        ok(edit.setCardOption(chart, name, value), starter).options[name],
        value,
        starter,
      );
      assert.equal(
        ok(edit.setCardOption(chart, name, null), starter).options[name],
        fallback,
        starter,
      );
      assert.deepEqual(
        refused(edit.setCardOption(chart, "noSuchOption", 1), starter),
        ["unknown-prop"],
      );
      assert.equal(JSON.stringify(chart), before);
    }
  assert.ok(refused(edit.setCardOption(sample("movers"), "top", 0)).length > 0);
  assert.ok(
    refused(edit.setCardOption(sample("distribution"), "percentile", 140))
      .length > 0,
  );
  assert.ok(
    refused(edit.setCardOption(sample("streak"), "headline", "loudest"))
      .length > 0,
  );
  assert.equal(
    ok(edit.setCardOption(sample("composition"), "otherLabel", "Rest")).options
      .otherLabel,
    "Rest",
  );
  // A forecast needs the points of its period: leaving them out is refused whole.
  assert.ok(
    refused(edit.setCardOption(sample("forecast"), "periods", null)).includes(
      "missing-prop",
    ),
  );
});

test("form: changed among the card forms when the measures give what the new form needs", () => {
  const pace = sample("pace");
  const before = JSON.stringify(pace);
  for (const form of ["target-bullet", "composition", "ratio-unit"]) {
    const changed = ok(edit.setForm(pace, form), form);
    assert.equal(changed.form, form);
    assert.deepEqual(changed.measures, pace.measures);
    assert.deepEqual(changed.period, pace.period);
    assert.equal(changed.parts.length, pace.parts.length);
    assert.equal(computeCardValues(changed).form, form);
  }
  // The option both forms have is kept; one the new form does not have is gone.
  assert.equal(
    ok(edit.setForm(pace, "target-bullet")).options.target,
    "target",
  );
  assert.equal(
    Object.hasOwn(
      ok(edit.setForm(pace, "target-bullet")).options,
      "atRiskDays",
    ),
    false,
  );
  // A forecast needs a total that builds up and the points of the period.
  const diagnostics = edit.setForm(pace, "forecast").diagnostics;
  const codes = refused(edit.setForm(pace, "forecast"));
  assert.ok(codes.includes("missing-role"), codes.join());
  assert.ok(codes.includes("missing-prop"), codes.join());
  assert.ok(diagnostics.every((item) => item.message.length > 20));
  // A drawn form is not a form of a card chart, and the other way round.
  assert.deepEqual(refused(edit.setForm(pace, "line")), ["bad-cards"]);
  assert.deepEqual(refused(edit.setForm(pace, "nope")), ["not-in-enum"]);
  assert.deepEqual(refused(edit.setForm(drawn(), "pace")), ["bad-cards"]);
  assert.equal(JSON.stringify(pace), before);
});

test("form: every starter changes to some forms, and every refusal says why", () => {
  onEveryStarter((chart, starter) => {
    for (const form of FORMS) {
      const result = edit.setForm(chart, form);
      if (result.chart)
        assert.equal(ok(result, `${starter} to ${form}`).form, form);
      else refused(result, `${starter} to ${form}`);
    }
    assert.deepEqual(ok(edit.setForm(chart, chart.form), starter), chart);
  });
});

test("what a form reads of a measure decides what the panel shows", () => {
  for (const form of FORMS) {
    const settings = edit.cardSettings(form);
    assert.ok(["values", "columns"].includes(settings.baselines), form);
    assert.ok(["both", "on-track", "none"].includes(settings.thresholds), form);
    for (const option of settings.options) {
      assert.notEqual(option.type, "baseline");
      assert.notEqual(option.type, "measures");
    }
  }
  assert.equal(edit.cardSettings("pace").target, true);
  assert.equal(edit.cardSettings("pace").value, true);
  assert.deepEqual(
    edit.cardSettings("pace").options.map((option) => option.name),
    ["atRiskDays"],
  );
  assert.equal(edit.cardSettings("streak").thresholds, "on-track");
  assert.equal(edit.cardSettings("streak").baselines, "columns");
  assert.equal(edit.cardSettings("composition").thresholds, "none");
  assert.equal(edit.cardSettings("distribution").limit, true);
  assert.equal(edit.cardSettings("target-bullet").limit, false);
  assert.equal(edit.cardSettings("forecast").value, false);
  assert.deepEqual(edit.cardSettings("target-bullet").options, []);
});

test("undo and redo step through card edits in the editor's history", () => {
  const chart = sample("pace-stressed");
  const id = firstCard(chart).measure;
  const renamed = ok(edit.setMeasure(chart, id, { label: "R" }));
  const again = ok(edit.setMeasure(renamed, id, { label: "Re" }));
  const period = ok(edit.setPeriod(again, { label: "Q4" }));
  let history = createHistory(chart);
  history = recordChart(history, renamed, { key: `measure.${id}.label` });
  history = recordChart(history, again, { key: `measure.${id}.label` });
  history = recordChart(history, period, { key: "period.label" });
  assert.equal(history.past.length, 2);
  history = undoChart(history);
  assert.deepEqual(history.present, again);
  history = undoChart(history);
  assert.deepEqual(history.present, chart);
  history = redoChart(redoChart(history));
  assert.equal(history.present.period.label, "Q4");
  // A refused edit leaves nothing to record.
  assert.equal(edit.setPeriod(period, { asOf: "soon" }).chart, null);
});
