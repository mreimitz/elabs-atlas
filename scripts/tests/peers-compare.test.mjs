// DG-120 B — `peers: compare` stage columns (src/layout/semantic-layout.ts `stageColumns`,
// `heldStages`; the stage pass in src/layout/layout-from-spec.ts `layoutVisible`; the pad ports
// in src/layout/run-elk.ts `attachRouting`; the `stages.*` trace in src/layout/layout-plan.ts).
//
// The dialect keys are a later deliverable (DG-120 C): these tests set the compiled data fields
// on the compiled spec before laying it out — `peers` and `stages` on the compare zone, `stage`
// on a node — as peers-equal.test.mjs does for `peers`.
// Fixture: pack/<id>/checks/fixtures/layout-quality/answers-peers.yaml (RS-09 §1.1), its formulation zone
// flowing LR as written and a TB copy, each in an LR and a TB diagram.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { nodeStage, zoneStages, stageColumns } = await load(
  "layout/semantic-layout.ts",
);
const { LAYOUT_RULES } = await load("layout/layout-plan.ts");
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { toReactFlow } = await load("spec/flow-spec/index.ts");
const { ARCH_DEFINITIONS } = await load("spec/compile/arch-definitions.ts");
const { sizeNodesEstimated, estimateLabelCluster } = await load(
  "layout/node-size-estimate.ts",
);

/** Compiled spec with `data` fields set: `{ id: { field: value } }`. */
async function compiled(text, data = {}) {
  const checked = await checkDiagramResolved(text, async () => null);
  assert.ok(checked.spec, "compiles");
  for (const [id, fields] of Object.entries(data)) {
    const node = checked.spec.nodes.find((n) => n.id === id);
    assert.ok(node, id);
    Object.assign(node.data, fields);
  }
  return checked;
}

/** The layout `layoutReport` makes (same sizing and label estimate), with its nodes. */
async function lay(text, direction, data) {
  const checked = await compiled(text, data);
  const spec = {
    ...checked.spec,
    layout: { ...checked.spec.layout, direction },
  };
  const graph = toReactFlow(spec, ARCH_DEFINITIONS);
  return layoutDiagram(sizeNodesEstimated(graph.nodes), graph.edges, {
    direction,
    noteAnchors: {},
    collapse: [],
    measureLabel: estimateLabelCluster,
  });
}

const extent = (result, id, axis) =>
  result.nodes.find((n) => n.id === id)[axis];
const rules = (result, id) => (result.plan?.[id] ?? []).map((e) => e.rule);
const detail = (result, id, rule) =>
  result.plan?.[id]?.find((e) => e.rule === rule)?.detail;
const fmt = (xs) => xs.map((x) => Math.round(x)).join(" ");
const near = (a, b, label) =>
  assert.ok(Math.abs(a - b) <= 1, `${label}: ${a} vs ${b}`);

test("nodeStage and zoneStages read the compiled fields", () => {
  assert.equal(nodeStage({ stage: 1 }, undefined), 0);
  assert.equal(nodeStage({ stage: 3 }, undefined), 2);
  assert.equal(nodeStage({ stage: 0 }, undefined), undefined);
  assert.equal(nodeStage({ stage: 1.5 }, undefined), undefined);
  assert.equal(nodeStage({ stage: "agent" }, ["context", "agent"]), 1);
  assert.equal(nodeStage({ stage: "agent" }, undefined), undefined);
  assert.equal(nodeStage({ stage: "other" }, ["context"]), undefined);
  assert.equal(nodeStage({}, ["context"]), undefined);
  assert.deepEqual(zoneStages({ stages: ["a", "b"] }), {
    names: ["a", "b"],
    count: 2,
  });
  assert.deepEqual(zoneStages({ stages: 3 }), { count: 3 });
  assert.equal(zoneStages({ stages: [] }), undefined);
  assert.equal(zoneStages({ stages: 0 }), undefined);
  assert.equal(zoneStages({}), undefined);
});

