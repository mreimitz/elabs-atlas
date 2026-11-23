// DG-96 P2 — the `tree` layout family: the 60-node capability tree in TB, LR and radial, one
// shared sweep of 400 random trees and forests (whole and fractional sizes), cross links that
// never move a card, determinism, edge cases (one node, a chain, a wide star), runtime budgets,
// the attachment and the `LayoutFamily` surface, and the geometry check on deliberately broken
// layouts. Scenes are built straight from nested JS
// (fixtures/tree-scenes.mjs) exactly as src/spec/flow-spec/tree.ts describes them.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  CAPABILITY_TREE,
  buildTreeScene,
  capabilityScene,
  REALISTIC_LABELS,
  randomTree,
} from "./fixtures/tree-scenes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/tree-layout-entry.ts"),
);
const K = m.TREE_METRICS;

const VARIANTS = [
  { variant: "tidy", direction: "TB" },
  { variant: "tidy", direction: "LR" },
  { variant: "radial", direction: "TB" },
];
const label = (v) => (v.variant === "radial" ? "radial" : v.direction);
// Router stress fixtures intentionally supply arbitrary independent rectangles.
// Product depth sizing and collapse are covered in tree-depth-layout.test.mjs.
const lay = (scene, v, sizes) =>
  m.layoutTree(scene, sizes, { ...v, cardSizing: "individual" });
const errors = (layout, scene) =>
  m
    .checkTreeGeometry(layout, scene)
    .filter((i) => i.severity === "error")
    .map((i) => `${i.code}: ${i.message}`);
const rect = (layout, id) => layout.nodes.find((n) => n.id === id).rect;
const link = (layout, id) => layout.links.find((l) => l.id === id);
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const overlaps = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
const placementOf = (layout) =>
  JSON.stringify({
    nodes: layout.nodes,
    links: layout.links,
    center: layout.center,
    rings: layout.rings,
  });
/**
 * Every placed cross label's lines fit its box width (measured) and its box is at most
 * CROSS_MARGIN tall; a label that is not the whole text has an ellipsis.
 */
const assertLabelsFit = (layout, scene, what) => {
  for (const c of layout.cross) {
    if (!c.label) continue;
    const box = c.label.box;
    for (const line of c.label.lines)
      assert.ok(
        m.estimateTreeMeasure("label", line) <= box.width + 0.5,
        `${what} ${c.id}: ${JSON.stringify(line)} wider than its ${box.width} px box`,
      );
    assert.ok(
      box.height <= K.CROSS_MARGIN + 0.5,
      `${what} ${c.id}: label ${box.height} px tall`,
    );
    const source = scene.edges.find((e) => e.id === c.id).data.label;
    const squash = (t) => t.replace(/\s+/g, "");
    if (squash(c.label.lines.join("")) !== squash(source))
      assert.ok(
        c.label.lines.some((l) => l.endsWith("…")),
        `${what} ${c.id}: cut without an ellipsis ${JSON.stringify(c.label.lines)}`,
      );
  }
};
const withoutCross = (scene) => ({
  ...scene,
  edges: scene.edges.filter((e) => e.type !== "tree/cross"),
});

// ── The 60-node capability tree ──────────────────────────────────────────────────────

test("the capability fixture is a 60-node scene per the scene contract", () => {
  const scene = capabilityScene();
  const nodes = scene.nodes;
  assert.equal(nodes.length, 60);
  assert.equal(scene.edges.filter((e) => e.type === "tree/link").length, 59);
  assert.equal(scene.edges.filter((e) => e.type === "tree/cross").length, 3);
  assert.deepEqual(
    nodes.map((n) => n.data.order),
    nodes.map((_, k) => k),
  );
  assert.ok(nodes.every((n) => n.type === "tree/node" && !("parent" in n)));
  assert.equal(Math.max(...nodes.map((n) => n.data.depth)), 4);
  assert.ok(
    scene.edges
      .filter((e) => e.type === "tree/link")
      .every(
        (e) =>
          e.id === `link:${e.source}->${e.target}` &&
          nodes.find((n) => n.id === e.target).data.parent === e.source,
      ),
  );
  assert.equal(CAPABILITY_TREE.length, 1);
});

for (const v of VARIANTS)
  test(`capability tree (60 nodes, 3 cross links): no geometry errors in ${label(v)}`, () => {
    const scene = capabilityScene({
      direction: v.direction,
      variant: v.variant,
    });
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), []);
    assert.equal(layout.nodes.length, 60);
    assert.equal(layout.links.length, 59);
    assert.equal(layout.cross.length, 3);
    for (const c of layout.cross)
      if (v.variant === "radial") assert.equal(c.points.length, 4);
      else {
        assert.ok(c.points.length >= 4 && (c.points.length - 1) % 3 === 0);
        // The label sits on a straight run: one of the route's axis-aligned segments crosses it.
        if (c.label) {
          const b = c.label.box;
          const crosses = [];
          for (let i = 0; i + 3 < c.points.length; i += 3) {
            const [p0, , , p3] = c.points.slice(i, i + 4);
            if (p0.y === p3.y && p0.x !== p3.x)
              crosses.push(
                p0.y > b.y &&
                  p0.y < b.y + b.height &&
                  Math.min(p0.x, p3.x) < b.x + b.width &&
                  Math.max(p0.x, p3.x) > b.x,
              );
            if (p0.x === p3.x && p0.y !== p3.y)
              crosses.push(
                p0.x > b.x &&
                  p0.x < b.x + b.width &&
                  Math.min(p0.y, p3.y) < b.y + b.height &&
                  Math.max(p0.y, p3.y) > b.y,
              );
          }
          assert.ok(crosses.some(Boolean), `${c.id}'s label is on its route`);
        }
      }
    const labelled = layout.cross.filter((c) => c.label);
    assert.equal(labelled.length, 3, "every authored label is placed");
    for (const c of labelled)
      for (const n of layout.nodes)
        assert.ok(
          !overlaps(c.label.box, n.rect),
          `${c.id}'s label clears ${n.id}`,
        );
  });

test("tidy TB: one band per depth (cards share its top edge), parents centred, siblings left to right on a shared bus", () => {
  const scene = capabilityScene();
  const layout = lay(scene, VARIANTS[0]);
  const byDepth = new Map();
  for (const n of layout.nodes)
    (byDepth.get(n.depth) ?? byDepth.set(n.depth, []).get(n.depth)).push(n);
  for (const nodes of byDepth.values()) {
    const top = nodes[0].rect.y;
    for (const n of nodes) assert.equal(n.rect.y, top);
  }
  const integration = scene.nodes
    .filter((n) => n.data.parent === "integration")
    .map((n) => n.id);
  const xs = integration.map((id) => centre(rect(layout, id)).x);
  assert.deepEqual(
    [...xs].sort((a, b) => a - b),
    xs,
    "sibling order left to right",
  );
  const mid = (xs[0] + xs[xs.length - 1]) / 2;
  assert.ok(Math.abs(centre(rect(layout, "integration")).x - mid) <= 1);
  const buses = integration
    .map((id) => link(layout, `link:integration->${id}`))
    .filter((l) => l.points.length === 4)
    .map((l) => l.points[1].y);
  assert.ok(buses.length >= 2);
  assert.ok(
    buses.every((y) => y === buses[0]),
    "siblings share the parent's bus",
  );
  const l = link(layout, "link:integration->movement");
  assert.equal(l.sourceSide, "bottom");
  assert.equal(l.targetSide, "top");
  assert.equal(l.curve, false);
});

test("tidy LR: depth grows rightwards, siblings top to bottom, links right → left", () => {
  const scene = capabilityScene({ direction: "LR" });
  const layout = lay(scene, VARIANTS[1]);
  const p = rect(layout, "platform");
  const kids = ["integration", "analytics", "ai", "services", "deployment"];
  for (const id of kids) assert.ok(rect(layout, id).x >= p.x + p.width);
  const ys = kids.map((id) => centre(rect(layout, id)).y);
  assert.deepEqual(
    [...ys].sort((a, b) => a - b),
    ys,
  );
  const l = link(layout, "link:platform->ai");
  assert.equal(l.sourceSide, "right");
  assert.equal(l.targetSide, "left");
  assert.equal(layout.direction, "LR");
});

test("radial: single root at the centre, rings grow outwards, siblings clockwise from 12 o'clock", () => {
  const scene = capabilityScene({ variant: "radial" });
  const layout = lay(scene, VARIANTS[2]);
  assert.equal(layout.variant, "radial");
  assert.equal(layout.direction, "TB");
  assert.equal(layout.rings[0], 0);
  for (let d = 1; d < layout.rings.length; d++)
    assert.ok(layout.rings[d] > layout.rings[d - 1]);
  const c = centre(rect(layout, "platform"));
  assert.ok(
    Math.abs(c.x - layout.center.x) <= 1 &&
      Math.abs(c.y - layout.center.y) <= 1,
  );
  const kids = ["integration", "analytics", "ai", "services", "deployment"];
  const angles = kids.map(
    (id) => layout.nodes.find((n) => n.id === id).polar.angle,
  );
  const rel = angles.map((a) => (a - 270 + 360) % 360);
  assert.deepEqual(
    [...rel].sort((a, b) => a - b),
    rel,
    "clockwise from the top",
  );
  for (const l of layout.links) {
    assert.equal(l.curve, true);
    assert.equal(l.points.length, 4);
  }
});

// ── Cross links, determinism ─────────────────────────────────────────────────────────

for (const v of VARIANTS)
  test(`cross links never move a card (${label(v)})`, () => {
    const scene = capabilityScene({
      direction: v.direction,
      variant: v.variant,
    });
    assert.equal(
      placementOf(lay(scene, v)),
      placementOf(lay(withoutCross(scene), v)),
    );
    // Random trees: the shared sweep (seeds 1 … 120, whole and fractional sizes).
  });

test("layout is deterministic: two runs are byte-equal", () => {
  for (const v of VARIANTS) {
    const scene = capabilityScene({
      direction: v.direction,
      variant: v.variant,
    });
    assert.equal(JSON.stringify(lay(scene, v)), JSON.stringify(lay(scene, v)));
    const t = randomTree(77, { maxNodes: 200 });
    const s = buildTreeScene(t.items, t.cross);
    assert.equal(JSON.stringify(lay(s, v)), JSON.stringify(lay(s, v)));
  }
});

// ── Random trees and forests ─────────────────────────────────────────────────────────

test("a forest: roots side by side (tidy) or as the first ring round an empty centre (radial)", () => {
  const items = [
    { id: "a", children: [{ id: "a1" }, { id: "a2" }] },
    { id: "b", children: [{ id: "b1" }] },
    { id: "c" },
  ];
  const scene = buildTreeScene(items, [{ from: "a1", to: "c", label: "uses" }]);
  const tidy = lay(scene, VARIANTS[0]);
  assert.deepEqual(errors(tidy, scene), []);
  const xs = ["a", "b", "c"].map((id) => centre(rect(tidy, id)).x);
  assert.deepEqual(
    [...xs].sort((p, q) => p - q),
    xs,
  );
  assert.ok(
    ["a", "b", "c"].every((id) => rect(tidy, id).y === rect(tidy, "a").y),
  );
  const radial = lay(scene, VARIANTS[2]);
  assert.deepEqual(errors(radial, scene), []);
  assert.ok(radial.rings[0] > 0, "the centre is empty");
  for (const id of ["a", "b", "c"])
    assert.equal(
      radial.nodes.find((n) => n.id === id).polar.radius,
      radial.rings[0],
    );
});

// ── Edge cases ───────────────────────────────────────────────────────────────────────

test("a single node: one card at the page margin, no links", () => {
  const scene = buildTreeScene([{ id: "only", title: "Only node" }]);
  for (const v of VARIANTS) {
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), []);
    assert.equal(layout.links.length, 0);
    const r = rect(layout, "only");
    assert.deepEqual({ x: r.x, y: r.y }, { x: K.PAGE_PAD, y: K.PAGE_PAD });
    assert.deepEqual(layout.size, {
      width: r.width + 2 * K.PAGE_PAD,
      height: r.height + 2 * K.PAGE_PAD,
    });
    if (v.variant === "radial") assert.deepEqual(layout.rings, [0]);
  }
});

test("a single chain of 9: straight links, one card per layer", () => {
  let item = { id: "c8", title: "Step 8" };
  for (let k = 7; k >= 0; k--)
    item = { id: `c${k}`, title: `Step ${k}`, children: [item] };
  const scene = buildTreeScene([item]);
  for (const v of VARIANTS) {
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), [], label(v));
    if (v.variant === "tidy")
      for (const l of layout.links)
        assert.equal(l.points.length, 2, "a straight elbow");
  }
});

test("a wide star of 40 leaves: the hub is centred and every leaf clears its neighbours", () => {
  const scene = buildTreeScene([
    {
      id: "hub",
      title: "Hub",
      children: Array.from({ length: 40 }, (_, k) => ({
        id: `s${k}`,
        title: `Spoke ${k}`,
      })),
    },
  ]);
  for (const v of VARIANTS) {
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), [], label(v));
    const warnings = m
      .checkTreeGeometry(layout, scene)
      .filter((i) => i.severity === "warning");
    assert.deepEqual(warnings, [], `${label(v)}: no warnings on a star`);
  }
});

test("a DOM-measured card keeps its size; others are estimated inside 128…240 px", () => {
  const scene = buildTreeScene([
    {
      id: "root",
      title: "Root",
      size: { width: 300, height: 90 },
      children: [
        { id: "short", title: "A" },
        {
          id: "long",
          title: "A very long capability title that has to wrap over lines",
        },
      ],
    },
  ]);
  const layout = lay(scene, VARIANTS[0]);
  assert.deepEqual(
    { w: rect(layout, "root").width, h: rect(layout, "root").height },
    { w: 300, h: 90 },
  );
  assert.equal(rect(layout, "short").width, K.CARD_MIN_W);
  const long = rect(layout, "long");
  assert.ok(
    long.width > K.CARD_MIN_W && long.width <= K.CARD_MAX_W,
    `${long.width}`,
  );
  assert.ok(rect(layout, "long").height > rect(layout, "short").height);
  const sizes = new Map([["short", { width: 200, height: 60 }]]);
  assert.equal(
    rect(
      m.layoutTree(scene, sizes, { ...VARIANTS[0], cardSizing: "individual" }),
      "short",
    ).width,
    200,
  );
});

