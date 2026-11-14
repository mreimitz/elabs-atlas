// DG-117 — the layout plan: authored hints → engine constraints plus a per-zone trace of the
// rules that fired (architecture: `planArchitectureLayout`, marketecture: `planLaneGrid`), and
// the `measureLabel` layout option. The plan records; geometry is guarded by
// `node scripts/layout-baseline.mjs` and the existing layout tests.
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { planArchitectureLayout, LAYOUT_PLAN_ROOT, LAYOUT_RULES } = await load(
  "layout/layout-plan.ts",
);
const { planLaneGrid, laneGridFamily, LANE_GRID_REGION_DEFAULTS } = await load(
  "layout/families/lane-grid.ts",
);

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
const note = (id, parentId) => ({
  ...node(id, parentId),
  type: "arch/note",
  data: { title: id },
  width: 224,
  height: 120,
  measured: { width: 224, height: 120 },
});
const edge = (source, target, data = {}) => ({
  id: `${source}->${target}`,
  source,
  target,
  type: "arch/flow",
  sourceHandle: "out:out",
  targetHandle: "in:in",
  data: { kind: "data", ...data },
});
const rules = (trace, id) => (trace[id] ?? []).map((entry) => entry.rule);
const plan = (nodes, edges, options = {}) =>
  planArchitectureLayout(nodes, edges, {
    direction: "LR",
    noteAnchors: {},
    collapsedHeaderWidth: () => 0,
    ...options,
  });

test("every entry is a stable rule id with a one-sentence detail", () => {
  const ids = new Set(Object.values(LAYOUT_RULES));
  const { trace } = plan(
    [
      node("outer", undefined, { arrangement: "parallel" }, true),
      node("a", "outer", {}, true),
      node("b", "outer", {}, true),
      node("a1", "a"),
      node("b1", "b"),
    ],
    [edge("a1", "b1", { layoutRole: "primary" })],
  );
  assert.deepEqual(Object.keys(trace), [LAYOUT_PLAN_ROOT, "outer", "a", "b"]);
  for (const entries of Object.values(trace))
    for (const { rule, detail } of entries) {
      assert.ok(ids.has(rule), rule);
      assert.match(detail, /^\S.*\.$/);
      assert.ok(!detail.includes("\n"));
    }
});

test("a parallel arrangement and a primary flow are traced on their zone", () => {
  const { trace, constraints } = plan(
    [
      node("outer", undefined, { arrangement: "parallel" }, true),
      node("a", "outer", {}, true),
      node("b", "outer", {}, true),
      node("a1", "a"),
      node("b1", "b"),
    ],
    [edge("a1", "b1", { layoutRole: "primary" })],
  );
  assert.deepEqual(rules(trace, "outer"), [
    "direction.inherited",
    "arrangement.parallel",
    "layoutRole.primary",
  ]);
  assert.match(trace.outer[1].detail, /2 children .*across the LR flow/);
  assert.equal(constraints.composition.get("outer").arrangement, "parallel");
  assert.deepEqual(rules(trace, LAYOUT_PLAN_ROOT), ["direction.root"]);
});

