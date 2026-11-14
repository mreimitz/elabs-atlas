// DG-96 T1 — the tree renderers (src/nodes/tree/, src/edges/tree-*.tsx) rendered to static
// markup over real `layoutTree` output (the `#dev/tree` gallery's scenes, estimated card sizes):
// cards fill their attached rect, links and cross links draw their routes exactly, cross links
// are dashed with an arrowhead and a label pill filling its box, names are accessible, handles
// are invisible and not connectable, and `decorateTreeGraph` stacks links under cross links
// under cards.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { TreeNode, TreeCard, TREE_CARD_CLASS } = await load(
  "src/nodes/tree/tree-node.tsx",
);
const data = await load("src/nodes/tree/tree-data.ts");
const paths = await load("src/nodes/tree/tree-paths.ts");
const { TreeLinkEdgeView } = await load("src/edges/tree-link-edge.tsx");
const { TreeCrossEdgeView, TreeCrossPill } = await load(
  "src/edges/tree-cross-edge.tsx",
);
const { roundedPolyline, BEND } = await load("src/edges/rounded-path.ts");
const gallery = await load("src/galleries/tree-gallery-fixture.ts");
const { ReactFlowProvider } = await load("src/compat/flow/index.ts");
const { TREE_TEXT_CLASS, checkTreeGeometry } = await load(
  "src/layout/families/tree.ts",
);
const { archNodeVariants } = await load("src/nodes/arch-node-variants.ts");

const fixtures = Object.fromEntries(
  gallery.TREE_GALLERY_KEYS.map((key) => [
    key,
    gallery.buildTreeGalleryFixture(key),
  ]),
);
const tb = fixtures.tb;

const inFlow = (element) =>
  renderToStaticMarkup(createElement(ReactFlowProvider, null, element));
const renderNode = (node, selected = false) =>
  inFlow(createElement(TreeNode, { id: node.id, data: node.data, selected }));
const renderEdge = (View, edge) =>
  inFlow(
    createElement(
      "svg",
      null,
      createElement(View, {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        data: edge.data,
      }),
    ),
  );
