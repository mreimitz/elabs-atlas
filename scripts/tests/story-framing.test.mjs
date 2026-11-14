import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const frame = await load("story/frame-math.ts");
const { calloutLetter } = await load("story/callout-letter.ts");
const markers = await load("story/node-markers.ts");
const api = await load("server-surface.ts");
const flow = await load("spec/flow-spec/index.ts");
const arch = await load("spec/compile/arch-definitions.ts");
const layout = await load("layout/layout-from-spec.ts");
const { resolveStory } = await load("story/resolve-story.ts");
const { visibleStoryTarget } = await load("story/visible-targets.ts");
const { compileText } = await load("state/compile-text.ts");

const text = await readFile(
  `${root}scripts/tests/fixtures/integration-patterns.yaml`,
  "utf8",
);
const checked = await api.checkDiagramResolved(text, async () => null);
const graph = flow.toReactFlow(checked.spec, arch.ARCH_DEFINITIONS);
const sized = graph.nodes.map((node) => {
  const width = node.type === "arch/zone" ? 400 : 160;
  const height = node.type === "arch/zone" ? 300 : 90;
  return { ...node, width, height, measured: { width, height } };
});
const laid = await layout.layoutDiagram(sized, graph.edges, {
  direction: checked.spec.layout?.direction ?? "LR",
  noteAnchors: checked.view.noteAnchors,
  collapse: checked.view.collapsed,
});
const story = resolveStory(checked.ast);
const tree = compileText(`diagram: "2"
kind: tree
title: Story marker regression
nodes:
  - id: platform
    title: Platform
    children:
      - id: customer
        title: Customer capabilities
        children:
          - { id: checkout, title: Checkout }
          - { id: orders, title: Order tracking }
      - id: operations
        title: Operations
        children:
          - { id: fulfilment, title: Fulfilment }
cross:
  - { id: shipment, from: fulfilment, to: orders, label: Shipment status }
story:
  steps:
    - { title: Customer capabilities, targets: [customer] }
    - { title: Operations, targets: [operations] }
    - { title: Shipment status, targets: [shipment] }
`);
await server.close();

const abs = (node, byId) => {
  let { x, y } = node.position;
  for (let p = node.parentId; p; p = byId.get(p)?.parentId) {
    x += byId.get(p).position.x;
    y += byId.get(p).position.y;
  }
  return { x, y, width: node.width, height: node.height };
};
const byId = new Map(laid.nodes.map((n) => [n.id, n]));
const PANE = { width: 1500, height: 900 };
const INSETS = { top: 16, left: 16, right: 16, bottom: 200 };
const LIMITS = { minZoom: 0.05, maxZoom: 1.25 };

test("real diagram: story resolves with eight steps", () => {
  assert.ok(story, "story available on the checked diagram");
  assert.equal(story.steps.length, 8);
  assert.deepEqual(story.issues, []);
});

test("every step is anchored: an edge marker or a node marker, none dropped", () => {
  const node = markers.nodeStepMarkers(story, laid.nodes, laid.edges);
  const nodeSteps = new Set(node.map((m) => m.stepIndex));
  story.steps.forEach((step, index) => {
    const onEdge = step.edgeIds.some((id) =>
      laid.edges.some((e) => markers.edgeDrawsFlow(e, id)),
    );
    assert.ok(onEdge || nodeSteps.has(index), `step ${index + 1} unmarked`);
    assert.ok(!(onEdge && nodeSteps.has(index)), "never both");
  });
  // Node-only steps 1, 3, 4, 6 (indices 0, 2, 3, 5) are the ones the view dropped.
  for (const index of [0, 2, 3, 5]) assert.ok(nodeSteps.has(index));
  assert.deepEqual(
    node.map((m) => m.number),
    [...node.map((m) => m.stepIndex + 1)],
  );
});

test("a hidden flow edge falls back to the target node marker", () => {
  const edges = laid.edges.map((e) => ({ ...e, hidden: true }));
  const all = markers.nodeStepMarkers(story, laid.nodes, edges);
  assert.equal(all.length, 8);
});

test("compiled tree subtree steps keep numbered markers despite visible hierarchy edges", () => {
  assert.equal(tree.ok, true, JSON.stringify(tree.issues));
  const { nodes, edges } = tree.graph;
  const treeStory = tree.view.story;
  assert.ok(
    treeStory.steps
      .slice(0, 2)
      .every((step) =>
        step.edgeIds.some((id) =>
          edges.some((edge) => edge.id === id && edge.type === "tree/link"),
        ),
      ),
    "real subtree resolution includes visible hierarchy edges",
  );
  assert.deepEqual(
    markers.nodeStepMarkers(treeStory, nodes, edges).slice(0, 2),
    [
      {
        stepIndex: 0,
        number: 1,
        title: "Customer capabilities",
        nodeId: "customer",
      },
      { stepIndex: 1, number: 2, title: "Operations", nodeId: "operations" },
    ],
  );
});

test("an authored tree cross-link-only step marks its source node", () => {
  const { nodes, edges } = tree.graph;
  assert.deepEqual(tree.view.story.steps[2].edgeIds, ["shipment"]);
  assert.ok(edges.some((edge) => edge.id === "shipment" && !edge.hidden));
  assert.deepEqual(
    markers
      .nodeStepMarkers(tree.view.story, nodes, edges)
      .filter((marker) => marker.stepIndex === 2),
    [
      {
        stepIndex: 2,
        number: 3,
        title: "Shipment status",
        nodeId: "fulfilment",
      },
    ],
  );
});