test("authored versus inherited direction, relative to the parent", () => {
  const { trace, constraints } = plan(
    [
      node("cloud", undefined, { direction: "TB" }, true),
      node("inner", "cloud", {}, true),
      node("same", "cloud", { direction: "TB" }, true),
      node("x", "inner"),
      node("y", "same"),
      node("loose", undefined, {}, true),
      node("z", "loose"),
    ],
    [],
  );
  assert.equal(trace.cloud[0].rule, "direction.authored");
  assert.match(trace.cloud[0].detail, /TB as written, across its parent's LR/);
  assert.equal(trace.same[0].rule, "direction.authored");
  assert.match(trace.same[0].detail, /the same as its parent/);
  assert.equal(trace.inner[0].rule, "direction.inherited");
  assert.match(trace.inner[0].detail, /TB, inherited from zone `cloud`/);
  assert.equal(trace.loose[0].rule, "direction.inherited");
  assert.match(trace.loose[0].detail, /LR, inherited from the diagram/);
  assert.equal(constraints.zoneDirection.get("cloud"), "TB");
  assert.equal(constraints.zoneDirection.has("inner"), false);
});

test("an inferred sequence, a support tier and an ignored align are traced", () => {
  const { trace } = plan(
    [
      node("estate", undefined, {}, true),
      node("dc", "estate", { align: "start" }, true),
      node("cloud", "estate", {}, true),
      node("s1", "dc"),
      node("gw", "cloud"),
      node("site", undefined, {}, true),
      node("app", "site"),
      node("log", "site", { layoutRole: "support" }),
    ],
    [edge("s1", "gw"), edge("app", "log")],
  );
  assert.ok(rules(trace, "estate").includes("arrangement.inferred"));
  assert.ok(rules(trace, "dc").includes("align.ignored"));
  const tier = trace.site.find((e) => e.rule === "layoutRole.support");
  assert.ok(tier, JSON.stringify(trace.site));
  assert.match(tier.detail, /`log` supports `app`/);
});

test("a note envelope is traced on the anchor's zone", () => {
  const { trace, constraints } = plan(
    [
      node("z", undefined, { direction: "LR" }, true),
      node("a", "z"),
      node("b", "z"),
      note("note:a", "z"),
    ],
    [edge("a", "b")],
    { direction: "TB", noteAnchors: { "note:a": "a" } },
  );
  const entry = trace.z.find((e) => e.rule === "notes.envelope");
  assert.ok(entry, JSON.stringify(trace.z));
  assert.match(entry.detail, /`note:a` sits beside `a`.*LR flow/);
  assert.equal(constraints.annotations.active, true);
  assert.ok(!constraints.main.some((n) => n.id === "note:a"));
});

test("DG-118 C: a margin note is traced on its zone and reserves no envelope", () => {
  const { trace, constraints } = plan(
    [
      node("z", undefined, { notes: "margin" }, true),
      node("a", "z"),
      node("b", "z"),
      note("note:a", undefined),
    ],
    [edge("a", "b")],
    { direction: "LR", noteAnchors: { "note:a": "a" } },
  );
  const entry = trace.z.find((e) => e.rule === "notes.margin");
  assert.ok(entry, JSON.stringify(trace.z));
  assert.match(entry.detail, /`note:a` sits in the margin left of the zone/);
  assert.ok(!trace.z.some((e) => e.rule === "notes.envelope"));
  assert.ok(!constraints.main.some((n) => n.id === "note:a"));
  // The zone keeps its children; a layout-only group holds it and the margin spacer.
  const z = constraints.nodes.find((n) => n.id === "z");
  assert.ok(constraints.virtual.has(z.parentId));
  assert.deepEqual(constraints.composition.get(z.parentId), {
    arrangement: "sequence",
    align: "start",
  });
});

const peers = () => ({
  nodes: [
    node("users"),
    node("estate", undefined, {}, true),
    node("dev", "estate", {}, true),
    node("prod", "estate", {}, true),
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
});

for (const direction of ["LR", "TB"])
  test(`${direction}: a peer band reaches the layout result's plan`, async () => {
    const f = peers();
    const result = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: [],
    });
    const axis = direction === "LR" ? "width" : "height";
    const band = result.plan.estate.find((e) => e.rule === "peers.band");
    assert.ok(band, JSON.stringify(result.plan));
    const extent = result.zoneFloors.get("dev")[axis];
    assert.match(
      band.detail,
      new RegExp(`one ${axis} of ${Math.round(extent)} px`),
    );
    assert.deepEqual(rules(result.plan, "estate"), [
      "direction.inherited",
      "peers.band",
    ]);
    // The plan is a record of the same layout: the same input gives the same trace.
    const again = await layoutDiagram(f.nodes, f.edges, {
      direction,
      noteAnchors: {},
      collapse: [],
    });
    assert.deepEqual(again.plan, result.plan);
  });

