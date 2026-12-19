/**
 * DG-565: the driver tree (src/spec/chart-tree.mjs, contract docs/chart-format.md "tree"). How a
 * tree is read from the grid and what it refuses, how parents are worked out, where an authored
 * parent disagrees with its items, the round trip of the `tree` field, and the drawing model the
 * sheet draws (src/chart/chart-tree-model.mjs).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import {
  TREE_LIMITS,
  operatorOf,
  largestDriver,
  readTree,
  treeMismatches,
  treeOfChart,
} from "../../src/spec/chart-tree.mjs";
import { treeDrawing } from "../../src/chart/chart-tree-model.mjs";
import {
  TREE_CARD,
  treeCardWidth,
  treeSpan,
} from "../../src/chart/chart-tree-fit.mjs";
import { CHART_FORM_STARTERS } from "../../src/spec/chart-starters.mjs";
import { applyChartOperations } from "../../server/managed/chart-operations.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";
import {
  computeChartValues,
  fillChartText,
  headlineSuggestions,
} from "../../src/spec/chart-values.mjs";

const TEXT = `chart: 1
title: Profit
form: driver-tree
data:
  columns:
    - { key: item, label: Item, type: text }
    - { key: parent, label: Parent, type: text }
    - { key: op, label: Operator, type: text }
    - { key: y2024, label: "2024", type: number }
    - { key: y2025, label: "2025", type: number }
  rows:
    - [Profit, "", "", null, null]
    - [Revenue, Profit, "+", null, null]
    - [Costs, Profit, "-", 60, 70]
    - [Units, Revenue, "", 100, 110]
    - [Price, Revenue, "x", 1.2, 1.25]
encoding: { x: item, y: [y2024, y2025] }
tree: { parent: parent, operator: op }
parts: [{ id: main, kind: chart }]
`;

const load = (text = TEXT) => {
  const result = loadChart(text);
  assert.deepEqual(result.diagnostics, []);
  return result.chart;
};

/** readTree over plain rows [name, parent, operator, ...values]. */
const read = (rows) =>
  readTree(rows, { x: 0, parent: 1, operator: 2, unit: -1, values: [3] });
const messages = (rows) => read(rows).problems.map((item) => item.message);

test("operators: + − × ÷ and their typed forms; an empty one is neutral", () => {
  assert.equal(operatorOf("+")?.kind, "add");
  assert.equal(operatorOf("-")?.sign, -1);
  assert.equal(operatorOf("−")?.symbol, "−");
  for (const typed of ["×", "*", "x"])
    assert.equal(operatorOf(typed)?.symbol, "×", typed);
  for (const typed of ["÷", "/"]) {
    assert.equal(operatorOf(typed)?.kind, "multiply", typed);
    assert.equal(operatorOf(typed)?.sign, -1, typed);
  }
  assert.equal(operatorOf("")?.kind, null);
  assert.equal(operatorOf("%"), null);
});

test("parents with empty cells are worked out from their items, level by level", () => {
  const tree = treeOfChart(load());
  // Revenue = Units × Price; Profit = Revenue − Costs.
  assert.deepEqual(tree.shown, [
    [60, 67.5],
    [120, 137.5],
    [60, 70],
    [100, 110],
    [1.2, 1.25],
  ]);
  assert.deepEqual(treeMismatches(tree), []);
});

test("a parent's own value is checked against its items, within half a percent", () => {
  const off = load(
    TEXT.replace('[Profit, "", "", null, null]', '[Profit, "", "", 60, 68]'),
  );
  assert.deepEqual(treeMismatches(treeOfChart(off)), [
    { item: 0, row: 0, name: "Profit", period: "y2025", own: 68, made: 67.5 },
  ]);
  const close = load(
    TEXT.replace('[Profit, "", "", null, null]', '[Profit, "", "", 60, 67.6]'),
  );
  assert.equal(TREE_LIMITS.tolerance, 0.005);
  assert.deepEqual(treeMismatches(treeOfChart(close)), []);
});