// ── Runtime ──────────────────────────────────────────────────────────────────────────

// ── Refine round 1: review findings ──────────────────────────────────────────────────

const warnings = (layout, scene, code) =>
  m
    .checkTreeGeometry(layout, scene)
    .filter((i) => i.severity === "warning" && (!code || i.code === code))
    .map((i) => `${i.code}: ${i.message}`);

for (const v of VARIANTS)
  test(`capability tree: no geometry warnings at all, cross links cross no card (${label(v)})`, () => {
    const scene = capabilityScene({
      direction: v.direction,
      variant: v.variant,
    });
    assert.deepEqual(warnings(lay(scene, v), scene), []);
  });

test(`cross links grow the drawing by at most CROSS_MARGIN (${K.CROSS_MARGIN} px) on each axis`, () => {
  assert.equal(K.CROSS_MARGIN, 96);
  // Random trees: the shared sweep (seeds 1 … 120). Here the 500-node tree with 73 cross links.
  const t = randomTree(4242, { maxNodes: 500, maxCross: 100 });
  const s = buildTreeScene(t.items, t.cross);
  for (const v of VARIANTS) {
    const withCross = lay(s, v).size;
    const without = lay(withoutCross(s), v).size;
    assert.ok(withCross.height <= without.height + K.CROSS_MARGIN, label(v));
    assert.ok(withCross.width <= without.width + K.CROSS_MARGIN, label(v));
  }
});

/** A hand-built scene whose `parent` data may be broken (the dialect never emits one). */
function rawScene(entries) {
  const nodes = entries.map(([id, parent], k) => ({
    id,
    type: "tree/node",
    position: { x: 0, y: 0 },
    data: {
      title: id,
      ...(parent ? { parent } : {}),
      depth: 0,
      sibling: k,
      childCount: 0,
      order: k,
    },
  }));
  const edges = entries
    .filter(([, parent]) => parent)
    .map(([id, parent], k) => ({
      id: `link:${parent}->${id}`,
      type: "tree/link",
      source: parent,
      target: id,
      data: { order: k },
    }));
  return { nodes, edges };
}
const modelOf = (scene) =>
  m.buildTreeModel(
    scene,
    () => ({ width: 128, height: 40 }),
    m.estimateTreeMeasure,
  );

test("an unknown parent makes only that node a root; its descendants stay attached", () => {
  const scene = rawScene([
    ["x", "ghost"],
    ["y", "x"],
    ["z", "y"],
  ]);
  const model = modelOf(scene);
  assert.deepEqual(
    model.roots.map((n) => n.id),
    ["x"],
  );
  assert.deepEqual(
    model.nodes.map((n) => [n.id, n.depth]),
    [
      ["x", 0],
      ["y", 1],
      ["z", 2],
    ],
  );
  for (const v of VARIANTS) {
    const layout = lay(scene, v);
    assert.deepEqual(
      layout.links.map((l) => l.id),
      ["link:x->y", "link:y->z"],
    );
    for (const l of layout.links) assert.ok(l.points.length >= 2);
  }
});

test("a parent cycle is cut at one node; everything else keeps its parent", () => {
  const scene = rawScene([
    ["a", "b"],
    ["b", "a"],
    ["x", "a"],
  ]);
  const model = modelOf(scene);
  assert.equal(model.roots.length, 1, "only the cut point becomes a root");
  assert.equal(model.nodes.length, 3);
  const cut = model.roots[0].id;
  assert.ok(cut === "a" || cut === "b");
  assert.equal(model.byId.get("x").parent.id, "a");
  const other = cut === "a" ? "b" : "a";
  assert.equal(model.byId.get(other).parent.id, cut);
  const layout = lay(scene, VARIANTS[0]);
  assert.ok(
    layout.links.some((l) => l.id === "link:a->x"),
    "x keeps its link",
  );
  assert.ok(layout.links.some((l) => l.id === `link:${cut}->${other}`));
});

test("repeated cross links fan out and no cross link is drawn over another route", () => {
  const items = [
    {
      id: "r",
      title: "Root",
      children: [
        { id: "c", title: "C", children: [{ id: "c1" }] },
        { id: "d", title: "D", children: [{ id: "d1" }] },
      ],
    },
  ];
  const cross = [
    { from: "c", to: "d" },
    { from: "c", to: "d" },
    { from: "c", to: "d", label: "again" },
    { from: "r", to: "c" },
  ];
  const scene = buildTreeScene(items, cross);
  assert.deepEqual(
    scene.edges.filter((e) => e.type === "tree/cross").map((e) => e.id),
    ["c->d", "c->d#2", "c->d#3", "r->c"],
  );
  for (const v of VARIANTS) {
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), [], label(v));
    assert.deepEqual(warnings(layout, scene, "cross-coincides"), [], label(v));
    const pts = layout.cross.map((c) => JSON.stringify(c.points));
    assert.equal(
      new Set(pts).size,
      pts.length,
      `${label(v)}: every repeat has its own curve`,
    );
  }
});

test("an empty scene: finite, zero-size geometry in every variant", () => {
  const scene = { nodes: [], edges: [] };
  for (const v of VARIANTS) {
    const layout = lay(scene, v);
    assert.deepEqual(layout.size, { width: 0, height: 0 });
    assert.deepEqual([layout.nodes, layout.links, layout.cross], [[], [], []]);
    if (v.variant === "radial") {
      assert.deepEqual(layout.center, { x: 0, y: 0 });
      assert.deepEqual(layout.rings, []);
    }
    assert.ok(JSON.stringify(layout).indexOf("null") < 0, "no NaN or Infinity");
    assert.deepEqual(errors(layout, scene), []);
  }
});

test("a link within a pixel of straight runs on the parent's stem line, never beside it", () => {
  // Leaves snap to whole px and the parent sits at their midpoint: 130 / 130 / 132 px children
  // put the middle child 0.5 px off the parent's centre (40 / 40 / 42 px heights do in LR).
  const scene = buildTreeScene([
    {
      id: "p",
      size: { width: 141, height: 40 },
      children: [
        { id: "c0", size: { width: 130, height: 40 } },
        { id: "c1", size: { width: 130, height: 40 } },
        { id: "c2", size: { width: 132, height: 42 } },
      ],
    },
    {
      id: "q",
      size: { width: 141, height: 40 },
      children: [{ id: "only", size: { width: 130, height: 40 } }],
    },
  ]);
  for (const v of VARIANTS.slice(0, 2)) {
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), [], label(v));
    const axis = v.direction === "TB" ? "x" : "y";
    const c1 = centre(rect(layout, "c1"))[axis];
    const p = centre(rect(layout, "p"))[axis];
    assert.ok(
      Math.abs(c1 - p) > 0 && Math.abs(c1 - p) <= 1,
      `${label(v)}: the case under test`,
    );
    const middle = link(layout, "link:p->c1");
    assert.equal(middle.points.length, 2);
    assert.ok(
      middle.points.every((q) => Math.abs(q[axis] - p) < 1e-6),
      `${label(v)}: on the stem line`,
    );
    const only = link(layout, "link:q->only");
    assert.equal(only.points.length, 2);
    assert.equal(only.points[0][axis], only.points[1][axis]);
  }
});

// ── Random trees and forests: one shared sweep ───────────────────────────────────────

/** Warnings tidy routes never produce (by construction). */
const TIDY_NEVER = [
  "cross-crosses-card",
  "cross-hugs-link",
  "cross-on-stem",
  "cross-coincides",
  "cross-reenters-card",
  "label-overlap",
  "cross-grows-drawing",
  "cross-loops",
  // T0b: every end leaves and enters straight (CROSS_APPROACH px after the last corner).
  "cross-oblique-end",
];
/**
 * Radial warnings over the sweep at 4bb5537 (refine round 3, before the channel router; radial
 * routing is unchanged since): the counts may not rise. `label-overlap` 260 to 263 and `link-crosses-card` 2883 to 2957 when T0
 * round 2 aligned the card estimate with the rendered card (13 px padding, wrapped cards 240 px
 * wide): the sweep's cards, and so the radial layouts, changed; the counts are otherwise as before.
 * T0b round 2: the radial ceilings are the pre-T0b ones (an end may be aimed, never at the price of
 * a card crossing, a hug or a loop); the oblique-end and loop counts are pinned from the sweep.
 */
const RADIAL_CEILING = {
  "cross-crosses-card": 207,
  "label-overlap": 263,
  "cross-hugs-link": 33,
  "link-crosses-card": 2957,
  "cross-on-stem": 0,
  "cross-coincides": 0,
  // T0b: the parent has an oblique end on nearly every link; pinned from the measured sweep.
  // T0c: 122 measured (129 before the exact 12 px sample and the lateral gap test); the ceiling
  // is that plus 3 (2.5 %): dozens of ends sit within 0.2 degrees of the 25 degree limit, so a
  // larger margin would hide a real regression and a smaller one would flake on a rounding.
  // Outward hierarchy tangents improve endpoint clearance; two more cross-link ends in
  // the fixed 2400-layout sweep are oblique. All crossing, overlap and loop ceilings stay fixed.
  "cross-oblique-end": 127,
  "cross-loops": 0,
};
const NORMALS = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
/** The sides of `r` that `p` lies on (two at a corner). */
const sidesOf = (r, p) =>
  [
    ["top", Math.abs(p.y - r.y)],
    ["bottom", Math.abs(p.y - (r.y + r.height))],
    ["left", Math.abs(p.x - r.x)],
    ["right", Math.abs(p.x - (r.x + r.width))],
  ]
    .filter(([, e]) => e <= 0.5)
    .map(([s]) => s);
const leavesOutward = (r, p, c) =>
  sidesOf(r, p).some(
    (s) => (c.x - p.x) * NORMALS[s][0] + (c.y - p.y) * NORMALS[s][1] > 0,
  );
/** Both ends of every cross route leave along an outward normal of their card. */
function assertTangents(layout, scene, what) {
  for (const c of layout.cross) {
    const e = scene.edges.find((x) => x.id === c.id);
    const p = c.points;
    assert.ok(
      leavesOutward(rect(layout, e.source), p[0], p[1]),
      `${what} ${c.id} start`,
    );
    assert.ok(
      leavesOutward(rect(layout, e.target), p[p.length - 1], p[p.length - 2]),
      `${what} ${c.id} end`,
    );
  }
}
const sweepCounts = { TB: {}, LR: {}, radial: {} };
const realOverlaps = {};
/** Labels sitting over a tree link (`label-over-link`, info), per tidy direction. */
const overLinks = { TB: 0, LR: 0 };
const realOverLinks = { TB: 0, LR: 0 };
/** Cross links whose long single-paragraph label was cut (info), per tidy direction. */
const truncatedLong = { TB: 0, LR: 0 };
let radialCut = 0;
const longOverlaps = { TB: 0, LR: 0 };
const LONG_LABEL = REALISTIC_LABELS.at(-1);
const labelsOverLinks = (issues) =>
  new Set(
    issues.filter((i) => i.code === "label-over-link").map((i) => i.ids[0]),
  ).size;

