/**
 * DG-363 the story page's storyline strip, React-free (src/story-player/explore/storyline-model.ts):
 * the chosen route and one comparison route only, numbers from the chosen route, detours under
 * their scene, backup scenes listed apart, the route search, the moves a drag writes, the grid's
 * range select and bulk operations, and a story of 20 routes and 40 scenes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const sl = await load("src/story-player/explore/storyline-model.ts");
const { routeMapModel } = await load(
  "src/story-player/explore/route-map-model.ts",
);
const { openingModel } = await load(
  "src/story-player/explore/explore-model.ts",
);

const scene = (id, title = id, type = "slide") => ({
  id,
  status: "ok",
  type,
  title,
  capabilities: [],
  documentId: "d",
  revisionId: "r",
});
function manifest({ scenes, routes, connections = [] }) {
  return {
    story: "st",
    title: "Data platform pitch",
    resolvedAt: "",
    scenes,
    sections: [],
    routes,
    connections,
    diagnostics: [],
  };
}

// The design canvas's sample story (scripts/spikes/rs32/design/story-page-editing.html).
const SAMPLE = manifest({
  scenes: [
    scene("s1", "Opening"),
    scene("s2", "Platform overview"),
    scene("s3", "Business value"),
    scene("s4", "Architecture", "diagram"),
    scene("s5", "Live demo", "demo"),
    scene("s6", "Security detail"),
    scene("s7", "Evidence"),
    scene("s8", "Next steps"),
    scene("s-detail", "Architecture in detail"),
    scene("s-spare", "Spare slide"),
  ],
  routes: [
    {
      id: "exec",
      title: "Executive walkthrough",
      default: true,
      stops: ["s1", "s2", "s3", "s5", "s7", "s8"],
    },
    {
      id: "tech",
      title: "Technical tour",
      default: false,
      stops: ["s1", "s2", "s4", "s5", "s6", "s8"],
    },
    {
      id: "sales",
      title: "Sales pitch",
      default: false,
      stops: ["s1", "s3", "s8"],
    },
  ],
  connections: [
    {
      id: "cn-s-detail",
      from: "s2",
      to: "s-detail",
      meaning: "explore",
      label: "Architecture in detail",
    },
  ],
});
const INFO = {
  routes: {
    exec: { audience: "executives" },
    tech: { audience: "architects" },
  },
};
const sample = (chosen, compare = null, optional) => {
  const map = routeMapModel(SAMPLE, INFO);
  const model = openingModel(SAMPLE, INFO);
  return sl.storylineModel(map, model.scenes, chosen, compare, optional);
};

test("the strip draws the chosen route and one comparison route, numbered on the chosen route", () => {
  const line = sample("tech");
  assert.equal(line.chosen.id, "tech");
  // The comparison defaults to the main route when another route is chosen.
  assert.equal(line.compare.id, "exec");
  const keys = line.columns.map((c) => c.key);
  assert.deepEqual(keys, [
    "s1",
    "s2",
    "s3",
    "s4",
    "s5",
    // The merged story order puts the main route's s7 before the tech route's s6.
    "s7",
    "s6",
    "s8",
    "s-spare",
  ]);
  const numbers = Object.fromEntries(
    line.columns.map((c) => [c.key, c.number]),
  );
  assert.deepEqual(numbers, {
    s1: 1,
    s2: 2,
    s3: null,
    s4: 3,
    s5: 4,
    s6: 5,
    s7: null,
    s8: 6,
    "s-spare": null,
  });
  // Each column carries two cells and no more: chosen and comparison (D2).
  for (const c of line.columns) assert.ok(c.compare);
  const s3 = line.columns.find((c) => c.key === "s3");
  assert.equal(s3.chosen.state, "off");
  assert.equal(s3.chosen.line, true, "the chosen line passes s3");
  assert.equal(s3.compare.state, "stop");
  assert.equal(line.columns[0].chosen.first, true);
  assert.equal(line.columns[7].chosen.last, true);
});

test("the main route compares with the next route; a wanted comparison is honoured", () => {
  assert.equal(sample("exec").compare.id, "tech");
  assert.equal(sample("exec", "sales").compare.id, "sales");
  // Asking to compare a route with itself falls back to another route.
  assert.equal(sample("tech", "tech").compare.id, "exec");
});

test("a story of one route has no comparison line", () => {
  const one = manifest({
    scenes: [scene("a"), scene("b")],
    routes: [{ id: "r", title: "Only", default: true, stops: ["a", "b"] }],
  });
  const line = sl.storylineModel(
    routeMapModel(one, {}),
    openingModel(one, {}).scenes,
    "r",
    null,
  );
  assert.equal(line.compare, null);
  assert.ok(line.columns.every((c) => c.compare === null));
});

test("detours stack under their scene; backup scenes are listed apart, not as detours", () => {
  const line = sample("exec");
  const s2 = line.columns.find((c) => c.key === "s2");
  assert.deepEqual(
    s2.detours.map((d) => d.label),
    ["Architecture in detail"],
  );
  assert.ok(
    !line.columns.some((c) => c.key === "s-detail"),
    "a detour target off every route is a chip, not a column",
  );
  assert.deepEqual(
    line.backup.map((c) => c.key),
    ["s-spare"],
  );
  assert.equal(line.backup[0].backup, true);
  assert.equal(line.backup[0].number, null);
});

test("optional stops read optional on the eye control", () => {
  const line = sample("tech", null, (route) =>
    route === "tech" ? new Set(["s6"]) : new Set(),
  );
  assert.equal(
    line.columns.find((c) => c.key === "s6").chosen.state,
    "optional",
  );
  assert.equal(sl.nextVisibility("optional"), "off");
  assert.equal(sl.nextVisibility("stop"), "off");
  assert.equal(sl.nextVisibility("off"), "stop");
});

test("route search matches title or audience, every word, any case", () => {
  const lines = routeMapModel(SAMPLE, INFO).routes;
  assert.deepEqual(
    sl.filterRoutes(lines, "ARCH").map((l) => l.id),
    ["tech"],
  );
  assert.deepEqual(
    sl.filterRoutes(lines, "tour architects").map((l) => l.id),
    ["tech"],
  );
  assert.deepEqual(
    sl.filterRoutes(lines, "  ").map((l) => l.id),
    ["exec", "tech", "sales"],
  );
  assert.deepEqual(sl.filterRoutes(lines, "nothing here"), []);
});

test("a drag writes one moveStop per shown route that stops at the scene", () => {
  const line = sample("exec");
  // Business value (s3) dropped before Platform overview (s2): only exec (chosen) stops at s3;
  // tech (comparison) does not, so it gets no move.
  assert.deepEqual(sl.dropMoves(line, "s3", "s2"), [
    { route: "exec", stop: "s3", to: 1 },
  ]);
  // Live demo (s5) dropped before Platform overview: both shown routes stop there.
  assert.deepEqual(sl.dropMoves(line, "s5", "s2"), [
    { route: "exec", stop: "s5", to: 1 },
    { route: "tech", stop: "s5", to: 1 },
  ]);
  // Dropped at the end.
  assert.deepEqual(sl.dropMoves(line, "s1", null), [
    { route: "exec", stop: "s1", to: 5 },
    { route: "tech", stop: "s1", to: 5 },
  ]);
  // Dropped where it already is: nothing to write.
  assert.deepEqual(sl.dropMoves(line, "s3", "s4"), []);
  assert.deepEqual(sl.dropMoves(line, "s3", "s3"), []);
});

test("a dot adds a stop after the route's stops left of its column", () => {
  const line = sample("exec");
  assert.equal(sl.stopIndexAt(line, 3), 3, "s4 goes after s1, s2, s3");
  assert.equal(sl.stopIndexAt(line, 0), 0);
});

test("the grid selects a range with Shift and toggles with Ctrl or Cmd", () => {
  const order = ["a", "b", "c", "d", "e"];
  assert.deepEqual(sl.rangeKeys(order, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(sl.rangeKeys(order, null, "c"), ["c"]);
  let s = sl.nextSelection(order, new Set(), null, "b", {});
  assert.deepEqual([...s.selected], ["b"]);
  s = sl.nextSelection(order, s.selected, s.anchor, "d", { shift: true });
  assert.deepEqual([...s.selected].sort(), ["b", "c", "d"]);
  s = sl.nextSelection(order, s.selected, s.anchor, "c", { toggle: true });
  assert.deepEqual([...s.selected].sort(), ["b", "d"]);
});

test("bulk actions are one list of operations, skipping scenes they would not change", () => {
  const line = sample("exec");
  assert.deepEqual(sl.bulkOperations(line, "off", ["s2", "s4", "s-spare"]), [
    { op: "setSceneVisibility", id: "s2", route: "exec", state: "off" },
  ]);
  assert.deepEqual(sl.bulkOperations(line, "stop", ["s2", "s4", "s-spare"]), [
    { op: "setSceneVisibility", id: "s4", route: "exec", state: "stop" },
    { op: "setSceneVisibility", id: "s-spare", route: "exec", state: "stop" },
  ]);
  assert.deepEqual(sl.bulkOperations(line, "delete", ["s4", "s-spare"]), [
    { op: "removeScene", id: "s4" },
    { op: "removeScene", id: "s-spare" },
  ]);
});

test("the editor action names the scene's kind", () => {
  assert.equal(sl.editActionLabel("slide"), "Edit slide");
  assert.equal(sl.editActionLabel("diagram"), "Edit steps");
  assert.equal(sl.editActionLabel("demo"), "Edit demo");
  assert.equal(sl.editActionLabel("image"), "Edit scene");
});

test("the route summary and options speak plainly", () => {
  assert.equal(
    sl.STORYLINE_LABELS.routeSummary("executives", 6, 8),
    "For executives · 6 of 8 scenes",
  );
  assert.equal(
    sl.STORYLINE_LABELS.routeOption("executives", 6, true),
    "For executives · 6 scenes · Main route",
  );
});

test("20 routes and 40 scenes: two lines, one column per scene", () => {
  const scenes = Array.from({ length: 40 }, (_, i) => scene(`s${i + 1}`));
  const routes = Array.from({ length: 20 }, (_, r) => ({
    id: `r${r + 1}`,
    title: `Route ${r + 1}`,
    default: r === 0,
    stops: scenes.filter((_, i) => (i + r) % 3 !== 0).map((s) => s.id),
  }));
  const big = manifest({ scenes, routes });
  const map = routeMapModel(big, {});
  const line = sl.storylineModel(map, openingModel(big, {}).scenes, "r7", null);
  assert.equal(line.columns.length, 40);
  assert.equal(line.chosen.id, "r7");
  assert.equal(line.compare.id, "r1");
  // The model never carries more than the two drawn lines, whatever the route count.
  for (const c of line.columns)
    assert.deepEqual(
      Object.keys(c).filter((k) => /^(chosen|compare)$/.test(k)),
      ["chosen", "compare"],
    );
  assert.equal(sl.filterRoutes(map.routes, "route 1").length, 11);
});
