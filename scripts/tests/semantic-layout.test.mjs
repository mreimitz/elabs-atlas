import assert from "node:assert/strict";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { layoutDiagram, layoutManual, relayoutVisible } = await load(
  "layout/layout-from-spec.ts",
);
const { fitZones, keepFloors } = await load("nodes/use-zone-autofit.ts");
const { foldZone, unfoldZone } = await load("layout/zone-folds.ts");
const { planSemanticLayout, heldBands } = await load(
  "layout/semantic-layout.ts",
);
const { checkText } = await load("spec/check-text.ts");
const api = await load("server-surface.ts");
const { toReactFlow } = await load("spec/flow-spec/index.ts");
const { ARCH_DEFINITIONS } = await load("spec/compile/arch-definitions.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const { familyFor, layoutWithFamily } = await load("layout/families/index.ts");
const { diagramKind } = await load("spec/dialect/types.ts");
const node = (id, parentId, data = {}, zone = false) => ({
  id,
  parentId,
  type: zone ? "arch/zone" : "arch/service",
  data: zone
    ? { title: id, kind: "generic", owner: "customer", ...data }
    : { title: id, ...data },
  position: { x: 0, y: 0 },
  width: 120,
  height: 80,
  measured: { width: 120, height: 80 },
});
const edge = (source, target) => ({
  id: `${source}->${target}`,
  source,
  target,
  type: "arch/flow",
  sourceHandle: "out:out",
  targetHandle: "in:in",
  data: { kind: "data" },
});
const fixture = () => ({
  nodes: [
    node("estate", undefined, {}, true),
    node("site-a", "estate", { layoutRole: "process" }, true),
    node("site-b", "estate", { layoutRole: "process" }, true),
    node(
      "shared",
      "estate",
      { layoutRole: "support", supports: ["site-a", "site-b"] },
      true,
    ),
    node("a", "site-a"),
    node("b", "site-b"),
    node("db", "shared"),
  ],
  edges: [edge("a", "db"), edge("b", "db")],
});
for (const direction of ["LR", "TB"])
  test(`shared support rotates with ${direction}, preserves parents and real endpoints`, async () => {
    const f = fixture();
    const result = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: [],
    });
    assert.equal(result.engine, "elk");
    assert.equal(result.nodes.length, f.nodes.length);
    assert.deepEqual(
      result.nodes.map((n) => [n.id, n.parentId]),
      f.nodes.map((n) => [n.id, n.parentId]),
    );
    const p = new Map(result.nodes.map((n) => [n.id, n]));
    const cross = direction === "LR" ? "y" : "x",
      dim = direction === "LR" ? "height" : "width";
    for (const id of ["site-a", "site-b"])
      assert.ok(
        p.get("shared").position[cross] >=
          p.get(id).position[cross] + p.get(id)[dim],
        JSON.stringify(result.nodes),
      );
    for (const e of result.edges) {
      assert.ok(e.data.route, `route ${e.id}`);
      assert.ok(!e.data.route.via?.source?.startsWith("__semantic"));
      assert.ok(!e.data.route.via?.target?.startsWith("__semantic"));
    }
    const again = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: [],
    });
    assert.deepEqual(again.nodes, result.nodes);
  });
test("two deployment siblings align by default without modifying authored intent", async () => {
  const nodes = [
    node("estate", undefined, {}, true),
    node("dc", "estate", {}, true),
    node("cloud", "estate", {}, true),
    node("s1", "dc"),
    node("s2", "dc"),
    node("gw", "cloud"),
  ];
  const result = await layoutDiagram(
    nodes,
    [edge("s1", "gw"), edge("s2", "gw")],
    {
      direction: "LR",
      noteAnchors: {},
      collapse: [],
    },
  );
  const p = new Map(result.nodes.map((n) => [n.id, n]));
  assert.equal(result.engine, "elk");
  assert.ok(Math.abs(p.get("dc").position.y - p.get("cloud").position.y) <= 1);
  assert.equal(nodes[0].data.arrangement, undefined);
  assert.equal(
    planSemanticLayout(nodes, [edge("s1", "gw")], "LR").composition.get(
      "estate",
    )?.arrangement,
    "sequence",
  );
});

/**
 * Two environments of one estate that never talk to each other: `dev` runs two steps,
 * `prod` three, so their content extents along the flow differ by one rank. `wrapped`
 * puts them inside one outer zone; otherwise they sit at the top level.
 */
const peers = (wrapped = true) => {
  const parent = wrapped ? "estate" : undefined;
  return {
    nodes: [
      node("users"),
      ...(wrapped ? [node("estate", undefined, {}, true)] : []),
      node("dev", parent, {}, true),
      node("prod", parent, {}, true),
      node("d1", "dev"),
      node("d2", "dev"),
      node("p1", "prod"),
      node("p2", "prod"),
      node("p3", "prod"),
    ],
    edges: [
      edge("users", "d1"),
      edge("users", "p1"),
      edge("d1", "d2"),
      edge("p1", "p2"),
      edge("p2", "p3"),
    ],
  };
};
const box = (nodes, id) => {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let x = 0,
    y = 0;
  for (let n = byId.get(id); n; n = byId.get(n.parentId)) {
    x += n.position.x;
    y += n.position.y;
  }
  const n = byId.get(id);
  return { x, y, width: n.width, height: n.height };
};
const overlaps = (a0, a1, b0, b1) => a0 < b1 && b0 < a1;

