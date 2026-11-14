// DG-120 A — peers equal through the fixed second pass (src/layout/semantic-layout.ts
// `peerBands`, src/layout/layout-from-spec.ts `layoutVisible`), its trace in the layout plan
// (src/layout/layout-plan.ts) and the single-rank rule for automatic bands.
//
// The dialect key `peers` is a later deliverable: these tests set the compiled zone data field
// `data.peers` (`equal | compare | free`) on the compiled spec before the layout report runs.
// Fixture: pack/<id>/checks/fixtures/layout-quality/answers-peers.yaml (RS-09 §1.1), its formulation zone
// flowing LR as written and a TB copy; the estate of tests/zone-floors.mjs for the 382 px case.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { peerBands, zonePeers } = await load("layout/semantic-layout.ts");
const { LAYOUT_RULES } = await load("layout/layout-plan.ts");
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { toReactFlow } = await load("spec/flow-spec/index.ts");
const { ARCH_DEFINITIONS } = await load("spec/compile/arch-definitions.ts");
const { sizeNodesEstimated } = await load("layout/node-size-estimate.ts");

/** The estate of tests/zone-floors.mjs: a one-node zone beside a three-node TB zone. */
const ESTATE = `diagram: "1"
title: Distribution estate
direction: LR
zones:
  - id: edge
    owner: customer
    kind: trust-boundary
    title: Public edge
    children:
      - id: gateway
        icon: lucide/server
        title: API gateway
  - id: estate
    owner: partner
    kind: datacenter
    title: Estate
    direction: TB
    children:
      - id: docks
        kind: generic
        title: Docks
        children:
          - id: d1
            icon: lucide/server
            title: Inbound dock
          - id: d2
            icon: lucide/server
            title: Sorting
          - id: d3
            icon: lucide/server
            title: Outbound dock
      - id: returns
        kind: generic
        title: Returns
        children:
          - id: r1
            icon: lucide/server
            title: Returns desk
nodes:
  - id: customer
    type: actor
    title: Customer
flows:
  - customer -> gateway: Orders
  - gateway -> d1: Ship
  - d1 -> d2
  - d2 -> d3
notes:
  - at: docks
    text: Three stops in a row.
`;

test("zonePeers reads equal, compare and free; anything else is unset", () => {
  assert.equal(zonePeers({ peers: "equal" }), "equal");
  assert.equal(zonePeers({ peers: "compare" }), "compare");
  assert.equal(zonePeers({ peers: "free" }), "free");
  assert.equal(zonePeers({ peers: "same" }), undefined);
  assert.equal(zonePeers({}), undefined);
  assert.equal(zonePeers(undefined), undefined);
});

// `peerBands` on laid boxes (positions relative to the authored parent), so the parallel
// default is checked with both values whatever the constant is.
const zone = (id, parentId, x, y, width, height, data = {}) => ({
  id,
  parentId,
  type: "arch/zone",
  position: { x, y },
  width,
  height,
  data: { title: id, kind: "generic", owner: "customer", ...data },
});
const leaf = (id, parentId, x, y) => ({
  id,
  parentId,
  type: "arch/service",
  position: { x, y },
  width: 120,
  height: 80,
  data: { title: id },
});
const flowEdge = (source, target) => ({
  id: `${source}->${target}`,
  source,
  target,
  data: { kind: "data" },
});
/** LR parent `p` with two stacked children: `a` runs three nodes, `b` two. */
const stacked = (parentData) => [
  zone("p", undefined, 0, 0, 800, 400, parentData),
  zone("a", "p", 16, 60, 600, 140),
  leaf("a1", "a", 16, 60),
  leaf("a2", "a", 200, 60),
  leaf("a3", "a", 400, 60),
  zone("b", "p", 16, 220, 400, 140),
  leaf("b1", "b", 16, 60),
  leaf("b2", "b", 200, 60),
];
const groups = new Set(["p", "a", "b"]);
const bandsOf = (laid, edges = [], parallelDefault) => {
  const notes = [];
  const bands = peerBands(
    laid,
    edges,
    "LR",
    groups,
    new Set(),
    notes,
    parallelDefault,
  );
  return { bands, notes };
};

test("peerBands: the parallel default bands unconnected children only when it is equal", () => {
  const parallel = stacked({ arrangement: "parallel" });
  const on = bandsOf(parallel, [], "equal");
  assert.deepEqual(
    on.bands.map(({ ids, extent, source }) => ({ ids, extent, source })),
    [{ ids: ["a", "b"], extent: 600, source: "default" }],
  );
  assert.deepEqual(bandsOf(parallel, [], "free").bands, []);
  // A flow joining two children: no default band; a written equal bands them anyway.
  const joined = [flowEdge("a3", "b1")];
  assert.deepEqual(bandsOf(parallel, joined, "equal").bands, []);
  const written = stacked({ arrangement: "parallel", peers: "equal" });
  assert.deepEqual(
    bandsOf(written, joined, "free").bands.map((b) => b.source),
    ["equal"],
  );
  // Written free: no band, not even the automatic one without an arrangement.
  assert.deepEqual(bandsOf(stacked({ peers: "free" }), [], "equal").bands, []);
  assert.deepEqual(
    bandsOf(stacked({}), [], "free").bands.map((b) => b.source),
    ["inferred"],
  );
  // `sequence` never gets the default.
  assert.deepEqual(
    bandsOf(stacked({ arrangement: "sequence" }), [], "equal").bands,
    [],
  );
});