test("a gap in an item leaves its parent empty; division by zero too", () => {
  const gap = treeOfChart(
    load(
      TEXT.replace(
        '[Costs, Profit, "-", 60, 70]',
        '[Costs, Profit, "-", null, 70]',
      ),
    ),
  );
  assert.deepEqual(gap.shown[0], [null, 67.5]);
  const rows = [
    ["Rate", "", "", null],
    ["Done", "Rate", "", 5],
    ["All", "Rate", "÷", 0],
  ];
  assert.deepEqual(read(rows).problems, []);
});

test("the tree refuses what it cannot add up, naming the row", () => {
  assert.match(
    messages([
      ["A", "", "", 1],
      ["A", "", "", 2],
    ])[0],
    /named twice/,
  );
  assert.match(
    messages([
      ["A", "", "", 1],
      ["B", "A", "%", 2],
    ])[0],
    /no operator/,
  );
  assert.match(
    messages([
      ["A", "", "", 1],
      ["B", "C", "", 2],
    ])[0],
    /no item of the tree/,
  );
  assert.match(
    messages([
      ["A", "", "", 1],
      ["B", "B", "", 2],
    ]).join(" "),
    /names itself/,
  );
  assert.match(
    messages([
      ["A", "", "", 1],
      ["B", "", "", 2],
    ])[0],
    /one top item/,
  );
  assert.match(
    messages([
      ["A", "B", "", 1],
      ["B", "A", "", 2],
    ]).join(" "),
    /part of a loop/,
  );
  assert.match(
    messages([
      ["A", "", "", 1],
      ["B", "A", "+", 2],
      ["C", "A", "×", 3],
    ])[0],
    /both add and multiply/,
  );
  // An empty operator takes its siblings' kind: a product needs none on its first item.
  assert.deepEqual(
    messages([
      ["A", "", "", null],
      ["B", "A", "", 2],
      ["C", "A", "×", 3],
    ]),
    [],
  );
  const many = [["Top", "", "", 1]];
  for (let n = 0; n < TREE_LIMITS.items; n += 1)
    many.push([`I${n}`, "Top", "", 1]);
  assert.match(messages(many).join(" "), /at most 60 items/);
  assert.equal(
    read([
      ["A", "", "", 1],
      ["B", "C", "", 2],
    ]).problems[0].row,
    1,
  );
});

test("the tree field round-trips and drops its defaults", () => {
  const chart = load();
  assert.deepEqual(chart.tree, {
    parent: "parent",
    operator: "op",
    unit: null,
    direction: "down",
  });
  const again = loadChart(serializeChart(chart));
  assert.deepEqual(again.diagnostics, []);
  assert.deepEqual(again.chart.tree, chart.tree);
  assert.match(
    serializeChart(chart),
    /tree:\n\s+parent: parent\n\s+operator: op\n/,
  );
  assert.doesNotMatch(serializeChart(chart), /direction/);
});

test("a tree field outside a driver tree, or a driver tree without one, is refused", () => {
  const codes = (text) => loadChart(text).diagnostics.map((item) => item.code);
  assert.ok(
    codes(TEXT.replace("form: driver-tree", "form: bars")).includes(
      "unknown-prop",
    ),
  );
  assert.ok(
    codes(
      TEXT.replace("tree: { parent: parent, operator: op }\n", ""),
    ).includes("missing-prop"),
  );
  assert.ok(
    codes(TEXT.replace("parent: parent,", "parent: item,")).includes(
      "bad-encoding",
    ),
  );
  assert.ok(
    codes(TEXT.replace("parent: parent,", "parent: y2024,")).includes(
      "bad-column-type",
    ),
  );
  // A tree has no series: each row is one item.
  assert.deepEqual(
    codes(
      TEXT.replace(
        "encoding: { x: item, y: [y2024, y2025] }",
        "encoding: { x: item, y: y2024, series: parent }",
      ),
    ),
    ["bad-encoding"],
  );
});