test("collapsed tree story targets place their markers at the visible ancestor", () => {
  const nodes = tree.graph.nodes.map((node) => ({
    ...node,
    hidden: node.id !== "platform",
  }));
  const edges = tree.graph.edges.map((edge) => ({ ...edge, hidden: true }));
  assert.equal(visibleStoryTarget("orders", nodes)?.id, "platform");
  assert.deepEqual(
    markers
      .nodeStepMarkers(tree.view.story, nodes, edges)
      .map(({ number, nodeId }) => ({ number, nodeId })),
    [1, 2, 3].map((number) => ({ number, nodeId: "platform" })),
  );
});

test("hidden tree ancestry cycles and missing ancestors terminate without a marker", () => {
  const nodes = tree.graph.nodes.map((node) => ({
    ...node,
    hidden: true,
    data: {
      ...node.data,
      parent: node.id === "platform" ? "orders" : node.data.parent,
    },
  }));
  assert.equal(visibleStoryTarget("orders", nodes), undefined);
  const orphan = nodes.filter((node) => node.id !== "platform");
  assert.equal(visibleStoryTarget("orders", orphan), undefined);
  assert.deepEqual(
    markers.nodeStepMarkers(tree.view.story, nodes, tree.graph.edges),
    [],
  );
});

test("each real step frames the union of its nodes and edge routes inside the free pane", () => {
  const zooms = [];
  let routed = 0;
  for (const [index, step] of story.steps.entries()) {
    const rects = step.nodeIds.flatMap((id) => {
      const node = visibleStoryTarget(id, laid.nodes);
      return node
        ? [
            {
              ...abs(node, byId),
              y: abs(node, byId).y - frame.STORY_MARK_RISE,
              height: node.height + frame.STORY_MARK_RISE,
            },
          ]
        : [];
    });
    for (const id of step.edgeIds) {
      const edge = laid.edges.find((e) => e.id === id);
      const pts = edge?.data?.route?.points ?? [];
      routed += pts.length;
      for (const p of pts) rects.push({ x: p.x, y: p.y, width: 0, height: 0 });
    }
    const view = frame.storyFrameViewport(rects, PANE, INSETS, LIMITS);
    assert.ok(view, `step ${index + 1} frames`);
    const box = frame.unionRects(rects);
    zooms.push(view.zoom);
    assert.ok(view.zoom >= LIMITS.minZoom && view.zoom <= LIMITS.maxZoom);
    // Screen box of the union must sit inside the free area (above the caption).
    const left = box.x * view.zoom + view.x;
    const right = (box.x + box.width) * view.zoom + view.x;
    const top = box.y * view.zoom + view.y;
    const bottom = (box.y + box.height) * view.zoom + view.y;
    const tol = view.zoom === LIMITS.minZoom ? Infinity : 0.5;
    assert.ok(
      left >= INSETS.left - tol && right <= PANE.width - INSETS.right + tol,
    );
    assert.ok(
      top >= INSETS.top - tol && bottom <= PANE.height - INSETS.bottom + tol,
    );
  }
  assert.ok(zooms.every(Number.isFinite));
  assert.ok(routed > 0, "edge routes contributed to the frames");
});

test("framing math: union, caption room, clamping, centring", () => {
  assert.equal(frame.storyFrameViewport([], PANE, INSETS, LIMITS), null);
  const small = frame.storyFrameViewport(
    [{ x: 100, y: 100, width: 10, height: 10 }],
    PANE,
    INSETS,
    LIMITS,
  );
  assert.equal(small.zoom, LIMITS.maxZoom);
  const centreX = 105 * small.zoom + small.x;
  assert.ok(Math.abs(centreX - (INSETS.left + (PANE.width - 32) / 2)) < 1e-9);
  const centreY = 105 * small.zoom + small.y;
  assert.ok(
    Math.abs(centreY - (INSETS.top + (PANE.height - 16 - 200) / 2)) < 1e-9,
  );
  const huge = frame.storyFrameViewport(
    [{ x: 0, y: 0, width: 1e6, height: 1e6 }],
    PANE,
    INSETS,
    LIMITS,
  );
  assert.equal(huge.zoom, LIMITS.minZoom);
  // Two distant targets: the frame covers both.
  const both = frame.storyFrameViewport(
    [
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 2000, y: 1000, width: 100, height: 100 },
    ],
    PANE,
    INSETS,
    LIMITS,
  );
  assert.ok(both.zoom < 0.7);
  // More caption means less zoom, never more.
  const taller = frame.storyFrameViewport(
    [{ x: 0, y: 0, width: 800, height: 800 }],
    PANE,
    { ...INSETS, bottom: 400 },
    LIMITS,
  );
  const shorter = frame.storyFrameViewport(
    [{ x: 0, y: 0, width: 800, height: 800 }],
    PANE,
    INSETS,
    LIMITS,
  );
  assert.ok(taller.zoom < shorter.zoom);
});

test("callout pins are lettered a..z, then aa, ab..., never numbers", () => {
  assert.equal(calloutLetter(0), "a");
  assert.equal(calloutLetter(1), "b");
  assert.equal(calloutLetter(25), "z");
  assert.equal(calloutLetter(26), "aa");
  assert.equal(calloutLetter(27), "ab");
  assert.equal(calloutLetter(51), "az");
  assert.equal(calloutLetter(52), "ba");
  assert.equal(calloutLetter(-3), "a");
});