const nodeOf = (f, id) => f.nodes.find((n) => n.id === id);
const edgeOf = (f, id) => f.edges.find((e) => e.id === id);
const attr = (html, slot, name) => {
  const tag = html.match(new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`))?.[0];
  return tag?.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
};

test("the gallery scenes are the 60-node capability tree (TB, LR, radial) and a small forest", () => {
  for (const key of ["tb", "lr", "radial"]) {
    const f = fixtures[key];
    assert.equal(f.nodes.filter((n) => n.type === "tree/node").length, 60);
    assert.equal(f.edges.filter((e) => e.type === "tree/link").length, 59);
    assert.equal(f.edges.filter((e) => e.type === "tree/cross").length, 3);
  }
  assert.equal(fixtures.tb.tree.direction, "TB");
  assert.equal(fixtures.lr.tree.direction, "LR");
  assert.equal(fixtures.radial.tree.variant, "radial");
  const forest = fixtures.forest;
  assert.equal(forest.nodes.length, 12);
  assert.deepEqual(
    forest.nodes.filter((n) => n.data.depth === 0).map((n) => n.id),
    ["web", "ops", "insight"],
  );
  const labels = forest.edges
    .filter((e) => e.type === "tree/cross")
    .map((e) => e.data.route.label?.lines.length ?? 0);
  // A one-line label, a wrapped one, an explicit line break and one with no label.
  assert.equal(labels[0], 1);
  assert(labels[1] >= 2, `wrapped label lines ${labels[1]}`);
  assert.equal(labels[2], 2);
  assert.equal(labels[3], 0);
  // The gallery draws what the family produced, and the family's own check passes on it.
  for (const [key, f] of Object.entries(fixtures)) {
    const errors = checkTreeGeometry(
      f.tree,
      gallery.treeGalleryScene(key),
    ).filter((issue) => issue.severity === "error");
    assert.deepEqual(errors, [], key);
  }
});

test("the scene uses the handle ids toReactFlow writes (out:out → in:in) and no FlowSpec parent", () => {
  for (const edge of tb.edges) {
    assert.equal(edge.sourceHandle, "out:out", edge.id);
    assert.equal(edge.targetHandle, "in:in", edge.id);
  }
  for (const node of tb.nodes) assert.equal(node.parentId, undefined);
});

test("a card fills its attached rect: position, node size and the card's box all equal geometry.rect", () => {
  for (const f of Object.values(fixtures))
    for (const node of f.nodes) {
      const rect = node.data.geometry.rect;
      assert.deepEqual(node.position, { x: rect.x, y: rect.y }, node.id);
      assert.equal(node.width, rect.width, node.id);
      assert.equal(node.height, rect.height, node.id);
    }
  const analytics = nodeOf(tb, "analytics");
  const { width, height } = analytics.data.geometry.rect;
  const html = renderNode(analytics);
  const style = attr(html, "tree-node", "style");
  assert.equal(
    style,
    `width:${width}px;height:${height}px;min-width:${width}px;max-width:${width}px`,
  );
  assert(html.includes(">Analytics</div>"));
});

test("a card before its first layout takes its natural size (what the canvas measures)", () => {
  const { geometry: _g, ...bare } = nodeOf(tb, "analytics").data;
  void _g;
  const html = renderNode({ id: "analytics", data: bare });
  assert.equal(attr(html, "tree-node", "style"), undefined);
  assert.match(attr(html, "tree-node", "class"), /\bw-max\b/);
  // The standalone card (the gallery measures it) has the same box classes.
  const card = renderToStaticMarkup(createElement(TreeCard, { data: bare }));
  assert.equal(
    attr(card, "tree-node", "class"),
    attr(html, "tree-node", "class"),
  );
});

test("tree cards retain measured padding and title role with a distinct neutral root", () => {
  const html = renderNode(nodeOf(tb, "platform"));
  const cls = attr(html, "tree-node", "class");
  // FlowNodeCard's surface and border, merged with archNodeVariants' card look.
  for (const token of [
    "rounded-sm",
    "border",
    "border-border-strong",
    "bg-surface-muted",
    "text-flow-node-foreground",
    "p-3",
    "shadow-none",
    "hover:shadow-none",
    "min-w-32",
    "max-w-60",
    "flex-col",
    "gap-2",
  ])
    assert(cls.split(" ").includes(token), `${token} in ${cls}`);
  // Title controls the intrinsic width; description/details stack below it.
  assert(!cls.split(" ").includes("w-60"), cls);
  assert(!cls.split(" ").includes("flex-row"), cls);
  assert.match(attr(html, "tree-node-title-row", "class"), /flex/);
  for (const token of archNodeVariants({ variant: "card", kind: "service" })
    .split(" ")
    .filter((t) => !["w-60", "flex-col", "gap-2", "p-3"].includes(t)))
    assert(TREE_CARD_CLASS.split(" ").includes(token), `card look ${token}`);
  // The title is set in the class the family measures with; the icon is the card header's mark.
  const title = attr(html, "tree-node-title", "class");
  assert(title.includes(TREE_TEXT_CLASS.title), title);
  assert(html.includes('data-slot="tree-node-icon"'));
  // A vendored mark is a 20 px ServiceLogo (its monogram in Node, no icon packs); a Lucide glyph
  // is a 20 px svg.
  assert.match(
    html,
    /data-slot="tree-node-icon"[^>]*><span[^>]*style="width:20px;height:20px"/,
  );
  assert.match(
    renderNode(nodeOf(tb, "integration")),
    /data-slot="tree-node-icon"[^>]*><svg[^>]*width="20"[^>]*height="20"/,
  );
  // A card without an icon draws none; the description is a visible two-line excerpt.
  const leaf = renderNode(nodeOf(tb, "sheets"));
  assert(!leaf.includes("tree-node-icon"));
  assert.equal(attr(html, "tree-node", "title"), undefined);
  assert.match(attr(html, "tree-node-description", "class"), /line-clamp-2/);
  assert(
    html.includes("Everything a Nova Cloud tenant offers, by capability."),
  );
  // No slack beyond the box: the title wraps in exactly the width it was measured in.
  assert(!/-me-/.test(title), title);
});

test("handles are invisible, not connectable and hidden from assistive technology", () => {
  const html = renderNode(nodeOf(tb, "analytics"));
  for (const id of ["out:out", "in:in"]) {
    const tag = html.match(
      new RegExp(`<div[^>]*data-handleid="${id}"[^>]*>`),
    )?.[0];
    assert(tag, id);
    assert.match(tag, /opacity-0/);
    assert.match(tag, /!h-0/);
    assert.match(tag, /aria-hidden="true"/);
    // React Flow's `connectable` class marks a handle that can start or end a connection; the
    // `connectablestart` / `connectableend` defaults only matter together with it.
    assert.doesNotMatch(tag, /\bconnectable(?=[\s"])/);
  }
});

test("accessible names: role, children and depth, with the description after", () => {
  const names = new Map(tb.nodes.map((n) => [n.id, n.ariaLabel]));
  assert.equal(
    names.get("analytics"),
    "Analytics, branch, 4 children, in Nova Cloud Analytics platform, depth 1",
  );
  assert.equal(
    names.get("sheets"),
    "Sheets and charts, leaf, in Visualisation, depth 3",
  );
  assert.equal(
    names.get("spaces"),
    "Spaces and roles, branch, 1 child, in Identity and access, depth 3",
  );
  assert.equal(
    names.get("platform"),
    "Nova Cloud Analytics platform, root, 5 children. Everything a Nova Cloud tenant offers, by capability.",
  );
  assert.equal(
    data.treeNodeAriaLabel({ title: "Solo", depth: 0, childCount: 0 }, "solo"),
    "Solo, root",
  );
  // Description and branch controls must not sit in an aria-hidden subtree.
  assert.doesNotMatch(
    renderNode(nodeOf(tb, "analytics")),
    /^<div[^>]*aria-hidden="true"/,
  );
  assert.equal(
    edgeOf(tb, "advisor->engine").ariaLabel,
    "Insight Advisor to Associative engine, cross link: queries",
  );
  assert.equal(
    data.TREE_UI.cross("A", "B"),
    "A to B, cross link",
    "an unlabelled cross link",
  );
});

test("a blank title is named by its id, and a blank cross label adds no dangling words", () => {
  const scene = gallery.buildTreeScene(
    [
      {
        id: "ops",
        title: "Operations",
        children: [
          { id: "fulfil", title: "", icon: "lucide/box" },
          {
            id: "spaces",
            title: "   ",
            children: [{ id: "leaf", title: "Leaf" }],
          },
        ],
      },
    ],
    [
      { from: "fulfil", to: "spaces", label: "  " },
      { from: "leaf", to: "fulfil", label: "  feeds  " },
    ],
  );
  const out = data.decorateTreeGraph(scene.nodes, scene.edges);
  const names = new Map(out.nodes.map((n) => [n.id, n.ariaLabel]));
  assert.equal(names.get("fulfil"), "fulfil, leaf, in Operations, depth 1");
  assert.equal(
    names.get("spaces"),
    "spaces, branch, 1 child, in Operations, depth 1",
  );
  // A child of a blank-titled parent names the parent by its id.
  assert.equal(names.get("leaf"), "Leaf, leaf, in spaces, depth 2");
  const cross = out.edges.filter((e) => e.type === "tree/cross");
  assert.deepEqual(
    cross.map((e) => e.ariaLabel),
    ["fulfil to spaces, cross link", "Leaf to fulfil, cross link: feeds"],
  );
  assert.deepEqual(
    cross.map((e) => e.data.name),
    cross.map((e) => e.ariaLabel),
  );
  for (const edge of out.edges)
    assert.doesNotMatch(edge.ariaLabel ?? "", / to ,|: ?$/);
  assert.equal(data.treeCrossLabel({ label: " \n " }), undefined);
  assert.equal(data.treeCrossLabel({ label: 3 }), undefined);
  // The tooltip falls back to the trimmed label when the edge is not decorated.
  const bare = renderEdge(TreeCrossEdgeView, {
    ...fixtures.forest.edges.find((e) => e.id === "checkout->shipping"),
    data: {
      ...fixtures.forest.edges.find((e) => e.id === "checkout->shipping").data,
      name: undefined,
      label: "  depends on  ",
    },
  });
  assert(bare.includes("<title>depends on</title>"));
});

test("a card names its parent, so two leaves with one title under different parents differ", () => {
  const scene = gallery.buildTreeScene([
    {
      id: "platform",
      title: "Platform",
      children: [
        {
          id: "services",
          title: "Platform services",
          children: [{ id: "settings-a", title: "Settings" }],
        },
        {
          id: "studio",
          title: "Studio",
          children: [{ id: "settings-b", title: "Settings" }],
        },
      ],
    },
  ]);
  const names = new Map(
    data
      .decorateTreeGraph(scene.nodes, scene.edges)
      .nodes.map((n) => [n.id, n.ariaLabel]),
  );
  assert.equal(
    names.get("settings-a"),
    "Settings, leaf, in Platform services, depth 2",
  );
  assert.equal(names.get("settings-b"), "Settings, leaf, in Studio, depth 2");
  assert.equal(names.get("platform"), "Platform, root, 2 children");
});

test("links keep their own domAttributes, each in a fresh object", () => {
  const scene = gallery.treeGalleryScene("forest");
  const links = scene.edges.filter((e) => e.type === "tree/link");
  links[0].domAttributes = { "data-test": "kept" };
  const out = data
    .decorateTreeGraph(scene.nodes, scene.edges)
    .edges.filter((e) => e.type === "tree/link");
  assert.equal(out[0].domAttributes["data-test"], "kept");
  assert.equal(out[0].domAttributes["aria-hidden"], "true");
  assert.notEqual(out[1].domAttributes, out[2].domAttributes);
  assert.equal(
    links[0].domAttributes["aria-hidden"],
    undefined,
    "input untouched",
  );
  assert(Object.isFrozen(data.TREE_LINK_DOM_ATTRIBUTES));
  out[1].domAttributes["data-x"] = "1";
  assert.equal(out[2].domAttributes["data-x"], undefined);
});

test("measureTreeCard rounds up, never past max-width, and never returns a non-finite size", async () => {
  const { measureTreeCard } = await load("src/nodes/tree/tree-measure.ts");
  const saved = globalThis.getComputedStyle;
  const measure = (style, offset = {}) => {
    globalThis.getComputedStyle = () => style;
    try {
      return measureTreeCard(offset);
    } finally {
      globalThis.getComputedStyle = saved;
    }
  };
  // Below the ceiling: rounded up to whole px.
  assert.deepEqual(
    measure({ width: "141.41px", height: "44px", maxWidth: "240px" }),
    { width: 142, height: 44 },
  );
  // At a fractional ceiling (compact density, max-w-60 = 213.12 px) the width is the ceiling,
  // so a wrapped title never gains the 0.88 px that could unwrap it; within a pixel under it, the
  // ceiling too (DG-96 T3, `Math.min(up(width), max)`: computed-style rounding can put the used
  // width 1/64 px under the ceiling, and keeping that would narrow the card).
  assert.deepEqual(
    measure({ width: "213.12px", height: "57.2px", maxWidth: "213.12px" }),
    { width: 213.12, height: 58 },
  );
  assert.deepEqual(
    measure({ width: "213.05px", height: "40px", maxWidth: "213.12px" }),
    { width: 213.12, height: 40 },
  );
  // Float noise does not add a pixel.
  assert.deepEqual(
    measure({ width: "128.0004px", height: "44px", maxWidth: "240px" }),
    { width: 128, height: 44 },
  );
  // Not laid out (`auto`): offsetWidth / offsetHeight, else no size at all.
  assert.deepEqual(
    measure(
      { width: "auto", height: "auto", maxWidth: "240px" },
      { offsetWidth: 150, offsetHeight: 44 },
    ),
    { width: 150, height: 44 },
  );
  assert.equal(
    measure(
      { width: "auto", height: "auto", maxWidth: "none" },
      { offsetWidth: 0, offsetHeight: 0 },
    ),
    undefined,
  );
  assert.equal(measure({ width: "", height: "", maxWidth: "" }), undefined);
  assert.deepEqual(
    measure({ width: "160px", height: "44px", maxWidth: "none" }),
    { width: 160, height: 44 },
  );
});

test("decorateTreeGraph stacks links under cross links under cards and sets the flags", () => {
  const z = data.TREE_Z;
  assert(z.link < z.cross && z.cross < z.node);
  for (const node of tb.nodes) {
    assert.equal(node.zIndex, z.node);
    // DG-96 T4: the canvas decides (`nodesDraggable`: false wherever read-only).
    assert.equal("draggable" in node, false, "the canvas decides");
  }
  for (const edge of tb.edges) {
    if (edge.type === "tree/link") {
      assert.equal(edge.zIndex, z.link);
      assert.equal(edge.focusable, false);
      assert.equal(edge.selectable, false);
      // Hidden from assistive technology: the cards' names already carry the hierarchy.
      assert.equal(edge.ariaLabel, undefined);
      assert.equal(edge.ariaRole, "presentation");
      assert.equal(edge.domAttributes["aria-hidden"], "true");
      assert("aria-label" in edge.domAttributes);
      assert.equal(edge.domAttributes["aria-label"], undefined);
      assert.notEqual(edge.domAttributes, data.TREE_LINK_DOM_ATTRIBUTES);
    } else {
      assert.equal(edge.zIndex, z.cross);
      assert.equal(edge.focusable, true);
      assert.equal(edge.data.name, edge.ariaLabel);
    }
  }
  // Other types pass through untouched; the input is not mutated.
  const other = {
    id: "x",
    type: "arch/service",
    position: { x: 0, y: 0 },
    data: {},
  };
  const otherEdge = { id: "y", type: "arch/flow", source: "x", target: "x" };
  const out = data.decorateTreeGraph([other], [otherEdge]);
  assert.equal(out.nodes[0], other);
  assert.equal(out.edges[0], otherEdge);
  const scene = gallery.treeGalleryScene("forest");
  const before = JSON.stringify(scene);
  data.decorateTreeGraph(scene.nodes, scene.edges);
  assert.equal(JSON.stringify(scene), before);
});

test("a tidy link draws its orthogonal route with the shared rounded bends, solid and headless", () => {
  let checked = 0;
  for (const f of [fixtures.tb, fixtures.lr, fixtures.forest])
    for (const edge of f.edges.filter((e) => e.type === "tree/link")) {
      const route = edge.data.route;
      assert.equal(route.curve, false);
      const html = renderEdge(TreeLinkEdgeView, edge);
      const d = roundedPolyline(route.points);
      assert(html.includes(`d="${d}"`), edge.id);
      // Solid (the focus layers say "none"), no marker, no head.
      assert.doesNotMatch(
        html,
        /stroke-dasharray="(?!none)|stroke-dasharray:|marker-end|<polygon/,
      );
      checked++;
    }
  assert.equal(checked, 59 + 59 + 9);
  assert.equal(paths.LINK_BEND, BEND);
  // An elbow's corners are quarter arcs of radius BEND (8 px) where the segments allow it.
  const elbow = paths.treeLinkPath({
    curve: false,
    points: [
      { x: 0, y: 0 },
      { x: 0, y: 28 },
      { x: 100, y: 28 },
      { x: 100, y: 56 },
    ],
  });
  assert.equal(elbow, "M0 0 L0 20 Q0 28 8 28 L92 28 Q100 28 100 36 L100 56");
});

test("a radial link draws its cubic exactly", () => {
  for (const edge of fixtures.radial.edges.filter(
    (e) => e.type === "tree/link",
  )) {
    const [a, b, c, d] = edge.data.route.points;
    const html = renderEdge(TreeLinkEdgeView, edge);
    assert(
      html.includes(
        `d="M${a.x} ${a.y} C${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}"`,
      ),
      edge.id,
    );
    assert.match(html, /data-curve=""/);
  }
});

test("a cross link draws its spline dashed, up to an arrowhead whose tip is the route's end", () => {
  let checked = 0;
  for (const f of Object.values(fixtures))
    for (const edge of f.edges.filter((e) => e.type === "tree/cross")) {
      const points = edge.data.route.points;
      assert.equal((points.length - 1) % 3, 0, edge.id);
      const html = renderEdge(TreeCrossEdgeView, edge);
      const d = attr(html, "tree-cross", "d");
      assert(d, edge.id);
      const segments = d.split(" C");
      // The route's cubics up to the head's base (the one it falls on is cut there; any cubic
      // after it lies under the head).
      const kept = segments.length - 1;
      assert(kept >= 1 && kept <= (points.length - 1) / 3, edge.id);
      assert.equal(segments[0], `M${points[0].x} ${points[0].y}`);
      // Every cubic but the last is the route's own, as given.
      for (let i = 1; i < segments.length - 1; i++) {
        const [b, c, e] = points.slice(3 * (i - 1) + 1, 3 * i + 1);
        assert.equal(segments[i], `${b.x} ${b.y} ${c.x} ${c.y} ${e.x} ${e.y}`);
      }
      // Dashed: the painted line (FlowEdgePath paints through its inline style) and its focus
      // layers, so a focused cross link keeps its dash.
      assert.match(
        attr(html, "tree-cross", "style"),
        new RegExp(`stroke-dasharray:${paths.CROSS_DASH}`),
      );
      assert.match(html, new RegExp(`stroke-dasharray="${paths.CROSS_DASH}"`));
      const head = attr(html, "tree-cross-head", "points");
      assert(head, `${edge.id} has a head`);
      const tip = points[points.length - 1];
      assert.equal(head.split(" ")[1], `${tip.x},${tip.y}`);
      assert.equal(attr(html, "tree-cross-head", "aria-hidden"), "true");
      // The tooltip carries the link in words.
      assert(html.includes(`<title>${edge.ariaLabel}</title>`), edge.id);
      checked++;
    }
  assert.equal(checked, 3 * 3 + 4);
});

test("crossPath cuts the last cubic at the head's length from the tip, along the curve", () => {
  const straight = {
    points: [
      { x: 0, y: 0 },
      { x: 0, y: 30 },
      { x: 0, y: 70 },
      { x: 0, y: 100 },
    ],
  };
  const { path, head } = paths.crossPath(straight);
  assert.equal(head[1].x, 0);
  assert.equal(head[1].y, 100);
  // The base sits a head's length (8 px) before the tip; the barbs are 4 px either side.
  assert.deepEqual(head[0], { x: -4, y: 92 });
  assert.deepEqual(head[2], { x: 4, y: 92 });
  assert.match(path, /^M0 0 C[-\d. ]+ 0 92$/);
  // A short final cubic: the base falls on the cubic before it, which is cut instead.
  const short = paths.crossPath({
    points: [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 40, y: 0 },
      { x: 60, y: 0 },
      { x: 61, y: 0 },
      { x: 62, y: 0 },
      { x: 63, y: 0 },
    ],
  });
  assert.equal(short.path.split(" C").length, 2);
  assert(Math.abs(short.head[0].x - 55) < 0.05, JSON.stringify(short.head));
  // A spline shorter than the head shrinks the head to the spline.
  const tiny = paths.crossPath({
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 4, y: 0 },
    ],
  });
  assert(Math.abs(tiny.head[0].x - 0) < 0.05, JSON.stringify(tiny.head));
  // Routes it cannot read draw nothing.
  for (const bad of [
    undefined,
    { points: [] },
    {
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    },
    {
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 2 },
        { x: NaN, y: 3 },
      ],
    },
    { points: Array.from({ length: 5 }, (_, i) => ({ x: i, y: 0 })) },
  ])
    assert.equal(paths.crossPath(bad), undefined, JSON.stringify(bad));
});

test("over random trees, a cross link's line ends at its head's base and the head points into the target", async () => {
  const family = await load("src/layout/families/tree.ts");
  const { randomTree, buildTreeScene } =
    await import("./fixtures/tree-scenes.mjs");
  const lastPoint = (d) => {
    const nums = d
      .trim()
      .split(/[\s,CLM]+/)
      .filter(Boolean)
      .map(Number);
    return { x: nums[nums.length - 2], y: nums[nums.length - 1] };
  };
  let routes = 0;
  let worstGap = 0;
  const grazing = [];
  for (const view of [
    { direction: "TB", variant: "tidy" },
    { direction: "LR", variant: "tidy" },
    { direction: "TB", variant: "radial" },
  ])
    for (let seed = 0; seed < 400; seed++) {
      const { items, cross } = randomTree(seed, {
        maxCross: 6,
        labels: ["depends on", "feeds the knowledge bases nightly"],
      });
      const scene = buildTreeScene(items, cross, view);
      const layout = family.layoutTree(scene, undefined, view);
      const rects = new Map(layout.nodes.map((n) => [n.id, n.rect]));
      const targets = new Map(
        scene.edges
          .filter((e) => e.type === "tree/cross")
          .map((e) => [e.id, e.target]),
      );
      for (const route of layout.cross) {
        const where = `${view.variant} ${view.direction} seed ${seed} ${route.id}`;
        const drawn = paths.crossPath(route);
        assert(drawn?.head, where);
        const [b1, tip, b2] = drawn.head;
        const base = { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 };
        const end = lastPoint(drawn.path);
        const gap = Math.hypot(end.x - base.x, end.y - base.y);
        worstGap = Math.max(worstGap, gap);
        assert(
          gap <= 1,
          `${where}: line ends ${gap.toFixed(2)} px from the head's base`,
        );
        assert.deepEqual(tip, route.points[route.points.length - 1], where);
        const rect = rects.get(targets.get(route.id));
        const dir = { x: tip.x - base.x, y: tip.y - base.y };
        const side = family.sideOf(rect, tip, dir);
        const out = family.NORMAL[side];
        const len = Math.hypot(dir.x, dir.y);
        // The cosine between the head and the side's inward normal: positive is into the card.
        const into = (dir.x * -out.x + dir.y * -out.y) / len;
        assert(
          into > 0,
          `${where}: the head points ${JSON.stringify(dir)} away from the ${side} side`,
        );
        // The head follows the route; a route that arrives almost along the side (a radial
        // curve whose last control lies far off to one side) gives a grazing head. Counted, not
        // failed: that is the route's shape (the family's), not the renderer's.
        if (into < 0.5) grazing.push(`${where} (${into.toFixed(2)})`);
        routes++;
      }
    }
  assert(routes > 2000, `routes checked: ${routes}`);
  assert(worstGap <= 0.02, `worst gap ${worstGap}`);
  // Tidy routes enter square to the side, so even a head reaching back into a small corner stays
  // within 60 degrees of the normal. Radial grazing heads are logged for the family's owner.
  assert.deepEqual(
    grazing.filter((g) => g.startsWith("tidy")),
    [],
  );
  console.log(
    `# cross routes ${routes}, worst gap ${worstGap.toFixed(3)} px, grazing heads ${grazing.length} (${["tidy TB", "tidy LR", "radial TB"].map((v) => `${v} ${grazing.filter((g) => g.startsWith(v)).length}`).join(", ")})`,
  );
});

