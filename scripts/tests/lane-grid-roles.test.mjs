// DG-121 A — region roles as a pre-pass over the LaneGridDocument (RS-09 section 4.1, 4.4):
// pillars share a row equally with aligned slot rows, layers spread their tiles, an aside keeps
// its content width, consecutive layers get equal gutters with chips on one x, every authored
// field wins, and a document without any role lays out exactly as before.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/lane-grid-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);

const region = (type, id, children = [], extra = {}) => ({
  item: "region",
  type,
  id,
  children,
  ...extra,
});
const tile = (id, label, extra = {}) => ({ item: "tile", id, label, ...extra });
/** The engine alone, without the plan pre-pass (today's geometry for a role-free document). */
const raw = (doc) => m.layoutLaneGrid(doc);
/**
 * The plan pre-pass with the sheet intent held at `free`, so these tests see the roles alone (the
 * marketecture default since 121-C is `16:9`; lane-grid-sheet.test.mjs covers the sheet).
 */
const planRoles = (doc, options = {}) =>
  m.planLaneGrid(doc, { defaultSheet: "free", ...options });
/** The marketecture path: plan pre-pass (roles), then the engine. */
const planned = (doc) => m.layoutLaneGrid(planRoles(doc).document);
const R = (layout, id) => layout.regions.find((r) => r.id === id);
const T = (layout, id) => layout.tiles.find((t) => t.id === id);
const A = (layout, id) => layout.arrows.find((a) => a.id === id);
const right = (r) => r.x + r.width;
const noIssues = (layout) =>
  assert.deepEqual(
    m.checkLaneGridGeometry(layout).map((i) => `${i.code}: ${i.message}`),
    [],
  );
const traceOf = (doc, id) => planRoles(doc).trace[id] ?? [];
const rules = (doc, id) => traceOf(doc, id).map((entry) => entry.rule);

/** A wide banner so the row below has free width to share. */
const banner = () =>
  tile(
    "banner",
    "A deliberately long banner caption that makes the slide wide enough for equal pillars, with room to spare on a sixteen by nine slide",
    { size: "chip" },
  );

const pillar = (id, labels, extra = {}) =>
  region(
    "column",
    id,
    labels.map((label, i) => tile(`${id}-${i}`, label, { size: "tile" })),
    { title: id, ...extra },
  );

const threePillars = (roleOf = () => "pillar", extra = {}) => ({
  root: region("stack", "slide", [
    banner(),
    region(
      "row",
      "ops",
      [
        pillar("orders", ["Cart", "Checkout", "Returns"], {
          role: roleOf(0),
          ...extra.orders,
        }),
        pillar(
          "fulfilment",
          ["Pick", "Pack and ship from three regional warehouses", "Track"],
          { role: roleOf(1), ...extra.fulfilment },
        ),
        pillar("billing", ["Invoice", "Pay", "Refund"], {
          role: roleOf(2),
          ...extra.billing,
        }),
      ],
      extra.ops ?? {},
    ),
  ]),
});

// ── Pillars ──────────────────────────────────────────────────────────────────────────

test("three pillars in a row share its width equally (± 1 px)", () => {
  const before = raw(threePillars(() => undefined));
  const after = planned(threePillars());
  const widths = (l) =>
    ["orders", "fulfilment", "billing"].map((id) => R(l, id).rect.width);
  const was = widths(before);
  const now = widths(after);
  console.log(
    `# three pillars: before ${was.join("/")}, after ${now.join("/")}`,
  );
  assert.ok(Math.max(...was) - Math.min(...was) > 1, "unequal without roles");
  assert.ok(Math.max(...now) - Math.min(...now) <= 1, `equal: ${now}`);
  // They fill the row: the last pillar ends at the row's right edge.
  assert.equal(right(R(after, "billing").rect), right(R(after, "ops").rect));
  noIssues(after);
});

