// DG-316 (GitHub issue 13) — equal flow labels share one "label ×N" caption only where the flows
// meet their common box at the same place (the same side, from the same side), read from the
// laid-out routes. Flows that meet it at different places are laid out as if their labels
// differed, each with its own label, and the canvas groups them the same way.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { toReactFlow } = await load("spec/flow-spec/index.ts");
const { ARCH_DEFINITIONS } = await load("spec/compile/arch-definitions.ts");
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { groupFlowLabels, captionsApart } = await load(
  "edges/group-flow-labels.ts",
);
const { estimateLabelCluster, sizeNodesEstimated } = await load(
  "layout/node-size-estimate.ts",
);

// A flow is [from, to, label?, extra keys?]; `nodes` adds node lines.
const doc = (flows, nodes = []) => `diagram: "1"
title: Shared labels
direction: LR
zones:
  - { id: sources, title: Sources }
  - { id: server, title: Replication server }
  - { id: target, title: Target platform }
nodes:
  - { id: db, title: Database, parent: sources }
  - { id: logs, title: Transaction logs, parent: sources }
  - { id: unload, title: Source unload, parent: server }
  - { id: ods, title: ODS, parent: target }
${nodes.map((line) => `  - ${line}`).join("\n")}
flows:
  - { from: db, to: unload, label: initial data capture }
  - { from: unload, to: ods, label: initial load }
${flows.map(([from, to, label = "ODBC", extra = ""]) => `  - { from: ${from}, to: ${to}, kind: control, direction: both, label: ${label}, protocol: ODBC${extra && `, ${extra}`} }`).join("\n")}
`;

async function laidOut(text) {
  const checked = await checkDiagramResolved(text, async () => null);
  assert.ok(checked.spec, "compiles");
  const graph = toReactFlow(checked.spec, ARCH_DEFINITIONS);
  return layoutDiagram(sizeNodesEstimated(graph.nodes), graph.edges, {
    direction: "LR",
    noteAnchors: {},
    collapse: [],
    measureLabel: estimateLabelCluster,
  });
}

const same = (label) => (e) => e.data?.label === label;
const sideOf = (e) => e.data.route.labelApart;

const box = (result, id) => {
  const n = result.nodes.find((node) => node.id === id);
  const width = n.width ?? n.style?.width;
  const height = n.height ?? n.style?.height;
  return {
    left: n.position.x,
    right: n.position.x + width,
    top: n.position.y,
    bottom: n.position.y + height,
  };
};
const between = (value, low, high) => value >= low - 0.5 && value <= high + 0.5;

test("ODBC to the server from the zones on both sides: each line enters from its own side with its own label", async () => {
  const shared = await laidOut(
    doc([
      ["sources", "server"],
      ["target", "server"],
    ]),
  );
  const odbc = shared.edges.filter(same("ODBC"));
  assert.equal(odbc.length, 2);
  // The canvas draws no shared caption: each line keeps its own label with its own box.
  assert.equal(groupFlowLabels(shared.edges).size, 0);
  const sources = box(shared, "sources");
  const server = box(shared, "server");
  const target = box(shared, "target");
  // Each route runs in the gap between its zone and the server and meets the server on the
  // side facing that zone; neither wraps round the server, and each label lies in its gap.
  const gaps = [
    ["sources->server", sources.right, server.left, server.left],
    ["target->server", server.right, target.left, server.right],
  ];
  for (const [id, low, high, meets] of gaps) {
    const route = odbc.find((e) => e.id === id)?.data.route;
    assert.ok(route, `${id} is routed`);
    for (const p of route.points) {
      assert.ok(
        between(p.x, low, high),
        `${id} point x ${p.x} in ${low}..${high}`,
      );
      assert.ok(
        between(p.y, server.top, server.bottom),
        `${id} point y ${p.y} beside the server`,
      );
    }
    const end = route.points.at(-1);
    assert.ok(
      Math.abs(end.x - meets) <= 0.5,
      `${id} meets the server at x ${meets}, not ${end.x}`,
    );
    assert.ok(route.label, `${id} has a label`);
    assert.ok(
      between(route.label.x, low, high) &&
        between(route.label.x + route.label.width, low, high),
      `${id} label ${route.label.x}..${route.label.x + route.label.width} in ${low}..${high}`,
    );
  }
  // The equal words no longer change the drawing: the same diagram with the second label
  // spelled differently (same width) lays out to the same boxes and the same routes.
  const apart = await laidOut(
    doc([
      ["sources", "server"],
      ["target", "server", "OBDC"],
    ]),
  );
  const at = (r) => r.nodes.map((n) => [n.id, n.position.x, n.position.y]);
  assert.deepEqual(at(shared), at(apart));
  const route = (r, i) => r.edges.find((e) => e.id === odbc[i].id)?.data.route;
  for (const i of [0, 1])
    assert.deepEqual(route(shared, i).points, route(apart, i).points);
});