test("400 random trees and forests (whole and fractional sizes, up to 8 cross links), every variant: no errors; tidy: none of the never-warnings; radial within its ceiling", () => {
  const seen = {
    depth8: false,
    branch8: false,
    forest: false,
    measured: false,
    cross: false,
    repeats: false,
  };
  let checked = 0;
  for (const fractional of [false, true])
    for (let seed = 1; seed <= 400; seed++) {
      const t = randomTree(seed, { maxCross: 8, fractional });
      const scene = buildTreeScene(t.items, t.cross);
      seen.depth8 ||= scene.nodes.some((n) => n.data.depth === 8);
      seen.branch8 ||= scene.nodes.some((n) => n.data.childCount === 8);
      seen.forest ||= t.items.length > 1;
      seen.measured ||= scene.nodes.some((n) => n.measured);
      seen.cross ||= t.cross.length > 0;
      seen.repeats ||= scene.edges.some((e) => e.id.includes("#3"));
      if (fractional)
        assert.ok(scene.nodes.some((n) => !Number.isInteger(n.measured.width)));
      const bare = seed <= 240 ? withoutCross(scene) : undefined;
      // The same tree and links with realistic labels (long, wrapped, explicit breaks).
      const tReal = randomTree(seed, {
        maxCross: 8,
        fractional,
        labels: REALISTIC_LABELS,
      });
      const realScene = buildTreeScene(tReal.items, tReal.cross);
      for (const v of VARIANTS) {
        const what = `seed ${seed}${fractional ? " fractional" : ""} ${label(v)}`;
        const layout = lay(scene, v);
        assertLabelsFit(layout, scene, what);
        const issues = m.checkTreeGeometry(layout, scene);
        assert.deepEqual(
          issues
            .filter((i) => i.severity === "error")
            .map((i) => `${i.code}: ${i.message}`),
          [],
          what,
        );
        const counts = sweepCounts[label(v)];
        for (const i of issues)
          if (i.severity === "warning")
            counts[i.code] = (counts[i.code] ?? 0) + 1;
        if (v.variant === "tidy")
          overLinks[label(v)] += labelsOverLinks(issues);
        if (v.variant === "tidy") {
          assert.deepEqual(
            issues
              .filter((i) => TIDY_NEVER.includes(i.code))
              .map((i) => `${i.code}: ${i.message}`),
            [],
            what,
          );
          // Every parent's links leave from one stem point.
          const stem = new Map();
          for (const e of scene.edges.filter((x) => x.type === "tree/link")) {
            const first = JSON.stringify(link(layout, e.id).points[0]);
            assert.equal(stem.get(e.source) ?? first, first, `${what} ${e.id}`);
            stem.set(e.source, first);
          }
        }
        assertTangents(layout, scene, what);
        for (const n of layout.nodes)
          for (const k of ["x", "y"])
            assert.equal(
              n.rect[k],
              Math.round(n.rect[k] * 100) / 100,
              `${what} ${n.id}.${k} rounded`,
            );
        if (bare) {
          // Cross links never move a card and grow the drawing by at most CROSS_MARGIN.
          const without = lay(bare, v);
          assert.equal(placementOf(layout), placementOf(without), what);
          assert.ok(
            layout.size.width <= without.size.width + K.CROSS_MARGIN &&
              layout.size.height <= without.size.height + K.CROSS_MARGIN,
            `${what}: ${JSON.stringify(layout.size)} vs ${JSON.stringify(without.size)}`,
          );
        }
        if (v.variant === "tidy") {
          const real = lay(realScene, v);
          const realIssues = m.checkTreeGeometry(real, realScene);
          const realWhat = `${what} realistic labels`;
          assert.deepEqual(
            realIssues
              .filter(
                (i) =>
                  i.severity === "error" ||
                  (TIDY_NEVER.includes(i.code) && i.code !== "label-overlap"),
              )
              .map((i) => `${i.code}: ${i.message}`),
            [],
            realWhat,
          );
          realOverLinks[label(v)] += labelsOverLinks(realIssues);
          // Every label fits its box and is at most CROSS_MARGIN tall; a label is reported cut
          // exactly when it is not placed whole (the long paragraph is cut when it does not fit).
          assertLabelsFit(real, realScene, realWhat);
          const cutIds = new Set(
            realIssues
              .filter((x) => x.code === "label-truncated")
              .map((x) => x.ids[0]),
          );
          for (const e of realScene.edges) {
            const block = real.cross.find((c) => c.id === e.id)?.label;
            if (!block) continue;
            const whole =
              block.lines.join("").replace(/\s+/g, "") ===
              e.data.label.replace(/\s+/g, "");
            assert.equal(cutIds.has(e.id), !whole, `${realWhat} ${e.id}`);
            if (e.data.label === LONG_LABEL && !whole)
              truncatedLong[label(v)] += 1;
          }
          // Overlaps that involve the long label (its own or the one it covers) are told apart:
          // where earlier labels fill the box, any label may cover a card or a label.
          const isLong = (id) =>
            realScene.edges.find((e) => e.id === id)?.data.label === LONG_LABEL;
          const found = realIssues.filter((i) => i.code === "label-overlap");
          const withLong = found.filter((i) => i.ids.some(isLong)).length;
          longOverlaps[label(v)] += withLong;
          const overlaps = found.length - withLong;
          if (overlaps)
            realOverlaps[
              `${label(v)} ${seed}${fractional ? " fractional" : ""}`
            ] = overlaps;
          assertTangents(real, realScene, realWhat);
          if (bare) {
            const without = lay(bare, v);
            assert.ok(
              real.size.width <= without.size.width + K.CROSS_MARGIN &&
                real.size.height <= without.size.height + K.CROSS_MARGIN,
              `${realWhat}: ${JSON.stringify(real.size)} vs ${JSON.stringify(without.size)}`,
            );
          }
        }
        if (v.variant === "radial") {
          // Radial labels are cut to CROSS_MARGIN too, and reported when text is lost.
          const real = lay(realScene, v);
          const realIssues = m.checkTreeGeometry(real, realScene);
          assert.deepEqual(
            realIssues
              .filter((i) => i.severity === "error")
              .map((i) => `${i.code}: ${i.message}`),
            [],
            `${what} realistic labels`,
          );
          assertLabelsFit(real, realScene, `${what} realistic labels`);
          const cutIds = new Set(
            realIssues
              .filter((x) => x.code === "label-truncated")
              .map((x) => x.ids[0]),
          );
          for (const e of realScene.edges) {
            const block = real.cross.find((c) => c.id === e.id)?.label;
            if (!block) continue;
            const whole =
              block.lines.join("").replace(/\s+/g, "") ===
              e.data.label.replace(/\s+/g, "");
            assert.equal(cutIds.has(e.id), !whole, `${what} ${e.id}`);
            if (!whole) radialCut += 1;
          }
        }
        checked += 1;
      }
    }
  assert.equal(checked, 2400);
  // Realistic labels: label overlaps only where the room is exhausted. Every tree is a handful
  // of cards (one to four) joined by 7 or 8 cross links, most with two- or three-line labels:
  // every route (between the cards, in the page margin, round a margin column, in the strip past
  // the cards) has been tried and earlier labels fill the bounded box the drawing may grow into
  // (CROSS_MARGIN past the cards). Six in all before round T0 (LR none); which seeds carry them
  // moves with the label set (see below).
  // A label sits over a tree link only when no placement clear of every tree link exists (the
  // router's last pass): never with the default labels. Before the follow-up it was 84 (TB) and
  // 198 (LR) labels with the default labels, 240 and 243 with the realistic ones.
  assert.deepEqual(overLinks, { TB: 0, LR: 0 });
  // Round T0 added a 280-character single paragraph to the label set (and so shifted which
  // link gets which label): it never fits a one-to-four card drawing whole, so it is cut to
  // what fits CROSS_MARGIN (never grows the drawing) and, where earlier labels fill the box,
  // covers a card or a label (reported, `longOverlaps`) or a tree link (`realOverLinks`).
  // T0b: TB 10 to 11. One more label finds no spot clear of the tree links; not traced further
  // (the end runs are longer, so tracks and labels land elsewhere).
  assert.deepEqual(realOverLinks, { TB: 11, LR: 14 });
  // Counted for the findings note, no golden: the long label is cut when it does not fit.
  assert.ok(truncatedLong.TB > 0 && truncatedLong.LR > 0 && radialCut > 0);
  assert.deepEqual(realOverlaps, {
    // T0b: seed 199 TB 2 to 5 (LR 1 to 5) and LR 249 fractional 1 to 0. Root cause, traced for TB:
    // two cards, six links between them, the last (n0->n1#4) took a detour through the 32 px page
    // margin above the cards on a track 8 px from the card (a 8 px run into the card). An end must
    // now keep CROSS_APPROACH (12 px) straight, so margin tracks only exist 5 to 20 px from the
    // card; those are taken by the earlier links, and the link falls back to a straight run whose
    // label covers two others. The margin cannot grow (cross links never move a card). LR was not
    // traced separately.
    "TB 199": 5,
    "LR 199": 5,
    "LR 243": 4,
    "TB 51 fractional": 6,
    "TB 120 fractional": 1,
    "TB 174 fractional": 1,
    "TB 376 fractional": 2,
  });
  // Radial: seeds 401 … 1000 too (the former 1000-tree radial sweep), half fractional.
  for (let seed = 401; seed <= 1000; seed++) {
    const t = randomTree(seed, { maxCross: 8, fractional: seed % 2 === 0 });
    const scene = buildTreeScene(t.items, t.cross);
    const issues = m.checkTreeGeometry(lay(scene, VARIANTS[2]), scene);
    assert.deepEqual(
      issues
        .filter((i) => i.severity === "error" || i.code === "cross-coincides")
        .map((i) => `${i.code}: ${i.message}`),
      [],
      `seed ${seed} radial`,
    );
  }
  assert.deepEqual(seen, {
    depth8: true,
    branch8: true,
    forest: true,
    measured: true,
    cross: true,
    repeats: true,
  });
  for (const [code, ceiling] of Object.entries(RADIAL_CEILING))
    assert.ok(
      (sweepCounts.radial[code] ?? 0) <= ceiling,
      `radial ${code}: ${sweepCounts.radial[code]} > ${ceiling}`,
    );
});

test("the sweep's warning counts (diagnostic)", (t) => {
  for (const [variant, counts] of Object.entries(sweepCounts))
    t.diagnostic(`${variant}: ${JSON.stringify(counts)}`);
});

test("regressions: seeds 49, 352, 3, 305, 255, 114, 104, 369 and 47 (whole and fractional, up to 8 cross links)", () => {
  for (const seed of [49, 352, 3, 305, 255, 114, 104, 369, 47])
    for (const opts of [
      { maxCross: 6 },
      { maxCross: 8 },
      { maxCross: 8, fractional: true },
      {},
    ]) {
      const t = randomTree(seed, opts);
      const scene = buildTreeScene(t.items, t.cross);
      for (const v of VARIANTS) {
        const layout = lay(scene, v);
        const what = `seed ${seed} ${JSON.stringify(opts)} ${label(v)}`;
        assert.deepEqual(errors(layout, scene), [], what);
        if (v.variant === "tidy")
          assert.deepEqual(warnings(layout, scene), [], what);
        else
          assert.deepEqual(
            warnings(layout, scene, "cross-coincides"),
            [],
            what,
          );
      }
    }
});

test("radial ring fallbacks (forced): no two cards within RADIAL_GAP, rings strictly outwards", () => {
  const scenes = [capabilityScene()];
  for (let seed = 1; seed <= 60; seed++) {
    const t = randomTree(seed, { fractional: seed % 2 === 0 });
    scenes.push(buildTreeScene(t.items, t.cross));
  }
  for (const scene of scenes) {
    const model = m.buildTreeModel(
      scene,
      (n) => n.measured ?? m.estimateCard(n.data),
      m.estimateTreeMeasure,
    );
    const normal = m.placeRadial(model);
    for (const fallback of ["pairs", "reach"]) {
      const placed = m.placeInternal.placeRadialWithFallback(model, fallback);
      const rects = [...placed.nodes.values()].map((g) => g.rect);
      for (let i = 0; i < rects.length; i++)
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i];
          const b = rects[j];
          const gap = Math.max(
            b.x - (a.x + a.width),
            a.x - (b.x + b.width),
            b.y - (a.y + a.height),
            a.y - (b.y + b.height),
          );
          assert.ok(gap >= K.RADIAL_GAP - 0.05, `${fallback}: gap ${gap}`);
        }
      for (let d = 1; d < placed.rings.length; d++)
        assert.ok(
          placed.rings[d] > placed.rings[d - 1],
          `${fallback}: ring ${d}`,
        );
      for (let d = 0; d < placed.rings.length; d++)
        assert.ok(
          placed.rings[d] >= normal.rings[d],
          `${fallback}: never inside the exact ring`,
        );
    }
  }
});

test("cross-link end tangents point away from their cards, close siblings included", () => {
  const close = buildTreeScene(
    [
      {
        id: "p",
        children: [
          { id: "c", size: { width: 128, height: 40 } },
          { id: "d", size: { width: 128, height: 40 } },
        ],
      },
    ],
    [{ from: "c", to: "d" }],
  );
  // Random trees: the shared sweep.
  for (const scene of [close, capabilityScene()])
    for (const v of VARIANTS) assertTangents(lay(scene, v), scene, label(v));
  // Tidy: close siblings leave and enter along the depth axis, through the channel past them.
  for (const v of VARIANTS.slice(0, 2)) {
    const pts = lay(close, v).cross[0].points;
    const [start, c1] = pts;
    const [c2, end] = pts.slice(-2);
    const axis = v.direction === "TB" ? "x" : "y";
    assert.ok(
      c1[axis] === start[axis] && c2[axis] === end[axis],
      `${label(v)}: both ends along the depth axis`,
    );
    assert.equal(errors(lay(close, v), close).length, 0);
    assert.deepEqual(warnings(lay(close, v), close), []);
  }
});

test("a 5000-deep chain lays out without overflowing the stack", () => {
  let item = { id: "c4999" };
  for (let k = 4998; k >= 0; k--) item = { id: `c${k}`, children: [item] };
  const scene = buildTreeScene([item]);
  for (const v of VARIANTS) {
    const layout = lay(scene, v);
    assert.equal(layout.nodes.length, 5000);
    assert.deepEqual(errors(layout, scene), [], label(v));
  }
});

test("500-node trees (seeds 4242 and 7): no geometry errors in TB, LR or radial", () => {
  for (const seed of [4242, 7]) {
    const t = randomTree(seed, {
      maxNodes: 500,
      maxDepth: 8,
      maxBranch: 8,
      maxCross: 8,
    });
    const scene = buildTreeScene(t.items, t.cross);
    assert.equal(scene.nodes.length, 500);
    for (const v of VARIANTS)
      assert.deepEqual(
        errors(lay(scene, v), scene),
        [],
        `seed ${seed} ${label(v)}`,
      );
  }
});

test("runtime budgets: 60 nodes and 500 nodes in Node", (t) => {
  const time = (fn, runs) => {
    const ts = [];
    for (let k = 0; k < runs; k++) {
      const t = performance.now();
      fn();
      ts.push(performance.now() - t);
    }
    return ts.sort((a, b) => a - b)[Math.floor(runs / 2)];
  };
  const small = capabilityScene();
  const t500 = randomTree(4242, {
    maxNodes: 500,
    maxDepth: 8,
    maxBranch: 8,
    maxCross: 8,
  });
  const big = buildTreeScene(t500.items, t500.cross);
  assert.equal(big.nodes.length, 500);
  const tCross = randomTree(4242, { maxNodes: 500, maxCross: 100 });
  const crossy = buildTreeScene(tCross.items, tCross.cross);
  assert.equal(crossy.nodes.length, 500);
  assert.equal(crossy.edges.filter((e) => e.type === "tree/cross").length, 73);
  for (const v of VARIANTS) {
    // Measured 2026-10-05 on the development laptop (median): ~1–4 ms (60 nodes), ~5–45 ms (500
    // nodes, 8 cross links) and ~40 / 55 / 110 ms (TB / LR / radial, 500 nodes, 73 cross links).
    // Wall-clock asserts flake on a loaded machine (a trial merge saw 622 ms for radial), so the
    // ceilings are generous (200 ms, 2 s, 2 s; 18× and more) and only catch a runaway; the
    // deterministic work budget below is the real bound. The diagnostics print the timings.
    const s = time(() => lay(small, v), 9);
    const b = time(() => lay(big, v), 3);
    const c = time(() => lay(crossy, v), 3);
    assert.ok(s < 200, `60 nodes ${label(v)}: ${s.toFixed(1)} ms`);
    assert.ok(b < 2000, `500 nodes ${label(v)}: ${b.toFixed(1)} ms`);
    assert.ok(
      c < 2000,
      `500 nodes, 73 cross links ${label(v)}: ${c.toFixed(1)} ms`,
    );
    t.diagnostic(
      `${label(v)}: 60 nodes ${s.toFixed(2)} ms, 500 nodes ${b.toFixed(2)} ms, 500 nodes with 73 cross links ${c.toFixed(2)} ms`,
    );
  }
});