test("peerBands: a written equal that is already met, or cannot be, leaves a note", () => {
  const even = stacked({ arrangement: "parallel", peers: "equal" });
  even.find((n) => n.id === "b").width = 600;
  const settled = bandsOf(even);
  assert.deepEqual(settled.bands, []);
  assert.deepEqual(
    settled.notes.map(({ outcome, extent }) => ({ outcome, extent })),
    [{ outcome: "settled", extent: 600 }],
  );
  // Side by side along the flow (a sequence): not stacked, so not applicable.
  const along = stacked({ arrangement: "sequence", peers: "equal" });
  along.find((n) => n.id === "b").position = { x: 650, y: 60 };
  const unstacked = bandsOf(along);
  assert.deepEqual(unstacked.bands, []);
  assert.deepEqual(
    unstacked.notes.map((n) => n.outcome),
    ["unstacked"],
  );
});

// DG-118 hand-over: in a TB diagram `returns` (one node) sits beside `docks` (three nodes, TB)
// and took the band height (382 px in the browser) where its content needs about 148 px.
/** ELK's boxes for `text` (estimated node sizes, as the layout report uses). */
async function laidOut(text, direction, peers = {}) {
  const checked = await checkDiagramResolved(text, async () => null);
  for (const [id, mode] of Object.entries(peers))
    checked.spec.nodes.find((n) => n.id === id).data.peers = mode;
  const spec = {
    ...checked.spec,
    layout: { ...checked.spec.layout, direction },
  };
  const graph = toReactFlow(spec, ARCH_DEFINITIONS);
  const result = await layoutDiagram(
    sizeNodesEstimated(graph.nodes),
    graph.edges,
    {
      direction,
      noteAnchors: checked.view?.noteAnchors ?? {},
      collapse: [],
    },
  );
  return {
    box: new Map(result.nodes.map((n) => [n.id, n])),
    plan: result.plan,
    floors: result.zoneFloors,
  };
}
const peerRules = (plan, id) =>
  plan[id].map((e) => e.rule).filter((rule) => rule.startsWith("peers."));

test("TB: a one-node peer beside a tall TB sibling keeps its own height and the leading border", async () => {
  const { box, plan, floors } = await laidOut(ESTATE, "TB");
  const docks = box.get("docks"),
    returns = box.get("returns");
  console.log(
    `# estate TB automatic: docks ${docks.height}, returns ${returns.height} (height; was the band height)`,
  );
  assert.ok(
    docks.height - returns.height > 150,
    `${docks.height} vs ${returns.height}`,
  );
  // Header 44 + inset 16, the 72 px node, the bottom inset 16: its content only.
  assert.equal(returns.height, 44 + 16 + 72 + 16);
  // Still one leading border: the band keeps `returns` to the layer's top edge.
  assert.equal(returns.position.y, docks.position.y);
  // No floor holds `returns` at the band height.
  assert.equal(floors.has("returns"), false);
  assert.deepEqual(peerRules(plan, "estate"), [
    LAYOUT_RULES.peersBand,
    LAYOUT_RULES.peersSingleRank,
  ]);
  const [band, own] = plan.estate.filter((e) => e.rule.startsWith("peers."));
  assert.match(band.detail, /share a leading border\.$/);
  assert.match(own.detail, /`returns` keeps its own height/);

  // Written `peers: equal`: the author asked for one height, so `returns` takes it.
  const equal = await laidOut(ESTATE, "TB", { estate: "equal" });
  const [d, r] = ["docks", "returns"].map((id) => equal.box.get(id).height);
  console.log(`# estate TB peers equal: docks ${d}, returns ${r} (height)`);
  assert.ok(Math.abs(d - r) <= 1, `${d} vs ${r}`);
  assert.equal(equal.floors.get("returns")?.height, r);
  assert.deepEqual(peerRules(equal.plan, "estate"), [LAYOUT_RULES.peersEqual]);
});

// DG-120 D: the canvas hands `layoutDiagram` React Flow's leaves, sized in `measured` only.
// `singleRank` read `width`/`height` alone, so a one-node zone never counted as one rank there
// and `returns` still took the band height in the browser.
test("TB: the one-node peer keeps its own height with canvas-shaped leaves too", async () => {
  const checked = await checkDiagramResolved(ESTATE, async () => null);
  const spec = {
    ...checked.spec,
    layout: { ...checked.spec.layout, direction: "TB" },
  };
  const graph = toReactFlow(spec, ARCH_DEFINITIONS);
  const sized = sizeNodesEstimated(graph.nodes);
  const canvas = sized.map((node) => {
    if (sized.some((n) => n.parentId === node.id)) return node;
    const { width: _w, height: _h, ...leaf } = node;
    return leaf;
  });
  const result = await layoutDiagram(canvas, graph.edges, {
    direction: "TB",
    noteAnchors: checked.view?.noteAnchors ?? {},
    collapse: [],
    handleAnchors: new Map(),
  });
  const box = new Map(result.nodes.map((n) => [n.id, n]));
  assert.equal(box.get("returns").height, 44 + 16 + 72 + 16);
  assert.deepEqual(peerRules(result.plan, "estate"), [
    LAYOUT_RULES.peersBand,
    LAYOUT_RULES.peersSingleRank,
  ]);
});

test("LR: the same estate sets `returns` after `docks` along the TB flow, so no band applies", async () => {
  const { box, plan } = await laidOut(ESTATE, "LR");
  const docks = box.get("docks"),
    returns = box.get("returns");
  console.log(
    `# estate LR automatic: docks ${docks.height}, returns ${returns.height} (height)`,
  );
  assert.ok(returns.position.y >= docks.position.y + docks.height);
  assert.ok(returns.height < 200, `returns ${returns.height}`);
  assert.deepEqual(peerRules(plan, "estate"), []);
});
