/**
 * DG-565 part D: the flow (sankey) and the network, the forms that read one row per link
 * (src/spec/chart-links.mjs, contract docs/chart-format.md "Flow and network"). How rows are read
 * as links and which are left out, what the format refuses, the drawing model the sheet draws
 * (src/chart/chart-links-model.mjs), the change of form onto a link form, and the check
 * `links-drawn` that names the rows left out.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { loadChart } from "../../src/spec/chart-source.mjs";
import {
  LINK_LIMITS,
  isLinkForm,
  linksOfChart,
  readLinks,
} from "../../src/spec/chart-links.mjs";
import { linkDrawing } from "../../src/chart/chart-links-model.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import { setForm } from "../../src/chart/chart-edit.mjs";
import { chartForm } from "../../src/spec/chart-schema.mjs";
import { CHART_FORM_STARTERS } from "../../src/spec/chart-starters.mjs";
import { newChartText } from "../../src/chart/chart-create-model.mjs";

const flowText = (rows, form = "flow") => `chart: 1
title: Visits
form: ${form}
data:
  columns:
    - { key: from, label: From, type: text }
    - { key: to, label: To, type: text }
    - { key: visits, label: Visits, type: number }
  rows:
${rows.map((row) => `    - ${JSON.stringify(row)}`).join("\n")}
encoding: { x: from, y: [visits], series: to }
parts: [{ id: main, kind: chart }]
`;

const ROWS = [
  ["Home", "Search", 30],
  ["Home", "Cart", 20],
  ["Search", "Cart", 15],
  ["Home", "Search", 20],
  ["Cart", "Home", 5],
  ["Cart", "Cart", 3],
];

const load = (text) => {
  const result = loadChart(text);
  assert.deepEqual(result.diagnostics, []);
  return result.chart;
};

const AT = { from: 0, to: 1, amount: 2 };

test("the flow forms are drawn: flow, tree and network are offered, funnel still is", () => {
  for (const id of ["flow", "tree", "network", "funnel"])
    assert.ok(chartForm(id)?.draws, id);
  assert.equal(chartForm("flow").draws, "sankey");
  assert.equal(chartForm("network").draws, "network");
  assert.equal(chartForm("tree").draws, "hierarchy");
  assert.ok(isLinkForm("flow") && isLinkForm("network"));
  assert.ok(!isLinkForm("tree") && !isLinkForm("bars"));
});

test("rows are read as links: a pair's rows add up, a loop and a link to itself are left out", () => {
  const read = readLinks(ROWS, AT, { flow: true });
  assert.deepEqual(read.names, ["Home", "Search", "Cart"]);
  assert.deepEqual(read.links, [
    { source: "Home", target: "Search", value: 50, rows: [0, 3] },
    { source: "Home", target: "Cart", value: 20, rows: [1] },
    { source: "Search", target: "Cart", value: 15, rows: [2] },
  ]);
  assert.deepEqual(read.skipped, [
    { row: 4, from: "Cart", to: "Home", reason: "loop" },
    { row: 5, from: "Cart", to: "Cart", reason: "self" },
  ]);
});

test("a flow needs a positive amount on every link; a network keeps a link without a weight", () => {
  const rows = [
    ["A", "B", null],
    ["A", "C", 0],
    ["A", "D", -2],
    ["", "E", 4],
    ["B", "A", 1],
  ];
  const reasons = (flow) =>
    readLinks(rows, AT, { flow }).skipped.map((item) => item.reason);
  assert.deepEqual(reasons(true), [
    "no-amount",
    "not-positive",
    "not-positive",
    "empty",
  ]);
  // A network has no direction to loop in, and a weight of 0 or none is still a link.
  const network = readLinks(rows, AT, { flow: false });
  assert.deepEqual(
    network.skipped.map((item) => item.reason),
    ["not-positive", "empty"],
  );
  assert.deepEqual(
    network.links.map((link) => [link.source, link.target, link.value]),
    [
      ["A", "B", null],
      ["A", "C", 0],
      ["B", "A", 1],
    ],
  );
});

test("a flow or network holds at most 60 names; the rows past that are left out", () => {
  const rows = Array.from({ length: LINK_LIMITS.names }, (_, at) => [
    `N${at}`,
    `N${at + 1}`,
    1,
  ]);
  const read = readLinks(rows, AT, { flow: true });
  assert.equal(read.names.length, LINK_LIMITS.names);
  assert.deepEqual(
    read.skipped.map((item) => [item.row, item.reason]),
    [[LINK_LIMITS.names - 1, "over-limit"]],
  );
});

test("the format refuses a link form without a series column or with x not text", () => {
  const codes = (text) => loadChart(text).diagnostics.map((item) => item.code);
  const flow = flowText(ROWS);
  assert.deepEqual(codes(flow.replace(", series: to", "")), ["missing-prop"]);
  assert.match(
    loadChart(flow.replace(", series: to", "")).diagnostics[0].message,
    /A flow reads one row per link/,
  );
  assert.deepEqual(
    codes(
      flowText(ROWS, "network").replace(
        "encoding: { x: from,",
        "encoding: { x: visits,",
      ),
    ).includes("bad-column-type"),
    true,
  );
  assert.deepEqual(codes(flow), []);
  assert.deepEqual(codes(flowText(ROWS, "network")), []);
});

test("the drawing: names sized by what flows through them, links written, the text read aloud", () => {
  const chart = load(flowText(ROWS));
  const drawing = linkDrawing(chart);
  assert.equal(drawing.kind, "flow");
  assert.deepEqual(
    drawing.nodes.map((node) => [node.id, node.name, node.value]),
    [
      ["name-0", "Home", 70],
      ["name-1", "Search", 50],
      ["name-2", "Cart", 35],
    ],
  );
  assert.deepEqual(
    drawing.links.map((link) => [link.source, link.target, link.value]),
    [
      [0, 1, 50],
      [0, 2, 20],
      [1, 2, 15],
    ],
  );
  assert.deepEqual(drawing.lines, [
    "Home → Search: 50",
    "Home → Cart: 20",
    "Search → Cart: 15",
  ]);
  assert.match(drawing.description, /^Flow of 3 links between 3 names\./);

  const network = linkDrawing(load(flowText(ROWS, "network")));
  assert.equal(network.kind, "network");
  assert.match(network.description, /^Network of 3 names and 4 links\./);
  assert.ok(network.lines.includes("Cart – Home: 5"));
  // A network name is sized by the weights of all its links, in and out.
  assert.equal(network.nodes.find((node) => node.name === "Cart").value, 40);
});

test("the sheet draws a flow and a network as links, with their text alternative", () => {
  for (const form of ["flow", "network"]) {
    const model = chartSheetModel(load(flowText(ROWS, form)), {
      width: "full",
    });
    assert.ok(model.plot.links, form);
    assert.equal(model.plot.links.kind, form);
    assert.equal(
      model.plot.panels[0].description,
      model.plot.links.description,
    );
  }
  const bars = chartSheetModel(
    load(
      flowText(ROWS)
        .replace("form: flow", "form: bars")
        .replace(", series: to", ""),
    ),
    { width: "full" },
  );
  assert.equal(bars.plot.links, undefined);
});

test("changing the form onto a flow or network finds where links go, or says what is missing", () => {
  const bars = load(
    flowText(ROWS)
      .replace("form: flow", "form: bars")
      .replace(", series: to", ""),
  );
  for (const form of ["flow", "network"]) {
    const moved = setForm(bars, form);
    assert.deepEqual(moved.diagnostics, [], form);
    assert.equal(moved.chart.encoding.series, "to");
    // The flow leaves the loop back home out; the network keeps it.
    assert.equal(
      linksOfChart(moved.chart).links.length,
      form === "flow" ? 3 : 4,
    );
  }
  // Only one text column: nothing to read where a link goes.
  const one = load(`chart: 1
title: One
form: bars
data:
  columns:
    - { key: team, label: Team, type: text }
    - { key: n, label: N, type: number }
  rows:
    - [A, 1]
    - [B, 2]
encoding: { x: team, y: n }
parts: [{ id: main, kind: chart }]
`);
  // x a date column: the links start at the first text column and go to the next.
  const dated = load(`chart: 1
title: Moves
form: line
data:
  columns:
    - { key: day, label: Day, type: date }
    - { key: start, label: Start, type: text }
    - { key: end, label: End, type: text }
    - { key: n, label: N, type: number }
  rows:
    - [2026-01-01, A, B, 1]
    - [2026-01-02, B, C, 2]
encoding: { x: day, y: n }
parts: [{ id: main, kind: chart }]
`);
  const fromText = setForm(dated, "flow");
  assert.deepEqual(fromText.diagnostics, []);
  assert.equal(fromText.chart.encoding.x, "start");
  assert.equal(fromText.chart.encoding.series, "end");
  const refused = setForm(one, "flow");
  assert.equal(refused.chart, null);
  assert.match(refused.diagnostics[0].message, /A flow reads one row per link/);
});

test("links-drawn names the rows a flow or network leaves out, and routes to the data", () => {
  const found = (chart) =>
    checkChart(chart).results.find((item) => item.id === "links-drawn");
  const flow = found(load(flowText(ROWS)));
  assert.equal(flow.severity, "warning");
  assert.deepEqual(flow.route, { view: "data", column: "from" });
  assert.deepEqual(flow.detail.skipped, [
    { row: 4, reason: "loop" },
    { row: 5, reason: "self" },
  ]);
  assert.match(
    flow.message,
    /^2 rows are not drawn: row 5 \(.+\); row 6 \(.+\)\./,
  );
  const network = found(load(flowText(ROWS, "network")));
  assert.deepEqual(network.detail.skipped, [{ row: 5, reason: "self" }]);
  // Rows that all draw: nothing to say; nor on any other form.
  assert.equal(found(load(flowText(ROWS.slice(0, 4)))), undefined);
  assert.equal(
    found(
      load(
        flowText(ROWS)
          .replace("form: flow", "form: bars")
          .replace(", series: to", ""),
      ),
    ),
    undefined,
  );
});

test("the starters of flow, tree and network load clean, and a new chart takes pasted links", () => {
  for (const form of ["flow", "tree", "network"]) {
    const chart = load(CHART_FORM_STARTERS[form]);
    assert.equal(chart.form, form);
    assert.deepEqual(checkChart(chart).results, [], form);
    assert.equal(newChartText({ form, name: "New" }).error, "", form);
  }
  const pasted = newChartText({
    form: "flow",
    name: "Pasted",
    pasted: "from\tto\tn\nA\tB\t3\nB\tC\t2",
  });
  assert.equal(pasted.error, "");
  const chart = load(pasted.text);
  assert.equal(chart.form, "flow");
  assert.equal(chart.encoding.series, "to");
  assert.equal(linksOfChart(chart).links.length, 2);
});
