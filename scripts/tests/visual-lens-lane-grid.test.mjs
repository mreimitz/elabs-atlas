// DG-93 D3 — the visual lens on the lane-grid family: the lens document's shape, both geometry
// checks clean on every frozen corpus file, the VisualLayout read back from the lane-grid
// geometry, and the lens rules that have no corpus example (empty member rows, a control plane
// without data lanes, a skip-lane flow to a box that is not drawn, an empty lens).
import assert from "node:assert/strict";
import { corpusEntries, layeredCorpus } from "./helpers/dialect-fixtures.mjs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const grid = await load("visual/lens-lane-grid.ts");
const routes = await load("visual/lens-routes.ts");
const { checkLaneGridGeometry, layoutLaneGrid } = await load(
  "layout/families/lane-grid.ts",
);
const { visualGeometryIssues } = await load("visual/check-visual-geometry.ts");
const { resolveVisual } = await load("visual/resolve-visual.ts");
const { checkText } = await load("spec/check-text.ts");
const { ICON_NAMES } = await load("icons/icon-names.ts");

const corpus = layeredCorpus();
const corpusFiles = async (dir = corpus) =>
  (
    await Promise.all(
      (await readdir(dir, { withFileTypes: true })).map((entry) =>
        entry.isDirectory()
          ? corpusFiles(join(dir, entry.name))
          : [join(dir, entry.name)],
      ),
    )
  )
    .flat()
    .filter((file) => file.endsWith(".yaml"))
    .sort();
const lensOf = async (file) =>
  resolveVisual(checkText(await readFile(file, "utf8"), ICON_NAMES).ast, {})
    .lens;
const issueText = (issues) => issues.map((i) => `${i.code}: ${i.message}`);

const lenses = [];
for (const file of await corpusFiles()) {
  const lens = await lensOf(file);
  if (lens.boxes.length) lenses.push([file.slice(corpus.length + 1), lens]);
}

// The base corpus's examples, each with a drawable lens (the base has no architecture template).
// An organization pack's corpus adds its own; how many examples and templates it adds is a pack
// check (pack/<id>/checks/corpus-lenses.test.mjs).
const BASE_DRAWN = ["examples/clickhouse-cloud-stack.yaml"];

test("the corpus has drawable lenses for every example and template", () => {
  const base = corpusEntries()
    .filter((entry) => entry.origin === "base")
    .map((entry) => entry.rel);
  assert.deepEqual(
    lenses.map(([name]) => name).filter((name) => base.includes(name)),
    BASE_DRAWN,
  );
});

for (const [name, lens] of lenses) {
  test(`${name}: both geometry checks are clean`, () => {
    assert.deepEqual(visualGeometryIssues(lens), [], "visual geometry");
    assert.deepEqual(
      issueText(checkLaneGridGeometry(grid.layoutLensLaneGrid(lens))),
      [],
      "lane-grid geometry",
    );
  });

  test(`${name}: the lens document is a stack of the control band and a row of lane columns`, () => {
    const doc = grid.lensLaneGridDocument(lens);
    assert.equal(doc.root.type, "stack");
    assert.equal(doc.root.id, grid.LENS_ROOT_ID);
    const controls = lens.boxes.filter((box) => box.controlPlane);
    const [band, row] =
      controls.length && lens.composition !== "process"
        ? doc.root.children
        : [null, doc.root.children[0]];
    assert.equal(doc.root.children.length, band ? 2 : 1);
    if (band) {
      assert.equal(band.type, "band");
      assert.equal(band.id, grid.laneRegionId(grid.CONTROL_PLANE_LANE));
      assert.deepEqual(
        band.children.map((tile) => tile.id),
        controls.map((box) => box.id),
      );
      assert.equal(doc.root.gap, routes.controlPlaneGap(lens));
    }
    assert.equal(row.type, "row");
    assert.equal(row.id, grid.LENS_LANES_ID);
    assert.equal(row.alignSlots, "global");
    const { dataLanes } = routes.visualGutterTracks(lens);
    assert.deepEqual(
      row.children.map((column) => [column.type, column.id, column.title]),
      dataLanes.map((lane) => ["column", `lane:${lane.id}`, lane.title]),
    );
    const gutters = routes.laneGutters(lens);
    assert.deepEqual(
      row.gaps,
      dataLanes.slice(0, -1).map((lane) => gutters[lane.id]),
    );
    const boxOf = new Map(lens.boxes.map((box) => [box.id, box]));
    for (const column of row.children)
      for (const tile of column.children) {
        const box = boxOf.get(tile.id);
        assert.equal(tile.item, "tile");
        assert.equal(tile.size, "card");
        assert.equal(tile.label, box.title);
        assert.equal(`lane:${box.lane}`, column.id);
        if (box.processes?.length) {
          assert.deepEqual(tile.badges, [...box.processes]);
          assert.equal(tile.badgePlacement, "above");
        }
        if (!box.summary && tile.members.length)
          assert.deepEqual(
            tile.members.map((member) => member.id),
            box.members.map((member) => member.id),
          );
      }
    const skip = routes.skipLaneFlowIds(lens);
    assert.ok(doc.arrows.every((arrow) => arrow.route === "channel"));
    assert.ok(doc.arrows.every((arrow) => skip.includes(arrow.id)));
  });

  test(`${name}: the VisualLayout is the lane-grid geometry`, () => {
    const layout = grid.layoutLensLaneGrid(lens);
    const visual = grid.layoutVisualLens(lens);
    assert.deepEqual(visual.bounds, layout.bounds);
    const tiles = new Map(layout.tiles.map((tile) => [tile.id, tile]));
    assert.equal(visual.boxes.length, layout.tiles.length);
    for (const { box, rect } of visual.boxes) {
      assert.ok(lens.boxes.includes(box), "the lens's own box object");
      assert.deepEqual(rect, tiles.get(box.id).rect);
    }
    const regions = new Map(layout.regions.map((r) => [r.id, r]));
    for (const { lane, rect } of visual.lanes)
      assert.deepEqual(rect, regions.get(`lane:${lane.id}`).rect);
    assert.equal(visual.dataTop, regions.get(grid.LENS_LANES_ID).rect.y);
    // Deterministic: the same lens lays out identically.
    assert.deepEqual(grid.layoutVisualLens(lens), visual);
  });
}