test("edge views draw nothing for a route they cannot read", () => {
  for (const View of [TreeLinkEdgeView, TreeCrossEdgeView])
    for (const route of [undefined, {}, { points: [{ x: 0, y: 0 }] }])
      assert.equal(
        renderEdge(View, {
          id: "e",
          source: "a",
          target: "b",
          data: { route, order: 0 },
        }),
        "<svg></svg>",
        `${View.name} ${JSON.stringify(route)}`,
      );
});

test("the cross label is an opaque pill exactly filling its box, lines drawn as given", () => {
  const edge = edgeOf(fixtures.forest, "catalogue->settings");
  const label = edge.data.route.label;
  assert(label.lines.length >= 2);
  const html = renderToStaticMarkup(
    createElement(TreeCrossPill, { label, tooltip: edge.ariaLabel }),
  );
  // The lines are drawn at the block's line height, so they fill the pill at any density.
  assert.equal(label.box.height / label.lines.length, label.lineHeight);
  assert.equal(
    attr(html, "tree-cross-pill", "style"),
    `width:${label.box.width}px;height:${label.box.height}px;line-height:${label.lineHeight}px`,
  );
  const cls = attr(html, "tree-cross-pill", "class");
  for (const token of [
    "bg-background",
    "rounded-xs",
    ...TREE_TEXT_CLASS.label.split(" "),
  ])
    assert(cls.split(" ").includes(token), token);
  const lines = [
    ...html.matchAll(/<span class="block whitespace-pre">([^<]*)<\/span>/g),
  ].map((m) => m[1]);
  assert.deepEqual(lines, label.lines);
  assert.equal(attr(html, "tree-cross-pill", "title"), edge.ariaLabel);
  // An explicit line break stays two lines.
  const brk = edgeOf(fixtures.forest, "accounts->audit-log").data.route.label;
  assert.deepEqual(brk.lines, ["audit trail", "export"]);
});

