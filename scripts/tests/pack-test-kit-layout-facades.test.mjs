// DG-529 round 8: the kit's layout, style-profiles, illustration-tokens and story-studio-map-fixtures
// façades and the story-operations names added to the existing façade. Each is loaded through
// `testServer().load` in a source checkout with the neutral pack; every name has the expected
// type and each capability has one behavioural assertion on a neutral dialect fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { readFixtureSync, testServer } from "../../test-kit/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const server = await testServer({ id: "neutral" });
after(() => server.close());

const FUNCTIONS = {
  layout: [
    "architectureLayout",
    "buildLegend",
    "estimateLabelCluster",
    "hopRank",
    "hoppedOrthogonalPath",
    "labelBudget",
    "labelOverlaps",
    "labelRankGrowth",
    "layoutDiagram",
    "layoutGeometry",
    "layoutReport",
    "layoutSketch",
    "routeHops",
    "routeMetrics",
    "sizeNodesEstimated",
    "toReactFlow",
  ],
  "style-profiles": ["loadProfiles", "selectionIssues"],
  "story-operations": [
    "addStop",
    "createConnection",
    "createRoute",
    "createSection",
    "deleteConnection",
    "layoutMove",
    "markStopOptional",
    "moveStop",
    "removeScene",
    "removeStop",
    "retargetConnection",
    "setSceneEntry",
    "setSceneExplanation",
    "setSceneFallback",
    "setSceneNotes",
    "slideAssetLine",
  ],
  "story-studio-map-fixtures": ["stress"],
};
const OBJECTS = {
  layout: ["ADVISORY_LIMITS", "ARCH_DEFINITIONS", "LAYOUT_RULES"],
  "style-profiles": ["BASE_PROFILE_SOURCES"],
  "illustration-tokens": ["THEMES"],
  "story-operations": ["STORY_OPERATIONS"],
};

test("each new façade name has the expected type", async () => {
  for (const [facade, names] of Object.entries(FUNCTIONS)) {
    const module = await server.load(facade);
    for (const name of names)
      assert.equal(typeof module[name], "function", `${facade}.${name}`);
  }
  for (const [facade, names] of Object.entries(OBJECTS)) {
    const module = await server.load(facade);
    for (const name of names)
      assert.equal(typeof module[name], "object", `${facade}.${name}`);
  }
  assert.equal(
    typeof (await server.load("layout")).PARALLEL_PEERS_DEFAULT,
    "string",
  );
});

test("layout: layoutReport reports an architecture diagram's zones, advisories and engine", async () => {
  const { checkDiagramResolved } = await server.load("diagram");
  const { layoutReport, ADVISORY_LIMITS } = await server.load("layout");
  const text = readFixtureSync(
    "scripts/fixtures/layout-quality/order-platform.yaml",
  );
  const checked = await checkDiagramResolved(text, async () => null);
  assert.ok(checked.spec, "the fixture compiles");
  const report = await layoutReport(checked);
  assert.equal(report.kind, "architecture");
  assert.ok(Array.isArray(report.zones) && Array.isArray(report.advisories));
  assert.equal(typeof ADVISORY_LIMITS.peerExtentRatio, "number");
});

test("layout (1.2.0): labelOverlaps and labelRankGrowth measure a laid-out canvas", async () => {
  const { labelOverlaps, labelRankGrowth, layoutGeometry } =
    await server.load("layout");
  const nodes = [
    { id: "a", position: { x: 0, y: 0 }, width: 100, height: 40 },
    { id: "b", position: { x: 300, y: 0 }, width: 100, height: 40 },
  ];
  const geo = layoutGeometry(nodes);
  const route = (points, label) => ({ data: { route: { points, label } } });
  const overlaps = labelOverlaps(
    [
      {
        id: "e1",
        ...route(
          [
            { x: 100, y: 20 },
            { x: 300, y: 20 },
          ],
          { x: 80, y: 10, width: 40, height: 20 },
        ),
      },
    ],
    geo,
  );
  assert.deepEqual(overlaps, { labels: 1, nodes: 1, routes: 0 });
  const wider = layoutGeometry([
    nodes[0],
    { ...nodes[1], position: { x: 500, y: 0 } },
  ]);
  assert.equal(labelRankGrowth(wider, geo, "LR").px, 200);
  assert.equal(labelRankGrowth(wider, geo, "TB").px, 0);
});

test("style-profiles: the base atlas-clean text loads into a profile", async () => {
  const { BASE_PROFILE_SOURCES, loadProfiles, selectionIssues } =
    await server.load("style-profiles");
  assert.ok(BASE_PROFILE_SOURCES["atlas-clean"].length > 0);
  const loaded = loadProfiles(new Map(Object.entries(BASE_PROFILE_SOURCES)));
  assert.ok(loaded.profiles.has("atlas-clean"));
  assert.ok(Array.isArray(selectionIssues({ toString: {} })));
});

test("story-operations: STORY_OPERATIONS names the added operations and removeScene edits a story", async () => {
  const { STORY_OPERATIONS, applyStoryOperation, removeScene } =
    await server.load("story-operations");
  const { stress } = await server.load("story-studio-map-fixtures");
  for (const name of ["addStop", "removeScene", "moveStop", "createRoute"])
    assert.ok(STORY_OPERATIONS.includes(name), name);
  const text = stress();
  const direct = removeScene(text, { id: "s-01" });
  assert.equal(direct.ok, true, JSON.stringify(direct));
  assert.notEqual(direct.text, text);
  assert.equal(
    applyStoryOperation(text, { op: "removeScene", id: "s-01" }).text,
    direct.text,
  );
});

test("illustration-tokens: THEMES is the theme-ui façade's table", async () => {
  assert.deepEqual(
    (await server.load("illustration-tokens")).THEMES,
    (await server.load("theme-ui")).THEMES,
  );
});

test("story-studio-map-fixtures: stress() is the core harness's story, byte for byte", async () => {
  const text = (await server.load("story-studio-map-fixtures")).stress();
  assert.match(text, /^---\n/);
  assert.ok(text.length > 1000);
  assert.equal(
    readFileSync(
      join(
        root,
        "test-kit/surfaces/entries/story-studio-map-fixtures-entry.ts",
      ),
      "utf8",
    ),
    readFileSync(
      join(root, "tests/story-player/studio-harness/map-fixtures.ts"),
      "utf8",
    ),
  );
});