test("two flows that meet a box on the same side still share one caption", async () => {
  const result = await laidOut(
    doc([
      ["db", "unload", "ODBC"],
      ["logs", "unload", "ODBC"],
    ]),
  );
  const odbc = result.edges.filter(same("ODBC"));
  const groups = groupFlowLabels(result.edges);
  assert.equal(groups.size, 2);
  assert.deepEqual(groups.get(odbc[0].id).memberIds.length, 2);
  for (const e of odbc) assert.equal(sideOf(e), undefined);
  assert.equal(captionsApart(result.edges).size, 0);
});

test("two flows that leave a box on the same side still share one caption (fan-out)", async () => {
  const result = await laidOut(
    doc(
      [
        ["unload", "ods"],
        ["unload", "dw"],
      ],
      ["{ id: dw, title: Warehouse, parent: target }"],
    ),
  );
  const odbc = result.edges.filter(same("ODBC"));
  assert.equal(odbc.length, 2);
  const group = groupFlowLabels(result.edges).get(odbc[0].id);
  assert.ok(group, "the two flows share a caption");
  assert.equal(group.endpoint, "source");
  assert.equal(group.endpointId, "unload");
  assert.deepEqual(group.memberIds.length, 2);
  assert.equal(captionsApart(result.edges).size, 0);
});

test("shareLabel: false keeps a flow's own label where it would share", async () => {
  const result = await laidOut(
    doc([
      ["db", "unload", "ODBC"],
      ["logs", "unload", "ODBC", "shareLabel: false"],
    ]),
  );
  const odbc = result.edges.filter(same("ODBC"));
  assert.equal(odbc.length, 2);
  assert.deepEqual(
    odbc.map((e) => e.data.shareLabel),
    [undefined, false],
    "only the flow that writes it carries it",
  );
  // Neither the layout nor the canvas groups them: each line has its own label box.
  assert.equal(groupFlowLabels(result.edges).size, 0);
  for (const e of odbc) assert.ok(e.data.route?.label, `${e.id} has a label`);
  // shareLabel: true is the default: the same flows share as before.
  const shared = await laidOut(
    doc([
      ["db", "unload", "ODBC"],
      ["logs", "unload", "ODBC", "shareLabel: true"],
    ]),
  );
  assert.equal(groupFlowLabels(shared.edges).size, 2);
  assert.equal(
    shared.edges.filter(same("ODBC")).some((e) => "shareLabel" in e.data),
    false,
    "true is not carried into the drawing",
  );
});

test("shareLabel must be a boolean", async () => {
  const checked = await checkDiagramResolved(
    doc([
      ["db", "unload", "ODBC"],
      ["logs", "unload", "ODBC", "shareLabel: never"],
    ]),
    async () => null,
  );
  // A known key of the wrong type, not an unknown key; `false` itself is valid.
  assert.deepEqual(
    checked.issues
      .filter((issue) => /shareLabel/.test(issue.path ?? ""))
      .map((issue) => [issue.code, issue.severity, issue.path]),
    [["wrong-type", "error", "flows[3].shareLabel"]],
  );
});

// Unit level: the place a route meets its box, and a stale route never deciding the layout.
const flow = (id, source, target, points, route = {}) => ({
  id,
  source,
  target,
  type: "arch/flow",
  data: { label: "ODBC", route: { points, ...route } },
});

test("captionsApart reads the side and whether the far end lies across the box", () => {
  // Both enter the box at x=100 travelling right; b starts at x=400, across the box.
  const a = flow("a", "s", "box", [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  const b = flow("b", "t", "box", [
    { x: 400, y: -50 },
    { x: 80, y: -50 },
    { x: 80, y: 10 },
    { x: 100, y: 10 },
  ]);
  assert.deepEqual(
    [...captionsApart([a, b])],
    [
      ["a", "left"],
      ["b", "left:across"],
    ],
  );
  // A fan-in from two boxes on the left meets it at one place.
  const c = flow("c", "u", "box", [
    { x: 0, y: 90 },
    { x: 50, y: 90 },
    { x: 50, y: 0 },
    { x: 100, y: 0 },
  ]);
  assert.equal(captionsApart([a, c]).size, 0);
});

test("the layout's own map replaces a route's labelApart, so an older route never decides", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ];
  const a = flow("a", "s", "box", points, { labelApart: "left" });
  const b = flow("b", "t", "box", points, { labelApart: "left:across" });
  assert.equal(groupFlowLabels([a, b]).size, 0);
  assert.equal(groupFlowLabels([a, b], { apart: new Map() }).size, 2);
  assert.equal(
    groupFlowLabels([a, b], {
      apart: new Map([
        ["a", "right"],
        ["b", "right"],
      ]),
    }).size,
    2,
  );
});

test("a flow with shareLabel: false joins no group, in either order; the others still share", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ];
  const a = flow("a", "s", "box", points);
  const b = flow("b", "t", "box", points);
  const c = flow("c", "u", "box", points);
  c.data.shareLabel = false;
  for (const edges of [
    [a, b, c],
    [c, b, a],
  ]) {
    const groups = groupFlowLabels(edges);
    assert.deepEqual(groups.get("a")?.memberIds, ["a", "b"]);
    assert.equal(groups.has("c"), false);
  }
  assert.equal(groupFlowLabels([a, c]).size, 0);
  assert.equal(captionsApart([a, b, c]).size, 0);
});
