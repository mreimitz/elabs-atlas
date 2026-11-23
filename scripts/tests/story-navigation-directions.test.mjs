/**
 * DG-412, the two directions of a story (src/story-player/navigation.ts `directions` and `move`)
 * over the RS-26 study 2 manifests (tests/fixtures/stories/nav/*.manifest.json):
 *
 * - Right and Left run along the route: next press, previous press, builds first;
 * - Down enters the scene's detour; inside a detour, Down enters the detour's own detour when it
 *   has one (DG-442, owner decision 2026-11-23), else the next detour; Up comes back;
 * - after coming up from a detour, Left goes on back along the route (DG-442, owner decision);
 * - a detour that continues onto a stop of the route rejoins it (DG-442);
 * - Right at a detour's end (also a section of several scenes) returns to the scene it hangs from;
 * - a link (J) leaves the line for another scene and does not return.
 *
 * Run: node --test scripts/tests/story-navigation-directions.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { DETOUR_LIMIT_MESSAGE, MAX_FRAMES, createNavigator } = (
  await runnerImport(`${root}src/story-player/navigation.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const manifest = (name) =>
  JSON.parse(
    readFileSync(
      `${root}tests/fixtures/stories/nav/${name}.manifest.json`,
      "utf8",
    ),
  );

/** Presses `directions` in order from `s`. */
const press = (nav, s, ...directions) =>
  directions.reduce((at, direction) => nav.move(at, direction), s);

test("Right and Left run along the route, builds first", () => {
  const nav = createNavigator(manifest("branch"));
  const cover = nav.start();
  const arch = press(nav, cover, "next");
  assert.equal(arch.node, "sc-arch");
  assert.equal(arch.beat, 0);
  assert.deepEqual(nav.directions(arch).next.kind, "beat");
  const built = press(nav, arch, "next");
  assert.equal(built.node, "sc-arch");
  assert.equal(built.beat, 1);
  // Left takes the build back before it leaves the scene.
  assert.deepEqual(nav.directions(built).back, { kind: "beat", beat: 0 });
  const unbuilt = press(nav, built, "back");
  assert.equal(unbuilt.node, "sc-arch");
  assert.equal(unbuilt.beat, 0);
  assert.equal(
    nav.directions(unbuilt).back?.kind,
    "scene",
    "at the first build, Left goes to the place before",
  );
  assert.equal(press(nav, unbuilt, "back").node, "s-cover");
  assert.equal(press(nav, built, "next").node, "sc-demo");
  // At the start nothing is before.
  assert.equal(nav.directions(cover).back, null);
  assert.equal(press(nav, cover, "back"), cover);
});