test("sibling pillars with the same tile count get aligned slot rows", () => {
  const before = raw(threePillars(() => undefined));
  const after = planned(threePillars());
  const ys = (l, i) =>
    ["orders", "fulfilment", "billing"].map((id) => T(l, `${id}-${i}`).rect.y);
  // The two-line tile in fulfilment pushes its third tile down; without slots the others do not follow.
  assert.notEqual(new Set(ys(before, 2)).size, 1);
  for (const i of [0, 1, 2])
    assert.equal(new Set(ys(after, i)).size, 1, `row ${i}: ${ys(after, i)}`);
  const doc = planRoles(threePillars()).document;
  const ops = doc.root.children[1];
  assert.equal(ops.alignSlots, true);
  assert.deepEqual(
    ops.children[0].children.map((t) => t.slot),
    [0, 1, 2],
  );
  assert.ok(rules(threePillars(), "ops").includes("alignSlots.role"));
  assert.ok(rules(threePillars(), "orders").includes("slots.role"));
  assert.ok(rules(threePillars(), "orders").includes("weight.role"));
});

test("pillars with different tile counts get no inferred slots", () => {
  const doc = {
    root: region("row", "ops", [
      pillar("a", ["One", "Two"], { role: "pillar" }),
      pillar("b", ["One", "Two", "Three"], { role: "pillar" }),
    ]),
  };
  const planned = planRoles(doc).document.root;
  assert.equal(planned.alignSlots, undefined);
  assert.ok(
    planned.children.every((p) =>
      p.children.every((t) => t.slot === undefined),
    ),
  );
});

// ── Layers and platforms ─────────────────────────────────────────────────────────────

/** `role: null` for a document without any role. */
const layerDoc = (labels, extra = {}, role = "layer") => ({
  root: region("stack", "slide", [
    banner(),
    region(
      "band",
      "experiences",
      labels.map((label, i) => tile(`t${i}`, label, extra.tile?.(i) ?? {})),
      { title: "Experiences", ...(role ? { role } : {}), ...extra.band },
    ),
  ]),
});

test("a layer of three tiles spreads them into equal cells", () => {
  const labels = ["Web", "Mobile app", "Point of sale"];
  const before = raw(layerDoc(labels, {}, null));
  const after = planned(layerDoc(labels));
  const widths = (l) => [0, 1, 2].map((i) => T(l, `t${i}`).rect.width);
  assert.ok(
    right(T(before, "t2").rect) < right(R(before, "experiences").content),
  );
  const now = widths(after);
  assert.ok(Math.max(...now) - Math.min(...now) <= 1, `equal cells: ${now}`);
  assert.equal(
    right(T(after, "t2").outer),
    right(R(after, "experiences").content),
    "the cells fill the band",
  );
  assert.ok(rules(layerDoc(labels), "experiences").includes("cells.role"));
  noIssues(after);
});

test("a layer of two tiles spreads them to both ends (justify between)", () => {
  const after = planned(layerDoc(["Web", "Mobile"]));
  const content = R(after, "experiences").content;
  assert.equal(T(after, "t0").outer.x, content.x);
  assert.equal(right(T(after, "t1").outer), right(content));
  assert.equal(
    planRoles(layerDoc(["Web", "Mobile"])).document.root.children[1].justify,
    "between",
  );
});

test("platform and foundation spread their tiles like a layer", () => {
  for (const role of ["platform", "foundation"]) {
    const doc = layerDoc(["Data", "Identity", "Payments"], {}, role);
    const band = planRoles(doc).document.root.children[1];
    assert.deepEqual(
      band.children.map((t) => t.weight),
      [1, 1, 1],
      role,
    );
  }
});

test("a layer in a non-stretching parent is still full width", () => {
  const doc = {
    root: region(
      "stack",
      "slide",
      [
        banner(),
        region("band", "l", [tile("a", "A"), tile("b", "B")], {
          role: "layer",
        }),
      ],
      { align: "start" },
    ),
  };
  const l = planned(doc);
  assert.equal(R(l, "l").rect.width, R(l, "slide").content.width);
  assert.ok(rules(doc, "l").includes("alignSelf.role"));
});

// ── Authored fields win ──────────────────────────────────────────────────────────────