// ── The LayoutFamily surface and the attachment ──────────────────────────────────────

test("treeFamily: reorder, direction axis, not registered", () => {
  assert.equal(m.treeFamily.id, "tree");
  assert.equal(m.treeFamily.manual, "reorder");
  assert.deepEqual(m.treeFamily.axes, { direction: true });
  assert.notEqual(
    m.familyFor("tree"),
    m.treeFamily,
    "the switch-on registers it",
  );
});

test("treeFamily.layout attaches positions, data.geometry and data.route and returns `tree`", async () => {
  const scene = capabilityScene();
  const sizes = m.treeFamily.measure(scene, () => undefined);
  for (const n of scene.nodes) assert.ok(sizes.get(n.id), `${n.id} has a box`);
  assert.ok(
    sizes.get(m.textWidthKey("tree-text", "label", "queries")),
    "label widths recorded",
  );
  const base = { direction: "LR", noteAnchors: {}, collapse: [] };
  for (const treeVariant of [undefined, "tidy", "radial"]) {
    const result = await m.treeFamily.layout(scene, sizes, {
      ...base,
      treeVariant,
    });
    assert.equal(result.tree.variant, treeVariant ?? "tidy");
    assert.equal(result.engine, "none");
    const expected = m.layoutTree(scene, sizes, {
      direction: "LR",
      variant: treeVariant ?? "tidy",
    });
    assert.equal(JSON.stringify(result.tree), JSON.stringify(expected));
    for (const node of result.nodes) {
      const g = result.tree.nodes.find((n) => n.id === node.id);
      assert.deepEqual(node.position, { x: g.rect.x, y: g.rect.y });
      assert.equal(node.width, g.rect.width);
      assert.equal(node.height, g.rect.height);
      assert.deepEqual(node.data.geometry.rect, g.rect);
      assert.equal(
        node.data.title,
        scene.nodes.find((n) => n.id === node.id).data.title,
      );
    }
    for (const edge of result.edges) {
      assert.ok(edge.data.route.points.length >= 2, `${edge.id} has a route`);
      assert.equal(typeof edge.data.order, "number");
      assert.ok(!("id" in edge.data.route));
    }
    const routed = m.treeFamily.route(scene, result);
    assert.equal(routed, result.edges);
    const again = await m.treeFamily.relayout(scene, sizes, {
      ...base,
      treeVariant,
    });
    assert.equal(JSON.stringify(again.tree), JSON.stringify(result.tree));
  }
});

// ── The check catches broken layouts ─────────────────────────────────────────────────

test("checkTreeGeometry reports overlaps, bounds, order, layers, endpoints and diagonals", () => {
  const scene = capabilityScene();
  const good = lay(scene, VARIANTS[0]);
  const codes = (layout) =>
    new Set(
      m
        .checkTreeGeometry(layout, scene)
        .filter((i) => i.severity === "error")
        .map((i) => i.code),
    );
  const clone = () => structuredClone(good);
  assert.equal(codes(good).size, 0);

  const overlap = clone();
  const [a, b] = ["cdc", "replication"].map((id) =>
    overlap.nodes.find((n) => n.id === id),
  );
  a.rect = { ...b.rect };
  assert.ok(codes(overlap).has("card-overlap"));

  const outside = clone();
  outside.size = { width: 100, height: 100 };
  assert.ok(codes(outside).has("out-of-bounds"));

  const swapped = clone();
  const [p, q] = ["trust", "lineage"].map((id) =>
    swapped.nodes.find((n) => n.id === id),
  );
  [p.rect, q.rect] = [q.rect, p.rect];
  assert.ok(codes(swapped).has("sibling-order"));

  const shifted = clone();
  shifted.nodes.find((n) => n.id === "alerting").rect.y += 5;
  assert.ok(codes(shifted).has("layer-misaligned"));

  const diagonal = clone();
  const l = diagonal.links.find((x) => x.points.length === 4);
  l.points[1] = { x: l.points[1].x + 7, y: l.points[1].y };
  assert.ok(codes(diagonal).has("non-orthogonal"));

  const loose = clone();
  loose.links[0].points[0] = { x: 0, y: 0 };
  assert.ok(codes(loose).has("bad-endpoint"));

  const lifted = clone();
  const child = lifted.nodes.find((n) => n.id === "cdc");
  child.rect.y = lifted.nodes.find((n) => n.id === "movement").rect.y;
  assert.ok(codes(lifted).has("depth-order"));

  const radial = lay(capabilityScene({ variant: "radial" }), VARIANTS[2]);
  const ring = structuredClone(radial);
  ring.nodes.find((n) => n.id === "cdc").polar.radius = 1;
  assert.ok(codes(ring).has("depth-order") || codes(ring).has("ring-mismatch"));

  const missing = clone();
  missing.links = missing.links.slice(1);
  assert.ok(codes(missing).has("missing-geometry"));
});

test("checkTreeGeometry bounds every route on its own: a radial link with a bad endpoint, a tidy link marked as a curve", () => {
  const scene = capabilityScene();
  const codes = (layout) =>
    new Set(
      m
        .checkTreeGeometry(layout, scene)
        .filter((i) => i.severity === "error")
        .map((i) => i.code),
    );
  // A radial link whose start is off its card and whose control lies outside the drawing.
  const radial = structuredClone(
    lay(capabilityScene({ variant: "radial" }), VARIANTS[2]),
  );
  const r = radial.links[0];
  r.points[0] = { x: r.points[0].x + 3, y: r.points[0].y + 3 };
  r.points[1] = { x: 6 * radial.size.width, y: r.points[1].y };
  const radialCodes = codes(radial);
  assert.ok(radialCodes.has("bad-endpoint"));
  assert.ok(radialCodes.has("out-of-bounds"), "the curve's bulge is bounded");
  // A tidy link marked `curve: true` whose cubic bulges past the drawing's top edge.
  const tidy = structuredClone(lay(scene, VARIANTS[0]));
  const l = tidy.links.find((x) => x.points.length === 4);
  l.curve = true;
  l.points[1] = { x: l.points[1].x, y: -300 };
  l.points[2] = { x: l.points[2].x, y: -300 };
  const tidyCodes = codes(tidy);
  assert.ok(tidyCodes.has("bad-endpoint"), "a tidy link is never a curve");
  assert.ok(tidyCodes.has("out-of-bounds"), "the cubic's bulge is bounded");
});

test("checkTreeGeometry reports a tidy cross route that is not a 1 + 3k spline, not orthogonal or out of bounds", () => {
  const scene = capabilityScene();
  const good = lay(scene, VARIANTS[0]);
  const codes = (layout) =>
    new Set(
      m
        .checkTreeGeometry(layout, scene)
        .filter((i) => i.severity === "error")
        .map((i) => i.code),
    );
  assert.equal(codes(good).size, 0);
  const long = good.cross.find((c) => c.points.length >= 10);
  assert.ok(long, "a route with corners");

  const short = structuredClone(good);
  short.cross.find((c) => c.id === long.id).points.pop();
  assert.ok(codes(short).has("bad-endpoint"), "length not 1 + 3k");

  const diagonal = structuredClone(good);
  const pts = diagonal.cross.find((c) => c.id === long.id).points;
  pts[4] = { x: pts[4].x + 5, y: pts[4].y + 5 };
  assert.ok(codes(diagonal).has("non-orthogonal"));

  const outside = structuredClone(good);
  const o = outside.cross.find((c) => c.id === long.id).points;
  o[1] = { x: o[1].x, y: -10 * outside.size.height };
  assert.ok(codes(outside).has("out-of-bounds"), "every segment is bounded");

  // A radial cross route must be a single cubic.
  const radial = structuredClone(
    lay(capabilityScene({ variant: "radial" }), VARIANTS[2]),
  );
  const rc = radial.cross[0];
  rc.points = [...rc.points, ...rc.points.slice(1)];
  assert.ok(
    new Set(
      m
        .checkTreeGeometry(radial, capabilityScene({ variant: "radial" }))
        .filter((i) => i.severity === "error")
        .map((i) => i.code),
    ).has("bad-endpoint"),
  );
});

test("tidy cross routes: straight runs axis-aligned, rounded corners at most CORNER_RADIUS, repeated links on distinct tracks", () => {
  assert.equal(K.CORNER_RADIUS, 12);
  const items = [
    {
      id: "r",
      children: [
        { id: "a", children: [{ id: "a1" }, { id: "a2" }] },
        { id: "b", children: [{ id: "b1" }, { id: "b2" }] },
        { id: "c" },
      ],
    },
  ];
  const cross = [
    { from: "a1", to: "b2", label: "depends on" },
    { from: "a1", to: "b2" },
    { from: "a2", to: "b1" },
    { from: "a1", to: "c", label: "uses" },
    { from: "r", to: "b2" },
  ];
  const scene = buildTreeScene(items, cross);
  for (const v of VARIANTS.slice(0, 2)) {
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), [], label(v));
    assert.deepEqual(warnings(layout, scene), [], label(v));
    for (const c of layout.cross)
      for (let i = 0; i + 3 < c.points.length; i += 3) {
        const [p0, p1, p2, p3] = c.points.slice(i, i + 4);
        const straight =
          [p1, p2, p3].every((q) => q.x === p0.x) ||
          [p1, p2, p3].every((q) => q.y === p0.y);
        if (!straight)
          assert.ok(
            Math.abs(p3.x - p0.x) <= K.CORNER_RADIUS + 1e-9 &&
              Math.abs(p3.y - p0.y) <= K.CORNER_RADIUS + 1e-9,
            `${label(v)} ${c.id}: a corner of radius ≤ ${K.CORNER_RADIUS}`,
          );
      }
    const pts = layout.cross.map((c) => JSON.stringify(c.points));
    assert.equal(new Set(pts).size, pts.length, `${label(v)}: distinct routes`);
  }
});

test("deterministic work budget: candidates and label placements per cross link (500 nodes, 73 cross links)", (t) => {
  // Fixed caps at about 2x the observed maxima (TB / LR / radial, plain and realistic labels).
  // Tidy per link, worst case (realistic labels with the long paragraph): 6 candidates, 87
  // label placements (TB), 554,169 inner scans (LR); over the 73 links 178 candidates and
  // 3,258,077 scans (LR). The scans are items looked at in loops: track runs, band cards, stems,
  // grid hits, obstacles and the over-link test of a placed label. Radial (T0b, with the side-to-side candidates) at most 272 candidates per link, 3,058 over the 73 links (T0c) (each candidate is tried raw and aimed). A
  // quadratic slowdown in any inner loop breaks the scan caps. Totals are over the 73 links.
  const CAPS = {
    tidy: {
      candidates: 12,
      labelFits: 180,
      scans: 1100000,
      totalCandidates: 340,
      totalScans: 6500000,
    },
    radial: {
      candidates: 560,
      labelFits: 0,
      scans: 0,
      totalCandidates: 7600,
      totalScans: 0,
    },
  };
  for (const labels of [undefined, REALISTIC_LABELS]) {
    const tree = randomTree(4242, {
      maxNodes: 500,
      maxCross: 100,
      ...(labels ? { labels } : {}),
    });
    const scene = buildTreeScene(tree.items, tree.cross);
    const model = m.buildTreeModel(
      scene,
      (n) => n.measured ?? m.estimateCard(n.data),
      m.estimateTreeMeasure,
    );
    assert.equal(model.cross.length, 73);
    for (const v of VARIANTS) {
      const placement =
        v.variant === "radial"
          ? m.placeRadial(model)
          : m.placeTidy(model, v.direction);
      const work = {
        candidates: 0,
        labelFits: 0,
        scans: 0,
        maxCandidates: 0,
        maxLabelFits: 0,
        maxScans: 0,
        fullRuns: 0,
      };
      m.routeCross(model, placement, work);
      const cap = CAPS[v.variant];
      const what = `${label(v)}${labels ? " realistic labels" : ""}`;
      assert.ok(
        work.maxCandidates <= cap.candidates,
        `${what}: ${JSON.stringify(work)}`,
      );
      assert.ok(
        work.maxLabelFits <= cap.labelFits,
        `${what}: ${JSON.stringify(work)}`,
      );
      assert.ok(work.maxScans <= cap.scans, `${what}: ${JSON.stringify(work)}`);
      assert.ok(
        work.candidates <= cap.totalCandidates && work.scans <= cap.totalScans,
        `${what}: ${JSON.stringify(work)}`,
      );
      t.diagnostic(`${what}: ${JSON.stringify(work)}`);
    }
  }
});

test("regression: LR two roots with a long label stays inside the drawing", () => {
  const scene = buildTreeScene(
    [{ id: "a" }, { id: "b" }],
    [
      {
        from: "a",
        to: "b",
        label: "reads configuration from the shared settings store",
      },
    ],
    { direction: "LR" },
  );
  for (const v of VARIANTS) {
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), [], label(v));
    assert.deepEqual(warnings(layout, scene), [], label(v));
    const box = layout.cross[0].label.box;
    assert.ok(box.x >= 0 && box.y >= 0, `${label(v)}: ${JSON.stringify(box)}`);
    const bare = lay(withoutCross(scene), v).size;
    assert.ok(
      layout.size.width <= bare.width + K.CROSS_MARGIN &&
        layout.size.height <= bare.height + K.CROSS_MARGIN,
      label(v),
    );
  }
});

test("regression: two 12-deep chains with a two-line label s3->t9", () => {
  const chain = (prefix) => {
    let item = { id: `${prefix}11` };
    for (let k = 10; k >= 0; k--)
      item = { id: `${prefix}${k}`, children: [item] };
    return item;
  };
  const scene = buildTreeScene(
    [chain("s"), chain("t")],
    [{ from: "s3", to: "t9", label: "feeds the knowledge bases nightly" }],
  );
  for (const v of VARIANTS.slice(0, 2)) {
    const layout = lay(scene, v);
    assert.deepEqual(errors(layout, scene), [], label(v));
    assert.deepEqual(warnings(layout, scene), [], label(v));
    assert.equal(
      layout.cross[0].label.lines.join(" "),
      "feeds the knowledge bases nightly",
    );
  }
});

