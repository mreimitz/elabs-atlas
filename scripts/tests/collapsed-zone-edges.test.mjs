import assert from "node:assert/strict";
import { test, after } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { groupOverlappingLabels } = await load("edges/overlap-label-groups.ts");
const { resolveEdgeEnds, floatsOnZone } = await load("edges/zone-endpoint.ts");

const box = (id, x, y, width = 100, height = 24) => ({
  id,
  x,
  y,
  width,
  height,
});

test("overlapping labels form one group, owner is the first id", () => {
  const groups = groupOverlappingLabels([
    box("c", 10, 5),
    box("a", 0, 0),
    box("b", 20, 8),
    box("far", 500, 500),
  ]);
  assert.deepEqual(groups, [{ ownerId: "a", memberIds: ["a", "b", "c"] }]);
});

test("labels chained through a neighbour group together; clear ones stay single", () => {
  const groups = groupOverlappingLabels([
    box("a", 0, 0),
    box("b", 90, 0),
    box("c", 180, 0),
    box("d", 0, 100),
  ]);
  assert.deepEqual(groups, [{ ownerId: "a", memberIds: ["a", "b", "c"] }]);
});

test("the gap decides whether touching labels count as overlapping", () => {
  const pair = [box("a", 0, 0), box("b", 100, 0)];
  assert.equal(groupOverlappingLabels(pair, 0).length, 0);
  assert.equal(groupOverlappingLabels(pair, 8).length, 1);
});

test("no input, no groups", () => {
  assert.deepEqual(groupOverlappingLabels([]), []);
});

test("edges into a collapsed zone anchor on the chip border (real diagram)", async () => {
  const { compileText } = await load("state/compile-text.ts");
  const { layoutDiagram } = await load("layout/layout-from-spec.ts");
  const text = readFileSync(
    new URL("./fixtures/integration-patterns.yaml", import.meta.url),
    "utf8",
  );
  const compiled = compileText(text);
  assert.equal(compiled.ok, true);
  const nodes = compiled.graph.nodes.map((n) => {
    const width = n.width ?? 150;
    const height = n.height ?? 80;
    return { ...n, width, height, measured: { width, height } };
  });
  const collapse = ["cloud_platform", "private_landscape"];
  const result = await layoutDiagram(nodes, compiled.graph.edges, {
    direction: "LR",
    noteAnchors: {},
    collapse,
  });
  const byId = new Map(result.nodes.map((n) => [n.id, n]));
  const geometry = (n) => {
    const w = n.measured?.width ?? n.width;
    const h = n.measured?.height ?? n.height;
    return {
      type: n.type,
      internals: { positionAbsolute: n.position },
      measured: { width: w, height: h },
    };
  };
  const proxies = result.edges.filter(
    (e) => !e.hidden && e.data?.__flowGroupProxy,
  );
  assert.ok(proxies.length >= 8, `proxies: ${proxies.length}`);
  for (const edge of proxies) {
    assert.equal(floatsOnZone(edge.data), true, edge.id);
    const s = byId.get(edge.source);
    const t = byId.get(edge.target);
    const center = (n) => ({
      x: n.position.x + (n.measured?.width ?? n.width) / 2,
      y: n.position.y + (n.measured?.height ?? n.height) / 2,
      position: "right",
    });
    const ends = resolveEdgeEnds({
      floating: floatsOnZone(edge.data),
      source: center(s),
      target: center(t),
      sourceNode: geometry(s),
      targetNode: geometry(t),
    });
    for (const [end, node, zone] of [
      [ends.source, s, s.data.collapsed],
      [ends.target, t, t.data.collapsed],
    ]) {
      if (!zone) continue;
      const w = node.measured?.width ?? node.width;
      const h = node.measured?.height ?? node.height;
      const { x, y } = node.position;
      const onVertical =
        (Math.abs(end.x - x) < 0.01 || Math.abs(end.x - (x + w)) < 0.01) &&
        end.y >= y - 0.01 &&
        end.y <= y + h + 0.01;
      const onHorizontal =
        (Math.abs(end.y - y) < 0.01 || Math.abs(end.y - (y + h)) < 0.01) &&
        end.x >= x - 0.01 &&
        end.x <= x + w + 0.01;
      assert.ok(
        onVertical || onHorizontal,
        `${edge.id} end ${JSON.stringify(end)}`,
      );
    }
  }
});

