/**
 * DG-361 the story page's reader, React-free (src/story-player/explore/reader-model.ts): the
 * route's progress rail, the reader's control labels and the ending's other routes, over the
 * pilot and the pilot with a revoked scene. The scene view drawing them is checked in
 * story-workflow-storyline.test.mjs and the hosted walk (storyPageReaderWalk).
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
const {
  railModel,
  readerOperations,
  continueRouteTarget,
  otherRoutes,
  toldLine,
} = await load("src/story-player/explore/reader-model.ts");
const { withoutNotes } = await load(
  "src/story-player/explore/explore-model.ts",
);
const { createNavigator } = await load("src/story-player/navigation.ts");
const { pilotManifest, revokedPilot } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);

const manifest = withoutNotes(pilotManifest());
const nav = createNavigator(manifest);
const MAIN = [
  "s-open",
  "s-overview",
  "in-gov/s-why",
  "in-gov/s-how",
  "s-demo",
  "s-video",
  "s-locked",
  "s-gone",
  "s-next",
];

test("rail: one stop per scene of the route, the current one marked, its mark in its name", () => {
  const start = nav.start();
  const rail = railModel(manifest, nav, start, new Set(["s-open"]));
  assert.equal(rail.route, "rt-main");
  assert.deepEqual(
    rail.stops.map((s) => s.key),
    MAIN,
  );
  assert.equal(rail.at, 0);
  assert.equal(rail.detourFrom, null);
  assert.deepEqual(
    rail.stops.slice(0, 2).map((s) => [s.mark, s.label]),
    [
      ["current", "Go to stop 1 of 9: Why decisions wait for data, current"],
      ["not-visited", "Go to stop 2 of 9: Platform overview, not visited"],
    ],
  );
  const second = nav.next(start);
  const later = railModel(manifest, nav, second, new Set(["s-open"]));
  assert.equal(later.at, 1);
  assert.deepEqual(
    later.stops.slice(0, 3).map((s) => s.mark),
    ["visited", "current", "not-visited"],
  );
  assert.equal(
    later.stops[0].label,
    "Go to stop 1 of 9: Why decisions wait for data, visited",
  );
});

test("rail: on a detour the stop the reader left from is current; another route has its own line", () => {
  const detour = nav.explore(nav.next(nav.start()), "cn-engine");
  assert.equal(detour.node, "s-engine");
  const rail = railModel(manifest, nav, detour, new Set());
  assert.equal(rail.at, 1);
  assert.equal(rail.stops[1].mark, "current");
  assert.equal(rail.detourFrom, "Platform overview");
  const tech = railModel(manifest, nav, nav.start("rt-tech"), new Set());
  assert.deepEqual(
    tech.stops.map((s) => s.key),
    ["s-overview", "s-arch", "s-security", "s-next"],
  );
  // A scene that is not on the route (opened from the map) marks no stop.
  const off = nav.jump(nav.start("rt-tech"), "s-demo");
  assert.equal(railModel(manifest, nav, off, new Set()).at, null);
});

test("rail: a restricted scene has no title, only Content unavailable", () => {
  const rail = railModel(manifest, nav, nav.start(), new Set());
  const locked = rail.stops.find((s) => s.key === "s-locked");
  assert.equal(locked.title, null);
  assert.equal(
    locked.label,
    "Go to stop 7 of 9: Content unavailable, not visited",
  );
  const revoked = withoutNotes(revokedPilot());
  const rnav = createNavigator(revoked);
  const tech = railModel(revoked, rnav, rnav.start("rt-tech"), new Set());
  assert.ok(!JSON.stringify(tech).includes("Architecture"));
});

test("controls: Next names its destination, Continue route names where it leads; Present keeps its labels", () => {
  const start = nav.start();
  const label = (s, op) =>
    readerOperations(manifest, nav, s).find((o) => o.op === op)?.label;
  assert.equal(label(start, "continue"), "Next: Platform overview");
  // The next scene inside a linked section, then a restricted one.
  assert.equal(label(nav.next(start), "continue"), "Next: Why governance");
  let s = start;
  while (s.node !== "s-video") s = nav.next(s);
  assert.equal(label(s, "continue"), "Next: Content unavailable");
  // A detour: Return to its origin, Continue route to the stop after it.
  const detour = nav.explore(nav.next(start), "cn-engine");
  assert.equal(label(detour, "return"), "Return to Platform overview");
  assert.equal(continueRouteTarget(nav, detour), "in-gov/s-why");
  assert.equal(
    label(detour, "continue-main"),
    "Continue route: Why governance",
  );
  // The operation itself is the controller's: only the label differs.
  const ops = readerOperations(manifest, nav, detour);
  const raw = nav.available(detour);
  assert.deepEqual(
    ops.map((o) => [o.op, o.to ?? null]),
    raw.map((o) => [o.op, o.to ?? null]),
  );
  assert.equal(
    raw.find((o) => o.op === "continue-main").label,
    "Continue main story",
  );
  assert.equal(
    nav.available(start).find((o) => o.op === "continue").label,
    "Next scene",
  );
  // At the route's end there is no Continue to rename.
  while (nav.successor(s).kind !== "end") s = nav.next(s);
  assert.equal(label(s, "continue"), undefined);
  assert.equal(continueRouteTarget(nav, s), null);
});

test("ending: every other route with the scenes not seen in this tab, Start or Replay", () => {
  const seenMain = new Set(MAIN);
  const [tech] = otherRoutes(manifest, nav, "rt-main", seenMain);
  assert.deepEqual(
    [tech.id, tech.title, tech.scenes, tech.action],
    ["rt-tech", "Technical deep dive", 4, "start"],
  );
  assert.deepEqual(tech.unseen, ["s-arch", "s-security"]);
  assert.equal(
    tech.summary,
    "2 scenes you have not seen: Architecture and Security detail",
  );
  const all = new Set([...MAIN, "s-arch", "s-security"]);
  const [replay] = otherRoutes(manifest, nav, "rt-main", all);
  assert.equal(replay.action, "replay");
  assert.equal(replay.summary, "You have seen every scene on this route");
  // From the technical route the main route is listed, more than three names shortened.
  const [main] = otherRoutes(manifest, nav, "rt-tech", new Set());
  assert.equal(main.id, "rt-main");
  assert.equal(
    main.summary,
    "9 scenes you have not seen: Why decisions wait for data, Platform overview, Why governance and 6 more",
  );
  // A restricted scene is never named.
  const revoked = withoutNotes(revokedPilot());
  const rnav = createNavigator(revoked);
  const [rtech] = otherRoutes(revoked, rnav, "rt-main", new Set(MAIN));
  assert.equal(
    rtech.summary,
    "2 scenes you have not seen: Content unavailable and Security detail",
  );
});

test("the route's end line: its lead and the pointer to the story page, no takeaway or next action", () => {
  // DG-292 (owner 2026-11-24): the story file format has no route takeaway or next action, so the
  // reader tells none, even when a host hands it texts under those names.
  let s = nav.start();
  while (nav.successor(s).kind !== "end") s = nav.next(s);
  const stale = {
    routes: {
      "rt-main": {
        audience: "business leads",
        takeaway: "Decisions wait on data handling, not on analysis.",
        nextAction: { label: "Book a data review", href: "/help/data-review" },
      },
    },
  };
  for (const info of [undefined, stale]) {
    const line = toldLine(manifest, nav, s, false, info);
    assert.deepEqual(Object.keys(line).sort(), ["kind", "lead", "text"]);
    assert.equal(line.kind, "end");
    assert.match(line.lead, /^End of /);
    assert.equal(line.text, "The other routes are on the story page.");
  }
});
