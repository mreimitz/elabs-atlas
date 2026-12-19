import assert from "node:assert/strict";
import test from "node:test";
import {
  CHART_OPERATIONS_MAX,
  CHART_OPERATION_ARGUMENTS,
  CHART_OPERATION_NAMES,
  applyChartOperations,
} from "../../server/managed/chart-operations.mjs";
import { partRows } from "../../src/chart/chart-arrange.mjs";
import { addMark, addPart } from "../../src/chart/chart-edit.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { filledRows, storedRows } from "../../src/spec/chart-formula.mjs";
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

test("DG-556: marks are added, changed and removed", () => {
  const { chart, text } = after(
    DRAWN,
    {
      op: "addMark",
      mark: {
        kind: "note",
        id: "why",
        at: { x: "2026-02" },
        text: "Sale",
        textAt: { x: "2026-01", y: 14 },
      },
    },
    { op: "setMark", id: "goal", set: { value: 13, label: "New goal" } },
    { op: "removeMark", id: "floor" },
  );
  assert.deepEqual(ids(chart.marks), ["goal", "why"]);
  assert.equal(chart.marks[0].value, 13);
  assert.equal(chart.marks[0].label, "New goal");
  assert.equal(chart.marks[1].at.x, "2026-02");
  assert.deepEqual(chart.marks[1].textAt, { x: "2026-01", y: 14 });
  assert.match(text, /^# Kept by every operation$/m);
  // Null gives the text its automatic place back, and what is left out stays.
  const freed = after(text, {
    op: "setMark",
    id: "why",
    set: { textAt: null },
  });
  assert.equal(freed.chart.marks[1].textAt ?? null, null);
  assert.equal(freed.chart.marks[1].text, "Sale");
});

test("DG-556: a mark without an ID or with fields left out starts as in the editor", () => {
  const { chart } = after(DRAWN, { op: "addMark", mark: { kind: "range" } });
  const editor = addMark(loadChart(DRAWN).chart, "range").chart;
  assert.deepEqual(chart.marks.at(-1), editor.marks.at(-1));
  const months = after(DRAWN, {
    op: "addMark",
    mark: { kind: "range", axis: "x", from: "2026-01", to: "2026-02" },
  }).chart.marks.at(-1);
  assert.deepEqual(
    [months.axis, months.from, months.to],
    ["x", "2026-01", "2026-02"],
  );
});

test("DG-556: a mark the chart cannot have is refused, and nothing changes", () => {
  const add = (mark) => ({ op: "addMark", mark });
  assert.equal(refusal(DRAWN, add({ kind: "arrow" })).reason, "bad-argument");
  assert.equal(
    refusal(DRAWN, add({ kind: "note", id: "goal" })).ok,
    false,
    "an ID in use",
  );
  assert.equal(
    refusal(DRAWN, add({ kind: "note", at: "2026-02" })).reason,
    "bad-argument",
  );
  for (const op of [
    { op: "setMark", id: "gone", set: { value: 1 } },
    { op: "removeMark", id: "gone" },
  ])
    assert.equal(refusal(DRAWN, op).reason, "not-found");
  // Columns draw lines and ranges, no notes; a donut draws no marks at all.
  const columns = DRAWN.replace("form: line", "form: columns");
  assert.equal(refusal(columns, add({ kind: "note" })).reason, "bad-argument");
  after(columns, add({ kind: "range" }));
  const bare = DRAWN.replace(/marks:\n(?: {2}- .*\n){2}emphasis: .*\n/, "");
  assert.match(
    refusal(bare.replace("form: line", "form: donut"), add({ kind: "range" }))
      .message,
    /draws no marks/,
  );
  assert.equal(refusal(CARDS, add({ kind: "range" })).ok, false);
});

test("DG-556: the window holds a part of the data; an end at its edge is stored open", () => {
  const window = (value) => ({ op: "setWindow", window: value });
  const part = after(DRAWN, window({ from: "2026-02", to: "2026-03" }));
  assert.equal(part.chart.window.from, "2026-02");
  assert.equal(part.chart.window.to ?? null, null);
  assert.equal(part.chart.data.rows.length, 3);
  assert.equal(after(part.text, window(null)).chart.window ?? null, null);
  assert.equal(
    after(part.text, window({ from: "2026-01" })).chart.window ?? null,
    null,
    "the whole of the data is no window",
  );
  assert.equal(refusal(DRAWN, window({ start: "2026-02" })).ok, false);
  assert.equal(refusal(DRAWN, window({ from: "2031-02" })).ok, false);
  assert.equal(refusal(CARDS, window({ from: "2026-02" })).ok, false);
});

test("DG-556: the emphasis is set; what is left out stays", () => {
  const { chart } = after(DRAWN, {
    op: "setEmphasis",
    emphasis: { mode: "off" },
  });
  assert.equal(chart.emphasis.mode, "off");
  assert.equal(
    refusal(DRAWN, { op: "setEmphasis", emphasis: { colour: "red" } }).ok,
    false,
  );
  assert.equal(
    refusal(CARDS, { op: "setEmphasis", emphasis: { mode: "off" } }).ok,
    false,
  );
  // DG-563: one value set apart; an x value the data does not have is refused.
  const picked = after(DRAWN, {
    op: "setEmphasis",
    emphasis: { mode: "pick", picks: [{ x: "2026-02" }] },
  });
  assert.deepEqual(picked.chart.emphasis.picks, [
    { series: null, x: "2026-02" },
  ]);
  assert.match(picked.text, /picks:/);
  assert.equal(
    refusal(DRAWN, {
      op: "setEmphasis",
      emphasis: { mode: "pick", picks: [{ x: "2031-02" }] },
    }).ok,
    false,
  );
});

test("DG-563: panels are set field by field and taken back with null", () => {
  const panels = (value) => ({ op: "setPanels", panels: value });
  const split = after(DRAWN, panels({ columns: 2, title: "{panel.name}" }));
  assert.equal(split.chart.panels.columns, 2);
  assert.equal(split.chart.panels.title, "{panel.name}");
  assert.equal(
    split.chart.panels.sharedScale,
    true,
    "the rest starts as the default",
  );
  assert.match(split.text, /^# Kept by every operation/);
  const shared = after(split.text, panels({ sharedScale: false }));
  assert.equal(shared.chart.panels.columns, 2, "what is left out stays");
  assert.equal(shared.chart.panels.sharedScale, false);
  assert.equal(after(shared.text, panels(null)).chart.panels ?? null, null);
  assert.equal(refusal(DRAWN, panels({ rows: 2 })).reason, "bad-argument");
  assert.equal(refusal(DRAWN, panels({ by: "gone" })).ok, false);
  assert.equal(refusal(CARDS, panels({ columns: 2 })).ok, false);
});

test("DG-563: a target per row is added as a mark on a column the chart does not draw", () => {
  const { chart } = after(
    DRAWN,
    { op: "addColumn", column: "plan", set: { label: "Plan" } },
    {
      op: "setData",
      rows: [
        ["2026-01", 10, 11],
        ["2026-02", 12, 12],
        ["2026-03", 15, 14],
      ],
    },
    { op: "addMark", mark: { kind: "target", id: "plan", column: "plan" } },
  );
  assert.deepEqual(chart.marks.at(-1), {
    id: "plan",
    kind: "target",
    column: "plan",
    label: "",
  });
  assert.equal(
    refusal(DRAWN, {
      op: "addMark",
      mark: { kind: "target", column: "orders" },
    }).ok,
    false,
    "a column the chart draws is no target",
  );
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
    "addMark",
    "setMark",
    "removeMark",
    "setEmphasis",
    "setWindow",
    "setPanels",
    "setTable",
    "setMap",
    "setTree",
    "setData",
    "addRows",
    "removeRow",
    "setCell",
    "addColumn",
    "setColumn",
    "removeColumn",
    "setRole",
    "setLanguage",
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

// DG-559 milestone 4: the data, the use of its columns and the language.

const TABLE = `# Kept by every operation
chart: 1
title: Revenue
form: columns
data:
  columns:
    - { key: month, label: Month, type: date, format: { style: month } }
    - { key: region, label: Region, type: text }
    # Before tax
    - { key: revenue, label: Revenue, type: number, unit: EUR, format: { style: grouped } }
    - { key: cost, label: Cost, type: number, unit: EUR }
    - { key: gain, label: Gain, type: number, formula: revenue - cost }
  rows:
    - [2026-01, North, 10, 4] # first month
    - [2026-02, North, 12, 5]
encoding: { x: month, y: [revenue, cost] }
text:
  headline: { text: Revenue rose } # agreed
parts:
  - { id: chart, kind: chart, width: full }
`;
const column = (chart, key) =>
  chart.data.columns.find((item) => item.key === key);

test("the table fixture is a valid chart", () => {
  const { chart, diagnostics } = loadChart(TABLE);
  assert.ok(chart, JSON.stringify(diagnostics));
});

test("setData with rows alone keeps the columns, their formulas and the comments", () => {
  const { chart, text } = after(TABLE, {
    op: "setData",
    rows: [
      ["2026-01", "North", 10, 4],
      ["2026-02", "North", 20, 5],
      ["2026-03", "North", null, 6],
    ],
  });
  assert.deepEqual(chart.data.rows, [
    ["2026-01", "North", 10, 4, 6],
    ["2026-02", "North", 20, 5, 15],
    ["2026-03", "North", null, 6, null],
  ]);
  assert.deepEqual(chart.encoding.y, ["revenue", "cost"]);
  assert.match(text, /^# Kept by every operation$/m);
  assert.match(text, /^ {4}# Before tax$/m);
  assert.match(text, / # first month$/m);
  assert.match(text, /\{ text: Revenue rose \} # agreed$/m);
});

test("setData with columns keeps what a column of the same key leaves out, and the uses that remain", () => {
  const { chart } = after(TABLE, {
    op: "setData",
    columns: [
      { key: "month", type: "date" },
      { key: "revenue", type: "number", unit: "USD" },
      { key: "staff", type: "number", label: "Staff" },
      { key: "each", type: "number", formula: "revenue / staff" },
    ],
    rows: [
      ["2026-01", 10, 2],
      ["2026-02", 12, 3],
    ],
  });
  assert.equal(column(chart, "month").label, "Month");
  assert.deepEqual(column(chart, "month").format, { style: "month" });
  assert.equal(column(chart, "revenue").label, "Revenue");
  assert.equal(column(chart, "revenue").unit, "USD");
  assert.deepEqual(column(chart, "revenue").format, { style: "grouped" });
  assert.deepEqual(chart.encoding.y, ["revenue"]);
  assert.equal(chart.encoding.x, "month");
  assert.deepEqual(
    chart.data.rows.map((row) => row[3]),
    [5, 4],
  );
});

test("rows are added at the end or before a row, and removed; cells are set", () => {
  const added = after(
    TABLE,
    { op: "addRows", rows: [["2026-03", "North", 15, 6]] },
    { op: "addRows", rows: [["2025-12", "North", 9, 4]], row: 0 },
  );
  assert.deepEqual(
    added.chart.data.rows.map((row) => [row[0], row[4]]),
    [
      ["2025-12", 5],
      ["2026-01", 6],
      ["2026-02", 7],
      ["2026-03", 9],
    ],
  );
  const { chart, text } = after(
    TABLE,
    { op: "setCell", row: 0, column: "revenue", value: 11 },
    { op: "removeRow", row: 1 },
  );
  assert.deepEqual(chart.data.rows, [["2026-01", "North", 11, 4, 7]]);
  assert.match(text, /\[ ?2026-01, North, 11, 4 ?\] # first month$/m);
});

test("a column is added, worked out from the others, changed and removed", () => {
  const { chart } = after(
    TABLE,
    {
      op: "addColumn",
      column: "margin",
      set: { label: "Margin", unit: "%", formula: "{gain} / {revenue} * 100" },
    },
    {
      op: "setColumn",
      column: "margin",
      set: { format: { style: "plain", decimals: 1 } },
    },
    { op: "setColumn", column: "cost", set: { label: "Costs", unit: null } },
  );
  assert.equal(column(chart, "margin").formula, "{gain} / {revenue} * 100");
  assert.equal(column(chart, "margin").unit, "%");
  assert.deepEqual(column(chart, "margin").format, {
    style: "plain",
    decimals: 1,
  });
  assert.equal(chart.data.rows[0][5], 60);
  assert.equal(column(chart, "cost").label, "Costs");
  assert.equal(column(chart, "cost").unit, null);

  const plain = after(
    TABLE,
    { op: "setColumn", column: "gain", set: { type: "number" } },
    { op: "setColumn", column: "region", set: { type: "text", label: "Area" } },
  ).chart;
  assert.equal(column(plain, "gain").formula, "revenue - cost");
  assert.equal(column(plain, "region").label, "Area");

  const freed = after(
    TABLE,
    { op: "setColumn", column: "gain", set: { formula: null } },
    { op: "setRole", column: "cost", role: "y", on: false },
    { op: "removeColumn", column: "cost" },
  ).chart;
  assert.equal(column(freed, "cost"), undefined);
  assert.equal(column(freed, "gain").formula, undefined);
  assert.deepEqual(freed.data.rows[0], ["2026-01", "North", 10, 6]);
});

test("setRole gives a column a use and takes it away, as the data view does", () => {
  const { chart, text } = after(
    TABLE,
    { op: "setRole", column: "gain", role: "y" },
    { op: "setRole", column: "cost", role: "y", on: false },
  );
  assert.deepEqual(chart.encoding.y, ["revenue", "gain"]);
  assert.match(text, /^encoding: \{ x: month, y: \[ ?revenue, gain ?\] \}$/m);
  const named = after(TABLE, {
    op: "setRole",
    column: "region",
    role: "series",
  }).chart;
  assert.equal(named.encoding.series, "region");
  const refused = refusal(TABLE, {
    op: "setRole",
    column: "region",
    role: "y",
  });
  assert.equal(refused.reason, "bad-argument");
  assert.match(refused.message, /"region" can be x, series/);
});

test("setLanguage sets the language and takes it back", () => {
  const german = after(TABLE, { op: "setLanguage", language: "de" });
  assert.equal(german.chart.language, "de");
  const none = after(german.text, { op: "setLanguage", language: null });
  assert.equal(none.chart.language ?? null, null);
});

test("data operations that cannot be applied are refused with their reason, never thrown", () => {
  const cases = [
    ["bad-argument", { op: "setData" }],
    ["bad-argument", { op: "setData", rows: "2026-01" }],
    ["bad-argument", { op: "setData", rows: [] }],
    ["bad-argument", { op: "setData", rows: ["2026-01"] }],
    ["bad-argument", { op: "setData", rows: [["2026-01", "North", 1]] }],
    ["bad-argument", { op: "setData", rows: [["2026-01", "N", 1, 2, 3]] }],
    ["bad-argument", { op: "setData", rows: [["2026-01", {}, 1, 2]] }],
    ["bad-argument", { op: "setData", columns: [], rows: [[1]] }],
    ["bad-argument", { op: "setData", columns: [null], rows: [[1]] }],
    ["bad-argument", { op: "setData", columns: [{ key: "a" }], rows: [[1]] }],
    [
      "bad-argument",
      {
        op: "setData",
        columns: [{ key: "a", type: "number", colour: "red" }],
        rows: [[1]],
      },
    ],
    [
      "bad-argument",
      {
        op: "setData",
        columns: [{ key: "a", type: "number", formula: 4 }],
        rows: [[]],
      },
    ],
    ["bad-argument", { op: "addRows", rows: [["2026-03", "N", 1, 2]], row: 9 }],
    ["bad-argument", { op: "removeRow", row: 2 }],
    ["bad-argument", { op: "setCell", row: 0, column: "revenue" }],
    ["bad-argument", { op: "setCell", row: 5, column: "revenue", value: 1 }],
    [
      "bad-argument",
      { op: "setCell", row: 0, column: "revenue", value: "1,250" },
    ],
    ["bad-argument", { op: "addColumn", column: "x1" }],
    ["bad-argument", { op: "addColumn", set: { label: "X" } }],
    ["bad-argument", { op: "addColumn", column: "x1", set: { type: "text" } }],
    ["bad-argument", { op: "setColumn", column: "cost", set: {} }],
    ["bad-argument", { op: "setColumn", column: "cost", set: { label: 4 } }],
    [
      "bad-argument",
      { op: "setColumn", column: "cost", set: { type: "bool" } },
    ],
    ["bad-argument", { op: "setColumn", column: "cost", set: { format: "a" } }],
    [
      "bad-argument",
      { op: "setColumn", column: "cost", set: { type: "text", formula: "1" } },
    ],
    ["bad-argument", { op: "setRole", column: "cost", role: "size" }],
    ["bad-argument", { op: "setRole", column: "cost", role: "y", on: "no" }],
    ["bad-argument", { op: "setLanguage" }],
    ["bad-argument", { op: "setLanguage", language: "xx" }],
    ["duplicate-id", { op: "addColumn", column: "cost", set: { label: "X" } }],
    ["not-found", { op: "setColumn", column: "tax", set: { label: "Tax" } }],
    ["not-found", { op: "setCell", row: 0, column: "tax", value: 1 }],
    ["not-found", { op: "removeColumn" }],
    ["not-found", { op: "setRole", column: "toString", role: "y" }],
    ["invalid", { op: "setData", rows: [["2026-13", "North", 1, 2]] }],
    ["invalid", { op: "setData", rows: [["2026-01", "North", "a", 2]] }],
    ["invalid", { op: "setCell", row: 0, column: "gain", value: 1 }],
    ["invalid", { op: "addColumn", column: "Not A Key", set: { label: "X" } }],
    [
      "invalid",
      { op: "setColumn", column: "gain", set: { formula: "{gain}" } },
    ],
    ["invalid", { op: "setColumn", column: "region", set: { unit: "EUR" } }],
    [
      "invalid",
      { op: "setColumn", column: "cost", set: { format: { style: "month" } } },
    ],
    ["invalid", { op: "removeColumn", column: "cost" }],
    ["invalid", { op: "setRole", column: "month", role: "x", on: false }],
  ];
  for (const [reason, operation] of cases) {
    const result = refusal(TABLE, operation);
    assert.equal(
      result.reason,
      reason,
      `${JSON.stringify(operation)}: ${result.message}`,
    );
    assert.equal(result.index, 0);
  }
});

test("DG-596 M7: a formula in the old chart language is refused with its conversion", () => {
  const result = refusal(TABLE, {
    op: "setColumn",
    column: "gain",
    set: { formula: "revenue / total(revenue, month) * 100" },
  });
  assert.equal(result.reason, "old-formula-syntax");
  assert.equal(result.index, 0);
  assert.equal(
    result.suggestion,
    "{revenue} / SUM(ALLROWS({revenue}, {month})) * 100",
  );
  assert.match(result.message, /old chart language/);
  // Neither language reads it: refused as invalid, without a suggestion.
  const neither = refusal(TABLE, {
    op: "setColumn",
    column: "gain",
    set: { formula: "revenue -" },
  });
  assert.equal(neither.reason, "invalid");
  assert.equal(neither.suggestion, undefined);
});

test("DG-596 M7: an old formula whose conversion names no column gets no suggestion, only the language's refusal", () => {
  for (const operation of [
    { op: "setColumn", column: "gain", set: { formula: "foo - 1" } },
    { op: "addColumn", column: "more", set: { formula: "foo - 1" } },
    // Conversions the column's own rules refuse: a text column in arithmetic, its own result.
    { op: "setColumn", column: "gain", set: { formula: "region + 1" } },
    { op: "setColumn", column: "gain", set: { formula: "gain + 1" } },
  ]) {
    const result = refusal(TABLE, operation);
    assert.notEqual(result.reason, "old-formula-syntax", operation.op);
    assert.equal(result.suggestion, undefined, operation.op);
    assert.equal(result.reason, "invalid", operation.op);
    if (operation.set.formula === "foo - 1")
      assert.match(JSON.stringify(result), /foo/, operation.op);
  }
});

test("a formula over the length limit is refused, however many terms it has", () => {
  const formula = Array(5000).fill("cost").join("+");
  for (const operation of [
    { op: "addColumn", column: "much", set: { formula } },
    { op: "setColumn", column: "gain", set: { formula } },
  ]) {
    const result = refusal(TABLE, operation);
    assert.equal(result.reason, "invalid");
    assert.match(result.message, /24,999 characters; the limit is 1,000/);
  }
  // The digest of a stored chart nobody has checked: its cells are empty, the others stay.
  assert.deepEqual(
    filledRows(
      [
        { key: "cost", type: "number" },
        { key: "much", type: "number", formula },
      ],
      [[4]],
    ),
    [[4, null]],
  );
});

test("a card chart's data changes like a drawn chart's, for every card starter", () => {
  for (const [name, text] of Object.entries(CHART_CARD_STARTERS)) {
    const { columns, rows } = loadChart(text).chart.data;
    const at = columns.findIndex((item) => item.type === "number");
    const column = columns[at].key;
    const stored = storedRows(columns, rows);
    assert.equal(
      after(text, { op: "setData", rows: stored }).text,
      text,
      `${name}: the same rows leave the text alone`,
    );
    const { chart } = after(
      text,
      { op: "addRows", rows: [stored.at(-1)] },
      { op: "removeRow", row: 0 },
      { op: "setCell", row: 0, column, value: 5 },
      { op: "addColumn", column: "twice", set: { formula: `{${column}} * 2` } },
    );
    assert.equal(chart.data.rows.length, rows.length, name);
    assert.equal(chart.data.rows[0][at], 5, name);
    assert.equal(chart.data.rows[0].at(-1), 10, name);
    assert.deepEqual(chart.measures, loadChart(text).chart.measures, name);
  }
});

test("what a card chart does not have is refused in plain words", () => {
  const text = CHART_CARD_STARTERS["target-bullet"];
  for (const [operation, message] of [
    [{ op: "setRole", column: "revenue", role: "y" }, /measures name/],
    [{ op: "setLanguage", language: "de" }, /no language/],
    [
      {
        op: "setColumn",
        column: "revenue",
        set: { format: { style: "grouped" } },
      },
      /does not read a column's format/,
    ],
  ]) {
    const result = refusal(text, operation);
    assert.equal(result.reason, "bad-argument", operation.op);
    assert.match(result.message, message);
  }
  const used = refusal(text, { op: "removeColumn", column: "revenue" });
  assert.equal(used.reason, "invalid");
  assert.match(used.message, /no column `revenue`/);
});

test("each limit of the data is refused with a plain message", () => {
  const day = (at) =>
    new Date(Date.UTC(2000, 0, 1 + at)).toISOString().slice(0, 10);
  const rows = (count, name = "North") =>
    Array.from({ length: count }, (_, at) => [day(at), name, at, 1]);
  assert.equal(
    after(TABLE, { op: "setData", rows: rows(5000) }).chart.data.rows.length,
    5000,
  );
  const over = refusal(TABLE, { op: "setData", rows: rows(5001) });
  assert.equal(over.reason, "too-large");
  assert.match(over.message, /5,001 rows.*at most 5,000/);
  const added = refusal(
    TABLE,
    { op: "setData", rows: rows(4999) },
    {
      op: "addRows",
      rows: [
        ["2020-01-01", "North", 1, 1],
        ["2020-01-02", "North", 1, 1],
      ],
    },
  );
  assert.equal(added.reason, "too-large");
  assert.equal(added.index, 1);
  assert.match(added.message, /5,001 rows/);
  const wide = refusal(TABLE, {
    op: "setData",
    columns: Array.from({ length: 51 }, (_, at) => ({
      key: `c${at}`,
      type: "number",
    })),
    rows: [Array(51).fill(1)],
  });
  assert.equal(wide.reason, "too-large");
  assert.match(wide.message, /51 columns.*at most 50/);
  // Within the rows and the cells, past the bytes of one chart.
  const heavy = refusal(TABLE, {
    op: "setData",
    rows: rows(5000, "N".repeat(200)),
  });
  assert.equal(heavy.reason, "too-large");
  assert.equal(heavy.index, null);
  assert.match(
    heavy.message,
    /bytes.*at most 1,000,000.*fewer rows or columns/,
  );
  const cell = refusal(TABLE, {
    op: "setCell",
    row: 0,
    column: "region",
    value: "N".repeat(201),
  });
  assert.equal(cell.diagnostics[0].code, "capacity-exceeded");
  assert.match(cell.message, /201 characters; the limit is 200/);
});
