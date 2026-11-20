/**
 * DG-361 the story page's route map, React-free: the merged column order of every route
 * (src/story-player/explore/route-order.ts), the story-wide Earlier and Later, and the page model
 * (route-map-model.ts) over the pilot, the pilot with a revoked scene, the RS-26 study 8 story of
 * 40 scenes and a story whose second route contradicts the main route's order.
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
const { mergeRouteOrder, storyWideMove } = await load(
  "src/story-player/explore/route-order.ts",
);
const { routeMapModel, routeSummary, routeMark, detourTargets } = await load(
  "src/story-player/explore/route-map-model.ts",
);
const { openingModel } = await load(
  "src/story-player/explore/explore-model.ts",
);
const { pilotManifest, pilotInfo, revokedPilot, stressManifest } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);

const PILOT_ORDER = [
  "s-open",
  "s-overview",
  "in-gov",
  "s-demo",
  "s-video",
  "s-locked",
  "s-gone",
  "s-arch",
  "s-security",
  "s-next",
];

/** A line as text: ● stop, ↺ out-of-order stop, ─ pass-through, space outside the route. */
const drawn = (line) =>
  line.cells
    .map((c) =>
      c.kind === "stop"
        ? c.outOfOrder
          ? "↺"
          : "●"
        : c.kind === "pass"
          ? "─"
          : " ",
    )
    .join("");

const conflicting = () => ({
  ...pilotManifest(),
  routes: [
    {
      id: "rt-main",
      title: "Main story",
      default: true,
      stops: ["s-open", "s-overview", "s-demo", "s-next"],
    },
    {
      id: "rt-back",
      title: "Back to front",
      stops: ["s-open", "s-demo", "s-overview", "s-next"],
    },
  ],
});

test("the merge keeps every route's order and puts the main route's stops first on a tie", () => {
  const { order, conflicts } = mergeRouteOrder(pilotManifest().routes);
  assert.deepEqual(order, PILOT_ORDER);
  assert.deepEqual(conflicts, []);
  // The default route ranks first wherever it is listed.
  const swapped = [...pilotManifest().routes].reverse();
  assert.deepEqual(mergeRouteOrder(swapped).order, PILOT_ORDER);
});

test("a route that contradicts the main route is a conflict and the main route's order wins", () => {
  const { order, conflicts } = mergeRouteOrder(conflicting().routes);
  assert.deepEqual(order, ["s-open", "s-overview", "s-demo", "s-next"]);
  assert.deepEqual(conflicts, [
    { route: "rt-back", a: "s-demo", b: "s-overview" },
  ]);
});

test("story-wide Earlier swaps a scene with its nearest neighbour on every route holding both", () => {
  const { routes } = pilotManifest();
  // s-next's nearest earlier neighbour on a shared route is s-security (technical route only).
  assert.deepEqual(storyWideMove(routes, "s-next", -1), {
    neighbour: "s-security",
    moves: [{ route: "rt-tech", stop: "s-next", to: 2 }],
  });
  // s-overview sits after s-open on the main route only; the technical route starts with it.
  assert.deepEqual(storyWideMove(routes, "s-overview", -1), {
    neighbour: "s-open",
    moves: [{ route: "rt-main", stop: "s-overview", to: 0 }],
  });
  // A scene both routes share next to the same neighbour moves on both.
  const shared = [
    { id: "a", default: true, stops: ["x", "y", "z"] },
    { id: "b", stops: ["x", "y"] },
  ];
  assert.deepEqual(storyWideMove(shared, "y", -1)?.moves, [
    { route: "a", stop: "y", to: 0 },
    { route: "b", stop: "y", to: 0 },
  ]);
  assert.deepEqual(storyWideMove(shared, "x", 1)?.moves, [
    { route: "a", stop: "x", to: 1 },
    { route: "b", stop: "x", to: 1 },
  ]);
});

test("story-wide Earlier and Later stop at the ends and never invent a move", () => {
  const { routes } = pilotManifest();
  assert.equal(storyWideMove(routes, "s-open", -1), null);
  assert.equal(storyWideMove(routes, "s-next", 1), null);
  assert.equal(storyWideMove(routes, "s-appendix", -1), null);
  // Applying the moves keeps the merged order free of conflicts.
  const move = storyWideMove(routes, "s-next", -1);
  const moved = routes.map((r) => {
    const m = move.moves.find((x) => x.route === r.id);
    if (!m) return r;
    const stops = r.stops.filter((s) => s !== m.stop);
    stops.splice(m.to, 0, m.stop);
    return { ...r, stops };
  });
  const after = mergeRouteOrder(moved);
  assert.deepEqual(after.conflicts, []);
  assert.ok(after.order.indexOf("s-next") < after.order.indexOf("s-security"));
});