test("checkTreeGeometry: a tidy route that runs back through its own source card is an error", () => {
  const scene = buildTreeScene(
    [{ id: "r", children: [{ id: "a" }, { id: "b" }] }],
    [{ from: "a", to: "b" }],
  );
  const layout = structuredClone(lay(scene, VARIANTS[0]));
  assert.deepEqual(errors(layout, scene), []);
  const a = rect(layout, "a");
  const b = rect(layout, "b");
  const x0 = a.x + a.width / 4;
  const x1 = b.x + b.width / 4;
  const below = a.y + a.height + 12;
  const run = (p, q) => [
    { x: p.x + (q.x - p.x) / 3, y: p.y + (q.y - p.y) / 3 },
    { x: p.x + (2 * (q.x - p.x)) / 3, y: p.y + (2 * (q.y - p.y)) / 3 },
    q,
  ];
  // Leaves a's top, runs down through a into the channel, across, and up into b's bottom.
  const w = [
    { x: x0, y: a.y },
    { x: x0, y: below },
    { x: x1, y: below },
    { x: x1, y: b.y + b.height },
  ];
  layout.cross[0].points = [
    w[0],
    ...run(w[0], w[1]),
    ...run(w[1], w[2]),
    ...run(w[2], w[3]),
  ];
  const issues = m
    .checkTreeGeometry(layout, scene)
    .filter((i) => i.code === "cross-reenters-card");
  assert.deepEqual(
    issues.map((i) => i.ids),
    [["a->b", "a"]],
  );
});

test("checkTreeGeometry: a tidy corner is a rounded quarter turn of at most CORNER_RADIUS", () => {
  const scene = buildTreeScene(
    [{ id: "r", children: [{ id: "a" }, { id: "b" }] }],
    [{ from: "a", to: "b" }],
  );
  const good = lay(scene, VARIANTS[0]);
  const nonOrthogonal = (layout) =>
    m
      .checkTreeGeometry(layout, scene)
      .some((i) => i.severity === "error" && i.code === "non-orthogonal");
  assert.equal(nonOrthogonal(good), false);
  const a = rect(good, "a");
  const b = rect(good, "b");
  const p0 = { x: a.x + a.width - 20, y: a.y + a.height };
  // The literal sweep: handles axis-aligned on different axes, but 500 × 310 px wide.
  const q = { x: p0.x + 500, y: p0.y + 310 };
  const bx = b.x + b.width / 2;
  const sweep = structuredClone(good);
  sweep.size = { width: 5000, height: 5000 };
  sweep.cross[0].points = [
    p0,
    { x: p0.x + 10, y: p0.y },
    { x: p0.x + 500, y: p0.y + 300 },
    q,
    { x: q.x + (bx - q.x) / 3, y: q.y },
    { x: q.x + (2 * (bx - q.x)) / 3, y: q.y },
    { x: bx, y: q.y },
    { x: bx, y: q.y + (b.y + b.height - q.y) / 3 },
    { x: bx, y: q.y + (2 * (b.y + b.height - q.y)) / 3 },
    { x: bx, y: b.y + b.height },
  ];
  assert.equal(nonOrthogonal(sweep), true, "a 500 px sweep is not a corner");
  // A real corner with a handle pulled outside its square.
  const pulled = structuredClone(good);
  const pts = pulled.cross[0].points;
  let corner = -1;
  for (let i = 0; i + 3 < pts.length; i += 3) {
    const seg = pts.slice(i, i + 4);
    if (
      !seg.every((p) => p.x === seg[0].x) &&
      !seg.every((p) => p.y === seg[0].y)
    ) {
      corner = i;
      break;
    }
  }
  assert.ok(corner >= 0, "the route has a corner");
  const [c0, , , c3] = pts.slice(corner, corner + 4);
  pts[corner + 2] =
    c3.x === pts[corner + 2].x
      ? { x: c3.x, y: c3.y + 40 * Math.sign(c0.y - c3.y || 1) }
      : { x: c3.x + 40 * Math.sign(c0.x - c3.x || 1), y: c3.y };
  assert.equal(
    nonOrthogonal(pulled),
    true,
    "a handle outside the corner square",
  );
});

test("fitLabel: a label just clear of a card with a 3-decimal edge is placed (rounded away from it)", () => {
  const text = { lines: ["depends on"], width: 60, height: 18 };
  const run = { horizontal: true, line: 160, from: 0, to: 200, a: 0, b: 200 };
  // A card whose bottom is at 146.664: the label's centre must be at least 146.664 + 6 + 9.
  const card = { u0: 0, u1: 200, v0: 100, v1: 146.664, clear: 6 };
  const at = m.channelInternal.fitLabel(
    text,
    run,
    "relaxed",
    () => [card],
    1000,
    1000,
  );
  assert.deepEqual(at, { x: 100, y: 161.67 });
  assert.ok(at.y - 9 >= card.v1 + card.clear, "clear of the card");
});

test("fitLabel: a just-clear offset is always clear, over 20,000 float-noisy obstacle edges", () => {
  const text = { lines: ["depends on"], width: 60, height: 18 };
  let placed = 0;
  for (let n = 0; n < 20000; n++) {
    // An edge on the 0.01 grid reached the way layout arithmetic reaches it (noise included).
    const edge = 1000 + n * 0.01 * 0.1 + (n % 7) * 0.07;
    for (const above of [false, true]) {
      // Below the obstacle (its top is `edge`) the label's centre sits at most `edge - 6 - 9`;
      // above it (its bottom is `edge`) at least `edge + 6 + 9`. The run lies inside the
      // obstacle's blocked band, so only that candidate works.
      const obstacle = above
        ? { u0: 0, u1: 400, v0: edge - 30, v1: edge, clear: 6 }
        : { u0: 0, u1: 400, v0: edge, v1: edge + 30, clear: 6 };
      const line = above ? edge + 6 + 9 - 3 : edge - 6 - 9 + 3;
      const run = { horizontal: true, line, from: 0, to: 400, a: 0, b: 400 };
      const at = m.channelInternal.fitLabel(
        text,
        run,
        "relaxed",
        () => [obstacle],
        5000,
        5000,
      );
      assert.ok(at, `edge ${edge} ${above ? "above" : "below"}: no spot`);
      placed += 1;
      if (above) assert.ok(at.y - 9 >= obstacle.v1 + obstacle.clear, `${edge}`);
      else assert.ok(at.y + 9 <= obstacle.v0 - obstacle.clear, `${edge}`);
    }
  }
  assert.equal(placed, 40000);
  // The reported case: top 1024.07, clear 6, height 18 (1009.0699999999999 before rounding).
  const at = m.channelInternal.fitLabel(
    text,
    { horizontal: true, line: 1012, from: 0, to: 400, a: 0, b: 400 },
    "relaxed",
    () => [{ u0: 0, u1: 400, v0: 1024.07, v1: 1054.07, clear: 6 }],
    5000,
    5000,
  );
  assert.ok(at && at.y + 9 <= 1024.07 - 6, JSON.stringify(at));
});

test("checkTreeGeometry: one cross-coincides per pair when cross edges and data.order disagree", () => {
  const scene = buildTreeScene(
    [{ id: "a", children: [{ id: "b" }, { id: "c" }] }],
    [
      { from: "b", to: "c" },
      { from: "b", to: "c" },
    ],
  );
  // The scene lists `b->c` first, but `b->c#2` has the lower `data.order`, so the layout orders
  // the routes the other way round.
  const [first, second] = scene.edges.filter((e) => e.type === "tree/cross");
  first.data.order = 5;
  second.data.order = 1;
  const layout = lay(scene, VARIANTS[0]);
  assert.deepEqual(
    layout.cross.map((c) => c.id),
    [second.id, first.id],
  );
  // Draw the later route over the earlier one.
  layout.cross[1].points = layout.cross[0].points.map((p) => ({ ...p }));
  const found = m
    .checkTreeGeometry(layout, scene)
    .filter((i) => i.code === "cross-coincides");
  assert.equal(
    found.length,
    1,
    found.map((i) => i.message).join(" | ") || "none",
  );
  assert.deepEqual([...found[0].ids].sort(), [first.id, second.id].sort());
});

test("labelWraps: no line counts below the paragraph count, radial keeps only the default, measure records what layout asks", () => {
  const long = (w) => `${w} `.repeat(30).trim();
  const text = [long("alpha"), long("beta"), long("gamma")].join("\n");
  let calls = 0;
  const measure = (role, s) => {
    calls += 1;
    return m.estimateTreeMeasure(role, s);
  };
  const wraps = m.labelWraps(text, measure);
  assert.ok(
    wraps.every((w) => w.lines.length >= 3),
    "no wrap with fewer lines than paragraphs",
  );
  const withExtras = calls;
  calls = 0;
  assert.equal(m.labelWraps(text, measure, false).length, 1);
  assert.ok(calls < withExtras / 2, `${calls} vs ${withExtras}`);
  // The 2-line search is skipped for a 3-paragraph label: well under the old ~75 re-wraps.
  assert.ok(withExtras < 3000, `${withExtras} measure calls`);
  // Every width the tidy layout asks for was recorded by `measure`.
  const labels = [
    text,
    "https://example.com/" + "a".repeat(40),
    "reads configuration from the shared settings store",
  ];
  const scene = buildTreeScene(
    [{ id: "a", children: [{ id: "b" }, { id: "c" }] }],
    labels.map((label, k) => ({ from: "b", to: k % 2 ? "a" : "c", label })),
  );
  const sizes = m.treeFamily.measure(scene, () => undefined);
  const asked = [];
  const probeMeasure = (role, s) => {
    asked.push(s);
    return m.estimateTreeMeasure(role, s);
  };
  lay(scene, { variant: "tidy", direction: "TB", measure: probeMeasure });
  for (const s of new Set(asked))
    assert.ok(
      sizes.has(m.textWidthKey("tree-text", "label", s)),
      `layout asked for an unrecorded width: ${JSON.stringify(s)}`,
    );
});

for (const v of VARIANTS.slice(0, 2))
  test(`an unbreakable URL between two small cards is cut with an ellipsis inside CROSS_MARGIN (${label(v)})`, () => {
    const url = "https://example.com/" + "x".repeat(28);
    // A column of two cards (TB: parent and child; LR: two roots): the drawing is one card wide.
    const items =
      v.direction === "TB"
        ? [{ id: "a", children: [{ id: "b" }] }]
        : [{ id: "a" }, { id: "b" }];
    const scene = buildTreeScene(items, [{ from: "a", to: "b", label: url }], {
      direction: v.direction,
    });
    assert.ok(
      m.estimateTreeMeasure("label", url) > 300,
      "the URL is wider than the margin",
    );
    const layout = lay(scene, v);
    const issues = m.checkTreeGeometry(layout, scene);
    assert.deepEqual(
      issues.filter((i) => i.severity === "error"),
      [],
    );
    const truncated = issues.filter((i) => i.code === "label-truncated");
    assert.equal(truncated.length, 1, JSON.stringify(issues));
    assert.equal(truncated[0].severity, "info");
    const block = layout.cross[0].label;
    assert.ok(block.lines.at(-1).endsWith("…"), JSON.stringify(block.lines));
    const bare = lay(withoutCross(scene), v).size;
    assert.ok(
      layout.size.width <= bare.width + K.CROSS_MARGIN &&
        layout.size.height <= bare.height + K.CROSS_MARGIN,
      `${JSON.stringify(layout.size)} vs ${JSON.stringify(bare)}`,
    );
    assert.ok(block.box.x >= 0 && block.box.y >= 0);
    // A label that wraps is never reported as cut.
    const plain = buildTreeScene(
      [{ id: "a" }, { id: "b" }],
      [{ from: "a", to: "b", label: "reads the shared settings store" }],
      { direction: v.direction },
    );
    assert.deepEqual(
      m
        .checkTreeGeometry(lay(plain, v), plain)
        .filter((i) => i.code === "label-truncated"),
      [],
    );
  });

test("labelWraps: a three-paragraph label keeps its one-line-per-paragraph wrap", () => {
  const text =
    "reads configuration from the shared settings store\nwrites audit events to the central log\nnotifies the on-call rota on failure";
  const wraps = m.labelWraps(text, m.estimateTreeMeasure);
  const compact = wraps.filter((w) => w.lines.length === 3);
  assert.equal(compact.length, 1, JSON.stringify(wraps.map((w) => w.lines)));
  assert.deepEqual(compact[0].lines, text.split("\n"));
  // Never fewer lines than paragraphs, never a duplicate wrap.
  assert.ok(wraps.every((w) => w.lines.length >= 3));
  assert.equal(
    new Set(wraps.map((w) => w.lines.join("\n"))).size,
    wraps.length,
  );
});

test("labelPenalty: a clear truncated label beats a truncated one over a tree link; both penalties add", () => {
  const { labelPenalty } = m.channelInternal;
  const whole = { at: { x: 0, y: 0 }, text: { truncated: undefined } };
  const cut = { at: { x: 0, y: 0 }, text: { truncated: true } };
  const clear = labelPenalty(whole);
  const over = labelPenalty({ ...whole, over: true });
  const cutClear = labelPenalty(cut);
  const cutOver = labelPenalty({ ...cut, over: true });
  assert.equal(clear, 0);
  assert.ok(over > clear && cutClear > over, "over-link beats a cut");
  assert.ok(cutOver > cutClear, "a cut over a link costs both");
  assert.equal(cutOver, cutClear + over);
  assert.ok(labelPenalty(undefined) > cutOver, "no label is worst");
});