test("an unconnected pair of deployment siblings gets no automatic arrangement", () => {
  const f = peers();
  const plan = planSemanticLayout(f.nodes, f.edges, "LR");
  assert.equal(plan.composition.get("estate")?.arrangement, undefined);
  // Any flow between the two branches, written either way round, still makes them a tier.
  const back = edge("p3", "d1");
  back.data.direction = "back";
  for (const link of [edge("d2", "p1"), edge("p3", "d1"), back])
    assert.equal(
      planSemanticLayout(f.nodes, [...f.edges, link], "LR").composition.get(
        "estate",
      )?.arrangement,
      "sequence",
      link.id,
    );
});

for (const direction of ["LR", "TB"])
  for (const wrapped of [true, false])
    test(`unconnected peers ${wrapped ? "inside a zone" : "at the top level"} stack as equal ${direction} bands`, async () => {
      const f = peers(wrapped);
      const options = { direction, noteAnchors: {}, collapse: [] };
      const result = await layoutDiagram(f.nodes, f.edges, options);
      assert.equal(result.engine, "elk");
      const dev = box(result.nodes, "dev"),
        prod = box(result.nodes, "prod");
      const [along, across, length, breadth] =
        direction === "LR"
          ? ["x", "y", "width", "height"]
          : ["y", "x", "height", "width"];
      const geometry = JSON.stringify({ dev, prod });
      // Stacked across the flow: they share the flow's span and do not overlap.
      assert.ok(
        overlaps(
          dev[along],
          dev[along] + dev[length],
          prod[along],
          prod[along] + prod[length],
        ),
        geometry,
      );
      assert.ok(
        !overlaps(
          dev[across],
          dev[across] + dev[breadth],
          prod[across],
          prod[across] + prod[breadth],
        ),
        geometry,
      );
      // One band width (the widest content) and one leading border.
      assert.ok(Math.abs(dev[length] - prod[length]) <= 1, geometry);
      assert.ok(Math.abs(dev[along] - prod[along]) <= 1, geometry);
      // Every connection keeps ELK's own route to its real ends: nothing was lifted to a
      // zone border, and each route still starts and ends on its endpoints' boxes.
      for (const e of result.edges) {
        const route = e.data.route;
        assert.ok(route, `route ${e.id}`);
        assert.equal(route.via, undefined, `lifted ${e.id}`);
        for (const [id, point] of [
          [e.source, route.points[0]],
          [e.target, route.points.at(-1)],
        ]) {
          const b = box(result.nodes, id);
          assert.ok(
            point.x >= b.x - 1 &&
              point.x <= b.x + b.width + 1 &&
              point.y >= b.y - 1 &&
              point.y <= b.y + b.height + 1,
            `${e.id} ends on ${id}`,
          );
        }
      }
      // Each band still wraps its own content.
      for (const [zone, kids] of [
        ["dev", ["d1", "d2"]],
        ["prod", ["p1", "p2", "p3"]],
      ]) {
        const z = box(result.nodes, zone);
        for (const id of kids) {
          const b = box(result.nodes, id);
          assert.ok(
            b.x >= z.x &&
              b.y >= z.y &&
              b.x + b.width <= z.x + z.width &&
              b.y + b.height <= z.y + z.height,
            `${id} inside ${zone}`,
          );
        }
      }
      const again = await layoutDiagram(f.nodes, f.edges, options);
      assert.deepEqual(again.nodes, result.nodes);
    });

for (const direction of ["LR", "TB"])
  for (const equal of [false, true])
    test(`${direction} bands${equal ? " of equal content" : ""} keep one leading border beside a larger sibling`, async () => {
      // A leaf of the same layer that is longer along the flow than either band, and an
      // outgoing flow from `prod` only: ELK would place the two narrower nodes differently.
      const f = peers();
      if (equal) {
        f.nodes = f.nodes.filter((n) => n.id !== "p3");
        f.edges = f.edges.filter((e) => e.target !== "p3");
      }
      const long =
        direction === "LR"
          ? { width: 700, height: 80 }
          : { width: 120, height: 700 };
      f.nodes.push(
        { ...node("long", "estate"), ...long, measured: long },
        node("sink"),
      );
      f.edges.push(edge("users", "long"), edge(equal ? "p2" : "p3", "sink"));
      const result = await layoutDiagram(f.nodes, f.edges, {
        direction,
        noteAnchors: {},
        collapse: [],
      });
      const dev = box(result.nodes, "dev"),
        prod = box(result.nodes, "prod");
      const [along, length] =
        direction === "LR" ? ["x", "width"] : ["y", "height"];
      const geometry = JSON.stringify({ dev, prod });
      assert.ok(Math.abs(dev[length] - prod[length]) <= 1, geometry);
      assert.ok(Math.abs(dev[along] - prod[along]) <= 1, geometry);
      for (const e of result.edges)
        assert.equal(e.data.route?.via, undefined, `lifted ${e.id}`);
    });