test("particles: cards are cut out, zones are not; canvas stacks above the nodes layer", async () => {
  const { cardObstacles, hitsObstacle } = await load("particles/obstacles.ts");
  const { PARTICLE_CANVAS_CLASS } = await load("particles/particle-layer.tsx");
  const nodeAt = (type, x, y, extra = {}) => ({
    type,
    measured: { width: 100, height: 50 },
    internals: { positionAbsolute: { x, y } },
    ...extra,
  });
  const nodes = [
    nodeAt("arch/zone", 0, 0),
    nodeAt("arch/service", 10, 10),
    nodeAt("arch/service", 500, 500, { hidden: true }),
    nodeAt("arch/service", 700, 0, { measured: {} }),
  ];
  const cards = cardObstacles(nodes, (n) => n.type === "arch/zone");
  assert.deepEqual(cards, [{ x: 10, y: 10, width: 100, height: 50 }]);
  assert.equal(hitsObstacle(cards, 50, 30), true);
  assert.equal(hitsObstacle(cards, 5, 5), false);
  assert.equal(hitsObstacle(cards, 5, 5, 6), true);
  assert.match(PARTICLE_CANVAS_CLASS, /\bz-\[999\]/);
});

test("DataFlowEdge floats proxy ends through floatsOnZone", () => {
  const src = readFileSync(`${root}src/edges/data-flow-edge.tsx`, "utf8");
  assert.match(src, /floating: floatsOnZone\(data\)/);
});

test("captions group for any mix of open and folded zones, from where they are drawn", async () => {
  const { proxyLabelGroups } = await load("edges/proxy-label-groups.ts");
  const flow = (id, source, target, route, extra = {}) => ({
    id,
    source,
    target,
    type: "arch/flow",
    data: { label: id, route, ...extra },
  });
  const label = (x, y) => ({ x, y, width: 100, height: 24 });
  const boxes = {
    a: { x: 0, y: 0, width: 100, height: 50 },
    b: { x: 300, y: 0, width: 100, height: 50 },
    chip: { x: 300, y: 200, width: 220, height: 48 },
  };
  const centre = (id) => {
    const b = boxes[id];
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const routeTo = (box, lab) => ({
    points: [
      { x: 100, y: 25 },
      { x: box.x, y: box.y + 25 },
    ],
    label: lab,
  });
  // Two ordinary flows and one proxy, each with a clear ELK label box.
  const edges = [
    flow("e1", "a", "b", routeTo(boxes.b, label(150, 0))),
    flow("e2", "a", "chip", routeTo(boxes.chip, label(150, 100)), {
      __flowGroupProxy: true,
    }),
    flow("e3", "a", "b", routeTo(boxes.b, label(150, 200))),
  ];
  assert.equal(
    proxyLabelGroups(edges, centre, new Set(), (id) => boxes[id]).size,
    0,
    "clear ELK labels stay separate",
  );
  // The chip's route no longer meets its live box (zone opened/folded since the layout):
  // the edge is drawn as a smooth step, so its caption moves to the midpoint of its ends.
  const moved = { ...boxes, chip: { ...boxes.chip, x: 900, y: 900 } };
  const drawn = proxyLabelGroups(
    edges,
    (id) => {
      const b = moved[id];
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    },
    new Set(),
    (id) => moved[id],
  );
  assert.equal(
    drawn.size,
    0,
    "a lone fallback caption has nothing to stack on",
  );
  // Two flows into the same moved chip: both fall back, both land on one midpoint.
  const twin = [
    ...edges,
    flow("e4", "a", "chip", routeTo(boxes.chip, label(150, 300)), {
      __flowGroupProxy: true,
    }),
  ];
  const stacked = proxyLabelGroups(
    twin,
    (id) => {
      const b = moved[id];
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    },
    new Set(),
    (id) => moved[id],
  );
  assert.deepEqual(stacked.get("e2")?.memberIds, ["e2", "e4"]);
  // Ordinary (non-proxy) flows are grouped too once they overlap.
  const same = [
    flow("e5", "a", "b", routeTo(boxes.b, label(150, 0))),
    flow("e6", "a", "b", routeTo(boxes.b, label(160, 10))),
  ];
  assert.equal(
    proxyLabelGroups(same, centre, new Set(), (id) => boxes[id]).get("e5")
      ?.ownerId,
    "e5",
  );
});
