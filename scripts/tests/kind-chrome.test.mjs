// DG-91 D3 — the kind-chrome table: labels, lenses, sheets, the notice, the sheet fit, and that
// `architecture` keeps its legend and its export size unchanged.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { NO_STAND_IN, STAND_IN } from "./fixtures/stand-in-kind.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const chrome = await load("chrome/kind-chrome.ts");
const { DIAGRAM_KINDS, IMPLEMENTED_KINDS, NOT_FOR_KIND } = await load(
  "spec/dialect/types.ts",
);
const { buildLegend, buildLegendForKind } = await load(
  "chrome/build-legend.ts",
);

test("every kind has a label, a badge label, a lens list and a sheet", () => {
  for (const kind of DIAGRAM_KINDS) {
    assert.ok(chrome.KIND_LABELS[kind], kind);
    assert.ok(chrome.KIND_BADGE_LABELS[kind], kind);
    assert.ok(Array.isArray(chrome.KIND_LENSES[kind]), kind);
    assert.ok(kind in chrome.KIND_SHEETS, kind);
  }
  assert.equal(Object.keys(chrome.KIND_LABELS).length, DIAGRAM_KINDS.length);
});

test("erd is shown as Data model", () => {
  assert.equal(chrome.kindLabel("erd"), "Data model");
  assert.equal(chrome.KIND_BADGE_LABELS.sequence, "Sequence diagram");
});

test("architecture lists technical and visual, sequence full and compact, marketecture slide and canvas, the rest none", () => {
  assert.deepEqual(
    [...chrome.kindLenses("architecture")],
    ["technical", "visual"],
  );
  assert.equal(chrome.kindHasLensSwitch("architecture"), true);
  assert.equal(chrome.kindHasDiagramControls("architecture"), true);
  assert.equal(chrome.kindHasSequenceLens("architecture"), false);
  // DG-92 S4a2: a sequence has its own pair, and none of architecture's controls.
  assert.deepEqual([...chrome.kindLenses("sequence")], ["full", "compact"]);
  assert.equal(chrome.kindHasLensSwitch("sequence"), false);
  assert.equal(chrome.kindHasSequenceLens("sequence"), true);
  assert.equal(chrome.kindHasDiagramControls("sequence"), false);
  // DG-93 D2b1: a marketecture has Slide and Canvas, and none of architecture's controls.
  assert.deepEqual([...chrome.kindLenses("marketecture")], ["slide", "canvas"]);
  assert.equal(chrome.kindHasLensSwitch("marketecture"), false);
  assert.equal(chrome.kindHasSequenceLens("marketecture"), false);
  assert.equal(chrome.kindHasMarketectureLens("marketecture"), true);
  assert.equal(chrome.kindHasMarketectureLens("sequence"), false);
  assert.equal(chrome.kindHasDiagramControls("marketecture"), false);
  // DG-95 E5: an ERD has All columns, Keys and Names, and none of architecture's controls.
  assert.deepEqual([...chrome.kindLenses("erd")], ["columns", "keys", "names"]);
  assert.equal(chrome.kindHasErdDetail("erd"), true);
  assert.equal(chrome.kindHasLensSwitch("erd"), false);
  assert.equal(chrome.kindHasSequenceLens("erd"), false);
  assert.equal(chrome.kindHasMarketectureLens("erd"), false);
  assert.equal(chrome.kindHasDiagramControls("erd"), false);
  for (const kind of DIAGRAM_KINDS.filter(
    (k) =>
      k !== "architecture" &&
      k !== "sequence" &&
      k !== "marketecture" &&
      k !== "erd",
  )) {
    assert.deepEqual([...chrome.kindLenses(kind)], [], kind);
    assert.equal(chrome.kindHasLensSwitch(kind), false, kind);
    assert.equal(chrome.kindHasSequenceLens(kind), false, kind);
    assert.equal(chrome.kindHasMarketectureLens(kind), false, kind);
    assert.equal(chrome.kindHasErdDetail(kind), false, kind);
  }
});