for (const direction of ["LR", "TB"])
  test(`a ${direction} band member that holds a note keeps the band's extent`, async () => {
    const f = peers();
    const note = {
      ...node("note", "dev"),
      type: "arch/note",
      data: { text: "Check this" },
      width: 224,
      height: 72,
      measured: { width: 224, height: 72 },
    };
    const result = await layoutDiagram([...f.nodes, note], f.edges, {
      direction,
      noteAnchors: { note: "d2" },
      collapse: [],
    });
    const dev = box(result.nodes, "dev"),
      prod = box(result.nodes, "prod");
    const [along, length] =
      direction === "LR" ? ["x", "width"] : ["y", "height"];
    const geometry = JSON.stringify({ dev, prod });
    assert.ok(Math.abs(dev[length] - prod[length]) <= 1, geometry);
    assert.ok(Math.abs(dev[along] - prod[along]) <= 1, geometry);
    const n = box(result.nodes, "note");
    assert.ok(
      n.x >= dev.x &&
        n.y >= dev.y &&
        n.x + n.width <= dev.x + dev.width &&
        n.y + n.height <= dev.y + dev.height,
      `note inside dev: ${JSON.stringify(n)}`,
    );
  });

test("explicit arrangements, collapsed peers and connected pairs keep content-driven extents", async () => {
  const options = { direction: "LR", noteAnchors: {}, collapse: [] };
  const widths = async (f) => {
    const result = await layoutDiagram(f.nodes, f.edges, options);
    return ["dev", "prod"].map((id) => box(result.nodes, id).width);
  };
  // DG-120 C (owner decision 2026-10-10): an explicit `arrangement: parallel` bands its
  // unconnected peers by default; `peers: free` keeps their content-driven extents.
  const explicit = peers();
  Object.assign(explicit.nodes.find((n) => n.id === "estate").data, {
    arrangement: "parallel",
    peers: "free",
  });
  const [dev, prod] = await widths(explicit);
  assert.ok(
    prod - dev > 100,
    `explicit parallel, peers free: ${dev} vs ${prod}`,
  );
  const banded = peers();
  banded.nodes.find((n) => n.id === "estate").data.arrangement = "parallel";
  const [bandedDev, bandedProd] = await widths(banded);
  assert.equal(bandedDev, bandedProd, "explicit parallel bands by default");
  const connected = peers();
  connected.edges.push(edge("d2", "p1"));
  const [first, second] = await widths(connected);
  assert.ok(second - first > 100, `connected: ${first} vs ${second}`);
  const folded = peers();
  const result = await layoutDiagram(folded.nodes, folded.edges, {
    ...options,
    collapse: ["dev"],
  });
  const chip = result.nodes.find((n) => n.id === "dev");
  assert.equal(chip.data.collapsed, true);
  assert.ok(box(result.nodes, "prod").width - chip.width > 100);
});

const collapse = (nodes, edges, id) => foldZone({ nodes, edges }, id);
const expand = (nodes, edges, id) => unfoldZone({ nodes, edges }, id);

test("the auto-fit keeps a zone at least as large as its floor", () => {
  // Wrapped round its child (and its header) by one fit; a second fit changes nothing.
  const nodes = fitZones([
    node("zone", undefined, {}, true),
    { ...node("leaf", "zone"), position: { x: 16, y: 60 } },
  ]);
  assert.equal(fitZones(nodes), nodes);
  const wrapped = nodes.find((n) => n.id === "zone");
  const floored = fitZones(
    nodes,
    undefined,
    undefined,
    new Map([
      ["zone", { width: wrapped.width + 200, height: wrapped.height + 100 }],
    ]),
  );
  const zone = floored.find((n) => n.id === "zone");
  assert.deepEqual(
    [zone.width, zone.height],
    [wrapped.width + 200, wrapped.height + 100],
  );
  assert.deepEqual(zone.position, wrapped.position);
  // A floor below the content does not shrink the zone.
  assert.equal(
    fitZones(nodes, undefined, undefined, new Map([["zone", { width: 10 }]])),
    nodes,
  );
});

