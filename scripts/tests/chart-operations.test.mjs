import assert from "node:assert/strict";
import test from "node:test";
import {
  CHART_OPERATIONS_MAX,
  CHART_OPERATION_ARGUMENTS,
  CHART_OPERATION_NAMES,
  applyChartOperations,
} from "../../server/managed/chart-operations.mjs";
import { partRows } from "../../src/chart/chart-arrange.mjs";
import { addPart } from "../../src/chart/chart-edit.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";

// DG-562 milestone 6: the operations an MCP client sends for one chart.

const DRAWN = `# Kept by every operation
chart: 1
title: Orders
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: orders, label: Orders, type: number } # in thousands
  rows:
    - [2026-01, 10]
    - [2026-02, 12]
    - [2026-03, 15]
encoding: { x: month, y: orders }
marks:
  - { id: goal, kind: reference-line, value: 12, label: Goal }
  - { id: floor, kind: reference-line, value: 9, label: Floor }
emphasis: { mode: rule, rule: furthest-below-reference }
text:
  headline: { text: Orders rose }
parts:
  - { id: now, kind: figure, width: quarter, value: latest }
  - { id: before, kind: figure, width: quarter, value: change }
  - { id: chart, kind: chart, width: full }
steps:
  - { id: start, title: The start }
  - { id: end, title: The end }
`;

const CARDS = CHART_CARD_STARTERS.pace;
const CARD_IDS = loadChart(CARDS).chart.parts.map((part) => part.id);

/** The chart after `operations`; fails with the refusal when they are refused. */
function after(text, ...operations) {
  const result = applyChartOperations(text, operations);
  assert.equal(result.ok, true, result.message);
  const { chart, diagnostics } = loadChart(result.text);
  assert.ok(chart, JSON.stringify(diagnostics));
  return { chart, text: result.text };
}

/** The refusal of `operations`. */
function refusal(text, ...operations) {
  const result = applyChartOperations(text, operations);
  assert.equal(result.ok, false, "the operations were applied");
  assert.equal("text" in result, false);
  return result;
}

const ids = (list) => list.map((item) => item.id);
const rowsOf = (chart) => partRows(chart.parts).map((row) => ids(row));

test("the fixtures are valid charts", () => {
  for (const text of [DRAWN, CARDS]) {
    const { chart, diagnostics } = loadChart(text);
    assert.ok(chart, JSON.stringify(diagnostics));
  }
});