test("the gallery is development-only, lazy and routed under #dev/tree", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(`${root}/src/app.tsx`, "utf8");
  assert.match(
    app,
    /const TreeGalleryPage = import\.meta\.env\.DEV\s*\?\s*lazy\(/,
  );
  assert.match(app, /import\("\.\/galleries\/tree-gallery-view"\)/);
  const { parseRoute } = await load("src/routes/use-hash.ts");
  for (const hash of [
    "#dev/tree",
    "#dev/tree/lr",
    "#dev/tree/radial",
    "#dev/tree/forest",
  ])
    assert.deepEqual(parseRoute(hash), { kind: "dev", name: hash.slice(5) });
  // DG-96 T3: registered for the canvas (the registration itself is checked in
  // tree-activation.test.mjs).
  const nodeTypes = await readFile(`${root}/src/nodes/node-types.ts`, "utf8");
  const edgeTypes = await readFile(`${root}/src/edges/edge-types.ts`, "utf8");
  assert.match(nodeTypes, /\[TREE_NODE_TYPE\]: TreeNode/);
  assert.match(edgeTypes, /\[TREE_LINK_TYPE\]: TreeLinkEdgeView/);
  assert.match(edgeTypes, /\[TREE_CROSS_TYPE\]: TreeCrossEdgeView/);
});