for (const direction of ["LR", "TB"])
  test(`${direction} bands are a fixed point of the auto-fit with their floors, through a fold round trip`, async () => {
    const f = peers();
    const options = { direction, noteAnchors: {}, collapse: [] };
    const axis = direction === "LR" ? "width" : "height";
    const result = await layoutDiagram(f.nodes, f.edges, options);
    const floors = result.zoneFloors;
    assert.deepEqual(
      [...floors.keys()].sort(),
      ["dev", "prod"],
      "only band members get a floor",
    );
    for (const [id, floor] of floors) {
      assert.deepEqual(Object.keys(floor), [axis]);
      assert.equal(floor[axis], box(result.nodes, id)[axis]);
    }
    // The canvas's auto-fit leaves the layout as it is: no extra pass on load.
    assert.equal(
      fitZones(result.nodes, undefined, undefined, floors),
      result.nodes,
    );
    // Without the floors it would shrink the narrower band back to its content.
    const unfloored = fitZones(result.nodes);
    assert.ok(
      box(unfloored, "dev")[axis] < box(unfloored, "prod")[axis] - 100,
      "the floor is what keeps the band",
    );
    // Fold `dev` on the canvas: one expanded peer is no band, but the pane keeps dev's floor
    // (`keepFloors`, as `useDiagramLayout` does), so its unfold, restored at the band size
    // before the next layout runs, is not re-fitted narrower in between.
    const folded = collapse(result.nodes, result.edges, "dev");
    const one = await relayoutVisible(folded.nodes, folded.edges, options);
    assert.equal(one.zoneFloors.size, 0);
    const kept = keepFloors(one.zoneFloors, floors, one.nodes);
    assert.deepEqual([...kept.keys()], ["dev"]);
    const unfolded = expand(one.nodes, one.edges, "dev");
    const restored = box(unfolded.nodes, "dev")[axis];
    assert.equal(restored, floors.get("dev")[axis]);
    assert.equal(
      box(fitZones(unfolded.nodes, undefined, undefined, kept), "dev")[axis],
      restored,
    );
    // The next layout: the bands and their floors come back.
    const again = await relayoutVisible(
      unfolded.nodes,
      unfolded.edges,
      options,
    );
    assert.deepEqual([...again.zoneFloors.keys()].sort(), ["dev", "prod"]);
    const dev = box(again.nodes, "dev"),
      prod = box(again.nodes, "prod");
    assert.ok(
      Math.abs(dev[axis] - prod[axis]) <= 1,
      JSON.stringify({ dev, prod }),
    );
    assert.equal(
      fitZones(again.nodes, undefined, undefined, again.zoneFloors),
      again.nodes,
    );
  });

for (const direction of ["LR", "TB"])
  test(`${direction} bands folded away inside their parent keep their floors until the next layout`, async () => {
    const f = peers();
    const options = { direction, noteAnchors: {}, collapse: [] };
    const axis = direction === "LR" ? "width" : "height";
    const result = await layoutDiagram(f.nodes, f.edges, options);
    // Fold the parent: dev and prod are hidden, not collapsed.
    const folded = collapse(result.nodes, result.edges, "estate");
    const one = await relayoutVisible(folded.nodes, folded.edges, options);
    const kept = keepFloors(one.zoneFloors, result.zoneFloors, one.nodes);
    assert.deepEqual([...kept.keys()].sort(), ["dev", "prod"]);
    const unfolded = expand(one.nodes, one.edges, "estate").nodes;
    const band = result.zoneFloors.get("dev")[axis];
    assert.equal(box(unfolded, "dev")[axis], band);
    assert.equal(
      box(fitZones(unfolded, undefined, undefined, kept), "dev")[axis],
      band,
    );
    // The floors are what keeps it: without them the narrower band shrinks.
    assert.ok(box(fitZones(unfolded), "dev")[axis] < band - 100);
  });

for (const direction of ["LR", "TB"])
  test(`${direction} a band the text folds keeps its first-pass floor for its unfold`, async () => {
    const f = peers();
    const axis = direction === "LR" ? "width" : "height";
    const result = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: ["dev"],
    });
    assert.equal(result.nodes.find((n) => n.id === "dev").data.collapsed, true);
    const floor = result.zoneFloors.get("dev")?.[axis];
    assert.ok(floor, JSON.stringify([...result.zoneFloors]));
    const unfolded = expand(result.nodes, result.edges, "dev").nodes;
    assert.equal(box(unfolded, "dev")[axis], floor);
    assert.equal(
      box(fitZones(unfolded, undefined, undefined, result.zoneFloors), "dev")[
        axis
      ],
      floor,
    );
  });

test("keepFloors keeps a previous floor only for a zone folded away", () => {
  const zone = (id, extra = {}) => ({
    ...node(id, undefined, {}, true),
    ...extra,
  });
  const nodes = [
    zone("open"),
    { ...zone("chip"), data: { ...zone("chip").data, collapsed: true } },
    zone("inside", { hidden: true }),
    zone("fresh", { hidden: true }),
  ];
  const previous = new Map([
    ["open", { width: 1 }],
    ["chip", { width: 2 }],
    ["inside", { height: 3 }],
    ["fresh", { width: 4 }],
  ]);
  const floors = new Map([["fresh", { width: 5 }]]);
  assert.deepEqual(
    [...keepFloors(floors, previous, nodes)].sort(([a], [b]) =>
      a.localeCompare(b),
    ),
    [
      ["chip", { width: 2 }],
      ["fresh", { width: 5 }],
      ["inside", { height: 3 }],
    ],
  );
  const none = new Map();
  assert.equal(keepFloors(none, none, nodes), none);
});

test("heldBands keeps only bands still stacked with one extent", () => {
  const at = (id, x, y, width, height) => ({
    ...node(id, "estate", {}, true),
    position: { x, y },
    width,
    height,
  });
  const band = { axis: "width", ids: ["a", "b"], extent: 400 };
  assert.deepEqual(
    heldBands([at("a", 16, 60, 400, 100), at("b", 16, 200, 400, 120)], [band]),
    [band],
  );
  // Side by side along the flow, overlapping across it, or unequal: dropped.
  for (const laid of [
    [at("a", 16, 60, 400, 100), at("b", 450, 60, 400, 100)],
    [at("a", 16, 60, 400, 100), at("b", 16, 120, 400, 100)],
    [at("a", 16, 60, 400, 100), at("b", 16, 200, 380, 100)],
    [at("a", 16, 60, 400, 100)],
  ])
    assert.deepEqual(heldBands(laid, [band]), []);
  const tall = { axis: "height", ids: ["a", "b"], extent: 300 };
  assert.deepEqual(
    heldBands([at("a", 16, 60, 160, 300), at("b", 200, 60, 200, 300)], [tall]),
    [tall],
  );
});

