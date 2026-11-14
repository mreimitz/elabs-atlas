// DG-231 — `emphasis: focal` on architecture nodes, zones and flows: the dialect key (parse,
// validate, schema, guide write, not-for-kind), the compiled scene (accent flags on the node and on
// every flow touching it, muted for the rest), the `emphasis.budget` advisory with its patch, and
// the stroke and marker colours that the canvas, the viewer and the export all read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { layoutReport } = await load("layout/layout-report.ts");
const { compileText } = await load("state/compile-text.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const { edgeMarkers, flowStroke, FOCAL_STROKE, MUTED_STROKE, KIND_STROKE } =
  await load("edges/edge-style.ts");

const checked = async (text) => checkDiagramResolved(text, async () => null);
const diagram = (body) => `diagram: "1"\ntitle: Focal\ndirection: LR\n${body}`;

const ONE_FOCAL = diagram(`nodes:
  - { id: user, type: actor, title: User }
  - { id: api, title: API, emphasis: focal }
  - { id: db, type: datastore, title: DB }
  - { id: log, title: Log }
flows:
  - user -> api
  - api -> db
  - db -> log
  - log -> user
`);

test("emphasis: focal on one node: it and every flow touching it are accent, the rest muted", async () => {
  const result = await checked(ONE_FOCAL);
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  const node = (id) => result.spec.nodes.find((n) => n.id === id);
  assert.equal(node("api").data.focal, true);
  for (const id of ["user", "db", "log"])
    assert.equal(node(id).data.focal, undefined, id);
  const edge = (id) => result.spec.edges.find((e) => e.id === id).data;
  assert.equal(edge("user->api").focal, true);
  assert.equal(edge("api->db").focal, true);
  assert.equal(edge("db->log").focal, undefined);
  assert.equal(edge("db->log").muted, true);
  assert.equal(edge("log->user").muted, true);
  // the stroke and the arrowhead follow the same flag
  assert.equal(flowStroke("data", edge("api->db")), FOCAL_STROKE);
  assert.equal(flowStroke("data", edge("db->log")), MUTED_STROKE);
  assert.equal(
    edgeMarkers("data", "forward", edge("user->api")).markerEnd.color,
    FOCAL_STROKE,
  );
  assert.equal(
    edgeMarkers("data", "forward", edge("db->log")).markerEnd.color,
    MUTED_STROKE,
  );
});

test("tokens only: the accent and muted strokes are theme variables, never a hex colour", () => {
  for (const paint of [FOCAL_STROKE, MUTED_STROKE])
    assert.match(paint, /^var\(--[a-z-]+\)$/);
  assert.notEqual(FOCAL_STROKE, KIND_STROKE.data);
  assert.equal(flowStroke("access"), KIND_STROKE.access);
  assert.equal(flowStroke("data", {}), KIND_STROKE.data);
});

test("guard: a diagram without any focal element is drawn exactly as before, and one focal element elsewhere mutes a non-touching flow", async () => {
  const result = await checked(ONE_FOCAL.replace(", emphasis: focal", ""));
  for (const e of result.spec.edges) {
    assert.equal(e.data.focal, undefined);
    assert.equal(e.data.muted, undefined);
  }
  for (const n of result.spec.nodes) assert.equal(n.data.focal, undefined);
  // fails without the feature: one focal element elsewhere mutes the flow that does not touch it
  const other = await checked(
    ONE_FOCAL.replace(", emphasis: focal", "").replace(
      "{ id: log, title: Log }",
      "{ id: log, title: Log, emphasis: focal }",
    ),
  );
  const edge = (id) => other.spec.edges.find((e) => e.id === id).data;
  assert.equal(edge("user->api").muted, true);
  assert.equal(edge("db->log").focal, true);
  assert.equal(edge("log->user").focal, true);
});

test("a focal zone, and a focal flow, are accent too", async () => {
  const result = await checked(
    diagram(`zones:
  - id: core
    owner: customer
    emphasis: focal
    children:
      - { id: api }
nodes:
  - { id: a }
  - { id: b }
flows:
  - a -> core
  - { from: a, to: b, emphasis: focal }
  - b -> a
`),
  );
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.equal(result.spec.nodes.find((n) => n.id === "core").data.focal, true);
  const edge = (id) => result.spec.edges.find((e) => e.id === id).data;
  assert.equal(edge("a->core").focal, true);
  assert.equal(edge("a->b").focal, true);
  assert.equal(edge("a->b").emphasis, "focal");
  assert.equal(edge("b->a").muted, true);
});

test("a value other than focal is not-in-enum", async () => {
  const result = await checked(
    ONE_FOCAL.replace("emphasis: focal", "emphasis: hero"),
  );
  assert.ok(result.issues.some((i) => i.code === "not-in-enum"));
});

test("not-for-kind: emphasis written on an element of another kind (process step, participant, entity, tree node)", async () => {
  const cases = {
    process: `diagram: "2"
kind: process
steps:
  - { id: s, title: Step, emphasis: focal }
`,
    sequence: `diagram: "2"
kind: sequence
participants:
  - { id: a, title: A, emphasis: focal }
`,
    erd: `diagram: "2"
kind: erd
entities:
  - { id: e, title: E, emphasis: focal }
`,
    tree: `diagram: "2"
kind: tree
nodes:
  - { id: r, title: Root, emphasis: focal }
`,
  };
  for (const [kind, text] of Object.entries(cases)) {
    const issues = (await checked(text)).issues.filter((i) =>
      i.path.endsWith("emphasis"),
    );
    assert.deepEqual(
      issues.map((i) => i.code),
      ["not-for-kind"],
      `${kind}: ${JSON.stringify(issues)}`,
    );
  }
});

test("three focal elements: emphasis.budget with a patch removing the third; the drawing still shows all three", async () => {
  const text = diagram(`nodes:
  - { id: a, emphasis: focal }
  - { id: b, emphasis: focal }
  - { id: c, emphasis: focal }
  - { id: d }
flows:
  - a -> b
  - b -> c
  - c -> d
`);
  const result = await checked(text);
  assert.equal(result.ok, true, "an advisory, not an error");
  assert.deepEqual(
    result.issues.map((i) => i.code),
    [],
  );
  const report = await layoutReport(result);
  const budget = report.advisories.filter((a) => a.rule === "emphasis.budget");
  assert.equal(budget.length, 1);
  assert.equal(budget[0].id, "emphasis.budget:c");
  assert.equal(budget[0].target, "c");
  assert.deepEqual(budget[0].patch, [
    { op: "remove", target: "c", key: "emphasis" },
  ]);
  for (const id of ["a", "b", "c"])
    assert.equal(result.spec.nodes.find((n) => n.id === id).data.focal, true);
  // two focal elements are within budget
  const two = await layoutReport(
    await checked(text.replace("{ id: c, emphasis: focal }", "{ id: c }")),
  );
  assert.equal(
    two.advisories.filter((a) => a.rule === "emphasis.budget").length,
    0,
  );
});

test("a focal flow counts toward the budget and its patch names the flow", async () => {
  const result = await checked(
    diagram(`nodes:
  - { id: a, emphasis: focal }
  - { id: b, emphasis: focal }
  - { id: c }
flows:
  - { from: a, to: c, emphasis: focal }
`),
  );
  const report = await layoutReport(result);
  const budget = report.advisories.find((a) => a.rule === "emphasis.budget");
  assert.deepEqual(budget.patch, [
    { op: "remove", target: "a->c", key: "emphasis" },
  ]);
});

test("the published manifest keeps emphasis on nodes, zones and flows", () => {
  const source = readFileSync(join(root, "src/viewer/manifest.ts"), "utf8");
  for (const list of ["ZONE_KEYS", "NODE_KEYS", "FLOW_KEYS"]) {
    const block = source.slice(source.indexOf(`const ${list}`));
    assert.match(block.slice(0, block.indexOf(".split")), /\bemphasis\b/, list);
  }
});

test("the schema and the guide write layout section name the key", async () => {
  const schema = readFileSync(
    join(root, "schema/arch-diagram.v1.schema.json"),
    "utf8",
  );
  assert.match(schema, /"emphasis"/);
  const { layoutGuide } = await load("spec/dialect/layout-guide.ts");
  const text = JSON.stringify(layoutGuide("architecture"));
  assert.match(text, /emphasis/);
  assert.match(text, /focal/);
  assert.match(text, /emphasis\.budget/);
  assert.match(text, /not-for-kind/);
});

test("parity: the published view compiles the same accent as the canvas, and both read one stylesheet", () => {
  const accent = (graph) => ({
    nodes: graph.nodes.map((n) => [n.id, n.data.focal]),
    edges: graph.edges.map((e) => [
      e.id,
      e.data.focal,
      e.data.muted,
      e.markerEnd?.color,
    ]),
  });
  const canvas = compileText(ONE_FOCAL);
  const published = compileText(sanitizePublishedText(ONE_FOCAL));
  assert.equal(canvas.ok, true);
  assert.equal(published.ok, true);
  assert.deepEqual(accent(published.graph), accent(canvas.graph));
  assert.ok(
    accent(canvas.graph).edges.some(([, focal]) => focal === true),
    "the comparison covers an accent flow",
  );
  // The viewer, the canvas and the document figure draw nodes with the same components and the
  // same stylesheet; PNG/SVG export copies computed styles, so it needs no rule of its own.
  const css = readFileSync(join(root, "src/index.css"), "utf8");
  const rules = css.slice(css.indexOf("DG-231"));
  assert.match(rules, /\[data-focal\]/);
  assert.doesNotMatch(rules, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/, "tokens only");
  assert.match(
    readFileSync(join(root, "src/viewer/main.tsx"), "utf8"),
    /import "\.\.\/index\.css"/,
  );
});