test("optional details remain semantic text below the constrained description", () => {
  const html = renderToStaticMarkup(
    createElement(TreeCard, {
      data: {
        title: "Orders",
        childCount: 0,
        description: "Owns checkout requests.",
        details: [
          { label: "Owner", value: "Commerce" },
          { label: "Boundary", value: "<script>private</script>" },
        ],
      },
      size: { width: 160, height: 140 },
    }),
  );
  assert(
    html.indexOf('data-slot="tree-node-description"') <
      html.indexOf('data-slot="tree-node-details"'),
  );
  assert.match(html, /<dl[^>]*data-slot="tree-node-details"/);
  assert.match(html, /<dt[^>]*>Owner:<\/dt>/);
  assert.match(html, /<dd[^>]*>Commerce<\/dd>/);
  assert(html.includes("&lt;script&gt;private&lt;/script&gt;"));
  assert.equal(
    attr(html, "tree-node", "style"),
    "width:160px;height:140px;min-width:160px;max-width:160px",
  );
  const bare = renderToStaticMarkup(
    createElement(TreeCard, { data: { title: "Orders", childCount: 0 } }),
  );
  assert(!bare.includes('data-slot="tree-node-description"'));
  assert(!bare.includes('data-slot="tree-node-details"'));
});

test("branch disclosure is named, exposes expanded state, and sits on the outgoing boundary", async () => {
  const { TreeNode: Card, TreeBranchContext } = await load(
    "scripts/tests/fixtures/tree-card-controls-entry.ts",
  );
  const node = {
    ...nodeOf(tb, "analytics"),
    data: {
      ...nodeOf(tb, "analytics").data,
      geometry: {
        rect: { x: 100, y: 200, width: 160, height: 80 },
        disclosure: { point: { x: 260, y: 240 }, side: "right" },
      },
    },
  };
  const render = (treeCollapsed, disabled = false) =>
    inFlow(
      createElement(
        TreeBranchContext.Provider,
        {
          value: {
            disabled,
            toggle() {},
            expandAll() {},
            collapseAll() {},
            canExpand: true,
            canCollapse: true,
          },
        },
        createElement(Card, {
          id: node.id,
          data: { ...node.data, treeCollapsed },
          selected: false,
        }),
      ),
    );
  const open = render(false);
  assert.equal(
    attr(open, "tree-branch-toggle", "aria-label"),
    "Collapse branch Analytics",
  );
  assert.equal(attr(open, "tree-branch-toggle", "aria-expanded"), "true");
  assert.equal(
    attr(open, "tree-branch-control", "style"),
    "left:160px;top:40px",
  );
  assert.equal(attr(open, "tree-branch-toggle", "data-side"), "right");
  assert.doesNotMatch(open, /^<div[^>]*aria-hidden/);
  const closed = render(true);
  assert.equal(
    attr(closed, "tree-branch-toggle", "aria-label"),
    "Expand branch Analytics",
  );
  assert.equal(attr(closed, "tree-branch-toggle", "aria-expanded"), "false");
  const locked = render(false, true);
  assert.equal(attr(locked, "tree-branch-toggle", "disabled"), "");
});