/** Every visible node lies inside its parent's box. */
const inside = (nodes) => {
  for (const n of nodes) {
    if (!n.parentId || n.hidden) continue;
    const c = box(nodes, n.id),
      p = box(nodes, n.parentId);
    assert.ok(
      c.x >= p.x - 0.5 &&
        c.y >= p.y - 0.5 &&
        c.x + c.width <= p.x + p.width + 0.5 &&
        c.y + c.height <= p.y + p.height + 0.5,
      `${n.id} inside ${n.parentId}: ${JSON.stringify({ c, p })}`,
    );
  }
};
/** One extent along the flow and one leading border for `ids`, and a floor for each. */
const banded = (result, ids, direction) => {
  const [along, length] = direction === "LR" ? ["x", "width"] : ["y", "height"];
  const boxes = ids.map((id) => box(result.nodes, id));
  const geometry = JSON.stringify(
    Object.fromEntries(ids.map((id, i) => [id, boxes[i]])),
  );
  for (const b of boxes.slice(1)) {
    assert.ok(Math.abs(b[length] - boxes[0][length]) <= 1, geometry);
    assert.ok(Math.abs(b[along] - boxes[0][along]) <= 1, geometry);
  }
  assert.deepEqual([...result.zoneFloors.keys()].sort(), [...ids].sort());
  inside(result.nodes);
};

for (const [root, own] of [
  ["LR", "TB"],
  ["TB", "LR"],
])
  test(`bands under a zone whose own direction is ${own} (diagram ${root}) follow that zone's flow`, async () => {
    const f = peers();
    f.nodes.find((n) => n.id === "estate").data.direction = own;
    const result = await layoutDiagram(f.nodes, f.edges, {
      direction: root,
      noteAnchors: {},
      collapse: [],
    });
    banded(result, ["dev", "prod"], own);
    const axis = own === "LR" ? "width" : "height";
    for (const floor of result.zoneFloors.values())
      assert.deepEqual(Object.keys(floor), [axis]);
  });

for (const direction of ["LR", "TB"])
  test(`three ${direction} peers share one band`, async () => {
    const f = peers();
    // DG-120: `test` holds a run of two nodes; a one-node peer beside multi-rank ones keeps
    // its own extent (scripts/tests/peers-equal.test.mjs).
    f.nodes.push(
      node("test", "estate", {}, true),
      node("t1", "test"),
      node("t2", "test"),
    );
    f.edges.push(edge("users", "t1"), edge("t1", "t2"));
    const result = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: [],
    });
    banded(result, ["dev", "prod", "test"], direction);
  });

for (const direction of ["LR", "TB"])
  test(`${direction} peers regrouped around a support tier are not banded`, async () => {
    // `shared` supports `dev` without a flow, so no flow joins the three, and they are
    // stacked; the support composition owns this parent.
    const f = peers();
    f.nodes.push(
      node(
        "shared",
        "estate",
        { layoutRole: "support", supports: ["dev"] },
        true,
      ),
      node("s1", "shared"),
    );
    const result = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: [],
    });
    const axis = direction === "LR" ? "width" : "height";
    assert.equal(result.zoneFloors.size, 0);
    // Not evened out: the two keep their own extents.
    assert.ok(
      box(result.nodes, "prod")[axis] - box(result.nodes, "dev")[axis] > 1,
    );
  });

for (const direction of ["LR", "TB"])
  for (const anchor of ["dev", "prod"])
    test(`${direction} bands keep one leading border when a note annotates ${anchor} itself`, async () => {
      // The annotated zone sits in a layout-only envelope; a longer leaf shares the layer
      // and only the annotated zone has an outgoing flow.
      const f = peers();
      const long =
        direction === "LR"
          ? { width: 700, height: 80 }
          : { width: 120, height: 700 };
      f.nodes.push(
        {
          ...node("note", "estate"),
          type: "arch/note",
          data: { text: "Check this" },
          width: 224,
          height: 72,
          measured: { width: 224, height: 72 },
        },
        { ...node("long", "estate"), ...long, measured: long },
        node("sink"),
      );
      f.edges.push(
        edge("users", "long"),
        edge(anchor === "dev" ? "d2" : "p3", "sink"),
      );
      const result = await layoutDiagram(f.nodes, f.edges, {
        direction,
        noteAnchors: { note: anchor },
        collapse: [],
      });
      banded(result, ["dev", "prod"], direction);
    });

test("a manual layout has no floors", () => {
  const f = peers();
  const result = layoutManual(f.nodes, f.edges, {
    direction: "LR",
    noteAnchors: {},
    collapse: [],
  });
  assert.equal(result.zoneFloors, undefined);
});