test("the pilot map: one line per route over shared columns, the difference against the main route", () => {
  const map = routeMapModel(pilotManifest(), pilotInfo);
  assert.deepEqual(
    map.columns.map((c) => c.key),
    PILOT_ORDER,
  );
  const [main, tech] = map.routes;
  assert.equal(main.id, "rt-main");
  assert.equal(main.main, true);
  assert.equal(main.audience, "business leads");
  assert.equal(drawn(main), "●●●●●●●──●");
  assert.equal(drawn(tech), " ●─────●●●");
  assert.equal(main.difference, null);
  assert.deepEqual(tech.difference, {
    adds: ["s-arch", "s-security"],
    skips: ["s-open", "in-gov", "s-demo", "s-video", "s-locked", "s-gone"],
  });
  // Scene counts expand the linked section: 8 stops, 9 scenes.
  assert.equal(main.stops.length, 8);
  assert.equal(main.scenes, 9);
  assert.equal(main.first, "s-open");
  assert.equal(tech.first, "s-overview");
  assert.deepEqual(
    tech.cells.filter((c) => c.kind === "stop").map((c) => c.position),
    [1, 2, 3, 4],
  );
  const overview = map.columns[1];
  assert.deepEqual(overview.routes, ["rt-main", "rt-tech"]);
  assert.equal(overview.title, "Platform overview");
  assert.equal(overview.type, "diagram");
  assert.equal(overview.hasExplanation, true);
});

test("a linked section is one column that counts its scenes", () => {
  const gov = routeMapModel(pilotManifest()).columns[2];
  assert.equal(gov.key, "in-gov");
  assert.equal(gov.kind, "linked-section");
  assert.equal(gov.title, "Governance essentials");
  assert.equal(gov.sceneCount, 2);
  assert.equal(gov.restricted, false);
});

test("detours are the Explore connections, stacked when they overlap; Go to is not drawn", () => {
  const map = routeMapModel(pilotManifest());
  assert.deepEqual(
    map.detours.map((d) => [d.connection, d.fromColumn, d.toColumn, d.label]),
    [
      ["cn-arch", 1, 7, "Explore the architecture"],
      ["cn-engine", 1, null, "How the engine works"],
      ["cn-security", 7, 8, "Security detail"],
      ["in-gov/cn-audit", 2, null, "Look at the audit trail"],
    ],
  );
  assert.ok(!map.detours.some((d) => d.connection === "cn-appendix"));
  // Two detours leave the overview: they never share a row.
  const rows = map.detours.filter((d) => d.fromColumn === 1).map((d) => d.row);
  assert.equal(new Set(rows).size, 2);
  for (const a of map.detours)
    for (const b of map.detours) {
      if (a === b || a.row !== b.row) continue;
      const span = (d) => [
        Math.min(d.fromColumn, d.toColumn ?? d.fromColumn),
        Math.max(d.fromColumn, d.toColumn ?? d.fromColumn),
      ];
      const [a0, a1] = span(a);
      const [b0, b1] = span(b);
      assert.ok(
        a1 < b0 || b1 < a0,
        `${a.connection} and ${b.connection} overlap`,
      );
    }
  assert.equal(map.detourRows, Math.max(...map.detours.map((d) => d.row)) + 1);
  // The appendix is reached only by Go to: listed, not drawn.
  assert.deepEqual(map.unplaced, ["s-appendix"]);
});

test("Add detour offers the route columns, then the scenes no route stops at", () => {
  const manifest = pilotManifest();
  const map = routeMapModel(manifest);
  const { scenes } = openingModel(manifest);
  const targets = detourTargets(map, scenes, "s-demo");
  const keys = targets.map((t) => t.key);
  // Off the routes: the engine (only a detour reaches it) and the appendix (only Go to).
  const off = targets.filter((t) => t.index === null).map((t) => t.key);
  assert.ok(off.includes("s-engine"), keys.join(","));
  assert.ok(off.includes("s-appendix"), keys.join(","));
  // Columns come first, in map order, then the off-route scenes.
  const firstOff = targets.findIndex((t) => t.index === null);
  assert.ok(targets.slice(0, firstOff).every((t) => t.index !== null));
  assert.ok(targets.slice(firstOff).every((t) => t.index === null));
  // Never the scene itself, a locked scene or a scene inside a linked section.
  assert.ok(!keys.includes("s-demo"));
  assert.ok(!keys.some((k) => k.includes("/")));
  for (const key of ["s-locked", "s-gone"]) assert.ok(!keys.includes(key));
  // A scene the overview already has a detour to is not offered again.
  const fromOverview = detourTargets(map, scenes, "s-overview").map(
    (t) => t.key,
  );
  assert.ok(!fromOverview.includes("s-arch"));
  assert.ok(!fromOverview.includes("s-engine"));
  assert.ok(fromOverview.includes("s-appendix"));
});