test("a control is hidden for a key the kind rejects", () => {
  assert.equal(chrome.kindAllowsKey("architecture", "direction"), true);
  assert.equal(chrome.kindAllowsKey("sequence", "direction"), false);
  assert.equal(chrome.kindAllowsKey("marketecture", "direction"), false);
  for (const kind of DIAGRAM_KINDS)
    for (const key of NOT_FOR_KIND[kind])
      assert.equal(chrome.kindAllowsKey(kind, key), false);
});

test("the notice shows for a kind that is not implemented, never for architecture", (t) => {
  assert.equal(chrome.kindNotice("architecture"), null);
  for (const kind of DIAGRAM_KINDS) {
    const implemented = IMPLEMENTED_KINDS.includes(kind);
    assert.equal(chrome.kindIsImplemented(kind), implemented);
    assert.equal(chrome.kindNotice(kind) === null, implemented, kind);
  }
  // DG-96: an undrawn kind, derived (fixtures/stand-in-kind.mjs), says so in words.
  if (STAND_IN) assert.match(chrome.kindNotice(STAND_IN), /not drawn yet/);
  else t.diagnostic(NO_STAND_IN);
});

test("architecture's sheet has no ratio and leaves the picture size alone", () => {
  assert.equal(chrome.KIND_SHEETS.architecture.aspect, null);
  // DG-93 D2b1: a marketecture exports at slide ratio; sequence is unchanged.
  assert.equal(chrome.KIND_SHEETS.marketecture.aspect, 16 / 9);
  assert.equal(chrome.KIND_SHEETS.sequence.aspect, null);
  assert.deepEqual(chrome.fitToSheet(1234, 567, null), {
    width: 1234,
    height: 567,
    dx: 0,
    dy: 0,
  });
});

test("a sheet ratio grows the short side and centres, never crops", () => {
  const wide = chrome.fitToSheet(400, 400, 2);
  assert.deepEqual(wide, { width: 800, height: 400, dx: 200, dy: 0 });
  const tall = chrome.fitToSheet(800, 100, 2);
  assert.deepEqual(tall, { width: 800, height: 400, dx: 0, dy: 150 });
  for (const [w, h, a] of [
    [333, 777, 1.5],
    [1000, 10, 0.5],
  ]) {
    const fit = chrome.fitToSheet(w, h, a);
    assert.ok(fit.width >= w && fit.height >= h);
  }
});

const zone = {
  id: "z",
  type: "arch/zone",
  position: { x: 0, y: 0 },
  data: { owner: "customer" },
};
const edge = {
  id: "e",
  source: "a",
  target: "b",
  type: "flow",
  data: { kind: "data" },
};

test("the legend entry point preserves architecture and ignores nodes from other kinds", () => {
  const expected = buildLegend([zone], [edge], "auto");
  assert.deepEqual(
    buildLegendForKind("architecture", [zone], [edge], "auto"),
    expected,
  );
  assert.deepEqual(
    buildLegendForKind("architecture", [zone], [edge], "none"),
    null,
  );
  // DG-94 P4a: a process lists the lanes it draws (process-activation.test.mjs); an architecture
  // zone is not a lane, so here it lists none, and `legend: none` is no legend.
  assert.deepEqual(buildLegendForKind("process", [zone], [edge], "auto"), {
    owners: [],
    providers: [],
    edgeKinds: [],
    secure: [],
    hasSteps: false,
    lanes: [],
  });
  assert.equal(buildLegendForKind("process", [zone], [edge], "none"), null);
  // DG-92 S4a2: a sequence lists message kinds (sequence-lenses.test.mjs); the rest none.
  for (const kind of DIAGRAM_KINDS.filter(
    (k) => k !== "architecture" && k !== "sequence" && k !== "process",
  ))
    assert.deepEqual(
      buildLegendForKind(kind, [zone], [edge], "auto"),
      {
        owners: [],
        providers: [],
        edgeKinds: [],
        secure: [],
        hasSteps: false,
      },
      kind,
    );
});