test("the published viewer lays out the same bands and floors as the editor", async () => {
  const text = [
    'diagram: "1"',
    "title: Peer environments",
    "zones:",
    "  - id: estate",
    "    title: Environments",
    "    children:",
    "      - id: dev",
    "        title: Development",
    "        children: [{ id: d1, title: Load balancer }, { id: d2, title: App }]",
    "      - id: prod",
    "        title: Production",
    "        children:",
    "          - { id: p1, title: Load balancer }",
    "          - { id: p2, title: App }",
    "          - { id: p3, title: Database }",
    "nodes: [{ id: users, title: Users }]",
    "flows:",
    "  - users -> d1",
    "  - users -> p1",
    "  - d1 -> d2",
    "  - p1 -> p2",
    "  - p2 -> p3",
    "notes:",
    "  - { at: p3, text: Check the replica count. }",
    "",
  ].join("\n");
  const lay = async (source, direction) => {
    const checked = await api.checkDiagramResolved(source, async () => null);
    assert.ok(checked.spec, JSON.stringify(checked.issues));
    const graph = toReactFlow(checked.spec, ARCH_DEFINITIONS);
    const nodes = graph.nodes.map((n) => {
      const size =
        n.type === "arch/note"
          ? { width: 224, height: 72 }
          : { width: 140, height: 80 };
      return { ...n, ...size, measured: size };
    });
    return layoutWithFamily(
      familyFor(diagramKind(checked.spec)),
      { nodes, edges: graph.edges },
      {
        direction,
        noteAnchors: checked.view.noteAnchors,
        collapse: checked.view.collapsed,
      },
      () => undefined,
    );
  };
  for (const direction of ["LR", "TB"]) {
    const editor = await lay(text, direction);
    const viewer = await lay(sanitizePublishedText(text), direction);
    assert.deepEqual(
      [...viewer.zoneFloors].sort(),
      [...editor.zoneFloors].sort(),
      direction,
    );
    assert.equal(editor.zoneFloors.size, 2, direction);
    for (const n of editor.nodes)
      assert.deepEqual(
        box(viewer.nodes, n.id),
        box(editor.nodes, n.id),
        `${direction} ${n.id}`,
      );
  }
});
test("support inference uses role and real adjacency, never a datastore type or title", () => {
  const f = fixture();
  delete f.nodes.find((n) => n.id === "shared").data.supports;
  assert.deepEqual(
    planSemanticLayout(f.nodes, f.edges, "LR").supports.get("shared"),
    ["site-a", "site-b"],
  );
  f.nodes.find((n) => n.id === "shared").data.layoutRole = "auto";
  assert.equal(
    planSemanticLayout(f.nodes, f.edges, "LR").supports.has("shared"),
    false,
  );
});
test("support constraints reject cross-boundary, unknown, and cyclic targets", () => {
  for (const supports of ["[absent]", "[estate]", "[shared]"]) {
    const result = checkText(
      `diagram: "1"\nzones:\n  - id: estate\n    children:\n      - id: shared\n        supports: ${supports}\n        children: [{id: db}]\n`,
      new Set(),
    );
    assert.ok(
      result.issues.some((i) => i.code === "invalid-layout"),
      supports,
    );
  }
});

test("reverse spelling ranks by true data direction while retaining edge identity", async () => {
  const nodes = [node("a"), node("b")];
  const options = { direction: "LR", noteAnchors: {}, collapse: [] };
  const forward = await layoutDiagram(nodes, [edge("a", "b")], options);
  const back = edge("b", "a");
  back.data.direction = "back";
  const reverse = await layoutDiagram(nodes, [back], options);
  const p = new Map(reverse.nodes.map((n) => [n.id, n]));
  assert.ok(p.get("a").position.x < p.get("b").position.x);
  assert.equal(reverse.edges[0].id, back.id);
  assert.equal(reverse.edges[0].data.direction, "back");
  assert.equal(forward.engine, reverse.engine);
});

test("explicit arrangements and manual positions override automatic composition", async () => {
  const { layoutManual } = await load("layout/layout-from-spec.ts");
  const f = fixture();
  f.nodes[0].data.arrangement = "parallel";
  assert.equal(planSemanticLayout(f.nodes, f.edges, "LR").virtual.size, 0);
  const nodes = [
    { ...node("one"), position: { x: 50, y: 70 } },
    {
      ...node("two", undefined, { layoutRole: "support", supports: ["one"] }),
      position: { x: 600, y: 90 },
    },
  ];
  const result = layoutManual(nodes, [edge("one", "two")], {
    direction: "TB",
    noteAnchors: {},
    collapse: [],
  });
  assert.deepEqual(
    result.nodes.map((n) => n.position),
    nodes.map((n) => n.position),
  );
});

test("200-node layout keeps deterministic geometry without a model or catalog lookup", async (t) => {
  const nodes = Array.from({ length: 200 }, (_, i) => node(`n${i}`));
  const edges = nodes.slice(1).map((n, i) => edge(nodes[i].id, n.id));
  const result = await layoutDiagram(nodes, edges, {
    direction: "LR",
    noteAnchors: {},
    collapse: [],
  });
  assert.equal(result.engine, "elk");
  assert.equal(result.nodes.length, 200);
  t.diagnostic(`200-node chain, measured-node layout: ${result.ms} ms`);
});