test("an authored weight, justify or slot wins over every role default", () => {
  // Weight: a pillar written as weight 2 stays 2; its siblings get 1.
  const weighted = planned(threePillars(undefined, { orders: { weight: 2 } }));
  const w = (id) => R(weighted, id).rect.width;
  assert.ok(
    Math.abs(w("orders") - 2 * w("billing")) <= 2,
    `${w("orders")} vs ${w("billing")}`,
  );
  assert.ok(
    rules(
      threePillars(undefined, { orders: { weight: 2 } }),
      "orders",
    ).includes("weight.authored"),
  );
  // Justify: a layer written as justify start keeps its tiles packed, no equal cells.
  const packed = layerDoc(["Web", "Mobile app", "Point of sale"], {
    band: { justify: "start" },
  });
  assert.deepEqual(planned(packed), raw(packed));
  const two = layerDoc(["Web", "Mobile"], { band: { justify: "center" } });
  assert.equal(planRoles(two).document.root.children[1].justify, "center");
  // Tile weight: a tile written with weight 3 keeps it; the others get 1.
  const tileWeight = layerDoc(["Web", "Mobile app", "Point of sale"], {
    tile: (i) => (i === 0 ? { weight: 3 } : {}),
  });
  assert.deepEqual(
    m
      .planLaneGrid(tileWeight)
      .document.root.children[1].children.map((t) => t.weight),
    [3, 1, 1],
  );
  // Slot: a pillar with a written slot keeps its slots; nothing is inferred around it.
  const slotted = threePillars(undefined, {
    orders: {
      children: [
        tile("o0", "Cart", { size: "chip", slot: 4 }),
        tile("o1", "Checkout", { size: "chip" }),
        tile("o2", "Returns", { size: "chip" }),
      ],
    },
  });
  const doc = planRoles(slotted).document;
  assert.deepEqual(
    doc.root.children[1].children[0].children.map((t) => t.slot),
    [4, undefined, undefined],
  );
  // Direction: a written direction stays.
  const rowPillar = {
    root: region("row", "ops", [
      pillar("p", ["A", "B"], { role: "pillar", direction: "row" }),
    ]),
  };
  assert.equal(planRoles(rowPillar).document.root.children[0].direction, "row");
});

test("an aside gets weight 0 and keeps its content width beside equal pillars", () => {
  const doc = threePillars((i) => (i === 2 ? "aside" : "pillar"));
  const plan = planRoles(doc);
  const aside = plan.document.root.children[1].children[2];
  assert.equal(aside.weight, 0);
  assert.ok(rules(doc, "billing").includes("weight.role"));
  const l = planned(doc);
  const intrinsic = R(raw(threePillars(() => undefined)), "billing").rect.width;
  assert.equal(R(l, "billing").rect.width, intrinsic);
  assert.ok(
    Math.abs(R(l, "orders").rect.width - R(l, "fulfilment").rect.width) <= 1,
  );
});

test("a hub role adds no defaults", () => {
  const doc = {
    root: region("hub", "h", [tile("a", "A"), tile("b", "B"), tile("c", "C")], {
      role: "hub",
    }),
  };
  assert.deepEqual(planned(doc), raw(doc));
  assert.deepEqual(
    rules(doc, "h").filter((r) => r.endsWith(".role")),
    [],
  );
  assert.ok(rules(doc, "h").includes("role.authored"));
});

// ── Gutters (section 4.4) ────────────────────────────────────────────────────────────

const layersDoc = (role, arrows) => ({
  root: region("stack", "slide", [
    region("band", "experiences", [tile("web", "Web"), tile("app", "App")], {
      title: "Experiences",
      role,
    }),
    region(
      "band",
      "operations",
      [tile("ord", "Orders"), tile("ful", "Fulfilment")],
      {
        title: "Operations",
        role,
      },
    ),
    region(
      "band",
      "foundation",
      [tile("data", "Data"), tile("id", "Identity")],
      {
        title: "Foundation",
        role: role && "foundation",
      },
    ),
  ]),
  arrows: arrows ?? [
    {
      id: "delivers",
      from: "operations",
      to: "experiences",
      label: "Delivers",
    },
    {
      id: "enables",
      from: "foundation",
      to: "operations",
      label: "Enables the platform",
    },
  ],
});