const lane = (id, title = id) => ({ id, role: "customer-vpc", title });
const box = (id, laneId, extra = {}) => ({
  id,
  lane: laneId,
  title: id,
  members: [{ id: `${id}-m`, title: `${id} member` }],
  owner: "saas",
  ...extra,
});
const flow = (id, from, to, extra = {}) => ({
  id,
  from,
  to,
  kind: "data",
  bidirectional: false,
  ...extra,
});

test("a box with rows to show but no members keeps one empty row (and the unowned line)", () => {
  const lens = {
    lanes: [lane("a")],
    boxes: [box("empty", "a", { members: [], owner: "unowned" })],
    flows: [],
  };
  const [{ rect }] = grid.layoutVisualLens(lens).boxes;
  // header 32 + one empty member row 28 + padding 24 + the "Owner not set" line 24
  assert.equal(rect.height, 108);
  assert.equal(rect.height, grid.boxHeight(lens.boxes[0]));
  assert.deepEqual(visualGeometryIssues(lens), []);
});

test("a control plane without data lanes still keeps its corridor below the band", () => {
  const lens = {
    lanes: [lane("cloud", "Cloud")],
    boxes: [box("ctl", "cloud", { controlPlane: true })],
    flows: [],
  };
  const visual = grid.layoutVisualLens(lens);
  assert.deepEqual(
    visual.lanes.map((item) => item.lane.id),
    ["@control-plane"],
  );
  const band = visual.lanes[0].rect;
  assert.equal(visual.dataTop, band.height + routes.controlPlaneGap(lens));
  assert.equal(visual.bounds.height, visual.dataTop);
  assert.equal(visual.lanes[0].lane.title, "Cloud");
});

test("a skip-lane flow to a box that is not drawn still reserves its channel row", () => {
  // "lost" names no lane, so it is never drawn, yet the lens counts "ghost" as skipping lanes.
  const lens = {
    lanes: [lane("a"), lane("b"), lane("c")],
    boxes: [box("p", "a"), box("q", "b"), box("x", "c"), box("lost", "none")],
    flows: [flow("ghost", "x", "lost")],
  };
  assert.deepEqual(routes.skipLaneFlowIds(lens), ["ghost"]);
  assert.deepEqual(grid.lensLaneGridDocument(lens).arrows, []);
  const visual = grid.layoutVisualLens(lens);
  assert.ok(!visual.boxes.some((item) => item.box.id === "lost"));
  for (const { rect } of visual.boxes)
    assert.equal(
      rect.y,
      routes.LANE_HEADER_HEIGHT + grid.LANE_PADDING + routes.ROUTE_ROW_HEIGHT,
    );
  assert.deepEqual(
    issueText(checkLaneGridGeometry(grid.layoutLensLaneGrid(lens))),
    [],
  );
});

test("an empty lens lays out to nothing", () => {
  const visual = grid.layoutVisualLens({ lanes: [], boxes: [], flows: [] });
  assert.deepEqual(visual, {
    lanes: [],
    boxes: [],
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    dataTop: 0,
    gutters: {},
  });
});

test("the lens document is a plain lane-grid document (the Promote hook)", () => {
  const [, lens] = lenses[0];
  const doc = grid.lensLaneGridDocument(lens);
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), doc, "JSON-safe");
  assert.deepEqual(layoutLaneGrid(doc), grid.layoutLensLaneGrid(lens));
});