test("setText sets a text and whether it shows; the rest of the file stays as typed", () => {
  const { chart, text } = after(
    DRAWN,
    { op: "setText", slot: "note", text: "Without returns" },
    { op: "setText", slot: "headline", show: false },
  );
  assert.equal(chart.text.note.text, "Without returns");
  assert.equal(chart.text.headline.show, false);
  assert.equal(chart.text.headline.text, "Orders rose");
  assert.match(text, /^# Kept by every operation$/m);
  assert.match(text, /type: number \} # in thousands$/m);
  assert.match(
    text,
    /^ {2}- \{ id: now, kind: figure, width: quarter, value: latest \}$/m,
  );
});

test("a part without a place goes where the editor adds it", () => {
  const before = loadChart(CHART_STARTERS["chart-only"]).chart;
  for (const kind of ["figure", "chart"]) {
    const result = applyChartOperations(CHART_STARTERS["chart-only"], [
      { op: "addPart", part: { kind } },
    ]);
    assert.equal(
      result.text,
      editChartText(
        CHART_STARTERS["chart-only"],
        before,
        addPart(before, kind).chart,
      ),
      kind,
    );
  }
});

test("a new part takes its ID, its fields and its place", () => {
  const own = after(DRAWN, {
    op: "addPart",
    part: { kind: "text", id: "why", text: "Because" },
    row: 2,
  }).chart;
  assert.deepEqual(rowsOf(own), [["now", "before"], ["chart"], ["why"]]);
  assert.equal(own.parts.at(-1).text, "Because");
  const beside = after(DRAWN, {
    op: "addPart",
    part: { kind: "figure", id: "mid", value: "peak" },
    row: 0,
    at: 1,
  }).chart;
  assert.deepEqual(rowsOf(beside), [["now", "mid", "before"], ["chart"]]);
  assert.equal(beside.parts[1].value, "peak");
});

test("a width of its own keeps the other parts as they are", () => {
  const { chart } = after(DRAWN, {
    op: "addPart",
    part: { kind: "text", id: "why", text: "Because", width: "full" },
  });
  assert.equal(chart.parts.find((part) => part.id === "why").width, "full");
  assert.equal(chart.parts.find((part) => part.id === "chart").width, "full");
});

test("movePart puts a part in a row of its own or into a row", () => {
  assert.deepEqual(
    rowsOf(after(DRAWN, { op: "movePart", id: "now", row: 2 }).chart),
    [["before"], ["chart"], ["now"]],
  );
  assert.deepEqual(
    rowsOf(after(DRAWN, { op: "movePart", id: "now", row: 0, at: 2 }).chart),
    [["before", "now"], ["chart"]],
  );
});

test("setPart changes fields, and a height goes to the whole row", () => {
  const { chart } = after(
    DRAWN,
    { op: "addPart", part: { kind: "chart", id: "second" }, row: 1, at: 1 },
    { op: "setPart", id: "second", set: { height: "tall" } },
    { op: "setPart", id: "now", set: { value: "total", phone: "hide" } },
  );
  const row = partRows(chart.parts).find((parts) =>
    ids(parts).includes("second"),
  );
  assert.deepEqual(ids(row), ["chart", "second"]);
  assert.deepEqual(
    row.map((part) => part.height),
    ["tall", "tall"],
  );
  assert.equal(chart.parts[0].value, "total");
  assert.equal(chart.parts[0].phone, "hide");
});

test("removePart takes the part out of a step's focus too", () => {
  const { chart } = after(
    DRAWN,
    { op: "setStep", id: "start", set: { focus: "now" } },
    { op: "removePart", id: "now" },
  );
  assert.deepEqual(ids(chart.parts), ["before", "chart"]);
  assert.equal(chart.steps[0].state?.focus ?? null, null);
});

test("a narrow size gets its own rows and order, and the automatic ones back", () => {
  const set = after(
    DRAWN,
    { op: "setSizeRow", size: "phone", id: "now", fit: "stacked" },
    { op: "moveSizeRow", size: "phone", id: "chart", by: -1 },
  );
  assert.deepEqual(set.chart.sizes.phone.order, ["chart", "now", "before"]);
  assert.deepEqual(set.chart.sizes.phone.stacked, ["now"]);
  const auto = after(set.text, { op: "resetSize", size: "phone" }).chart;
  assert.deepEqual(auto.sizes, loadChart(DRAWN).chart.sizes);
  assert.equal(
    refusal(DRAWN, { op: "moveSizeRow", size: "phone", id: "chart", by: 1 })
      .reason,
    "no-room",
  );
});

test("steps are added, changed, moved and removed; null gives the chart's own setting back", () => {
  const added = after(DRAWN, {
    op: "addStep",
    index: 1,
    step: {
      id: "goal-step",
      title: "The goal",
      narration: "Twelve.",
      marks: ["goal"],
      emphasis: { mode: "off" },
      focus: "chart",
    },
  });
  assert.deepEqual(ids(added.chart.steps), ["start", "goal-step", "end"]);
  const step = added.chart.steps[1];
  assert.equal(step.narration, "Twelve.");
  assert.deepEqual(step.state.marks, ["goal"]);
  assert.equal(step.state.emphasis.mode, "off");
  assert.equal(step.state.focus, "chart");
  const changed = after(
    added.text,
    {
      op: "setStep",
      id: "goal-step",
      set: { title: "Goal", marks: null, focus: null },
    },
    { op: "moveStep", id: "goal-step", index: 0 },
    { op: "removeStep", id: "end" },
  ).chart;
  assert.deepEqual(ids(changed.steps), ["goal-step", "start"]);
  assert.equal(changed.steps[0].title, "Goal");
  assert.equal(changed.steps[0].state.marks, null);
  assert.equal(changed.steps[0].state.focus, null);
  assert.equal(changed.steps[0].state.emphasis.mode, "off");
});

test("a step takes the series and the period it shows, and all of the data back", () => {
  const split = DRAWN.replace(
    "    - { key: month, label: Month, type: date }\n",
    "    - { key: month, label: Month, type: date }\n    - { key: channel, label: Channel, type: text }\n",
  )
    .replace("[2026-01, 10]", "[2026-01, Shop, 10]")
    .replace("[2026-02, 12]", "[2026-02, Shop, 12]")
    .replace(
      "[2026-03, 15]",
      "[2026-03, Shop, 15]\n    - [2026-03, Web, 18]\n    - [2026-02, Web, 11]",
    )
    .replace("y: orders }", "y: orders, series: channel }");
  const set = after(split, {
    op: "setStep",
    id: "start",
    set: { series: ["Web"], period: { from: "2026-02" } },
  });
  const { state } = set.chart.steps[0];
  assert.deepEqual(state.series, ["Web"]);
  assert.equal(state.period.from, "2026-02");
  assert.equal(state.period.to ?? null, null);
  const back = after(set.text, {
    op: "setStep",
    id: "start",
    set: { series: null, period: null },
  }).chart.steps[0];
  assert.equal(back.state?.series ?? null, null);
  assert.equal(back.state?.period ?? null, null);
  for (const fields of [{ series: "Web" }, { period: "2026-02" }])
    assert.equal(
      refusal(split, { op: "setStep", id: "start", set: fields }).reason,
      "bad-argument",
    );
  // A series the data does not have is refused by the format.
  assert.ok(
    refusal(split, { op: "setStep", id: "start", set: { series: ["Nope"] } })
      .message,
  );
});

test("a card chart takes an index and a step with a focus only", () => {
  const added = after(CARDS, {
    op: "addPart",
    part: { kind: "text", id: "why", text: "So" },
    index: 0,
  });
  assert.deepEqual(ids(added.chart.parts), ["why", ...CARD_IDS]);
  const last = CARD_IDS.length;
  const { chart } = after(
    added.text,
    { op: "movePart", id: "why", index: last },
    { op: "addStep", step: { id: "look", title: "Look", focus: "why" } },
  );
  assert.deepEqual(ids(chart.parts), [...CARD_IDS, "why"]);
  assert.equal(chart.steps.at(-1).state.focus, "why");
  for (const operation of [
    { op: "movePart", id: CARD_IDS[0], row: 0 },
    { op: "addStep", step: { title: "Look", marks: [] } },
    { op: "addPart", part: { kind: "chart" } },
  ])
    assert.equal(refusal(CARDS, operation).reason, "bad-argument");
  assert.equal(
    refusal(DRAWN, { op: "movePart", id: "now", index: 0 }).reason,
    "bad-argument",
  );
});

test("the first refusal refuses the list and names its operation", () => {
  const result = refusal(
    DRAWN,
    { op: "removePart", id: "now" },
    { op: "removePart", id: "chart" },
    { op: "removePart", id: "before" },
  );
  assert.equal(result.index, 1);
  assert.equal(result.op, "removePart");
  assert.equal(result.reason, "invalid");
  assert.match(result.message, /^Operation 1: /);
  assert.equal(result.diagnostics[0].code, "bad-parts");
});

test("what cannot be applied is refused with its reason, never thrown", () => {
  const cases = [
    ["unknown-op", { op: "explode" }],
    ["unknown-op", { op: "toString" }],
    ["unknown-op", null],
    ["unknown-op", "removePart"],
    ["bad-argument", { op: "removePart", id: "now", force: true }],
    ["bad-argument", { op: "setText", slot: "footer", text: "x" }],
    ["bad-argument", { op: "setText", slot: "note" }],
    ["bad-argument", { op: "setText", slot: "note", text: 4 }],
    ["bad-argument", { op: "setText", slot: "note", show: "yes" }],
    ["bad-argument", { op: "addPart" }],
    ["bad-argument", { op: "addPart", part: { kind: "text" } }],
    ["bad-argument", { op: "addPart", part: { kind: "card" } }],
    ["bad-argument", { op: "addPart", part: { kind: "chart", width: "wide" } }],
    ["bad-argument", { op: "addPart", part: { kind: "figure" }, at: 1 }],
    ["bad-argument", { op: "addPart", part: { kind: "figure" }, row: 9 }],
    ["bad-argument", { op: "addPart", part: { kind: "figure" }, index: 0 }],
    ["bad-argument", { op: "movePart", id: "now" }],
    ["bad-argument", { op: "movePart", id: "now", row: 0.5 }],
    ["bad-argument", { op: "setPart", id: "now", set: {} }],
    ["bad-argument", { op: "setPart", id: "now", set: { height: "tall" } }],
    ["bad-argument", { op: "setPart", id: "chart", set: { height: "huge" } }],
    [
      "bad-argument",
      { op: "setSizeRow", size: "wide", id: "now", fit: "auto" },
    ],
    ["bad-argument", { op: "setSizeRow", size: "phone", id: "now", fit: null }],
    ["bad-argument", { op: "moveSizeRow", size: "phone", id: "now", by: 2 }],
    ["bad-argument", { op: "setStep", id: "start", set: { marks: "goal" } }],
    ["bad-argument", { op: "setStep", id: "start", set: { emphasis: "off" } }],
    ["bad-argument", { op: "setStep", id: "start", set: { panels: "on" } }],
    ["bad-argument", { op: "setStep", id: "start", set: { colour: "red" } }],
    ["bad-argument", { op: "moveStep", id: "start", index: 2 }],
    ["duplicate-id", { op: "addPart", part: { kind: "figure", id: "chart" } }],
    ["duplicate-id", { op: "addStep", step: { id: "goal" } }],
    ["not-found", { op: "removePart", id: "nothing" }],
    ["not-found", { op: "setPart", set: { value: "total" } }],
    ["not-found", { op: "removeStep", id: "chart" }],
    ["no-room", { op: "movePart", id: "now", row: 0, at: 0 }],
    ["invalid", { op: "setPart", id: "now", set: { value: "median-ish" } }],
    ["invalid", { op: "setPart", id: "now", set: { nonsense: 1 } }],
    ["invalid", { op: "setStep", id: "start", set: { focus: "nothing" } }],
    ["invalid", { op: "setStep", id: "start", set: { marks: ["nothing"] } }],
    ["invalid", { op: "addPart", part: { kind: "figure", id: "Not An ID" } }],
  ];
  for (const [reason, operation] of cases) {
    const result = refusal(DRAWN, operation);
    assert.equal(
      result.reason,
      reason,
      `${JSON.stringify(operation)}: ${result.message}`,
    );
    assert.equal(result.index, 0);
  }
});

test("a list that is empty or too long, and a text that is no chart, are refused whole", () => {
  for (const operations of [undefined, [], {}]) {
    const result = applyChartOperations(DRAWN, operations);
    assert.equal(result.reason, "bad-argument");
    assert.equal(result.index, null);
  }
  const one = { op: "setText", slot: "note", text: "x" };
  assert.equal(
    applyChartOperations(DRAWN, Array(CHART_OPERATIONS_MAX).fill(one)).ok,
    true,
  );
  assert.equal(
    applyChartOperations(DRAWN, Array(CHART_OPERATIONS_MAX + 1).fill(one))
      .reason,
    "bad-argument",
  );
  assert.equal(refusal("chart: 1\n", one).reason, "unreadable");
  assert.equal(refusal("{{", one).reason, "unreadable");
});

test("every operation is in the argument table", () => {
  assert.deepEqual(CHART_OPERATION_NAMES, [
    "setText",
    "addPart",
    "setPart",
    "movePart",
    "removePart",
    "setSizeRow",
    "moveSizeRow",
    "resetSize",
    "addStep",
    "setStep",
    "moveStep",
    "removeStep",
  ]);
  for (const name of CHART_OPERATION_NAMES) {
    const result = applyChartOperations(DRAWN, [{ op: name }]);
    assert.equal(result.ok, false);
    assert.notEqual(result.reason, "unknown-op", name);
    assert.ok(CHART_OPERATION_ARGUMENTS[name].length > 0);
  }
});

test("operations keep the data block byte for byte", () => {
  // Spacing the YAML writer would change if the rows went through it.
  const typed = DRAWN.replace("[2026-01, 10]", "[2026-01,10]").replace(
    "[2026-02, 12]",
    "[ 2026-02 ,  12 ]",
  );
  const block = typed.slice(typed.indexOf("data:"), typed.indexOf("encoding:"));
  const { text, chart } = after(
    typed,
    { op: "addStep", step: { title: "One more" } },
    { op: "addPart", part: { kind: "text", text: "Because" } },
  );
  assert.ok(text.includes(block), text);
  assert.equal(chart.steps.length, 3);
});
