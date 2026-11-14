// DG-235 — the complexity budget advisories (`src/layout/complexity-budget.ts`, RS-19 rule 5):
// budget.nodes, budget.flows and budget.zones in the layout report, with the thresholds of
// `complexity-budget-limits.ts`, Atlas-native fold patches, and the guide write section.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { layoutReport } = await load("layout/layout-report.ts");
const { COMPLEXITY_BUDGET } = await load("layout/complexity-budget-limits.ts");
const { budgetAdvisories, stagesWritten } = await load(
  "layout/complexity-budget.ts",
);
const { layoutGuide } = await load("spec/dialect/layout-guide.ts");

async function checked(text) {
  const result = await checkDiagramResolved(text, async () => null);
  assert.ok(result.spec, "compiles to a diagram");
  return result;
}
const budgetOf = (report) =>
  report.advisories.filter((a) => a.rule.startsWith("budget."));

/** Ten drawn nodes: `edge` holds four, `core` three, three stand at the top level. */
const tenLeaves = ({ collapsed = false, extraZones = 0, flows } = {}) =>
  [
    'diagram: "1"',
    "title: Ten nodes",
    "direction: LR",
    "zones:",
    "  - id: edge",
    "    title: Edge",
    ...(collapsed ? ["    collapsed: true"] : []),
    "    children:",
    "      - { id: cdn, title: CDN }",
    "      - { id: waf, title: WAF }",
    "      - { id: lb, title: Load balancer }",
    "      - { id: gw, title: Gateway }",
    "  - id: core",
    "    title: Core",
    "    children:",
    "      - { id: api, title: API }",
    "      - { id: worker, title: Worker }",
    "      - { id: db, title: Database, type: datastore }",
    ...Array.from({ length: extraZones }, (_, i) => [
      `  - id: extra${i}`,
      `    title: Extra ${i}`,
      "    children: []",
    ]).flat(),
    "nodes:",
    "  - { id: users, type: actor, title: Users }",
    "  - { id: idp, title: Identity provider }",
    "  - { id: bi, title: Reporting }",
    "flows:",
    ...(flows ?? [
      "  - users -> cdn",
      "  - cdn -> waf",
      "  - waf -> lb",
      "  - lb -> gw",
      "  - gw -> api",
      "  - api -> worker",
      "  - worker -> db",
      "  - users -> idp",
      "  - db -> bi",
    ]),
  ].join("\n");

test("a 10-leaf diagram reports budget.nodes with a patch folding its largest zone", async () => {
  const report = await layoutReport(await checked(tenLeaves()));
  const nodes = report.advisories.find((a) => a.rule === "budget.nodes");
  assert.ok(nodes, "budget.nodes fires above nine drawn nodes");
  assert.equal(nodes.id, "budget.nodes:$root");
  assert.equal(nodes.severity, "info");
  assert.equal(nodes.target, "$root");
  assert.match(nodes.message, /10 nodes, over the budget of 9/);
  assert.match(nodes.message, /component/);
  assert.deepEqual(nodes.patch, [
    { op: "set", target: "edge", key: "collapsed", value: true },
  ]);
  assert.match(report.summary, /\d+ advisor(y|ies)$/);
});

test("the same diagram with stages written reports no budget advisory", async () => {
  // Root `stages` is DG-233's key: the dialect does not carry it yet, so the checked spec is
  // given the value the parser will hand on (a list of names, or a count).
  const input = await checked(
    `${tenLeaves()}\nstages: [Ingest, Process, Serve]`,
  );
  for (const stages of [["Ingest", "Process", "Serve"], 3]) {
    const report = await layoutReport({
      ...input,
      spec: { ...input.spec, stages },
    });
    assert.deepEqual(budgetOf(report), [], JSON.stringify(stages));
  }
  // An empty list or a zero count is not a stages banner.
  for (const stages of [[], 0, undefined])
    assert.equal(stagesWritten(stages), false, JSON.stringify(stages));
});

test("real stages YAML through layout_report: no budget.nodes for ten leaves, and budget.nodes without stages (DG-233)", async () => {
  const staged = await checked(
    `${tenLeaves()}\nstages: [Ingest, Process, Serve]`,
  );
  assert.deepEqual(staged.spec.stages, ["Ingest", "Process", "Serve"]);
  const withStages = await layoutReport(staged);
  assert.equal(
    withStages.advisories.filter((a) => a.rule === "budget.nodes").length,
    0,
    JSON.stringify(withStages.advisories),
  );
  const counted = await layoutReport(
    await checked(`${tenLeaves()}\nstages: 3`),
  );
  assert.equal(
    counted.advisories.filter((a) => a.rule === "budget.nodes").length,
    0,
  );
  const without = await layoutReport(await checked(tenLeaves()));
  assert.equal(
    without.advisories.filter((a) => a.rule === "budget.nodes").length,
    1,
  );
});