test("hierarchy labels retain literal symbols and use the shared measured neutral pill", () => {
  for (const text of [
    "supports",
    "+",
    "−",
    "<script>not executable</script>",
  ]) {
    const label = {
      lines: [text],
      box: { x: 10, y: 20, width: 84, height: 24 },
      fontSize: 12,
      lineHeight: 24,
    };
    const html = renderToStaticMarkup(
      createElement(TreeCrossPill, {
        label,
        tooltip: text,
        dimmed: true,
        slot: "tree-link-pill",
      }),
    );
    assert.equal(
      attr(html, "tree-link-pill", "style"),
      "width:84px;height:24px;line-height:24px;opacity:0.35",
    );
    assert.match(attr(html, "tree-link-pill", "class"), /bg-background/);
    assert(!html.includes("<script>"));
    assert(
      html.includes(
        text.includes("<")
          ? "&lt;script&gt;not executable&lt;/script&gt;"
          : text,
      ),
    );
  }
});

test("hierarchy labels are spoken once as part of the child's named incoming connection", () => {
  assert.equal(
    data.treeNodeAriaLabel(
      {
        title: "Reporting",
        depth: 1,
        childCount: 0,
        linkLabel: "supports",
        description: "Scheduled reports",
      },
      "reporting",
      "Analytics",
    ),
    "Reporting, leaf, in Analytics, depth 1. Incoming connection: supports. Scheduled reports",
  );
  assert.equal(
    data.treeNodeAriaLabel(
      { title: "Reporting", depth: 1, childCount: 0, linkLabel: "+" },
      "reporting",
      "Analytics",
    ),
    "Reporting, leaf, in Analytics, depth 1. Incoming connection: +",
  );
});