test("stageColumns: two ranks stretched over three columns, centred pads", () => {
  const node = (id, parentId, x, width, data = {}) => ({
    id,
    parentId,
    position: { x, y: 0 },
    width,
    height: 40,
    data,
  });
  const laid = [
    node("p", undefined, 0, 600, { direction: "LR", peers: "compare" }),
    node("a", "p", 0, 400),
    node("a1", "a", 10, 100),
    node("a2", "a", 150, 80),
    node("a3", "a", 280, 100),
    node("b", "p", 0, 400),
    node("b1", "b", 10, 60),
    node("b2", "b", 330, 100),
  ];
  const plan = stageColumns(laid, ["a", "b"], "width", "LR");
  assert.equal(plan.columns, 3);
  assert.deepEqual(
    plan.siblings.map((s) => s.ranks.map((r) => r.column)),
    [
      [0, 1, 2],
      [0, 2],
    ],
  );
  // Widths: 100, 80, 100. Starts: 10; after a1 plus a's gap of 40: 150; column 2 after
  // column 1 plus a's gap (150 + 80 + 50 = 280), or after column 0 plus b's gap of 260
  // (10 + 100 + 260 = 370): the larger, so no sibling gets closer than it was.
  assert.deepEqual(plan.width, [100, 80, 100]);
  assert.deepEqual(plan.start, [10, 150, 370]);
  // b1 (60 wide) is centred in column 0: 20 on each side; b2 already sits in column 2.
  assert.deepEqual(plan.pads.get("b1"), { axis: "width", lead: 20, trail: 20 });
  assert.equal(plan.pads.has("b2"), false);
  // a1 and a2 already sit in their columns; a3 moves 90 px along into column 2.
  assert.equal(plan.pads.has("a1"), false);
  assert.equal(plan.pads.has("a2"), false);
  assert.deepEqual(plan.pads.get("a3"), { axis: "width", lead: 90, trail: 0 });
});

/**
 * Two equal-length paths whose long label sits at a different step: one extent, no band.
 * DG-119 E: pinned to `labelPlacement: center` so the long label still widens its layer gap
 * (beside, the default, caps that reserve at `LABEL_RESERVE_MAX`).
 */
const SETTLED = `diagram: "1"
title: Settled peers
direction: LR
labelPlacement: center
zones:
  - id: paths
    title: Paths
    direction: LR
    arrangement: parallel
    children:
      - id: first
        title: First
        children:
          - { id: a1, icon: lucide/box, title: Step one }
          - { id: a2, icon: lucide/box, title: Step two }
          - { id: a3, icon: lucide/box, title: Step six }
      - id: second
        title: Second
        children:
          - { id: b1, icon: lucide/box, title: Step one }
          - { id: b2, icon: lucide/box, title: Step two }
          - { id: b3, icon: lucide/box, title: Step six }
flows:
  - a1 -> a2: A rather long label for the first step
  - a2 -> a3: Short
  - b1 -> b2: Short
  - b2 -> b3: A rather long label for the first step
`;

test("a compare set the layout already gave one extent still gets stage columns", async () => {
  const equal = await lay(SETTLED, "LR", { paths: { peers: "equal" } });
  const r = await lay(SETTLED, "LR", { paths: { peers: "compare" } });
  const mids = (res, ids) => {
    const by = new Map(res.nodes.map((n) => [n.id, n]));
    return ids.map((id) => {
      const n = by.get(id);
      return by.get(n.parentId).position.x + n.position.x + n.width / 2;
    });
  };
  const [a0, b0] = [
    mids(equal, ["a1", "a2", "a3"]),
    mids(equal, ["b1", "b2", "b3"]),
  ];
  const [a, b] = [mids(r, ["a1", "a2", "a3"]), mids(r, ["b1", "b2", "b3"])];
  console.log(`# settled before: first ${fmt(a0)} | second ${fmt(b0)}`);
  console.log(`# settled after : first ${fmt(a)} | second ${fmt(b)}`);
  // `equal` found nothing to do: one extent already, so no band.
  assert.match(
    detail(equal, "paths", LAYOUT_RULES.peersEqual),
    /already share one width/,
  );
  assert.ok(Math.abs(a0[1] - b0[1]) > 50, "middle stage apart before");
  a.forEach((x, k) => near(x, b[k], `stage ${k + 1}`));
  near(extent(r, "first", "width"), extent(r, "second", "width"), "one extent");
  assert.ok(rules(r, "paths").includes(LAYOUT_RULES.stagesShared));
});