test("Down enters the scene's first detour, then the detour's own, else the next one; Up comes back", () => {
  const nav = createNavigator(manifest("concept"));
  const overview = press(nav, nav.start(), "next");
  assert.equal(overview.node, "s-overview");
  const here = nav.directions(overview);
  assert.equal(here.anchor, "s-overview");
  assert.deepEqual(
    here.detours.map((d) => d.edgeId),
    ["cn-arch", "cn-engine"],
  );
  assert.equal(here.detour, -1);
  assert.equal(here.down?.edgeId, "cn-arch");
  assert.equal(here.down?.label, "Explore the architecture");
  assert.equal(here.up, null, "on the route nothing is above");

  const arch = press(nav, overview, "down");
  assert.equal(arch.node, "s-arch");
  assert.equal(arch.stack.length, 1);
  const inArch = nav.directions(arch);
  assert.equal(inArch.anchor, "s-overview");
  assert.equal(inArch.detour, 0);
  // DG-442, owner decision 2026-11-23: s-arch has detours of its own, so Down goes deeper.
  assert.equal(
    inArch.down?.edgeId,
    "cn-security",
    "Down enters the detour's own first detour",
  );
  assert.deepEqual(inArch.up, { kind: "scene", to: "s-overview" });

  const security = press(nav, arch, "down");
  assert.equal(security.node, "s-security");
  assert.equal(security.stack.length, 2, "a deeper detour adds a frame");
  assert.equal(security.stack[1].origin, "s-arch");
  assert.equal(security.stack[1].via, "cn-security");
  const inSecurity = nav.directions(security);
  assert.equal(inSecurity.anchor, "s-arch");
  assert.equal(inSecurity.detour, 0);
  assert.equal(
    inSecurity.down?.edgeId,
    "cn-see-demo",
    "with no detour of its own, Down goes to the next detour",
  );
  assert.deepEqual(inSecurity.up, { kind: "scene", to: "s-arch" });

  const demo = press(nav, security, "down");
  assert.equal(demo.node, "s-demo");
  assert.equal(demo.stack.length, 2, "a sibling replaces the detour");
  assert.equal(demo.stack[1].via, "cn-see-demo");
  const inDemo = nav.directions(demo);
  assert.equal(inDemo.detour, 1);
  assert.equal(inDemo.down, null, "no detour after the last one");
  assert.equal(inDemo.up?.kind, "detour");
  assert.equal(inDemo.up?.detour.edgeId, "cn-security");
  assert.equal(press(nav, demo, "down"), demo);

  const backUp = press(nav, demo, "up");
  assert.equal(backUp.node, "s-security");
  assert.equal(backUp.stack[1].via, "cn-security");
  const archAgain = press(nav, backUp, "up");
  assert.equal(archAgain.node, "s-arch");
  assert.equal(archAgain.stack.length, 1);
  const home = press(nav, archAgain, "up");
  assert.equal(home.node, "s-overview");
  assert.equal(home.stack.length, 0);
  assert.equal(home.routeIndex, overview.routeIndex);

  // The scene's other detour is a sibling: Up from it goes to the previous one.
  const engine = nav.explore(overview, "cn-engine");
  const inEngine = nav.directions(engine);
  assert.equal(inEngine.detour, 1);
  assert.equal(inEngine.up?.kind, "detour");
  assert.equal(inEngine.up?.detour.edgeId, "cn-arch");
  const archFromEngine = press(nav, engine, "up");
  assert.equal(archFromEngine.node, "s-arch");
  assert.equal(archFromEngine.stack.length, 1);
  assert.equal(archFromEngine.stack[0].via, "cn-arch");
});

test("Right at the end of a detour returns to the scene it hangs from", () => {
  const nav = createNavigator(manifest("concept"));
  const overview = press(nav, nav.start(), "next");
  const arch = press(nav, overview, "down");
  assert.equal(nav.directions(arch).next.kind, "return");
  assert.equal(nav.directions(arch).next.to, "s-overview");
  const back = press(nav, arch, "next");
  assert.equal(back.node, "s-overview");
  assert.equal(back.stack.length, 0);
  // From the sibling too: one clicker button gets back on the route.
  assert.equal(
    press(nav, nav.explore(overview, "cn-engine"), "next").node,
    "s-overview",
  );
  assert.equal(press(nav, back, "next").node, "s-value");
});

test("a section detour of several scenes: Right moves through it, then back to the scene it hangs from", () => {
  const nav = createNavigator(manifest("origins"));
  const b = press(nav, nav.start(), "next");
  assert.equal(b.node, "s-b");
  assert.deepEqual(
    nav.directions(b).detours.map((d) => d.edgeId),
    ["cn-b-gov", "cn-b-side"],
  );
  const why = press(nav, b, "down");
  assert.equal(why.node, "in-gov/s-why");
  const how = press(nav, why, "next");
  assert.equal(how.node, "in-gov/s-how");
  assert.equal(how.stack.length, 1, "still in the detour");
  assert.equal(nav.directions(how).anchor, "s-b");
  // DG-442: s-how has a detour of its own, so Down goes deeper there.
  assert.equal(nav.directions(how).down?.edgeId, "in-gov/cn-live");
  assert.equal(nav.directions(how).next.kind, "return");
  const home = press(nav, how, "next");
  assert.equal(home.node, "s-b");
  assert.equal(home.stack.length, 0);
  const live = press(nav, how, "down");
  assert.equal(live.node, "s-end");
  assert.equal(live.stack.length, 2);
  // Down from the section's first scene (no detour of its own) goes to s-b's next detour.
  assert.equal(nav.directions(why).down?.edgeId, "cn-b-side");
  const side = press(nav, why, "down");
  assert.equal(side.node, "s-side");
  assert.equal(side.stack[0].via, "cn-b-side");
});