test("the drawing: cards top down, operators on the connectors, the tree read aloud", () => {
  const drawing = treeDrawing(load());
  assert.equal(drawing.direction, "tb");
  assert.equal(drawing.root?.name, "Profit");
  assert.deepEqual(
    drawing.root?.children?.map((node) => node.name),
    ["Revenue", "Costs"],
  );
  const by = Object.fromEntries(drawing.items.map((item) => [item.name, item]));
  assert.equal(by.Profit.operator, null);
  assert.equal(
    by.Revenue.operator,
    null,
    "a plain first item of a sum carries none",
  );
  assert.equal(by.Costs.operator, "−");
  assert.equal(by.Units.operator, null);
  assert.equal(by.Price.operator, "×");
  assert.equal(by.Profit.computed, true);
  assert.equal(by.Costs.computed, false);
  assert.equal(by.Profit.trend, "up");
  assert.equal(by.Profit.points.length, 2);
  assert.equal(drawing.lines[0], by.Profit.line);
  assert.match(
    by.Profit.line,
    /^Profit = Revenue − Costs: 67\.5, \+7\.5 since 2024$/,
  );
  assert.match(
    drawing.description,
    /^Driver tree of 5 items\. Largest driver: Units, \+12\.0 on Profit since 2024\. Profit = /,
  );
  const right = treeDrawing(
    load(TEXT.replace("operator: op }", "operator: op, direction: right }")),
  );
  assert.equal(right.direction, "lr");
});

test("the cards narrow so the whole open tree fits the sheet, within the card's bounds", () => {
  // The sample: Units and Price under Revenue, Costs beside Revenue.
  const drawing = treeDrawing(load());
  assert.deepEqual(treeSpan(drawing.root), { across: 1.5, levels: 2 });
  assert.equal(treeCardWidth(drawing, 2000), TREE_CARD.width);
  // 2.5 cards, 1.5 gaps of 24 px and a margin of 16 px each side across 400 px.
  assert.equal(treeCardWidth(drawing, 400), Math.floor((400 - 36 - 32) / 2.5));
  assert.equal(treeCardWidth(drawing, 100), TREE_CARD.least);
  // The starter: five items at the bottom, two families a quarter step further apart.
  const starter = treeDrawing(
    loadChart(CHART_FORM_STARTERS["driver-tree"]).chart,
  );
  assert.deepEqual(treeSpan(starter.root), { across: 4.25, levels: 2 });
  const width = treeCardWidth(starter, 900);
  assert.ok(width < TREE_CARD.width && width >= TREE_CARD.lined);
  assert.ok(5.25 * width + 4.25 * 24 + 32 <= 900, "the starter fits 900 px");
  // Grown to the right, the levels share the width: three cards and two gaps of 72 px.
  const right = treeDrawing(
    load(TEXT.replace("operator: op }", "operator: op, direction: right }")),
  );
  assert.equal(
    treeCardWidth(right, 600),
    Math.floor((600 - 32 - 16 - 144) / 3),
  );
  // Nothing drawn or not measured: the full card.
  assert.equal(treeCardWidth({ ...drawing, root: null }, 400), TREE_CARD.width);
  assert.equal(treeCardWidth(drawing, 0), TREE_CARD.width);
});

test("the sheet draws a driver tree as a tree, with its text alternative", () => {
  const model = chartSheetModel(load(), { width: "full" });
  assert.ok(model.plot.tree);
  assert.match(model.plot.panels[0].description, /^Driver tree of 5 items/);
});