test("measureLabel replaces the label measurement and its size reaches ELK", async () => {
  const nodes = [node("a"), node("b")];
  // DG-119 E: `beside` is the default and keeps its label out of ELK; this test is about the
  // size ELK holds, so the flow keeps the earlier `center` look.
  const edges = [edge("a", "b", { label: "orders", labelPlacement: "center" })];
  const calls = [];
  const run = (width) =>
    layoutDiagram(nodes, edges, {
      direction: "LR",
      noteAnchors: {},
      collapse: [],
      measureLabel: (data, groupSize) => {
        calls.push({ label: data.label, groupSize });
        return { width, height: 30 };
      },
    });
  const narrow = await run(20);
  const wide = await run(600);
  assert.ok(calls.length >= 2);
  assert.equal(calls[0].label, "orders");
  assert.deepEqual(narrow.labelSizes["a->b"], { width: 20, height: 30 });
  assert.deepEqual(wide.labelSizes["a->b"], { width: 600, height: 30 });
  const gap = (result) => {
    const p = new Map(result.nodes.map((n) => [n.id, n]));
    return p.get("b").position.x - (p.get("a").position.x + 120);
  };
  // ELK reserves the label between the two layers: a 600 px label opens the gap.
  assert.ok(gap(wide) - gap(narrow) >= 500, `${gap(narrow)} → ${gap(wide)}`);
  // Absent: `measureLabelCluster` sizes the label, as before.
  const plain = await layoutDiagram(nodes, edges, {
    direction: "LR",
    noteAnchors: {},
    collapse: [],
  });
  // Node has no DOM probe: today's measurement decides, exactly as before.
  const { measureLabelCluster } = await load("edges/edge-label-size.ts");
  const today = measureLabelCluster(edges[0].data, undefined);
  assert.deepEqual(
    plain.labelSizes["a->b"],
    today && { width: today.width, height: today.height },
  );
});

// ── Marketecture ────────────────────────────────────────────────────────────────────────

const region = (type, id, children = [], extra = {}) => ({
  item: "region",
  type,
  id,
  children,
  ...extra,
});
const tile = (id, label, extra = {}) => ({ item: "tile", id, label, ...extra });
const doc = () => ({
  root: region("stack", "slide", [
    region(
      "row",
      "pillars",
      [
        region("column", "p1", [tile("t1", "One")], { weight: 1, slot: 0 }),
        region("column", "p2", [tile("t2", "Two")], { minWidth: 240 }),
      ],
      { justify: "between", alignSlots: true },
    ),
    region("grid", "icons", [tile("t3", "Three")], { gap: 4 }),
  ]),
  // DG-121 C: the marketecture default is a 16:9 sheet; these tests trace the box model alone.
  sheetIntent: "free",
});

test("lane-grid: a trace per region of defaults versus written fields", () => {
  const input = doc();
  const { document, trace } = planLaneGrid(input);
  assert.equal(document, input, "the pre-pass returns the document unchanged");
  assert.deepEqual(Object.keys(trace), [
    "slide",
    "pillars",
    "p1",
    "p2",
    "icons",
  ]);
  const of = (id, rule) => trace[id].find((e) => e.rule === rule);
  assert.deepEqual(
    trace.pillars.map((e) => e.rule),
    [
      "direction.default",
      "gap.default",
      "padding.default",
      "align.default",
      "justify.authored",
      "alignSlots.authored",
      "weight.default",
    ],
  );
  const D = LANE_GRID_REGION_DEFAULTS;
  assert.match(
    of("pillars", "gap.default").detail,
    new RegExp(`gap ${D.row.gap},`),
  );
  assert.match(
    of("pillars", "justify.authored").detail,
    /justify between as written/,
  );
  assert.ok(of("p1", "weight.authored"));
  assert.match(of("p1", "slot.authored").detail, /shares that slot row/);
  assert.ok(of("p2", "weight.default"));
  assert.ok(of("p2", "minWidth.authored"));
  assert.ok(of("icons", "gap.authored"));
  assert.match(of("icons", "columns.default").detail, /columns 3,/);
  for (const entries of Object.values(trace))
    for (const { rule } of entries)
      assert.match(rule, /^[a-zA-Z]+\.(authored|default)$/);
});

test("lane-grid: the family result carries the plan, geometry unchanged", async () => {
  const flat = [];
  const walk = (item, parentId) => {
    const { children, ...rest } = item;
    flat.push({
      id: item.id,
      parentId,
      type: "lane",
      position: { x: 0, y: 0 },
      // The root carries the document's sheet intent (the scene contract).
      data: { laneGrid: parentId ? rest : { ...rest, sheetIntent: "free" } },
    });
    for (const child of children ?? []) walk(child, item.id);
  };
  walk(doc().root, undefined);
  const result = await laneGridFamily.layout(
    { nodes: flat, edges: [] },
    new Map(),
    { direction: "LR", noteAnchors: {}, collapse: [] },
  );
  assert.deepEqual(result.plan, planLaneGrid(doc()).trace);
  const { layoutLaneGrid } = await load("layout/families/lane-grid.ts");
  const direct = layoutLaneGrid(doc());
  const p1 = direct.regions.find((r) => r.id === "p1").rect;
  const placed = result.nodes.find((n) => n.id === "p1");
  assert.deepEqual([placed.width, placed.height], [p1.width, p1.height]);
});