// DG-92 S4a2 refine: the Auto | Manual control shows only for an implemented kind with a family of
// its own that can be arranged by hand: architecture, sequence, marketecture and (DG-94) process.
test("the manual layout control is offered for architecture, sequence, marketecture, process and tree only (erd has its own family, manual none)", async () => {
  const families = await load("layout/families/index.ts");
  const offered = DIAGRAM_KINDS.filter((k) =>
    families.kindOffersManualLayout(k),
  );
  assert.deepEqual(offered.sort(), [
    "architecture",
    "marketecture",
    "process",
    "sequence",
    "tree", // DG-96 T3: `manual: reorder` (Manual writes only `layout: manual` until T4)
  ]);
  for (const kind of DIAGRAM_KINDS) {
    assert.equal(
      families.hasOwnFamily(kind),
      kind === "architecture" ||
        kind === "sequence" ||
        kind === "marketecture" ||
        kind === "process" ||
        kind === "erd" || // DG-95 E5: its own family, `manual: none`, so no Auto | Manual
        kind === "tree" || // DG-96 T3
        kind === "illustration", // DG-174: its own family, `manual: none` (placed by `at`)
      kind,
    );
  }
  // DG-93 D2b1: marketecture draws with lane-grid (manual: "reorder").
  assert.equal(families.familyFor("marketecture").id, "lane-grid");
  assert.equal(families.familyFor("marketecture").manual, "reorder");
  // DG-94 P4a: process draws with swimlane-layered (manual: "free", within a lane once P4c lands).
  assert.equal(families.familyFor("process").id, "swimlane-layered");
  assert.equal(families.familyFor("process").manual, "free");
  // DG-95 E5: erd draws with its own family, which cannot be arranged by hand: no control.
  assert.equal(families.familyFor("erd").id, "erd");
  assert.equal(families.familyFor("erd").manual, "none");
  assert.equal(families.kindOffersManualLayout("erd"), false);
  // DG-96 T3: tree draws with its own family (manual: "reorder"; sibling drag is T4), so every
  // kind now has a family of its own and none falls back to `layered`.
  assert.equal(families.familyFor("tree").id, "tree");
  assert.equal(families.familyFor("tree").manual, "reorder");
  assert.equal(families.kindOffersManualLayout("tree"), true);
  // DG-174: an illustration is placed where its file says (`at`), so no Auto | Manual control.
  assert.equal(families.familyFor("illustration").id, "illustration");
  assert.equal(families.familyFor("illustration").manual, "none");
  assert.equal(families.kindOffersManualLayout("illustration"), false);
});

test("one toolbar for every kind: the same controls in the same order, each enabled or disabled with a reason", () => {
  assert.deepEqual(
    [...chrome.TOOLBAR_CONTROLS],
    ["lens", "direction", "nodeStyle", "layout"],
  );
  const direction = {
    architecture: true,
    process: true,
    erd: true,
    tree: true,
    sequence: false,
    marketecture: false,
    illustration: false, // DG-174: every element carries `at`
  };
  for (const kind of DIAGRAM_KINDS) {
    const c = chrome.toolbarControls(kind, { manualLayout: true });
    assert.deepEqual(Object.keys(c), [...chrome.TOOLBAR_CONTROLS], kind);
    assert.equal(c.direction.enabled, direction[kind], `${kind} direction`);
    assert.equal(c.nodeStyle.enabled, kind === "architecture", `${kind} style`);
    for (const [id, state] of Object.entries(c))
      assert.equal(
        state.enabled,
        state.reason === undefined,
        `${kind} ${id}: a disabled control says why, an enabled one does not`,
      );
  }
  assert.match(
    chrome.toolbarControls("sequence").direction.reason,
    /always run top to bottom/,
  );
  assert.equal(chrome.toolbarControls("process").lens.enabled, false);
  assert.equal(chrome.toolbarControls("tree").lens.enabled, false);
  assert.equal(chrome.toolbarControls("architecture").lens.enabled, true);
  assert.equal(chrome.toolbarControls("erd").lens.enabled, true);
  assert.equal(chrome.toolbarControls("erd").layout.enabled, false);
  assert.match(
    chrome.toolbarControls("illustration").layout.reason,
    /place each element where the file says/,
  );
  assert.equal(
    chrome.toolbarControls("tree", { radialTree: true }).direction.enabled,
    false,
  );
  assert.equal(
    chrome.toolbarControls("tree", { radialTree: false }).direction.enabled,
    true,
  );
});