test("a link leaves the line for another scene and does not return", () => {
  const nav = createNavigator(manifest("branch"));
  const cover = nav.start();
  const link = nav.directions(cover).link;
  assert.equal(link?.edgeId, "cn-2");
  assert.equal(link?.to, "s-end");
  assert.equal(link?.label, "Short path");
  assert.equal(link?.routeIndex, 3);
  const end = press(nav, cover, "link");
  assert.equal(end.node, "s-end");
  assert.equal(end.stack.length, 0, "a jump pushes no frame");
  assert.equal(nav.directions(end).up, null, "nothing to return to");
  assert.equal(nav.directions(end).link, null);
  assert.equal(press(nav, end, "link"), end);
  // Inside a detour, the link leaves the detour too.
  const origins = createNavigator(manifest("origins"));
  const side = press(origins, origins.start(), "next", "down", "down");
  assert.equal(side.node, "s-side");
  assert.equal(origins.directions(side).link?.edgeId, "cn-side-end");
  const jumped = press(origins, side, "link");
  assert.equal(jumped.node, "s-end");
  assert.equal(jumped.stack.length, 0);
});

test("Down past the detour limit does not open another one", () => {
  const nav = createNavigator(manifest("concept"));
  let s = press(nav, nav.start(), "next");
  const deep = {
    ...s,
    stack: Array.from({ length: MAX_FRAMES }, () => ({
      origin: "s-open",
      beat: 0,
      routeIndex: 0,
      via: null,
    })),
  };
  assert.equal(nav.directions(deep).down, null);
  const refused = nav.move(deep, "down");
  assert.equal(refused.node, deep.node);
  assert.equal(refused.stack, deep.stack);
  assert.equal(refused.notice?.message, DETOUR_LIMIT_MESSAGE);
  s = press(nav, s, "down");
  assert.equal(s.node, "s-arch");
});

test("Left runs along the route also when a deep link opened the story mid-route", () => {
  const nav = createNavigator(manifest("branch"));
  // Opened at the third stop with no history: Left goes to the second stop at its last build.
  const demo = nav.enterDeepLink("#story/branch/sc-demo");
  assert.equal(demo.history.length, 0);
  assert.deepEqual(nav.directions(demo).back, {
    kind: "scene",
    to: "sc-arch",
    beat: 1,
  });
  const arch = press(nav, demo, "back");
  assert.equal(arch.node, "sc-arch");
  assert.equal(arch.beat, 1, "the previous stop reads fully built");
  assert.equal(arch.routeIndex, 1);
  assert.equal(arch.history.length, 0, "Left leaves no history behind");
  // Left keeps running back, builds first, to the first stop, where it stops.
  const cover = press(nav, arch, "back", "back");
  assert.equal(cover.node, "s-cover");
  assert.equal(cover.routeIndex, 0);
  assert.equal(nav.directions(cover).back, null);
  assert.equal(press(nav, cover, "back"), cover);
  // A deep link to the first stop has nothing before it.
  const first = nav.enterDeepLink("#story/branch/s-cover");
  assert.equal(nav.directions(first).back, null);
  // A scene off the route (a detour opened by a deep link) has no route to run back along.
  const lineage = nav.enterDeepLink("#story/branch/sc-lineage");
  assert.equal(nav.directions(lineage).back, null);
});

test("Left along the route walks back through sections, into the previous section's last scene", () => {
  const nav = createNavigator(manifest("host"));
  const mid = nav.enterDeepLink("#story/host/s-mid");
  assert.equal(nav.directions(mid).back?.to, "in-first/s-how");
  const how = press(nav, mid, "back");
  assert.equal(how.node, "in-first/s-how");
  assert.equal(how.routeIndex, 1);
  // Inside a section, the scene before in the section.
  assert.equal(press(nav, how, "back").node, "in-first/s-why");
  assert.equal(press(nav, how, "back", "back").node, "s-open");
  // From a section's first scene, the previous stop; into a nested section, its last scene.
  const intro = nav.enterDeepLink("#story/host/in-plat/s-p-intro");
  assert.equal(press(nav, intro, "back").node, "s-mid");
  const wrap = nav.enterDeepLink("#story/host/in-plat/s-p-wrap");
  assert.equal(press(nav, wrap, "back").node, "in-plat/in-pgov/s-how");
  // History, when there is one, still decides.
  const walked = press(nav, nav.start(), "next", "next", "next");
  assert.equal(walked.node, "s-mid");
  assert.equal(press(nav, walked, "back").history.length, 2);
});