test("shared protocol captions sit on a real segment and stay inside the deployment", async () => {
  const { runElk } = await load("layout/run-elk.ts");
  const { dissolveSemanticGroups } = await load("layout/semantic-layout.ts");
  const { repairSemanticRoutes } = await load("layout/semantic-routing.ts");
  const { roundedOrthogonalPath } = await load("edges/route-path.ts");
  const f = fixture(),
    plan = planSemanticLayout(f.nodes, f.edges, "LR");
  const routing = {
    labels: new Map([[f.edges[0].id, { width: 158, height: 68 }]]),
    handles: new Map(
      f.edges.map((e) => [e.id, { source: "bottom", target: "top" }]),
    ),
    zoneMinWidth: new Map(),
  };
  const result = await runElk(plan.nodes, f.edges, {
    direction: "LR",
    zoneDirection: new Map(
      plan.nodes
        .filter((n) => n.data.direction)
        .map((n) => [n.id, n.data.direction]),
    ),
    composition: plan.composition,
    virtualGroups: plan.virtual,
    groups: plan.nodes
      .filter((n) => n.type === "arch/zone")
      .map((n) => ({
        id: n.id,
        children: plan.nodes
          .filter((c) => c.parentId === n.id)
          .map((c) => c.id),
      })),
    routing,
  });
  const nodes = dissolveSemanticGroups(result.nodes, f.nodes, plan.virtual);
  const routes = repairSemanticRoutes(nodes, f.edges, result.routes, routing);
  const route = routes.get(f.edges[0].id);
  assert.ok(route?.label, "caption has a reserved route box");
  const label = route.label,
    estate = nodes.find((n) => n.id === "estate");
  assert.ok(
    label.x >= estate.position.x &&
      label.x + label.width <= estate.position.x + estate.width,
  );
  assert.ok(
    label.y >= estate.position.y &&
      label.y + label.height <= estate.position.y + estate.height,
  );
  // Test the simplified path actually painted, not a retraced segment removed by rounding.
  const values = roundedOrthogonalPath(route.points, 0)
    .match(/-?\d+(?:\.\d+)?/g)
    .map(Number);
  const points = [];
  for (let i = 0; i < values.length; i += 2)
    points.push({ x: values[i], y: values[i + 1] });
  const center = {
    x: label.x + label.width / 2,
    y: label.y + label.height / 2,
  };
  assert.ok(
    points.slice(1).some((b, i) => {
      const a = points[i];
      return (
        (Math.abs(a.x - b.x) < 0.02 &&
          Math.abs(center.x - a.x) < 0.02 &&
          center.y >= Math.min(a.y, b.y) - 0.02 &&
          center.y <= Math.max(a.y, b.y) + 0.02) ||
        (Math.abs(a.y - b.y) < 0.02 &&
          Math.abs(center.y - a.y) < 0.02 &&
          center.x >= Math.min(a.x, b.x) - 0.02 &&
          center.x <= Math.max(a.x, b.x) + 0.02)
      );
    }),
    "protocol chip centre lies on the rendered route",
  );
});

test("compact viewer geometry keeps a shared caption clear of the support header", async () => {
  const { repairSemanticRoutes } = await load("layout/semantic-routing.ts");
  // Measured viewer geometry: the 94px inter-zone gap must fit a 68px caption
  // including the existing obstacle clearance, without adding that clearance twice.
  const boxes = [
    ["estate", undefined, 320, 34, 384, 494],
    ["source", undefined, 15, 190, 128, 86],
    ["site-a", "estate", 336, 94, 160, 162],
    ["site-b", "estate", 528, 94, 160, 162],
    ["shared", "estate", 414, 350, 197, 162],
    ["a", "site-a", 352, 154, 128, 86],
    ["b", "site-b", 544, 154, 128, 86],
    ["db", "shared", 430, 410, 128, 86],
  ];
  const nodes = boxes.map(([id, parentId, x, y, width, height]) => {
    const parent = boxes.find(([key]) => key === parentId);
    return {
      ...node(
        id,
        parentId,
        {},
        ["estate", "site-a", "site-b", "shared"].includes(id),
      ),
      position: { x: x - (parent?.[2] ?? 0), y: y - (parent?.[3] ?? 0) },
      width,
      height,
    };
  });
  const edges = [
    edge("source", "a"),
    edge("source", "b"),
    edge("a", "db"),
    edge("b", "db"),
  ];
  const routes = repairSemanticRoutes(nodes, edges, new Map(), {
    labels: new Map(
      edges
        .slice(0, 3)
        .map((e, i) => [e.id, { width: i < 2 ? 109 : 158, height: 68 }]),
    ),
    handles: new Map(
      edges.map((e, i) => [
        e.id,
        i < 2
          ? { source: "right", target: "left" }
          : { source: "bottom", target: "top" },
      ]),
    ),
  });
  assert.equal(routes.size, 4, "every real connection retains its route");
  const caption = routes.get("a->db")?.label;
  assert.ok(
    caption,
    "shared caption never falls back to an unreserved midpoint",
  );
  assert.ok(caption.y >= 256 && caption.y + caption.height <= 346);
});

