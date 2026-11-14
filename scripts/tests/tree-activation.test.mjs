/**
 * DG-96 T3 — the tree switch-on: the switch, the registration, every starter laid out through the
 * registered family with zero geometry errors in TB, LR and radial, subtree framing for stories,
 * the drawing size covering everything an export draws, the published text keeping the tree,
 * Create listing the starters, drill-in targets, the shape control's text edits and the link
 * hiding of the decoration.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
import { baseSchemes } from "../../src/themes/base-theme-data.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
// The stores read the hash at load (as erd-activation.test.mjs stubs it); this file's own process.
globalThis.window = {
  location: { hash: "#d/trees/capabilities.yaml", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
};
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/tree-activation-entry.ts"),
);
const catalog = m.bundledCatalog();
const STARTERS = ["blank", "decomposition"];
const starter = (id) =>
  readFile(join(layered, `starters/tree/${id}.yaml`), "utf8");
const compile = (text, files = new Map()) =>
  m.compileText(text, { catalog, files });

/** The scene laid out through the registered family, as a pane does (Node: estimated sizes). */
async function laidOut(compiled, variant, direction) {
  const { graph } = compiled;
  return m.layoutWithFamily(
    m.familyFor(m.drawnKind(compiled)),
    { nodes: graph.nodes, edges: graph.edges },
    {
      direction,
      noteAnchors: {},
      collapse: [],
      treeVariant: variant,
    },
    m.measureProbe,
  );
}

const SHAPES = [
  ["tidy", "TB"],
  ["tidy", "LR"],
  ["radial", "TB"],
];

test("registration: the tree family (primed fonts, DOM-measured cards), node and edge types", async () => {
  const family = m.familyFor("tree");
  assert.equal(family, m.registeredTreeFamily);
  assert.equal(family.id, "tree");
  assert.equal(family.manual, "reorder");
  assert.equal(typeof family.prepare, "function");
  // Placement reads the DOM-measured boxes, never a box React Flow left on the scene node.
  const scene = {
    nodes: [
      {
        id: "a",
        type: "tree/node",
        data: { title: "A", depth: 0, sibling: 0, childCount: 0, order: 0 },
        measured: { width: 999, height: 999 },
      },
    ],
    edges: [],
  };
  const sizes = new Map([["a", { width: 150, height: 44 }]]);
  const placed = await family.layout(scene, sizes, {
    direction: "TB",
    noteAnchors: {},
    collapse: [],
  });
  assert.equal(placed.tree.nodes[0].rect.width, 150);
  assert.equal(placed.tree.nodes[0].rect.height, 44);
  assert.ok(m.hasOwnFamily("tree"));
  assert.ok(m.kindOffersManualLayout("tree"));
  assert.ok(m.kindHasTreeShape("tree"));
  const nodeTypes = await readFile(
    join(root, "src/nodes/node-types.ts"),
    "utf8",
  );
  const edgeTypes = await readFile(
    join(root, "src/edges/edge-types.ts"),
    "utf8",
  );
  assert.match(nodeTypes, /\[TREE_NODE_TYPE\]: TreeNode/);
  assert.match(edgeTypes, /\[TREE_LINK_TYPE\]: TreeLinkEdgeView/);
  assert.match(edgeTypes, /\[TREE_CROSS_TYPE\]: TreeCrossEdgeView/);
  // Off the DOM priming waits for nothing and the card boxes stay the scene's.
  assert.deepEqual(await m.primeTreeFonts({ nodes: [], edges: [] }), {});
  const nodes = [{ id: "a", type: "tree/node", data: { title: "A" } }];
  assert.deepEqual(m.withTreeCardSizes(undefined, nodes), nodes);
});

for (const id of STARTERS)
  for (const [variant, direction] of SHAPES)
    test(`starter ${id}: ${variant} ${direction} lays out with zero geometry errors`, async () => {
      const compiled = compile(await starter(id));
      const result = await laidOut(compiled, variant, direction);
      assert.ok(result.tree, "the whole tree layout rides on the result");
      assert.equal(result.tree.variant, variant);
      const errors = m
        .checkTreeGeometry(result.tree, compiled.graph, m.estimateTreeMeasure)
        .filter((i) => i.severity === "error");
      assert.deepEqual(errors, []);
      // Every card is placed, with its geometry; every edge has its route.
      for (const node of result.nodes)
        if (node.type === "tree/node") assert.ok(node.data.geometry, node.id);
      for (const edge of result.edges) assert.ok(edge.data.route, edge.id);
    });

