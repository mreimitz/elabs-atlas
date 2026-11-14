import assert from "node:assert/strict";
import { after, test } from "node:test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { buildTreeScene, capabilityScene } from "./fixtures/tree-scenes.mjs";
const server = await testViteServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
});
after(() => server.close());
const m = await server.ssrLoadModule("/src/layout/families/tree.ts");
const sample = () =>
  buildTreeScene(
    [
      {
        id: "root",
        children: [
          {
            id: "short",
            children: [
              {
                id: "hidden-long",
                title: "A considerably longer title at depth two",
                children: [{ id: "deep" }],
              },
            ],
          },
          {
            id: "long",
            title: "A longer sibling",
            children: [{ id: "visible", title: "Small" }],
          },
        ],
      },
    ],
    [{ from: "hidden-long", to: "visible", label: "Dependency" }],
  );
const dimensions = (layout) =>
  new Map(
    layout.nodes.map((n) => [
      n.id,
      { width: n.rect.width, height: n.rect.height },
    ]),
  );
for (const view of [
  { direction: "LR" },
  { direction: "TB" },
  { variant: "radial" },
]) {
  test(`full-source depth sizing survives collapse and re-expansion ${JSON.stringify(view)}`, () => {
    const scene = sample();
    scene.nodes.find((n) => n.id === "long").data.description =
      "A long description that wraps onto two lines and continues for quite a while after that point.";
    scene.nodes.find((n) => n.id === "long").data.details = [
      { label: "Team", value: "Commerce platform" },
    ];
    const open = m.layoutTree(scene, undefined, view);
    const sizes = dimensions(open);
    assert.deepEqual(sizes.get("short"), sizes.get("long"));
    assert.deepEqual(sizes.get("hidden-long"), sizes.get("visible"));
    const closedScene = {
      ...scene,
      nodes: scene.nodes.map((n) =>
        n.id === "short"
          ? { ...n, data: { ...n.data, treeCollapsed: true } }
          : n,
      ),
    };
    const closed = m.layoutTree(closedScene, undefined, view);
    assert.equal(closed.nodes.length, open.nodes.length - 2);
    for (const [id, size] of dimensions(closed))
      assert.deepEqual(size, sizes.get(id), id);
    assert.equal(closed.cross.length, 0);
    const attached = m.attachTreeLayout(closedScene, closed);
    assert.equal(
      attached.nodes.find((n) => n.id === "hidden-long").hidden,
      true,
    );
    assert.equal(
      attached.nodes.find((n) => n.id === "short").data.childCount,
      1,
    );
    assert.equal(
      attached.edges.find((e) => e.type === "tree/cross").hidden,
      true,
    );
    assert.ok(closed.nodes.find((n) => n.id === "short").disclosure);
    const restoredScene = {
      ...attached,
      nodes: attached.nodes.map((n) => ({
        ...n,
        data: { ...n.data, treeCollapsed: false },
      })),
    };
    const restored = m.layoutTree(restoredScene, undefined, view);
    assert.deepEqual(dimensions(restored), sizes);
    const restoredAttached = m.attachTreeLayout(restoredScene, restored);
    assert.ok(restoredAttached.nodes.every((n) => n.hidden === false));
    assert.ok(restoredAttached.edges.every((e) => e.hidden === false));
    assert.deepEqual(
      scene.nodes.map((n) => n.data.treeCollapsed),
      scene.nodes.map(() => undefined),
    );
    if (view.variant !== "radial") {
      for (const route of open.links) {
        const edge = scene.edges.find((e) => e.id === route.id);
        const source = open.nodes.find((n) => n.id === edge.source);
        assert.deepEqual(source.disclosure.point, route.points[0]);
      }
    }
  });
  test(`default depth geometry remains valid for sixty-node capability tree ${JSON.stringify(view)}`, () => {
    const scene = capabilityScene();
    const layout = m.layoutTree(scene, undefined, view);
    assert.deepEqual(
      m.checkTreeGeometry(layout, scene).filter((i) => i.severity === "error"),
      [],
    );
    for (const depth of new Set(layout.nodes.map((n) => n.depth))) {
      const sizes = layout.nodes
        .filter((n) => n.depth === depth)
        .map((n) => [n.rect.width, n.rect.height]);
      assert.ok(
        sizes.every(
          (size) => JSON.stringify(size) === JSON.stringify(sizes[0]),
        ),
      );
    }
  });
}
test("description and details increase common height but never widen a depth", () => {
  const scene = sample();
  const before = m.measureTreeCards(scene);
  const node = scene.nodes.find((n) => n.id === "short");
  node.data.description = "A very long description ".repeat(30);
  const desc = m.measureTreeCards(scene);
  assert.equal(desc.get("short").width, before.get("short").width);
  assert.equal(desc.get("short").height - before.get("short").height, 40);
  node.data.details = [
    {
      label: "Owning team",
      value: "averylongunbrokentokenthatmustwrapwithoutwideningthecard",
    },
  ];
  const details = m.measureTreeCards(scene);
  assert.equal(details.get("short").width, before.get("short").width);
  assert.ok(details.get("short").height > desc.get("short").height);
  assert.deepEqual(details.get("short"), details.get("long"));
});