test("a truncated label never splits a surrogate pair (emoji and astral CJK)", () => {
  // A probe that measures a lone surrogate narrower than a whole character: a cut inside a
  // pair would look like it fits.
  const measure = (_role, s) => {
    let w = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      const high = c >= 0xd800 && c <= 0xdbff;
      const low = c >= 0xdc00 && c <= 0xdfff;
      if (
        high &&
        s.charCodeAt(i + 1) >= 0xdc00 &&
        s.charCodeAt(i + 1) <= 0xdfff
      ) {
        w += 12;
        i += 1;
      } else w += low || high ? 2 : 7;
    }
    return w;
  };
  const lone =
    /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  for (const token of [
    "😀".repeat(60),
    "𠀀𠀁𠀂".repeat(25),
    "a😀b𠀀".repeat(30),
  ]) {
    const wraps = m.labelWraps(token, measure);
    const cut = wraps.filter((w) => w.truncated);
    assert.ok(cut.length > 0, "the token is truncated");
    for (const w of cut)
      for (const line of w.lines)
        assert.ok(!lone.test(line), JSON.stringify(line));
  }
});

for (const v of VARIANTS.slice(0, 2))
  test(`a 20-paragraph label stays inside CROSS_MARGIN: truncated to at most 5 lines, reported (${v.direction})`, () => {
    const text = Array.from(
      { length: 20 },
      (_, k) => `step ${k} of the audit`,
    ).join("\n");
    const items =
      v.direction === "TB"
        ? [{ id: "a", children: [{ id: "b" }] }]
        : [{ id: "a" }, { id: "b" }];
    const scene = buildTreeScene(items, [{ from: "a", to: "b", label: text }], {
      direction: v.direction,
    });
    const layout = lay(scene, v);
    const issues = m.checkTreeGeometry(layout, scene);
    assert.deepEqual(errors(layout, scene), []);
    assert.equal(
      issues.filter((i) => i.code === "label-truncated").length,
      1,
      JSON.stringify(issues.map((i) => i.code)),
    );
    const block = layout.cross[0].label;
    assert.ok(block.lines.length <= 5, JSON.stringify(block.lines));
    assert.ok(block.lines.at(-1).endsWith("…"));
    assert.deepEqual(
      issues.filter((i) => i.code === "cross-grows-drawing"),
      [],
    );
    const bare = lay(withoutCross(scene), v).size;
    assert.ok(
      layout.size.width <= bare.width + K.CROSS_MARGIN &&
        layout.size.height <= bare.height + K.CROSS_MARGIN,
      `${JSON.stringify(layout.size)} vs ${JSON.stringify(bare)}`,
    );
  });

// ── Follow-up T0: long labels are cut to the box and never grow the drawing ──────────────
const WORDS = "lorem ipsum dolor sit amet ";
const LONG_LABELS = {
  "a 900-character paragraph": WORDS.repeat(34).trim(),
  "a 200-character paragraph": WORDS.repeat(8).trim(),
  "three long paragraphs": [1, 2, 3]
    .map(() => WORDS.repeat(12).trim())
    .join("\n"),
};
for (const [what, text] of Object.entries(LONG_LABELS))
  for (const v of VARIANTS)
    test(`${what} between two small cards: no error, never past CROSS_MARGIN (${label(v)})`, () => {
      const items =
        v.variant === "tidy" && v.direction === "LR"
          ? [{ id: "a" }, { id: "b" }]
          : [{ id: "a", children: [{ id: "b" }] }];
      const scene = buildTreeScene(
        items,
        [{ from: "a", to: "b", label: text }],
        { direction: v.direction },
      );
      const layout = lay(scene, v);
      const issues = m.checkTreeGeometry(layout, scene);
      assert.deepEqual(errors(layout, scene), []);
      assertLabelsFit(layout, scene, what);
      assert.deepEqual(
        issues.filter((i) => i.code === "cross-grows-drawing"),
        [],
      );
      // Cut whenever it was not placed whole, and then reported (radial too).
      assert.equal(
        issues.filter((i) => i.code === "label-truncated").length,
        layout.cross[0].label.lines.join("").replace(/\s+/g, "") ===
          text.replace(/\s+/g, "")
          ? 0
          : 1,
      );
      if (v.variant !== "tidy") return;
      const bare = lay(withoutCross(scene), v).size;
      assert.ok(
        layout.size.width <= bare.width + K.CROSS_MARGIN &&
          layout.size.height <= bare.height + K.CROSS_MARGIN,
        `${JSON.stringify(layout.size)} vs ${JSON.stringify(bare)}`,
      );
      const block = layout.cross[0].label;
      assert.ok(block.box.x >= 0 && block.box.y >= 0);
      if (issues.some((i) => i.code === "label-truncated")) {
        assert.ok(
          block.box.height <= K.CROSS_MARGIN,
          JSON.stringify(block.box),
        );
        assert.ok(
          block.lines.at(-1).endsWith("…"),
          JSON.stringify(block.lines),
        );
      }
    });

/** A hand-made label set (one wrap, widths measured) on a two-card tree, routed. */
const handBuilt = (lines, size) => {
  const scene = buildTreeScene(
    [
      {
        id: "a",
        ...(size ? { size } : {}),
        children: [{ id: "b", ...(size ? { size } : {}) }],
      },
    ],
    [{ from: "a", to: "b", label: "x" }],
  );
  const model = m.buildTreeModel(
    scene,
    (n) => n.measured ?? m.estimateCard(n.data),
    m.estimateTreeMeasure,
  );
  const width = Math.ceil(
    Math.max(...lines.map((l) => m.estimateTreeMeasure("label", l))),
  );
  model.cross[0].labels = [{ lines, width, height: lines.length * 18 }];
  const placement = m.placeTidy(model, "TB");
  const block = [...m.routeCross(model, placement).values()][0].label;
  const right = Math.max(
    ...[...placement.nodes.values()].map((g) => g.rect.x + g.rect.width),
  );
  const bottom = Math.max(
    ...[...placement.nodes.values()].map((g) => g.rect.y + g.rect.height),
  );
  return { block, right, bottom };
};
const fitsItsBox = (block) => {
  for (const l of block.lines)
    assert.ok(
      m.estimateTreeMeasure("label", l) <= block.box.width + 0.5,
      `${JSON.stringify(l)} wider than ${block.box.width}`,
    );
  assert.ok(block.box.height <= K.CROSS_MARGIN + 0.5);
};

test("the fallback cuts a hand-built label to the box: fewer lines, an ellipsis, inside the drawing", () => {
  const lines = Array.from({ length: 40 }, (_, k) => `line ${k}`);
  const { block, bottom } = handBuilt(lines);
  assert.ok(block.lines.length < 40 && block.lines.length >= 1);
  assert.ok(block.lines.at(-1).endsWith("…"), JSON.stringify(block.lines));
  assert.ok(block.box.y >= 0);
  assert.ok(block.box.y + block.box.height <= bottom + K.CROSS_MARGIN + 1);
  fitsItsBox(block);
});

test("the fallback cuts a hand-built label's width too: one 400 px line between 60 px cards", () => {
  const line = "see https://example.com/a/very/long/path/to/the/resource now";
  assert.ok(m.estimateTreeMeasure("label", line) > 380);
  const { block, right } = handBuilt([line], { width: 60, height: 40 });
  fitsItsBox(block);
  assert.ok(block.lines.at(-1).endsWith("…"), JSON.stringify(block.lines));
  assert.ok(block.box.x >= 0);
  assert.ok(block.box.x + block.box.width <= right + K.CROSS_MARGIN + 1);
});

test("the fallback cuts a line that already ends in an ellipsis and drops nothing", () => {
  const line = "see https://example.com/a/very/long/path/to/the/resource…";
  const { block } = handBuilt([line], { width: 60, height: 40 });
  fitsItsBox(block);
  assert.notEqual(block.lines[0], line);
  assert.ok(block.lines[0].endsWith("…") && !block.lines[0].endsWith("……"));
});

test("fitTextToBox: never narrower than its text, one ellipsis, any width of one character or more", () => {
  const measure = m.estimateTreeMeasure;
  const text = m.labelWraps(
    "alpha beta gamma delta epsilon zeta eta",
    measure,
  )[0];
  for (const maxX of [1, 12, 60, 144, 300]) {
    const cut = m.fitTextToBox(text, measure, maxX, 36);
    assert.ok(cut.lines.length <= 2);
    for (const l of cut.lines) {
      assert.ok(!l.includes("……"), l);
      assert.ok(measure("label", l) <= cut.width + 0.5, `${maxX}: ${l}`);
    }
    if (maxX >= 60) assert.ok(cut.width <= maxX, `${maxX}: width ${cut.width}`);
  }
  // Nothing to cut: the same object, not marked.
  assert.equal(m.fitTextToBox(text, measure, 1000, 1000), text);
});

/** The smallest run of `ch` whose estimated width is at least `px`. */
const tokenOf = (ch, px) => {
  let t = ch;
  while (m.estimateTreeMeasure("label", t) < px) t += ch;
  return t;
};

for (const v of VARIANTS)
  for (const [what, text, size] of [
    [
      "a URL line between 60 x 40 measured cards",
      "see https://example.com/a/very/long/path/to/the/resource now",
      { width: 60, height: 40 },
    ],
    [
      "one 276 px token between 60 x 40 measured cards",
      tokenOf("x", 276),
      { width: 60, height: 40 },
    ],
    [
      "one 276 px token between 48 x 40 measured cards",
      tokenOf("w", 276),
      { width: 48, height: 40 },
    ],
  ])
    test(`a label wider than the page stays inside its box: ${what} (${label(v)})`, () => {
      const items =
        v.variant === "tidy" && v.direction === "LR"
          ? [
              { id: "a", size },
              { id: "b", size },
            ]
          : [{ id: "a", size, children: [{ id: "b", size }] }];
      const scene = buildTreeScene(
        items,
        [{ from: "a", to: "b", label: text }],
        {
          direction: v.direction,
        },
      );
      const layout = lay(scene, v);
      assert.deepEqual(errors(layout, scene), []);
      assertLabelsFit(layout, scene, what);
      const issues = m.checkTreeGeometry(layout, scene);
      assert.deepEqual(
        issues.filter((i) => i.code === "cross-grows-drawing"),
        [],
      );
      assert.equal(
        issues.filter((i) => i.code === "label-truncated").length,
        layout.cross[0].label.lines.join("") === text ? 0 : 1,
      );
    });

test("checkTreeGeometry: a label box narrower than its text or taller than CROSS_MARGIN is an error", () => {
  const scene = buildTreeScene(
    [{ id: "a", children: [{ id: "b" }] }],
    [{ from: "a", to: "b", label: "reads the shared settings store" }],
  );
  const v = { variant: "tidy", direction: "TB" };
  const layout = lay(scene, v);
  const edit = (box) => ({
    ...layout,
    cross: layout.cross.map((c) => ({
      ...c,
      label: { ...c.label, box: { ...c.label.box, ...box } },
    })),
  });
  const codes = (l) => m.checkTreeGeometry(l, scene).map((i) => i.code);
  assert.ok(!codes(layout).includes("label-too-wide"));
  assert.ok(!codes(layout).includes("label-too-tall"));
  assert.ok(codes(edit({ width: 20 })).includes("label-too-wide"));
  assert.ok(
    codes(edit({ height: K.CROSS_MARGIN + 18 })).includes("label-too-tall"),
  );
});

test("labelWraps: never two ellipses in a row, whether the line was cut by token or authored", () => {
  const measure = m.estimateTreeMeasure;
  for (const text of [
    "one\ntwo\nthree\n" + "W".repeat(44) + "\nfive\nsix",
    "one\ntwo\nthree\nfour\n" + "W".repeat(44) + "\nsix",
    "one\ntwo\nthree\nfour\nfive…\nsix",
  ]) {
    const cut = m.labelWraps(text, measure).filter((w) => w.truncated);
    assert.ok(cut.length > 0, JSON.stringify(text));
    for (const w of cut)
      for (const line of w.lines)
        assert.ok(!line.includes("……"), JSON.stringify(w.lines));
  }
  // The last kept line ends in one ellipsis: the author's, not theirs plus ours.
  const w = m
    .labelWraps("one\ntwo\nthree\nfour\nfive…\nsix", measure)
    .find((x) => x.truncated);
  assert.equal(w.lines.at(-1), "five…");
});

test("labelWraps: a token made only of ellipses never becomes two in a row", () => {
  const measure = m.estimateTreeMeasure;
  const token = "…".repeat(80);
  const cut = m.labelWraps(token, measure).filter((w) => w.truncated);
  assert.ok(cut.length > 0);
  for (const w of cut)
    for (const line of w.lines)
      assert.ok(!line.includes("……"), JSON.stringify(w.lines));
  const fitted = m.fitTextToBox(
    { lines: [token], width: measure("label", token), height: 18 },
    measure,
    30,
    18,
  );
  assert.ok(!fitted.lines[0].includes("……"), fitted.lines[0]);
});

test("labelWraps: lines are cut only when the height needs it, not because one token was too wide", () => {
  const measure = m.estimateTreeMeasure;
  const url = (k) => `https://example.com/${k}/` + "x".repeat(28);
  const five = [1, 2, 3, 4, 5].map(url).join("\n");
  const cut = m.labelWraps(five, measure).filter((w) => w.truncated);
  assert.ok(cut.length > 0);
  for (const w of cut) {
    assert.equal(w.lines.length, 5, JSON.stringify(w.lines));
    assert.equal(w.height, 90);
    assert.ok(w.height <= K.CROSS_MARGIN);
    // Every URL survives (its start); only its tail is cut.
    for (const line of w.lines) assert.ok(line.startsWith("https://"), line);
  }
  // A sixth line does not fit CROSS_MARGIN: dropped, the last kept line ends in an ellipsis.
  const six = [1, 2, 3, 4, 5, 6].map(url).join("\n");
  for (const w of m.labelWraps(six, measure).filter((x) => x.truncated)) {
    assert.equal(w.lines.length, 5);
    assert.ok(w.lines.at(-1).endsWith("…"));
  }
});