test("re-layout staging keeps a card's geometry and a link's route until the new layout lands", async () => {
  const compiled = compile(await starter("blank"));
  const result = await laidOut(compiled, "tidy", "TB");
  const next = compile((await starter("blank")).replace("title:", "title: x"));
  const staged = m.stageGraph(result.nodes, next.graph, false, result.edges);
  for (const node of staged.nodes)
    assert.ok(node.data.geometry, `${node.id} keeps its geometry`);
  for (const edge of staged.edges)
    assert.ok(edge.data.route, `${edge.id} keeps its route`);
  // The variant is part of the structure: a change lays the tree out again.
  const radial = compile(
    (await starter("blank")).replace(
      "kind: tree",
      "kind: tree\nvariant: radial",
    ),
  );
  assert.notEqual(m.structureKey(radial), m.structureKey(compiled));
  assert.equal(m.treeLayoutVariant(radial.tree), "radial");
});

test("drill-in: a node with a ws/ ref opens that diagram (navigation only)", async () => {
  const text = [
    'diagram: "2"',
    "kind: tree",
    "nodes:",
    "  - title: Root",
    "    children:",
    "      - { id: flow, title: Order flow, ref: ws/shop/order-flow }",
    "      - Other",
    "",
  ].join("\n");
  const target =
    'diagram: "2"\nkind: process\ntitle: Order flow\nsteps: [{ id: a }]\n';
  const ast = compile(text).ast;
  assert.deepEqual(m.diagramRefsOf(ast), ["shop/order-flow.yaml"]);
  const files = new Map([["shop/order-flow.yaml", { text: target, mtime: 1 }]]);
  const compiled = compile(text, files);
  const node = compiled.graph.nodes.find((n) => n.id === "flow");
  const drill = m.drillRefOf(node.data);
  assert.equal(drill.component, "shop/order-flow.yaml");
  assert.equal(drill.componentKind, "process");
  assert.equal(drill.componentTitle, "Order flow");
  assert.match(node.ariaLabel, /opens the process diagram “Order flow”/);
  // Navigation only: the tree draws the same nodes, nothing expands inline.
  assert.deepEqual(
    compiled.spec.nodes.map((n) => n.id),
    compile(text).spec.nodes.map((n) => n.id),
  );
  // A missing target is reported on the ref, as for the other kinds.
  const missing = compile(text, new Map([["shop/order-flow.yaml", null]]));
  assert.ok(missing.issues.some((i) => i.code === "ref-missing"));
});

test("a new variant or direction line goes into the header, never after story:", () => {
  const text = [
    'diagram: "2"',
    "kind: tree",
    "title: No shape written",
    "nodes:",
    "  - title: Root",
    "    children: [A, B]",
    "story:",
    "  steps:",
    "    - { title: Root, targets: [root] }",
    "",
  ].join("\n");
  const radial = m.treeShapeEdit({ variant: "radial" })(text, compile(text));
  const lines = radial.split("\n");
  assert.equal(lines[3], "variant: radial", radial);
  assert.equal(lines.indexOf("variant: radial"), 3, "right after title:");
  const lr = m.treeShapeEdit({ direction: "LR" })(text, compile(text));
  assert.equal(lr.split("\n")[3], "direction: LR", lr);
  assert.ok(lr.trimEnd().endsWith("targets: [root] }"), "story stays last");
  assert.deepEqual(compile(radial).issues, []);
});

test("a callout pin on the root is inside the story frame (TB)", async () => {
  const text = [
    'diagram: "2"',
    "kind: tree",
    "nodes:",
    "  - title: Root",
    "    children: [A, B]",
    "story:",
    "  steps:",
    "    - title: Root",
    "      targets: [a]",
    "      callouts: [{ at: root, text: Start here }]",
    "",
  ].join("\n");
  const compiled = compile(text);
  const result = await laidOut(compiled, "tidy", "TB");
  const step = compiled.view.story.steps[0];
  assert.deepEqual(step.callouts, [{ at: "root", text: "Start here" }]);
  const root = result.tree.nodes.find((n) => n.id === "root").rect;
  const frame = m.treeCameraFrame(step, result.nodes, result.edges);
  assert.ok(
    Math.abs(frame.y - (root.y - 36)) < 0.01,
    `pin above the root: ${frame.y} vs ${root.y - 36}`,
  );
  // Without the callout, the frame starts at the lit subtree.
  const bare = m.treeCameraFrame(
    { ...step, callouts: [] },
    result.nodes,
    result.edges,
  );
  assert.ok(bare.y > frame.y);
});