test("editing: the tree is set, patched, let go with its form, and read again on the way back", async () => {
  const edit = await import("../../src/chart/chart-edit.mjs");
  const chart = load();
  const right = edit.patchTree(chart, { direction: "right" });
  assert.deepEqual(right.diagnostics, []);
  assert.equal(right.chart.tree.direction, "right");
  assert.equal(right.chart.tree.parent, "parent");
  // Taking the operator column away from the tree leaves the column in the data.
  const plain = edit.patchTree(chart, { operator: undefined });
  assert.equal(plain.chart.tree.operator, null);
  assert.equal(plain.chart.data.columns.length, 5);
  // A tree is refused on any other form, and one naming a missing column is refused whole.
  const asBars = edit.setForm(chart, "bars");
  assert.deepEqual(asBars.diagnostics, []);
  assert.equal(asBars.chart.tree ?? null, null);
  assert.deepEqual(
    edit
      .setTree(asBars.chart, { parent: "parent" })
      .diagnostics.map((d) => d.code),
    ["bad-encoding"],
  );
  assert.ok(edit.setTree(chart, { parent: "nope" }).diagnostics.length > 0);
  // Back to the driver tree: the parent and operator columns are found again.
  const back = edit.setForm(asBars.chart, "driver-tree");
  assert.deepEqual(back.diagnostics, []);
  assert.equal(back.chart.tree.parent, "parent");
  assert.equal(back.chart.tree.operator, "op");
  // Data without a parent column: the change is refused and says what to add.
  const flat = edit.setForm(
    edit.removeColumn(asBars.chart, 1).chart,
    "driver-tree",
  );
  assert.equal(flat.chart, null);
  assert.match(flat.diagnostics[0].message, /naming each item's parent/);
  // Removing the operator column lets the tree's operator go; the tree still draws.
  const without = edit.removeColumn(chart, 2);
  assert.deepEqual(without.diagnostics, []);
  assert.equal(without.chart.tree.operator, null);
});

test("MCP's setTree writes the tree's columns and direction; a stray field or another form refuses", () => {
  const set = applyChartOperations(TEXT, [
    { op: "setTree", tree: { parent: "parent", direction: "right" } },
  ]);
  assert.equal(set.ok, true, set.message);
  assert.match(set.text, /^tree: \{ parent: parent, direction: right \}$/m);
  for (const [source, tree] of [
    [TEXT, { colour: "red" }],
    [TEXT, { parent: "nope" }],
    [TEXT, {}],
    [
      TEXT.replace("form: driver-tree", "form: bars").replace(
        /^tree:.*\n/m,
        "",
      ),
      { parent: "parent" },
    ],
  ]) {
    const refused = applyChartOperations(source, [{ op: "setTree", tree }]);
    assert.equal(refused.ok, false, JSON.stringify(tree));
    assert.equal("text" in refused, false);
  }
});

const RULED = TEXT.replace(
  "parts:",
  "emphasis: { mode: rule, rule: largest-driver }\nparts:",
);

test("the largest driver: the leaf whose own change moves the top item most", () => {
  // Profit = Units × Price − Costs. From 2024 alone: Units 100 → 110 makes Profit +12,
  // Price 1.2 → 1.25 +5, Costs 60 → 70 −10.
  const driver = largestDriver(treeOfChart(load()));
  assert.deepEqual(driver, {
    index: 3,
    name: "Units",
    effect: 12,
    from: 100,
    to: 110,
    top: "Profit",
  });
  // A larger fall wins over a smaller rise: the size counts, not the sign.
  const costs = largestDriver(
    treeOfChart(
      load(
        TEXT.replace(
          '[Costs, Profit, "-", 60, 70]',
          '[Costs, Profit, "-", 60, 80]',
        ),
      ),
    ),
  );
  assert.equal(costs?.name, "Costs");
  assert.equal(costs?.effect, -20);
  // An authored parent value plays no part: the leaves alone make the top item.
  const typed = largestDriver(
    treeOfChart(
      load(
        TEXT.replace(
          '[Profit, "", "", null, null]',
          '[Profit, "", "", 60, 67.5]',
        ),
      ),
    ),
  );
  assert.equal(typed?.name, "Units");
  // The starter: more orders moved profit most.
  const starter = largestDriver(
    treeOfChart(loadChart(CHART_FORM_STARTERS["driver-tree"]).chart),
  );
  assert.deepEqual(
    [starter?.name, starter?.effect, starter?.top],
    ["Orders", 520, "Profit"],
  );
});

test("the largest driver: ties go to the first row; none without a change, a period or a start", () => {
  const tree = (rows, values = [3, 4]) =>
    largestDriver({
      ...readTree(rows, {
        x: 0,
        parent: 1,
        operator: 2,
        unit: -1,
        values,
      }),
      periods: values.map(String),
    });
  const tie = tree([
    ["Top", "", "", null, null],
    ["A", "Top", "+", 1, 2],
    ["B", "Top", "+", 5, 6],
  ]);
  assert.equal(tie?.name, "A");
  assert.equal(tie?.effect, 1);
  // Nothing moved.
  assert.equal(
    tree([
      ["Top", "", "", null, null],
      ["A", "Top", "+", 1, 1],
    ]),
    null,
  );
  // One period: no change to measure.
  assert.equal(
    tree(
      [
        ["Top", "", "", null],
        ["A", "Top", "+", 1],
      ],
      [3],
    ),
    null,
  );
  // An empty first value the top item needs: no start to measure from.
  assert.equal(
    tree([
      ["Top", "", "", null, null],
      ["A", "Top", "+", null, 2],
      ["B", "Top", "+", 5, 6],
    ]),
    null,
  );
  // A leaf with no latest value is passed over; the others still count.
  assert.equal(
    tree([
      ["Top", "", "", null, null],
      ["A", "Top", "+", 1, null],
      ["B", "Top", "+", 5, 6],
    ])?.name,
    "B",
  );
  // Dividing by a driver that reaches zero leaves its effect out.
  assert.equal(
    tree([
      ["Top", "", "", null, null],
      ["A", "Top", "", 10, 11],
      ["B", "Top", "/", 2, 0],
    ])?.name,
    "A",
  );
  // A tree with a problem has none.
  assert.equal(
    tree([
      ["Top", "", "", null, null],
      ["A", "Nope", "+", 1, 2],
    ]),
    null,
  );
});

test("the rule largest-driver sets the driver's card apart and names it in a text", () => {
  const chart = load(RULED);
  const values = computeChartValues(chart);
  assert.deepEqual(values.emphasis.marks, [
    // The whole item, every period: no one value.
    { series: null, x: "Units", value: null },
  ]);
  assert.equal(values.emphasis.name, "Units");
  assert.deepEqual(
    fillChartText(
      "{driver.name} moved {driver.top} most, by {driver.effect}; {emphasis.name}",
      values,
    ),
    // The chart's own decimals, as every placeholder: a price of 1.25 gives two.
    { text: "Units moved Profit most, by +12.00; Units", unresolved: [] },
  );
  const drawing = treeDrawing(chart);
  assert.equal(drawing.emphasis, true);
  assert.deepEqual(
    drawing.items.filter((item) => item.emphasised).map((item) => item.name),
    ["Units"],
  );
  // A pick by x sets apart another card; with no emphasis none is.
  const picked = treeDrawing(
    load(
      TEXT.replace(
        "parts:",
        "emphasis: { mode: pick, picks: [{ x: Costs }] }\nparts:",
      ),
    ),
  );
  assert.deepEqual(
    picked.items.filter((item) => item.emphasised).map((item) => item.name),
    ["Costs"],
  );
  const plain = treeDrawing(load());
  assert.equal(plain.emphasis, false);
  // The headline offered names the driver, and reads true for the data now.
  assert.deepEqual(headlineSuggestions(chart), [
    {
      text: "{driver.name} moved {driver.top} most, by {driver.effect}",
      reads: "Units moved Profit most, by +12.00",
    },
  ]);
  // In another language the same placeholders hold.
  assert.match(
    headlineSuggestions(
      load(
        RULED.replace("form: driver-tree", "form: driver-tree\nlanguage: de"),
      ),
    )[0].text,
    /^\{driver\.name\} bewegte \{driver\.top\} am stärksten/,
  );
});

test("largest-driver belongs to the driver tree: refused elsewhere, let go when the form changes", async () => {
  const codes = (text) => loadChart(text).diagnostics.map((item) => item.code);
  assert.deepEqual(codes(RULED), []);
  const bars = `chart: 1
title: Sales
form: bars
data:
  columns:
    - { key: region, label: Region, type: text }
    - { key: sales, label: Sales, type: number }
  rows:
    - [North, 3]
    - [South, 5]
encoding: { x: region, y: sales }
emphasis: { mode: rule, rule: largest-driver }
parts: [{ id: main, kind: chart }]
`;
  assert.deepEqual(codes(bars), ["rule-needs-tree"]);
  // Not on a driver tree, the placeholders have no value.
  const other = loadChart(
    bars.replace("rule: largest-driver", "rule: largest"),
  ).chart;
  assert.equal(computeChartValues(other).driver, null);
  assert.deepEqual(
    fillChartText("{driver.name}", computeChartValues(other)).unresolved,
    ["driver.name"],
  );
  const edit = await import("../../src/chart/chart-edit.mjs");
  const away = edit.setForm(load(RULED), "columns");
  assert.deepEqual(away.diagnostics, []);
  assert.equal(away.chart.emphasis.mode, "off");
  // Back to the tree, an emphasis by rule becomes the largest driver.
  const ruled = edit.setForm(
    loadChart(
      TEXT.replace("form: driver-tree", "form: columns")
        .replace(/^tree:.*\n/m, "")
        .replace("parts:", "emphasis: { mode: rule, rule: largest }\nparts:"),
    ).chart,
    "driver-tree",
  );
  assert.deepEqual(ruled.diagnostics, []);
  assert.equal(ruled.chart.emphasis.rule, "largest-driver");
});

test("the description names the largest driver; one period has none", () => {
  const one = treeDrawing(
    load(TEXT.replace("y: [y2024, y2025]", "y: [y2025]")),
  );
  assert.doesNotMatch(one.description, /Largest driver/);
  const de = treeDrawing(
    load(TEXT.replace("form: driver-tree", "form: driver-tree\nlanguage: de")),
  );
  assert.match(
    de.description,
    /Größter Treiber: Units, \+12[.,]0 auf Profit seit 2024/,
  );
});

test("MCP's setEmphasis takes largest-driver on a driver tree and refuses it elsewhere", () => {
  const set = applyChartOperations(TEXT, [
    { op: "setEmphasis", emphasis: { mode: "rule", rule: "largest-driver" } },
  ]);
  assert.equal(set.ok, true, set.message);
  assert.match(set.text, /rule: largest-driver/);
});

// ---------------------------------------------------------------- part C: steps open branches

const STEPPED = RULED.replace(
  "parts: [{ id: main, kind: chart }]\n",
  `parts: [{ id: main, kind: chart }]
steps:
  - { id: top, state: { open: [] } }
  - { id: revenue, state: { open: [Revenue] } }
  - { id: price, state: { open: [], emphasis: { mode: pick, picks: [{ x: Price }] } } }
  - { id: whole }
`,
);

test("a step opens branches: the items named and every item above; absent, the whole tree", () => {
  const chart = load(STEPPED);
  const open = (step) => treeDrawing(chart, { step }).open;
  // item-0 is Profit, item-1 Revenue: the two items with children.
  assert.deepEqual(open(undefined), ["item-0", "item-1"]);
  assert.deepEqual(open("whole"), ["item-0", "item-1"]);
  assert.deepEqual(open("top"), []);
  assert.deepEqual(open("revenue"), ["item-0", "item-1"]);
  // What a step's own pick sets apart is brought in sight: Price hangs under Revenue.
  assert.deepEqual(open("price"), ["item-0", "item-1"]);
  // The chart's own emphasis (the largest driver, Units) opens nothing at a step that opens nothing.
  assert.deepEqual(open("top"), []);
  assert.equal(treeDrawing(chart, { step: "top" }).step, "top");
  assert.equal(treeDrawing(chart).step, null);
  // Opening a leaf opens the items above it.
  const leaf = load(STEPPED.replace("open: [Revenue]", "open: [Units]"));
  assert.deepEqual(treeDrawing(leaf, { step: "revenue" }).open, [
    "item-0",
    "item-1",
  ]);
  // Opening Profit alone shows Revenue closed.
  const profit = load(STEPPED.replace("open: [Revenue]", "open: [Profit]"));
  assert.deepEqual(treeDrawing(profit, { step: "revenue" }).open, ["item-0"]);
  // Depth and parent, for the list a phone draws.
  const items = treeDrawing(chart).items;
  assert.deepEqual(
    items.map((item) => [item.name, item.depth, item.parent]),
    [
      ["Profit", 0, null],
      ["Revenue", 1, "item-0"],
      ["Costs", 1, "item-0"],
      ["Units", 2, "item-1"],
      ["Price", 2, "item-1"],
    ],
  );
  // The sheet hands its step to the tree.
  assert.deepEqual(chartSheetModel(chart, { step: "top" }).plot.tree.open, []);
});

test("a step's open names items of a driver tree; it round-trips and is refused elsewhere", () => {
  const diagnostics = (text) =>
    loadChart(text).diagnostics.map((item) => [item.code, item.path]);
  assert.deepEqual(
    diagnostics(STEPPED.replace("open: [Revenue]", "open: [Revenue, Margin]")),
    [["unknown-reference", "steps[1].state.open[1]"]],
  );
  assert.deepEqual(
    diagnostics(STEPPED.replace("open: [Revenue]", "open: [3]")),
    [["wrong-type", "steps[1].state.open[0]"]],
  );
  assert.deepEqual(
    diagnostics(STEPPED.replace("open: [Revenue]", "open: Revenue")),
    [["wrong-type", "steps[1].state.open"]],
  );
  const bars = `chart: 1
title: Sales
form: bars
data:
  columns:
    - { key: region, label: Region, type: text }
    - { key: sales, label: Sales, type: number }
  rows:
    - [North, 3]
encoding: { x: region, y: sales }
parts: [{ id: main, kind: chart }]
steps:
  - { id: one, state: { open: [North] } }
`;
  assert.deepEqual(diagnostics(bars), [
    ["unknown-prop", "steps[0].state.open"],
  ]);
  const text = serializeChart(load(STEPPED));
  assert.match(text, /open: \[\]/);
  assert.match(text, /open:\s*\[?\s*-?\s*Revenue/);
  assert.deepEqual(load(text).steps[1].state.open, ["Revenue"]);
  assert.equal(load(text).steps[3].state.open, null);
});

test("editing: a step's open branches are set, kept through other step edits, and let go", async () => {
  const edit = await import("../../src/chart/chart-edit.mjs");
  const chart = load(STEPPED);
  const set = edit.showOpen(chart, "whole", ["Revenue"]);
  assert.deepEqual(set.diagnostics, []);
  assert.deepEqual(set.chart.steps[3].state.open, ["Revenue"]);
  // Every branch open again: the step leaves it to the tree.
  assert.equal(
    edit.showOpen(set.chart, "whole", null).chart.steps[3].state.open,
    null,
  );
  // Without a step, nothing is stored.
  assert.deepEqual(edit.showOpen(chart, null, []).chart.steps, chart.steps);
  // Another edit of the step keeps what it opens.
  const titled = edit.setStepState(set.chart, "whole", { focus: null });
  assert.deepEqual(titled.chart.steps[3].state.open, ["Revenue"]);
  // A removed item is let go from the steps that open it.
  const both = edit.showOpen(chart, "whole", ["Costs", "Revenue"]).chart;
  const removed = edit.removeRow(both, 2);
  assert.deepEqual(removed.diagnostics, []);
  assert.deepEqual(removed.chart.steps[3].state.open, ["Revenue"]);
  // Another form has no branches to open.
  const bars = edit.setForm(chart, "bars");
  assert.deepEqual(bars.diagnostics, []);
  assert.equal(
    bars.chart.steps.every((step) => step.state.open === null),
    true,
  );
});

test("MCP's addStep and setStep take open; a value that is not a list of names refuses", () => {
  const set = applyChartOperations(STEPPED, [
    { op: "setStep", id: "whole", set: { open: ["Revenue"] } },
    { op: "addStep", step: { id: "costs", open: ["Profit"] } },
  ]);
  assert.equal(set.ok, true, set.message);
  const chart = load(set.text);
  assert.deepEqual(chart.steps[3].state.open, ["Revenue"]);
  assert.deepEqual(chart.steps.at(-1).state.open, ["Profit"]);
  for (const open of ["Revenue", [1], ["Margin"]]) {
    const refused = applyChartOperations(STEPPED, [
      { op: "setStep", id: "whole", set: { open } },
    ]);
    assert.equal(refused.ok, false, JSON.stringify(open));
  }
});

// Part D: the plain tree ------------------------------------------------------------------------

const PLAIN = `chart: 1
title: Teams
form: tree
data:
  columns:
    - { key: unit, label: Unit, type: text }
    - { key: parent, label: Part of, type: text }
    - { key: people, label: People, type: number }
  rows:
    - [Company, "", 100]
    - [Sales, Company, 40]
    - [Operations, Company, 50]
    - [North, Sales, 22]
encoding: { x: unit, y: [people] }
tree: { parent: parent }
parts: [{ id: main, kind: chart }]
steps:
  - { id: one, state: { open: [Sales] } }
`;

test("a plain tree reads the same rows without arithmetic: each item shows its own value", () => {
  const chart = load(PLAIN);
  const tree = treeOfChart(chart);
  const by = Object.fromEntries(
    tree.items.map((item, at) => [item.name, tree.shown[at]]),
  );
  // Company is 100 as written, not 90 worked out from its items; nothing has to add up.
  assert.deepEqual(by.Company, [100]);
  assert.deepEqual(by.Sales, [40]);
  assert.deepEqual(treeMismatches(tree), []);
  const drawing = treeDrawing(chart);
  assert.ok(drawing.items.every((item) => item.operator === null));
  assert.ok(drawing.items.every((item) => !item.computed));
  assert.equal(
    drawing.items.find((item) => item.name === "Company").line,
    "Company: 100",
  );
  assert.match(drawing.description, /^Tree of 4 items\. Company: 100\./);
  assert.doesNotMatch(drawing.description, /Largest driver/);
  const model = chartSheetModel(chart, { width: "full" });
  assert.ok(model.plot.tree);
  assert.match(model.plot.panels[0].description, /^Tree of 4 items/);
});

test("a plain tree refuses an operator, a parent that is no item, and the driver rule", () => {
  const diagnostics = (text) =>
    loadChart(text).diagnostics.map((item) => [item.code, item.path]);
  assert.deepEqual(
    diagnostics(
      PLAIN.replace(
        "tree: { parent: parent }",
        "tree: { parent: parent, operator: parent }",
      ),
    ),
    [["unknown-prop", "tree.operator"]],
  );
  assert.match(
    loadChart(
      PLAIN.replace(
        "tree: { parent: parent }",
        "tree: { parent: parent, operator: parent }",
      ),
    ).diagnostics[0].message,
    /A plain tree works nothing out/,
  );
  assert.match(
    loadChart(PLAIN.replace("[North, Sales, 22]", "[North, Field, 22]"))
      .diagnostics[0].message,
    /sits under “Field”, which is no item of the tree/,
  );
  assert.ok(
    diagnostics(PLAIN.replace("tree: { parent: parent }\n", "")).some(
      ([code]) => code === "missing-prop",
    ),
  );
  assert.ok(
    diagnostics(
      PLAIN.replace(
        "parts:",
        "emphasis: { mode: rule, rule: largest-driver }\nparts:",
      ),
    ).length > 0,
  );
});

test("editing: from a driver tree to a plain tree the operator goes, and back it is found again", async () => {
  const edit = await import("../../src/chart/chart-edit.mjs");
  const plain = edit.setForm(load(), "tree");
  assert.deepEqual(plain.diagnostics, []);
  assert.equal(plain.chart.tree.parent, "parent");
  assert.equal(plain.chart.tree.operator, null);
  assert.match(serializeChart(plain.chart), /form: tree/);
  // A plain tree's tree is patched as any other; an operator is refused.
  assert.deepEqual(
    edit.patchTree(plain.chart, { direction: "right" }).diagnostics,
    [],
  );
  assert.ok(
    edit.patchTree(plain.chart, { operator: "op" }).diagnostics.length > 0,
  );
  const back = edit.setForm(plain.chart, "driver-tree");
  assert.deepEqual(back.diagnostics, []);
  assert.equal(back.chart.tree.operator, "op");
  // A step's open branches stay on the plain tree and go with any other form.
  const stepped = load(PLAIN);
  assert.deepEqual(stepped.steps[0].state.open, ["Sales"]);
  const asBars = edit.setForm(stepped, "bars");
  assert.deepEqual(asBars.diagnostics, []);
  assert.equal(asBars.chart.steps[0].state.open ?? null, null);
  assert.equal(asBars.chart.tree ?? null, null);
});