const legendNode = (id, type, data = {}, hidden = false) => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data,
  hidden,
});
const legendEdge = (id, type, data = {}, hidden = false) => ({
  id,
  type,
  source: "a",
  target: "b",
  data,
  hidden,
});
const symbols = (kind, nodes, edges = [], mode = "auto") =>
  buildLegendForKind(kind, nodes, edges, mode)?.symbols ?? [];

test("tree legend describes visible hierarchy, branch controls and cross-links", () => {
  const nodes = [
    legendNode("a", "tree/node", { childCount: 2 }),
    legendNode("b", "tree/node"),
  ];
  const edges = [legendEdge("h", "tree/link"), legendEdge("c", "tree/cross")];
  assert.deepEqual(
    symbols("tree", nodes, edges).map((s) => s.id),
    ["tree-node", "tree-branch", "hierarchy", "cross"],
  );
  assert.deepEqual(
    symbols("tree", nodes, [
      { ...edges[0], hidden: true },
      { ...edges[1], hidden: true },
    ]).map((s) => s.id),
    ["tree-node", "tree-branch"],
  );
  assert.deepEqual(
    symbols("tree", nodes, edges, ["edges"]).map((s) => s.id),
    ["hierarchy", "cross"],
  );
  assert.deepEqual(symbols("tree", nodes, edges, ["owners"]), []);
});

test("ERD legend follows visible keys and actually used cardinalities", () => {
  const data = {
    entityType: "table",
    columns: [
      { name: "id", pk: true },
      { name: "parent", fk: true },
    ],
  };
  const nodes = [legendNode("a", "erd/entity", data)];
  const edges = [
    legendEdge("r", "erd/relation", {
      fromCardinality: "zero-many",
      toCardinality: "one",
      identifying: true,
    }),
  ];
  assert.deepEqual(
    symbols("erd", nodes, edges).map((s) => s.id),
    ["table", "pk", "fk", "zero-many", "one", "identifying"],
  );
  const names = [
    legendNode("a", "erd/entity", { ...data, geometry: { rows: [] } }),
  ];
  assert.deepEqual(
    symbols("erd", names, edges).map((s) => s.id),
    ["table", "zero-many", "one", "identifying"],
  );
  const oneColumn = [
    legendNode("a", "erd/entity", {
      ...data,
      geometry: { rows: [{ column: "id" }] },
    }),
  ];
  assert.deepEqual(
    symbols("erd", oneColumn).map((s) => s.id),
    ["table", "pk"],
  );
});

test("marketecture legend excludes invisible root and hidden elements", () => {
  const nodes = [
    legendNode("@marketecture", "mk/region"),
    legendNode("group", "mk/region"),
    legendNode("tile", "mk/tile"),
    legendNode("hidden", "mk/tile", {}, true),
  ];
  assert.deepEqual(
    symbols("marketecture", nodes, [legendEdge("r", "mk/arrow")]).map(
      (s) => s.id,
    ),
    ["region", "tile", "arrow"],
  );
  assert.deepEqual(symbols("marketecture", [nodes[0], nodes[3]]), []);
});

test("lane-free process and edge-free diagrams retain a useful automatic key", () => {
  assert.deepEqual(
    symbols("process", [
      legendNode("a", "proc/step", { stepType: "decision" }),
    ]).map((s) => s.label),
    ["Decision"],
  );
  assert.equal(
    symbols("architecture", [legendNode("a", "arch/service")]).length,
    1,
  );
  assert.equal(
    symbols("sequence", [legendNode("a", "seq/participant")]).length,
    1,
  );
});

test("all diagram legends respect explicit suppression and section filters", () => {
  for (const [kind, type] of [
    ["tree", "tree/node"],
    ["marketecture", "mk/tile"],
    ["erd", "erd/entity"],
    ["process", "proc/step"],
    ["sequence", "seq/participant"],
    ["architecture", "arch/service"],
  ]) {
    const nodes = [
      legendNode("a", type, {
        stepType: "task",
        entityType: "table",
        columns: [],
      }),
    ];
    assert.equal(buildLegendForKind(kind, nodes, [], "none"), null);
    assert.deepEqual(symbols(kind, nodes, [], []), []);
    assert.deepEqual(symbols(kind, nodes, [], ["providers"]), []);
  }
});