test("Left inside a detour with no history returns to the scene it hangs from", () => {
  const nav = createNavigator(manifest("concept"));
  const overview = nav.enterDeepLink("#story/concept/s-overview");
  assert.equal(nav.directions(overview).back?.to, "s-open");
  const arch = { ...press(nav, overview, "down"), history: [] };
  assert.deepEqual(nav.directions(arch).back, {
    kind: "scene",
    to: "s-overview",
    beat: 0,
  });
  const home = press(nav, arch, "back");
  assert.equal(home.node, "s-overview");
  assert.equal(home.stack.length, 0);
});

test("a detour that continues onto a stop of the route rejoins the route there (DG-442)", () => {
  const authored = manifest("concept");
  // s-engine, a detour of s-overview, continues onto s-value, the route's next stop.
  const nav = createNavigator({
    ...authored,
    connections: [
      ...authored.connections,
      {
        id: "cn-engine-on",
        from: "s-engine",
        to: "s-value",
        meaning: "continue",
        label: null,
        via: null,
      },
    ],
  });
  const overview = press(nav, nav.start(), "next");
  const engine = nav.explore(overview, "cn-engine");
  const next = nav.directions(engine).next;
  assert.equal(next.to, "s-value");
  assert.equal(next.routeIndex, 2, "the stop it rejoins");
  assert.equal(next.rejoins, true);
  const value = press(nav, engine, "next");
  assert.equal(value.node, "s-value");
  assert.equal(value.stack.length, 0, "the detour is left");
  assert.equal(value.routeIndex, 2);
  const here = nav.directions(value);
  assert.equal(here.up, null, "on the route nothing is above");
  assert.equal(here.detour, -1);
  assert.equal(here.next.to, "s-demo", "Right goes on along the route");
  assert.equal(press(nav, value, "next").node, "s-demo");
  assert.equal(press(nav, value, "up"), value);
  // A detour that continues to another scene of its own stays a detour.
  const own = createNavigator({
    ...authored,
    connections: [
      ...authored.connections,
      {
        id: "cn-engine-more",
        from: "s-engine",
        to: "s-query",
        meaning: "continue",
        label: null,
        via: null,
      },
    ],
  });
  const ownEngine = own.explore(press(own, own.start(), "next"), "cn-engine");
  const query = press(own, ownEngine, "next");
  assert.equal(query.node, "s-query");
  assert.equal(query.stack.length, 1, "still in the detour");
  assert.equal(own.directions(query).next.rejoins, undefined);
});

test("after coming up from a detour, Left goes on back along the route (DG-442)", () => {
  const nav = createNavigator(manifest("concept"));
  const open = nav.start();
  const overview = press(nav, open, "next");
  // Up out of the detour.
  const up = press(nav, overview, "down", "up");
  assert.equal(up.node, "s-overview");
  assert.equal(up.stack.length, 0);
  assert.deepEqual(nav.directions(up).back, {
    kind: "scene",
    to: "s-open",
    beat: 0,
  });
  const left = press(nav, up, "back");
  assert.equal(left.node, "s-open", "the scene before, not the detour again");
  assert.equal(left.stack.length, 0);
  // Right ran out of the detour: the same.
  const ran = press(nav, overview, "down", "next");
  assert.equal(ran.node, "s-overview");
  assert.equal(press(nav, ran, "back").node, "s-open");
  // Up out of a deeper detour: Left goes back from the detour it came up into, as before.
  const security = press(nav, overview, "down", "down");
  const arch = press(nav, security, "up");
  assert.equal(arch.node, "s-arch");
  assert.equal(press(nav, arch, "back").node, "s-overview");
  // Opened mid-route with no history: up from a detour, Left still runs back along the route.
  const deep = nav.enterDeepLink("#story/concept/s-overview");
  const deepUp = press(nav, deep, "down", "up");
  assert.equal(press(nav, deepUp, "back").node, "s-open");
  // Left inside a detour still goes to the place seen before it.
  assert.equal(press(nav, overview, "down", "back").node, "s-overview");
});