/**
 * People: three actors outside one estate, as a catalog supplies them — `users` and `devs` with
 * `layoutRole: source`, `admins` with `layoutRole: support` and no `supports:`.
 */
const people = () => {
  const actor = (id, layoutRole) => ({
    ...node(id, undefined, { layoutRole }),
    type: "arch/actor",
  });
  return {
    nodes: [
      actor("users", "source"),
      actor("devs", "source"),
      actor("admins", "support"),
      node("estate", undefined, {}, true),
      node("lb", "estate"),
      node("app", "estate"),
      node("db", "estate"),
    ],
    edges: [
      edge("users", "lb"),
      edge("devs", "app"),
      edge("admins", "lb"),
      edge("lb", "app"),
      edge("app", "db"),
    ],
  };
};

test("a person's catalog support role does not make it a support tier", () => {
  const f = people();
  const plan = planSemanticLayout(f.nodes, f.edges, "LR");
  assert.equal(plan.supports.has("admins"), false);
  assert.equal(plan.virtual.size, 0);
  assert.equal(plan.nodes.find((n) => n.id === "admins").parentId, undefined);
  // Nor is a person ever inferred as what a support serves (a catalog's `consumer` person).
  f.nodes.push(
    {
      ...node("viewers", undefined, { layoutRole: "consumer" }),
      type: "arch/actor",
    },
    node("audit", undefined, { layoutRole: "support" }),
  );
  f.edges.push(edge("viewers", "audit"), edge("admins", "audit"));
  const inferred = planSemanticLayout(f.nodes, f.edges, "LR");
  assert.equal(inferred.supports.has("audit"), false);
  assert.equal(inferred.virtual.size, 0);
  for (const id of ["users", "devs", "admins", "viewers"])
    assert.equal(
      inferred.nodes.find((n) => n.id === id).parentId,
      undefined,
      id,
    );
});

for (const direction of ["LR", "TB"])
  test(`${direction} people line up together facing the estate, whatever their catalog role`, async () => {
    const f = people();
    const result = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: [],
    });
    const [along, length] =
      direction === "LR" ? ["x", "width"] : ["y", "height"];
    const estate = box(result.nodes, "estate");
    const folks = ["users", "devs", "admins"].map((id) =>
      box(result.nodes, id),
    );
    const geometry = JSON.stringify({ estate, folks });
    for (const p of folks) {
      // In the same rank as the other people, before the estate along the flow.
      assert.ok(
        overlaps(
          p[along],
          p[along] + p[length],
          folks[0][along],
          folks[0][along] + folks[0][length],
        ),
        geometry,
      );
      assert.ok(p[along] + p[length] <= estate[along], geometry);
    }
  });

for (const direction of ["LR", "TB"])
  test(`${direction} an explicit supports list still places a person as support`, async () => {
    const f = people();
    f.nodes.find((n) => n.id === "admins").data.supports = ["estate"];
    const plan = planSemanticLayout(f.nodes, f.edges, direction);
    assert.deepEqual(plan.supports.get("admins"), ["estate"]);
    assert.ok(
      plan.virtual.has(plan.nodes.find((n) => n.id === "admins").parentId),
    );
    const result = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: [],
    });
    const [cross, size] = direction === "LR" ? ["y", "height"] : ["x", "width"];
    const estate = box(result.nodes, "estate"),
      admins = box(result.nodes, "admins");
    // Support sits below its consumer in LR and beside it in TB.
    assert.ok(
      admins[cross] >= estate[cross] + estate[size],
      JSON.stringify({ estate, admins }),
    );
  });

test("a catalog-ref person with a support role and a plain actor are both people", async () => {
  const catalog = [
    {
      name: "custom/people/admin",
      vendor: "custom",
      label: "Administrators",
      icon: "lucide/user",
      kind: "actor",
      layoutRole: "support",
    },
  ];
  const text = [
    'diagram: "1"',
    "title: People",
    "zones:",
    "  - id: estate",
    "    title: Estate",
    "    children: [{ id: lb, title: Load balancer }, { id: app, title: App }]",
    "nodes:",
    "  - { id: users, type: actor, title: Users, layoutRole: support }",
    "  - { id: admins, ref: catalog/custom/people/admin }",
    "flows:",
    "  - users -> lb",
    "  - admins -> lb",
    "  - lb -> app",
    "",
  ].join("\n");
  const checked = await api.checkDiagramResolved(
    text,
    async () => null,
    catalog,
  );
  assert.ok(checked.spec, JSON.stringify(checked.issues));
  const graph = toReactFlow(checked.spec, ARCH_DEFINITIONS);
  for (const id of ["users", "admins"]) {
    const n = graph.nodes.find((x) => x.id === id);
    assert.equal(n.type, "arch/actor", id);
    assert.equal(n.data.layoutRole, "support", id);
  }
  const plan = planSemanticLayout(graph.nodes, graph.edges, "LR");
  assert.equal(plan.supports.size, 0);
  assert.equal(plan.virtual.size, 0);
});