test("radial hierarchy leaves tall branch cards outward at their disclosure junction", () => {
  const scene = sample();
  for (const node of scene.nodes.filter((n) => n.data.childCount)) {
    node.data.description =
      "A description long enough to wrap onto two lines beneath the title.";
    node.data.details = [
      { label: "Owner", value: "Commerce team" },
      { label: "Status", value: "Planned" },
    ];
  }
  const layout = m.layoutTree(scene, undefined, { variant: "radial" });
  for (const route of layout.links) {
    const edge = scene.edges.find((e) => e.id === route.id);
    const source = layout.nodes.find((n) => n.id === edge.source);
    const target = layout.nodes.find((n) => n.id === edge.target);
    const samples = m.sampleCubic(route.points, 64);
    assert.equal(
      m.curveReenters(samples, source.rect),
      false,
      `${route.id} source`,
    );
    assert.equal(
      m.curveReenters(samples, target.rect),
      false,
      `${route.id} target`,
    );
    if (source.depth > 0)
      assert.deepEqual(route.points[0], source.disclosure.point);
  }
});

for (const view of [
  { direction: "LR" },
  { direction: "TB" },
  { variant: "radial" },
]) {
  test(`hierarchy labels reserve spacing and clear cards, controls and other labels ${JSON.stringify(view)}`, () => {
    const scene = sample();
    const before = dimensions(m.layoutTree(scene, undefined, view));
    for (const [index, edge] of scene.edges
      .filter((e) => e.type === "tree/link")
      .entries())
      edge.data.label = index % 2 ? "+" : "Supports the business";
    const layout = m.layoutTree(scene, undefined, view);
    assert.deepEqual(
      dimensions(layout),
      before,
      "relationship labels cannot widen cards",
    );
    const blocks = layout.links.map((link) => link.label);
    assert.ok(blocks.every(Boolean));
    for (const [index, block] of blocks.entries()) {
      assert.ok(block.lines.length <= 2);
      for (const node of layout.nodes) {
        assert.equal(
          m.rectsOverlap(block.box, node.rect, 4),
          false,
          `${index} overlaps ${node.id}`,
        );
        if (node.disclosure)
          assert.equal(
            m.rectsOverlap(
              block.box,
              {
                x: node.disclosure.point.x - 12,
                y: node.disclosure.point.y - 12,
                width: 24,
                height: 24,
              },
              4,
            ),
            false,
          );
      }
      for (const earlier of blocks.slice(0, index))
        assert.equal(m.rectsOverlap(block.box, earlier.box, 4), false);
      for (const cross of layout.cross)
        if (cross.label)
          assert.equal(m.rectsOverlap(block.box, cross.label.box, 4), false);
      assert.ok(block.box.x >= 0 && block.box.y >= 0);
      assert.ok(block.box.x + block.box.width <= layout.size.width);
      assert.ok(block.box.y + block.box.height <= layout.size.height);
    }
    assert.deepEqual(
      m
        .checkTreeGeometry(layout, scene)
        .filter((issue) => issue.severity === "error"),
      [],
    );
    scene.nodes.find((node) => node.id === "short").data.treeCollapsed = true;
    const closed = m.layoutTree(scene, undefined, view);
    assert.equal(closed.links.length, layout.links.length - 2);
    assert.ok(closed.links.every((route) => route.label));
  });
}