test("a restricted scene has no title, no type and no picture anywhere on the map", () => {
  const map = routeMapModel(revokedPilot());
  const arch = map.columns.find((c) => c.key === "s-arch");
  assert.equal(arch.title, null);
  assert.equal(arch.type, null);
  assert.equal(arch.restricted, true);
  assert.equal(arch.hasExplanation, false);
  const detour = map.detours.find((d) => d.connection === "cn-arch");
  assert.equal(detour.restricted, true);
  assert.equal(detour.label, "Content unavailable");
  assert.doesNotMatch(JSON.stringify(map), /rchitecture/);
  for (const key of ["s-locked", "s-gone"]) {
    const column = map.columns.find((c) => c.key === key);
    assert.equal(column.title, null);
    assert.equal(column.restricted, true);
  }
  assert.doesNotMatch(JSON.stringify(map), /pricing details/i);
});

test("a route whose order contradicts the main route is drawn in story order with marked stops", () => {
  const map = routeMapModel(conflicting());
  const [main, back] = map.routes;
  assert.equal(main.conflicted, false);
  assert.equal(back.conflicted, true);
  assert.equal(drawn(main), "●●●●");
  // Its own order stays: open, demo, overview, next; overview is drawn left of demo.
  assert.deepEqual(back.stops, ["s-open", "s-demo", "s-overview", "s-next"]);
  assert.equal(drawn(back), "●↺●●");
  assert.equal(back.cells[1].position, 3);
});

test("the 40-scene story: 30 columns, three routes, no conflict, every stop drawn once", () => {
  const { manifest, info } = stressManifest();
  const started = performance.now();
  const map = routeMapModel(manifest, info);
  const took = performance.now() - started;
  assert.equal(map.columns.length, 30);
  assert.deepEqual(
    map.routes.map((r) => [r.id, r.stops.length, r.scenes, r.conflicted]),
    [
      ["full", 30, 46, false],
      ["executive", 11, 27, false],
      ["technical", 15, 31, false],
    ],
  );
  for (const line of map.routes) {
    assert.equal(line.cells.length, 30);
    assert.equal(
      line.cells.filter((c) => c.kind === "stop").length,
      line.stops.length,
    );
    assert.ok(!line.cells.some((c) => c.kind === "stop" && c.outOfOrder));
  }
  assert.equal(
    map.columns.filter((c) => c.kind === "linked-section").length,
    4,
  );
  assert.deepEqual(map.unplaced, []);
  // Generous for a cold first call on a loaded machine; warm calls are cached.
  assert.ok(took < 50, `the model took ${took.toFixed(1)} ms`);
  assert.equal(routeMapModel(manifest, info), map);
});

test("a route's summary says who it is for and what it adds or skips against the main route", () => {
  const map = routeMapModel(pilotManifest(), pilotInfo);
  const [main, tech] = map.routes;
  assert.equal(routeSummary(main, map), "For business leads");
  // Skips count scenes: the governance section is two.
  assert.equal(
    routeSummary(tech, map),
    "For architects · Adds Architecture and Security detail, skips 7 scenes",
  );
  const same = {
    ...pilotManifest(),
    routes: [
      { id: "a", title: "A", default: true, stops: ["s-open", "s-next"] },
      { id: "b", title: "B", stops: ["s-open", "s-next"] },
      { id: "c", title: "C", stops: ["s-open"] },
      {
        id: "d",
        title: "D",
        stops: ["s-open", "s-overview", "s-arch", "s-security", "s-next"],
      },
    ],
  };
  const other = routeMapModel(same);
  assert.equal(routeSummary(other.routes[0], other), "");
  assert.equal(
    routeSummary(other.routes[1], other),
    "Same scenes as the main route",
  );
  assert.equal(routeSummary(other.routes[2], other), "Shorter: skips 1 scene");
  assert.equal(
    routeSummary(other.routes[3], other),
    "Adds Platform overview, Architecture and 1 more",
  );
  assert.deepEqual([0, 1, 25, 26].map(routeMark), ["A", "B", "Z", "27"]);
});