test("hierarchy edges dim only during unrelated story steps", async () => {
  const { TreeLinkEdgeView: Link, StoryHighlightContext } = await load(
    "scripts/tests/fixtures/tree-card-controls-entry.ts",
  );
  const edge = tb.edges.find((e) => e.type === "tree/link");
  const render = (ids) =>
    inFlow(
      createElement(
        StoryHighlightContext.Provider,
        { value: ids },
        createElement(
          "svg",
          null,
          createElement(Link, {
            id: edge.id,
            source: edge.source,
            target: edge.target,
            data: edge.data,
          }),
        ),
      ),
    );
  assert.equal(attr(render(new Set()), "tree-link", "data-dimmed"), "true");
  assert.equal(
    attr(render(new Set([edge.id])), "tree-link", "data-dimmed"),
    undefined,
  );
  assert.equal(attr(render(null), "tree-link", "data-dimmed"), undefined);
});

test("offset hierarchy labels have a noninteractive leader to the nearest pill boundary", () => {
  const edge = tb.edges.find((e) => e.type === "tree/link");
  const html = renderEdge(TreeLinkEdgeView, {
    ...edge,
    data: {
      ...edge.data,
      label: "supports",
      route: {
        ...edge.data.route,
        label: {
          lines: ["supports"],
          box: { x: 100, y: 80, width: 70, height: 24 },
          fontSize: 12,
          lineHeight: 24,
        },
        labelAnchor: { x: 40, y: 90 },
      },
    },
  });
  assert.equal(attr(html, "tree-link-label-leader", "x1"), "40");
  assert.equal(attr(html, "tree-link-label-leader", "y1"), "90");
  assert.equal(attr(html, "tree-link-label-leader", "x2"), "100");
  assert.equal(attr(html, "tree-link-label-leader", "y2"), "90");
  assert.equal(attr(html, "tree-link-label-leader", "aria-hidden"), "true");
  assert.equal(
    attr(html, "tree-link-label-leader", "style"),
    "pointer-events:none",
  );
  assert(
    !renderEdge(TreeLinkEdgeView, edge).includes(
      'data-slot="tree-link-label-leader"',
    ),
  );
});