test("consecutive layers get one gutter height", () => {
  // One labelled pair and one plain pair: today the gaps differ.
  const arrows = [
    {
      id: "delivers",
      from: "operations",
      to: "experiences",
      label: "Delivers",
    },
  ];
  const gaps = (l) => R(l, "slide").gaps.map((g) => g.rect.height);
  const before = raw(layersDoc(undefined, arrows));
  const after = planned(layersDoc("layer", arrows));
  assert.notEqual(new Set(gaps(before)).size, 1, `before: ${gaps(before)}`);
  assert.equal(new Set(gaps(after)).size, 1, `after: ${gaps(after)}`);
  assert.equal(
    gaps(after)[0],
    gaps(before)[0],
    "the largest gap sets the height",
  );
  assert.ok(
    rules(layersDoc("layer", arrows), "slide").includes("equalGapsAmong.role"),
  );
  noIssues(after);
});

test("layer arrow chips sit at the same x", () => {
  const before = raw(layersDoc(undefined));
  const after = planned(layersDoc("layer"));
  const xs = (l) => ["delivers", "enables"].map((id) => A(l, id).label.x);
  assert.notEqual(xs(before)[0], xs(before)[1], `before: ${xs(before)}`);
  assert.equal(xs(after)[0], xs(after)[1], `after: ${xs(after)}`);
  const lines = (l) =>
    ["delivers", "enables"].map((id) => A(l, id).points[0].x);
  assert.equal(lines(after)[0], lines(after)[1]);
  noIssues(after);
});

test("a pinned gap between layers stays as written", () => {
  const doc = layersDoc("layer");
  const pinned = { ...doc, root: { ...doc.root, gaps: [80] } };
  const l = planned(pinned);
  assert.equal(R(l, "slide").gaps[0].rect.height, 80);
});

// ── No role: unchanged ───────────────────────────────────────────────────────────────

test("a document without any role lays out byte-identically to the engine alone", () => {
  const docs = [
    threePillars(() => undefined),
    layerDoc(["Web", "Mobile app", "Point of sale"], {}, null),
    layersDoc(undefined),
    {
      root: region("hub", "h", [
        tile("a", "A"),
        tile("b", "B"),
        tile("c", "C"),
      ]),
    },
    {
      root: region(
        "grid",
        "g",
        [tile("a", "A"), tile("b", "B"), tile("c", "C"), tile("d", "D")],
        {
          columns: 2,
        },
      ),
      sheet: { aspect: 16 / 9 },
    },
  ];
  for (const doc of docs) {
    const plan = planRoles(doc);
    assert.equal(plan.document, doc, "the same document object");
    assert.equal(
      JSON.stringify(m.layoutLaneGrid(plan.document)),
      JSON.stringify(raw(doc)),
    );
    for (const entries of Object.values(plan.trace))
      assert.ok(entries.every((e) => !e.rule.endsWith(".role")));
  }
});

test("applyLaneGridRoles is pure: the input document is not mutated", () => {
  const doc = threePillars();
  const copy = JSON.parse(JSON.stringify(doc));
  m.applyLaneGridRoles(doc);
  assert.deepEqual(doc, copy);
});

// ── Scene path: role carried on the compiled region data ─────────────────────────────

test("a role on a scene node's laneGrid data reaches the layout", async () => {
  const doc = threePillars();
  const nodes = [];
  const walk = (child, parent) => {
    const { children, ...item } = child;
    nodes.push({
      id: child.id,
      position: { x: 0, y: 0 },
      ...(parent ? { parentId: parent } : {}),
      data: { laneGrid: item },
    });
    for (const inner of children ?? []) walk(inner, child.id);
  };
  walk(doc.root);
  const result = m.planAndLayoutScene({ nodes, edges: [] }, undefined, {
    defaultSheet: "free",
  });
  const widths = ["orders", "fulfilment", "billing"].map(
    (id) => R(result.layout, id).rect.width,
  );
  assert.ok(Math.max(...widths) - Math.min(...widths) <= 1, `${widths}`);
  assert.ok(result.plan.orders.some((e) => e.rule === "weight.role"));
});