test("drill-in resolves from a tree node, on the canvas and from published text", async () => {
  const text = [
    'diagram: "2"',
    "kind: tree",
    "nodes:",
    "  - title: Root",
    "    children:",
    "      - { title: Order flow, ref: ws/shop/order-flow }",
    "      - Other",
    "cross:",
    "  - other -> order-flow: hands off",
    "story:",
    "  steps:",
    "    - { title: Flow, targets: [order-flow] }",
    "",
  ].join("\n");
  const target =
    'diagram: "2"\nkind: process\ntitle: Order flow\nsteps: [{ id: a }]\n';
  const files = new Map([["shop/order-flow.yaml", { text: target, mtime: 1 }]]);
  const compiled = compile(text, files);
  assert.deepEqual(compiled.issues, []);
  const opened = m.resolveDrillTarget(
    compiled.ast,
    files,
    catalog,
    m.ICON_NAMES,
    ["order-flow"],
  );
  assert.equal(opened.error, undefined, opened.error);
  assert.equal(opened.path, "shop/order-flow.yaml");
  assert.equal(opened.text, target);
  // Published through the real snapshot path: the snapshot embeds the target, rewrites the ref
  // to `ws/embedded/component-1.yaml` and must pass both validators; the node keeps its id, so
  // the cross link and the story step that name it still resolve in the viewer.
  const snapshot = await m.createViewerSnapshot({
    text,
    theme: baseSchemes.light,
    catalog: [...catalog.values()],
    iconNames: new Set(m.ICON_NAMES),
    loadDocument: async (path) => {
      const found = files.get(path);
      if (!found)
        throw Object.assign(new Error(`missing ${path}`), { status: 404 });
      return found.text;
    },
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  m.validateSnapshot(JSON.parse(JSON.stringify(snapshot)));
  m.validateSnapshotContent(snapshot);
  const published = snapshot.documents["published.yaml"];
  assert.match(published, /ref: ws\/embedded\/component-1\.yaml/);
  assert.match(published, /id: order-flow/);
  assert.doesNotMatch(published, /shop\/order-flow/);
  const embedded = new Map(
    Object.entries(snapshot.documents).map(([path, t]) => [
      path,
      { text: t, mtime: 1 },
    ]),
  );
  const viewer = m.compileText(published, {
    catalog: new Map(snapshot.catalog.map((e) => [e.name, e])),
    files: embedded,
  });
  assert.deepEqual(viewer.issues, [], JSON.stringify(viewer.issues));
  assert.deepEqual(
    viewer.spec.nodes.map((n) => n.id),
    compiled.spec.nodes.map((n) => n.id),
  );
  assert.deepEqual(
    viewer.spec.edges.map((e) => [e.id, e.source, e.target]),
    compiled.spec.edges.map((e) => [e.id, e.source, e.target]),
  );
  assert.deepEqual(viewer.view.story, compiled.view.story);
  assert.equal(
    m.drillRefOf(viewer.graph.nodes.find((n) => n.id === "order-flow").data)
      ?.component,
    "embedded/component-1.yaml",
  );
  const again = m.resolveDrillTarget(
    viewer.ast,
    embedded,
    catalog,
    m.ICON_NAMES,
    ["order-flow"],
  );
  assert.equal(again.path, "embedded/component-1.yaml");
});

test("decoration: links stay nameless and hidden whatever upstream set; a missing parent is not named by id", () => {
  const nodes = [
    {
      id: "p",
      type: "tree/node",
      data: { title: "Parent", depth: 0, childCount: 1 },
    },
    {
      id: "c",
      type: "tree/node",
      data: { title: "Child", depth: 1, childCount: 0, parent: "p" },
    },
    {
      id: "o",
      type: "tree/node",
      data: { title: "Orphan", depth: 1, childCount: 0, parent: "gone" },
    },
  ];
  const edges = [
    {
      id: "link:p->c",
      type: "tree/link",
      source: "p",
      target: "c",
      ariaLabel: "upstream",
      domAttributes: {
        role: "button",
        tabIndex: 0,
        "aria-label": "x",
        "data-x": "kept",
      },
    },
  ];
  const out = m.decorateTreeGraph(nodes, edges);
  const link = out.edges[0];
  assert.equal(link.ariaLabel, undefined);
  assert.equal(link.focusable, false);
  assert.equal(link.ariaRole, "presentation");
  assert.equal(link.domAttributes["aria-hidden"], "true");
  assert.equal(link.domAttributes.role, undefined);
  assert.equal(link.domAttributes.tabIndex, undefined);
  assert.equal(link.domAttributes["aria-label"], undefined);
  assert.equal(link.domAttributes["data-x"], "kept");
  const orphan = out.nodes.find((n) => n.id === "o");
  assert.doesNotMatch(orphan.ariaLabel, /gone/);
  assert.match(out.nodes.find((n) => n.id === "c").ariaLabel, /in Parent/);
});