test("checkTreeGeometry warns when cross links grow a tidy drawing past CROSS_MARGIN", () => {
  const scene = buildTreeScene(
    [{ id: "a", children: [{ id: "b" }] }],
    [{ from: "a", to: "b", label: "depends on" }],
  );
  for (const v of VARIANTS.slice(0, 2)) {
    const layout = lay(scene, v);
    const grown = {
      ...layout,
      size: {
        width: layout.size.width + K.CROSS_MARGIN + 10,
        height: layout.size.height + K.CROSS_MARGIN + 10,
      },
    };
    assert.equal(
      m
        .checkTreeGeometry(grown, scene)
        .filter((i) => i.code === "cross-grows-drawing").length,
      1,
      label(v),
    );
    assert.equal(
      m
        .checkTreeGeometry(layout, scene)
        .filter((i) => i.code === "cross-grows-drawing").length,
      0,
      label(v),
    );
  }
});

test("cross-oblique-end: reported for a route that leaves or enters off the side's normal, or inside the card", () => {
  const scene = capabilityScene({ variant: "radial" });
  const layout = lay(scene, VARIANTS[2]);
  assert.deepEqual(warnings(layout, scene, "cross-oblique-end"), []);
  const edge = scene.edges.find((e) => e.id === layout.cross[0].id);
  const tilted = structuredClone(layout);
  const c = tilted.cross[0].points;
  const end = c[3];
  const side = rect(layout, edge.target);
  // Aim the end control 60 degrees off whichever side the end lies on.
  const onTop = Math.abs(end.y - side.y) < 0.5;
  const onBottom = Math.abs(end.y - side.y - side.height) < 0.5;
  const n = onTop
    ? [0, -1]
    : onBottom
      ? [0, 1]
      : end.x <= side.x + 0.5
        ? [-1, 0]
        : [1, 0];
  const t = [-n[1], n[0]];
  const a = (60 * Math.PI) / 180;
  c[2] = {
    x: end.x + 40 * (Math.cos(a) * n[0] + Math.sin(a) * t[0]),
    y: end.y + 40 * (Math.cos(a) * n[1] + Math.sin(a) * t[1]),
  };
  const found = warnings(tilted, scene, "cross-oblique-end");
  assert.ok(
    found.some((i) => i.includes(edge.id)),
    "a 60 degree end is reported",
  );
  // A control inside the card: the curve enters it early.
  const inside = structuredClone(layout);
  inside.cross[0].points[2] = {
    x: end.x - 40 * n[0],
    y: end.y - 40 * n[1],
  };
  assert.ok(
    warnings(inside, scene, "cross-oblique-end").some((i) =>
      i.includes(edge.id),
    ),
    "an end running into the card is reported",
  );
});

test("tidy: every cross end of the sweep keeps CROSS_APPROACH px straight after its last corner; crossEndClean measures it exactly", () => {
  // Seeds 1 to 400, whole and fractional, TB and LR: every end of every link is measured.
  let ends = 0;
  for (const fractional of [false, true])
    for (let seed = 1; seed <= 400; seed++) {
      const t = randomTree(seed, { maxCross: 8, fractional });
      const scene = buildTreeScene(t.items, t.cross);
      for (const v of VARIANTS.slice(0, 2)) {
        const layout = lay(scene, v);
        for (const c of layout.cross)
          for (const atEnd of [false, true]) {
            ends += 1;
            const len = m.endStraightLength(c.points, atEnd);
            assert.ok(
              len >= K.CROSS_APPROACH - 0.02,
              `seed ${seed}${fractional ? " fractional" : ""} ${label(v)} ${c.id}: ${atEnd ? "last" : "first"} straight run ${len.toFixed(2)} px`,
            );
          }
      }
    }
  assert.ok(ends > 5000, `${ends} ends measured`);
  // Synthetic spline routes into the top of a card at (0, 0, 100 x 40): a horizontal run, a
  // rounded corner of radius 12, then a vertical run of the given length down into the card.
  const card = { x: 0, y: 0, width: 100, height: 40 };
  const R = 12;
  const route = (run) => {
    const cx = 50;
    const y = -run - R;
    const down = [
      { x: cx, y: y + R + run / 3 },
      { x: cx, y: y + R + (2 * run) / 3 },
      { x: cx, y: 0 },
    ];
    return [
      { x: 200, y },
      { x: 150, y },
      { x: 100, y },
      { x: cx + R, y },
      { x: cx + R - 0.5523 * R, y },
      { x: cx, y: y + R - 0.5523 * R },
      { x: cx, y: y + R },
      ...down,
    ];
  };
  assert.equal(m.crossEndClean(route(30), card, true, true), true);
  assert.equal(m.crossEndClean(route(12), card, true, true), true);
  // 2 px straight plus a radius-12 corner (what a 2 px run gave) is not clean.
  assert.equal(m.crossEndClean(route(2), card, true, true), false);
  assert.ok(Math.abs(m.endStraightLength(route(2), true) - 2) < 0.01);
  // Radial: a long curve with 240 px handles is clean at its end by arc length (a 16 step
  // parametric walk measures a 100 px chord there and rejected it).
  const long = [
    { x: 50, y: -740 },
    { x: 50, y: -1000 },
    { x: 1650, y: -1000 },
    { x: 1650, y: 0 },
  ];
  assert.equal(
    m.crossEndClean(
      [...long].reverse().map((p) => ({ ...p })),
      { x: 1600, y: 0, width: 100, height: 40 },
      false,
    ),
    true,
  );
});

test("curveLoops finds a figure eight and no plain curve", () => {
  assert.equal(
    m.curveLoops([
      { x: 0, y: 0 },
      { x: 200, y: 150 },
      { x: -100, y: 150 },
      { x: 100, y: 0 },
    ]),
    true,
  );
  assert.equal(
    m.curveLoops([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 100 },
      { x: 100, y: 100 },
    ]),
    false,
  );
});
// ── T0c: the last layout leftovers ───────────────────────────────────────────────────

/**
 * A dense reference for the end check, with the same definition as `crossEndClean`: the analytic
 * tangent (a zero derivative falls back to the nearest control that is off the end point), the
 * 25 degree cone, a tolerance of 1e-9 on the cosine. It walks 40,000 parameter steps and looks at
 * every sample up to and including the first one at or past `K.CROSS_APPROACH` px of chord arc.
 * `margin` is the smallest cosine above the limit: a curve within a tiny band of it is borderline.
 */
function denseEnd(points, atEnd = false) {
  const p = atEnd ? [...points].reverse() : points;
  const at = (t) => {
    const u = 1 - t;
    return {
      x:
        u * u * u * p[0].x +
        3 * u * u * t * p[1].x +
        3 * u * t * t * p[2].x +
        t * t * t * p[3].x,
      y:
        u * u * u * p[0].y +
        3 * u * u * t * p[1].y +
        3 * u * t * t * p[2].y +
        t * t * t * p[3].y,
    };
  };
  const tangent = (t) => {
    const u = 1 - t;
    const v = {
      x:
        3 *
        (u * u * (p[1].x - p[0].x) +
          2 * u * t * (p[2].x - p[1].x) +
          t * t * (p[3].x - p[2].x)),
      y:
        3 *
        (u * u * (p[1].y - p[0].y) +
          2 * u * t * (p[2].y - p[1].y) +
          t * t * (p[3].y - p[2].y)),
    };
    const speed = Math.hypot(v.x, v.y);
    if (speed >= 1e-6) return { x: v.x / speed, y: v.y / speed };
    // Zero speed: at t = 0 the first control off the start, at t = 1 the last control off the
    // end (the direction the curve arrives by); an interior cusp has no tangent here.
    if (t === 0) {
      const q = [p[1], p[2], p[3]].find(
        (r) => Math.hypot(r.x - p[0].x, r.y - p[0].y) > 1e-9,
      );
      if (!q) return undefined;
      const len = Math.hypot(q.x - p[0].x, q.y - p[0].y);
      return { x: (q.x - p[0].x) / len, y: (q.y - p[0].y) / len };
    }
    if (t === 1) {
      const q = [p[2], p[1], p[0]].find(
        (r) => Math.hypot(r.x - p[3].x, r.y - p[3].y) > 1e-9,
      );
      if (!q) return undefined;
      const len = Math.hypot(p[3].x - q.x, p[3].y - q.y);
      return { x: (p[3].x - q.x) / len, y: (p[3].y - q.y) / len };
    }
    return undefined;
  };
  const limit = Math.cos((K.CROSS_END_ANGLE * Math.PI) / 180) - 1e-9;
  const N = 40000;
  let prev = at(0);
  let s = 0;
  let margin = Infinity;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const q = at(t);
    s += Math.hypot(q.x - prev.x, q.y - prev.y);
    prev = q;
    const tan = tangent(t);
    // The card's top side: the outward normal is (0, -1).
    if (tan) margin = Math.min(margin, -tan.y - limit);
    if (s >= K.CROSS_APPROACH) break;
  }
  return { clean: margin >= 0, margin };
}
const denseEndClean = (points, atEnd = false) => denseEnd(points, atEnd).clean;
const TOP_CARD = { x: 0, y: 0, width: 100, height: 40 };
const pt = (x, y) => ({ x, y });

test("crossEndClean: a zero or near-zero first handle no longer skips the 12 px window (dense reference)", () => {
  // The old walk took a parametric step of 0.5 / speed at the current t: a zero first handle made
  // the speed ~0 at t = 0 and the step jumped t straight to 1, so none of the 12 px was looked at.
  const zero = [pt(50, 0), pt(50, 0), pt(50, -10), pt(300, -10)];
  assert.equal(denseEndClean(zero), false, "reference: it turns within ~1 px");
  assert.equal(m.crossEndClean(zero, TOP_CARD, false), false);
  const near = [pt(50, 0), pt(50, -0.001), pt(50, -10), pt(300, -10)];
  assert.equal(denseEndClean(near), false);
  assert.equal(m.crossEndClean(near, TOP_CARD, false), false);
  // The same zero handle on a curve that does leave straight on is clean in both.
  const clean = [pt(50, 0), pt(50, 0), pt(50, -40), pt(50, -80)];
  assert.equal(denseEndClean(clean), true);
  assert.equal(m.crossEndClean(clean, TOP_CARD, false), true);
});

test("crossEndClean: a last control on the end point has the tangent it arrives by (t = 1 zero speed), both ways round", () => {
  // The whole curve is 8 px long and straight up, its last control on its end point: speed is
  // zero at t = 1, and the tangent there is the backward direction (never {0, 0}).
  const up = [pt(50, 0), pt(50, -3), pt(50, -8), pt(50, -8)];
  assert.equal(m.crossEndClean(up, TOP_CARD, false), true);
  assert.equal(m.crossEndClean([...up].reverse(), TOP_CARD, true), true);
  assert.equal(denseEndClean(up), true);
  // A longer one that ends on it after the 12 px window.
  const long = [pt(50, 0), pt(50, -10), pt(50, -20), pt(50, -20)];
  assert.equal(m.crossEndClean(long, TOP_CARD, false), true);
  assert.equal(m.crossEndClean([...long].reverse(), TOP_CARD, true), true);
  // Zero speed at t = 1 after a turn: the tangent comes from the last off-point control, oblique.
  const side = [pt(50, 0), pt(50, -2), pt(60, -2), pt(60, -2)];
  assert.equal(denseEndClean(side), false);
  assert.equal(m.crossEndClean(side, TOP_CARD, false), false);
  assert.equal(m.crossEndClean([...side].reverse(), TOP_CARD, true), false);
});

test("crossEndClean: a straight 12.00 px end is clean however the 12 px bisection lands (hi just below t = 1)", () => {
  // The exact curves of the review: forward differences clamp to 1 and move by under 1e-9.
  const straight = [pt(50, 0), pt(50, -4), pt(50, -12), pt(50, -12)];
  assert.equal(m.crossEndClean(straight, TOP_CARD, false), true);
  assert.equal(m.crossEndClean([...straight].reverse(), TOP_CARD, true), true);
  // Every handle length 1 to 8 on the first control, the second at the end point.
  for (let h = 1; h <= 8; h++) {
    const c = [pt(50, 0), pt(50, -h), pt(50, -12), pt(50, -12)];
    assert.equal(m.crossEndClean(c, TOP_CARD, false), true, `handle ${h}`);
    assert.equal(
      m.crossEndClean([...c].reverse(), TOP_CARD, true),
      true,
      `handle ${h} reversed`,
    );
  }
  // A random sweep of straight 12.00 px curves (two interior controls anywhere on the line).
  let seed = 777;
  const rnd = () =>
    (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let i = 0; i < 20000; i++) {
    const y1 = -rnd() * 12;
    const y2 = rnd() < 0.5 ? -12 : -rnd() * 12;
    const c = [pt(50, 0), pt(50, y1), pt(50, y2), pt(50, -12)];
    assert.equal(
      m.crossEndClean(c, TOP_CARD, false),
      true,
      `${JSON.stringify(c)}`,
    );
    assert.equal(
      m.crossEndClean([...c].reverse(), TOP_CARD, true),
      true,
      `${JSON.stringify(c)} reversed`,
    );
  }
});