test("applying the fold patch brings the diagram under budget", async () => {
  const report = await layoutReport(
    await checked(tenLeaves({ collapsed: true })),
  );
  assert.deepEqual(budgetOf(report), []);
});

test("nine drawn nodes, twelve flows and three top-level zones are within budget", async () => {
  // Nine: drop one top-level node (and its flow).
  const nine = tenLeaves()
    .replace("  - { id: bi, title: Reporting }\n", "")
    .replace("\n  - db -> bi", "");
  assert.deepEqual(budgetOf(await layoutReport(await checked(nine))), []);
  assert.deepEqual(COMPLEXITY_BUDGET, {
    leaves: 9,
    leavesWithStages: 20,
    flows: 12,
    topLevelZones: 3,
  });
});

test("budget.flows above twelve flows folds the zone holding the most of them", async () => {
  const flows = [
    "  - users -> cdn",
    "  - cdn -> waf",
    "  - waf -> lb",
    "  - lb -> gw",
    "  - cdn -> lb",
    "  - waf -> gw",
    "  - cdn -> gw",
    "  - gw -> api",
    "  - api -> worker",
    "  - worker -> db",
    "  - api -> db",
    "  - users -> idp",
    "  - db -> bi",
  ];
  const report = await layoutReport(await checked(tenLeaves({ flows })));
  const advisory = report.advisories.find((a) => a.rule === "budget.flows");
  assert.ok(advisory);
  assert.match(advisory.message, /13 flows, over the budget of 12/);
  // edge holds six flows with both ends inside, core three.
  assert.deepEqual(advisory.patch, [
    { op: "set", target: "edge", key: "collapsed", value: true },
  ]);
});

test("budget.zones above three top-level zones names the remedies without a patch", async () => {
  const text = tenLeaves({ extraZones: 2 })
    .replace("    children: []", "    children:\n      - { id: x0, title: X0 }")
    .replace(
      "    children: []",
      "    children:\n      - { id: x1, title: X1 }",
    );
  const report = await layoutReport(await checked(text));
  const advisory = report.advisories.find((a) => a.rule === "budget.zones");
  assert.ok(advisory, "four top-level zones");
  assert.match(advisory.message, /4 zones side by side/);
  assert.match(advisory.message, /component/);
  assert.equal(advisory.patch, undefined);
});

test("a zone imported from a referenced diagram, or one holding every node, is never a fold", () => {
  const leaf = (id, parentId) => ({ id, parentId, type: "arch/service" });
  const zone = (id, parentId) => ({ id, parentId, type: "arch/zone" });
  const nodes = [
    zone("all"),
    zone("inner", "all"),
    ...Array.from({ length: 6 }, (_, i) => leaf(`a${i}`, "inner")),
    ...Array.from({ length: 4 }, (_, i) => leaf(`b${i}`, "all")),
  ];
  const [own] = budgetAdvisories({ nodes, edges: [] });
  assert.deepEqual(own.patch, [
    { op: "set", target: "inner", key: "collapsed", value: true },
  ]);
  const [imported] = budgetAdvisories({
    nodes,
    edges: [],
    imported: new Set(["inner"]),
  });
  assert.equal(imported.rule, "budget.nodes");
  assert.equal(imported.patch, undefined);
});

test("guide write's architecture Layout section states the budget and its remedies", () => {
  const { text } = layoutGuide("architecture");
  assert.match(text, /### Complexity budget/);
  for (const rule of ["budget.nodes", "budget.flows", "budget.zones"])
    assert.ok(text.includes(rule), rule);
  assert.ok(text.includes(`above ${COMPLEXITY_BUDGET.leaves} drawn nodes`));
  assert.ok(text.includes(`above ${COMPLEXITY_BUDGET.flows} flows`));
  assert.ok(text.includes(`above ${COMPLEXITY_BUDGET.topLevelZones} zones`));
  assert.match(text, /collapsed: true/);
  assert.match(text, /ref: ws\//);
  assert.doesNotMatch(layoutGuide("marketecture").text, /Complexity budget/);
});

test("guide write's budget table names the raised stages leaf budget (DG-233)", () => {
  const { text, keys } = layoutGuide("architecture");
  assert.equal(COMPLEXITY_BUDGET.leavesWithStages, 20);
  assert.ok(
    text.includes(
      `above ${COMPLEXITY_BUDGET.leaves} drawn nodes (${COMPLEXITY_BUDGET.leavesWithStages} when root \`stages\` is written`,
    ),
  );
  assert.ok(keys.some((k) => k.element === "diagram" && k.key === "stages"));
  assert.ok(keys.some((k) => k.element === "zone" && k.key === "stage"));
});