test("crossEndClean: agrees with a dense reference (same tangent and tolerance) over 3,000 random end curves, exact zero handles included", () => {
  let seed = 12345;
  const rnd = () =>
    (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  let disagree = 0;
  let cleanCount = 0;
  let borderline = 0;
  let exactZero = 0;
  let lastZero = 0;
  const examples = [];
  for (let k = 0; k < 3000; k++) {
    // One curve in six has its first handle exactly on its start (b == a), one in ten very near
    // it; one in eight has its last control exactly on its end point (c == d).
    const roll = rnd();
    const h1 =
      roll < 0.15 ? 0 : roll < 0.25 ? 0.001 + rnd() * 0.05 : rnd() * 30;
    // The lateral jitter scales with the handle, so h1 = 0 gives b == a exactly.
    const b = pt(50 + (rnd() - 0.5) * 0.4 * h1, -h1);
    const d = pt(50 + (rnd() - 0.5) * 400, -rnd() * 80);
    const c = rnd() < 0.125 ? d : pt(50 + (rnd() - 0.5) * 60, -rnd() * 50);
    const pts = [pt(50, 0), b, c, d];
    if (b.x === 50 && b.y === 0) exactZero += 1;
    if (c === d) lastZero += 1;
    for (const atEnd of [false, true]) {
      const curve = atEnd ? [...pts].reverse() : pts;
      const ref = denseEnd(curve, atEnd);
      // Within 1e-4 of the cone's edge the two sampled walks may part; those are not compared.
      if (Math.abs(ref.margin) < 1e-4) {
        borderline += 1;
        continue;
      }
      if (ref.clean) cleanCount += 1;
      if (m.crossEndClean(curve, TOP_CARD, atEnd) !== ref.clean) {
        disagree += 1;
        if (examples.length < 3) examples.push(JSON.stringify(curve));
      }
    }
  }
  assert.ok(exactZero > 300 && lastZero > 250, `${exactZero} / ${lastZero}`);
  assert.ok(cleanCount > 200 && cleanCount < 5800, `${cleanCount} clean`);
  assert.ok(borderline < 60, `${borderline} borderline curves skipped`);
  assert.equal(disagree, 0, examples.join(" "));
});
test("crossEndClean: the tangent is evaluated exactly at CROSS_APPROACH, not only on the half-pixel grid before it", () => {
  // Two curves whose tangent first leaves the 25 degree cone at 11.7 and 11.8 px of arc, between
  // the last two half-pixel samples; the grid walk (stopping below 12 px) called both clean.
  for (const pts of [
    [pt(50, 0), pt(50, -10), pt(39.8, -27), pt(24.7, -35.8)],
    [pt(50, 0), pt(48.8, -10.2), pt(33.2, -13), pt(117.6, -52.8)],
  ]) {
    assert.equal(denseEndClean(pts), false);
    assert.equal(m.crossEndClean(pts, TOP_CARD, false), false);
  }
});

test("aimEnd: an aimed control is never less than MIN_REACH outward, a card corner included", () => {
  const { aimEnd } = m.routeInternal;
  const r = { x: 0, y: 0, width: 100, height: 40 };
  const far = { x: 150, y: 0, width: 100, height: 40 };
  const corners = [pt(0, 0), pt(100, 0), pt(0, 40), pt(100, 40)];
  const offsets = [
    [0, 0],
    [-8, 8],
    [8, 8],
    [-8, -8],
    [8, -8],
    [-30, 0],
    [0, 30],
    [0.5, -0.5],
  ];
  let checked = 0;
  for (const p of corners)
    // Controls on the end, behind the corner, along a side and diagonally inward.
    for (const [dx, dy] of offsets)
      for (const span of [40, 240, 600]) {
        const c = aimEnd(p, pt(p.x + dx, p.y + dy), r, far, span);
        // Outward along some side the corner lies on.
        const along = [
          [0, -1, p.y === 0],
          [0, 1, p.y === 40],
          [-1, 0, p.x === 0],
          [1, 0, p.x === 100],
        ]
          .filter(([, , on]) => on)
          .map(([nx, ny]) => (c.x - p.x) * nx + (c.y - p.y) * ny);
        checked += 1;
        assert.ok(
          Math.max(...along) >= K.MIN_REACH - 0.01,
          `corner ${p.x},${p.y} control ${dx},${dy} span ${span}: ${JSON.stringify(c)}`,
        );
      }
  assert.equal(checked, 96);
  // The floor is capped by the gap to a card the side faces: 6 px, so never a control in b.
  const near = { x: 106, y: 0, width: 100, height: 40 };
  for (const span of [40, 240, 600])
    for (const from of [pt(100, 20), pt(100, 0), pt(100, 40)]) {
      const c = aimEnd(from, pt(from.x - 5, from.y), r, near, span);
      assert.ok(c.x <= 106 + 1e-9 && c.x > 100, `span ${span}: ${c.x}`);
    }
});

test("gapAhead: only a card laterally in front of the side counts; -1 is not ahead, 0 is touching", () => {
  const { gapAhead } = m.routeInternal;
  const a = { x: 0, y: 0, width: 100, height: 40 };
  // A card far off to the right and 5 px below the bottom edge is not in front of the bottom side.
  const b = { x: 1000, y: 45, width: 100, height: 40 };
  assert.equal(gapAhead(a, "bottom", b), -1);
  assert.equal(gapAhead(a, "top", b), -1);
  assert.equal(gapAhead(a, "right", b), -1, "b lies below the right side");
  // The same card overlapping the side laterally counts, with its gap.
  assert.equal(gapAhead(a, "bottom", { ...b, x: 60 }), 5);
  assert.equal(gapAhead(a, "right", { ...b, y: 20 }), 900);
  assert.equal(
    gapAhead(a, "left", { ...b, y: 20 }),
    -1,
    "behind the left side",
  );
  assert.equal(
    gapAhead(a, "top", { x: 40, y: -90, width: 20, height: 50 }),
    40,
  );
  // Within the card clearance of the side's end still counts (a near miss caps the reach): 30 px
  // below and 0.5 px past a's right edge, or touching along it.
  assert.equal(
    gapAhead(a, "bottom", { x: 100.5, y: 70, width: 50, height: 10 }),
    30,
  );
  assert.equal(
    gapAhead(a, "bottom", { x: 100, y: 45, width: 50, height: 10 }),
    5,
  );
  // Clear of it by more than the clearance does not.
  assert.equal(
    gapAhead(a, "bottom", {
      x: 100 + K.CROSS_CLEAR + 1,
      y: 70,
      width: 50,
      height: 10,
    }),
    -1,
  );
  // A card touching the side is ahead at gap 0, distinct from not ahead.
  assert.equal(
    gapAhead(a, "right", { x: 100, y: 0, width: 50, height: 40 }),
    0,
  );
  // Touching only diagonally at the corner (real overlap zero) is not in the path: -1, not 0.
  assert.equal(
    gapAhead(a, "right", { x: 100, y: 40, width: 50, height: 40 }),
    -1,
  );
  assert.equal(
    gapAhead(a, "bottom", { x: 100, y: 40, width: 50, height: 40 }),
    -1,
  );
  // The whole side is tested: a card facing it, off to one side of its middle, still caps it.
  const wide = { x: 0, y: 0, width: 600, height: 40 };
  assert.equal(
    gapAhead(wide, "bottom", { x: 350, y: 60, width: 150, height: 40 }),
    20,
  );
});

test("aimEnd: a card touching the side caps the reach at 0 (no MIN_REACH floor); a card that is not ahead does not", () => {
  const { aimEnd } = m.routeInternal;
  const r = { x: 0, y: 0, width: 100, height: 40 };
  const touching = { x: 100, y: 0, width: 100, height: 40 };
  for (const span of [40, 600]) {
    const c = aimEnd(pt(100, 20), pt(100, 20), r, touching, span);
    assert.ok(c.x <= 100 + 1e-9, `touching, span ${span}: ${c.x}`);
  }
  // Not ahead (the other card lies above): the full floor, outward along the side's normal.
  const above = { x: 100, y: -200, width: 100, height: 40 };
  const free = aimEnd(pt(100, 20), pt(100, 20), r, above, 40);
  assert.ok(free.x >= 100 + K.MIN_REACH - 0.01, `${free.x}`);
  // The destination card faces a long side but lies off to one side of the end: still caps the
  // raised handle (no control past its far edge, y = 100).
  const wide = { x: 0, y: 0, width: 600, height: 40 };
  const dest = { x: 350, y: 60, width: 150, height: 40 };
  const long = aimEnd(pt(50, 40), pt(50, 40), wide, dest, 600);
  assert.ok(long.y <= 60 + 1e-9, `${long.y}`);
  // The candidate's own outward offset is bounded too, a touching card included.
  const own = aimEnd(pt(100, 20), pt(112, 20), r, touching, 40);
  assert.ok(own.x <= 100 + 1e-9, `${own.x}`);
  const gapped = aimEnd(
    pt(100, 20),
    pt(130, 20),
    r,
    { ...touching, x: 108 },
    40,
  );
  assert.ok(gapped.x <= 108 + 1e-9, `${gapped.x}`);
  // A card touching only at the corner does not collapse the handle.
  const diag = { x: 100, y: 40, width: 50, height: 40 };
  const corner = aimEnd(pt(100, 20), pt(100, 20), r, diag, 40);
  assert.ok(corner.x >= 100 + K.MIN_REACH - 0.01, `${corner.x}`);
});

test("score: a lexicographic tuple of exact counts; no level is outweighed by any count below it", () => {
  const { compareScore, SCORE_LEVELS: L } = m.routeInternal;
  assert.deepEqual(L, [
    "reenter",
    "outside",
    "stem",
    "coincide",
    "loop",
    "counted",
    "oblique",
  ]);
  const at = (i, v) => L.map((_, j) => (j === i ? v : 0));
  // Each level beats every count of the levels below it, however large.
  for (let i = 0; i < L.length - 1; i++) {
    const below = L.map((_, j) => (j > i ? 1e15 : 0));
    assert.ok(compareScore(at(i, 1), below) > 0, `${L[i]}`);
    assert.ok(compareScore(below, at(i, 1)) < 0, `${L[i]}`);
  }
  // The old summed double tied these (1e13 + 1e-3 === 1e13 + 2e-3); the tuple does not.
  assert.equal(1e13 + 1e-3, 1e13 + 2e-3);
  assert.ok(compareScore([0, 1, 0, 0, 0, 0, 1], [0, 1, 0, 0, 0, 0, 2]) < 0);
  assert.ok(compareScore([1, 0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 0, 2]) < 0);
  // Coincide has no cap: 10,000 and 10,001 differ, and 50 beats 10.
  assert.ok(compareScore(at(3, 10000), at(3, 10001)) < 0);
  assert.ok(compareScore(at(3, 10), at(3, 50)) < 0);
  // A huge coincide count still stays below one stem.
  assert.ok(compareScore(at(3, 1e12), at(2, 1)) < 0);
  assert.equal(compareScore(at(5, 3), at(5, 3)), 0);
});

test("CROSS_APPROACH is the renderer's arrowhead length plus 4 px", async () => {
  const paths = await server.ssrLoadModule(
    join(root, "src/nodes/tree/tree-paths.ts"),
  );
  assert.equal(typeof paths.CROSS_HEAD.length, "number");
  assert.equal(paths.CROSS_HEAD.length + 4, K.CROSS_APPROACH);
  assert.equal(K.CROSS_HEAD, paths.CROSS_HEAD.length);
});

test("card sizes: a box in `sizes` wins over a box already on the scene node", () => {
  const scene = buildTreeScene([
    {
      id: "root",
      title: "Root",
      size: { width: 300, height: 90 },
      children: [{ id: "kid", title: "Kid", size: { width: 260, height: 70 } }],
    },
  ]);
  for (const v of VARIANTS) {
    const bare = lay(scene, v);
    assert.deepEqual(
      [rect(bare, "root").width, rect(bare, "root").height],
      [300, 90],
      "no sizes: the scene box is used",
    );
    const sizes = new Map([["root", { width: 200, height: 60 }]]);
    const layout = lay(scene, v, sizes);
    assert.deepEqual(
      [rect(layout, "root").width, rect(layout, "root").height],
      [200, 60],
      label(v),
    );
    assert.deepEqual(
      [rect(layout, "kid").width, rect(layout, "kid").height],
      [260, 70],
      "a node without an entry keeps its scene box",
    );
  }
});

// DG-116: the expand toggle sits beside the drill mark, so a drill-in reserves two marks (was one, 28 px).
test("estimateCard reserves the in-card drill mark and expand toggle (2 × (20 px + 8 px gap), 20 px row) when a drill-in resolved", () => {
  const drill = {
    component: "components/x.yaml",
    componentKind: "tree",
    componentTitle: "X",
  };
  const mark = K.ICON_SIZE + K.ICON_GAP;
  assert.equal(mark, 28);
  const reserve = 2 * mark;
  const title = "Customer onboarding journey";
  // A short title: width stays at the minimum card, the row grows to 20 px (46, not 44).
  const plain = m.estimateCard({ title: "Root" });
  const withDrill = m.estimateCard({ title: "Root", ...drill });
  assert.equal(plain.height, K.CARD_MIN_H);
  assert.equal(withDrill.height, 2 * K.CARD_PAD_Y + K.ICON_SIZE);
  assert.equal(withDrill.width, plain.width);
  // A title that sets the width: the two marks' 56 px are added.
  const medium = "Customer onboarding";
  const wide = m.estimateCard({ title: medium });
  assert.ok(wide.width > K.CARD_MIN_W && wide.width + reserve < K.CARD_MAX_W);
  assert.equal(
    m.estimateCard({ title: medium, ...drill }).width,
    wide.width + reserve,
  );
  // Incomplete drill data (no resolved document) is not a drill-in, as in the renderer.
  assert.deepEqual(
    m.estimateCard({ title: medium, component: "components/x.yaml" }),
    wide,
  );
  // An icon and a drill mark share the row: both gaps are reserved, the row stays 20 px.
  const short = "Onboarding journey";
  const icon = m.estimateCard({ title: short, icon: "lucide/layers" });
  const both = m.estimateCard({
    title: short,
    icon: "lucide/layers",
    ...drill,
  });
  assert.equal(both.width, icon.width + reserve);
  assert.ok(both.width < K.CARD_MAX_W);
  assert.equal(both.height, icon.height);
  // Where the two marks leave less room than the title needs, it wraps inside 240 px.
  const wraps = m.estimateCard({ title, icon: "lucide/layers", ...drill });
  assert.equal(wraps.width, K.CARD_MAX_W);
  assert.ok(wraps.height > both.height);
  // layoutTree uses it for a scene node with no measured box.
  const scene = buildTreeScene([
    { id: "root", title: "Root", children: [{ id: "kid", title: "Kid" }] },
  ]);
  const node = scene.nodes.find((n) => n.id === "kid");
  delete node.measured;
  delete node.width;
  delete node.height;
  node.data = { ...node.data, ...drill };
  assert.equal(
    rect(lay(scene, VARIANTS[0]), "kid").height,
    2 * K.CARD_PAD_Y + K.ICON_SIZE,
  );
});
