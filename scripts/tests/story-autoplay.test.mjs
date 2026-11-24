/**
 * DG-371: the story plays by itself (RS-32 autoplay contract, owner decisions 2026-11-24).
 *
 * - The compiler reports a duration outside whole seconds 1 to 300 as warning L-414, on a slide
 *   header (`duration=`) and on a native scene (`duration:`); fixture `autoplay/durations.*`.
 * - The pure resolver sends a valid scene duration and the story's `defaults.duration`, leaves an
 *   invalid one out, and the result is a valid StoryManifest.
 * - The timing rule (src/story-player/autoplay/timing.ts) plays each case of
 *   `autoplay/timing.cases.json`: the scene, then the story default, else 8 seconds, shared
 *   equally over the scene's presses, at least one second each.
 * - `&autoplay` plays once, `&autoplay=loop` loops; any other part is not autoplay.
 * - The controller (src/story-player/autoplay/autoplay-controller.ts), on a fake clock: each press
 *   gets its share, Continue only, it stops on the route's last stop or starts again with loop,
 *   pause keeps the time left, an arrow step starts the timer again.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-autoplay.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
// Namespace imports, so the file links on a base without this item's exports and each test that
// needs one fails on its own (the fail-without-fix proof).
import * as resolution from "../../server/managed/story-resolution.mjs";
import * as compile from "../../server/managed/story-compile.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const REWORK = `${root}tests/fixtures/stories-rework/`;
const read = (path) => readFileSync(`${REWORK}${path}`, "utf8");
const load = async (path) => {
  try {
    return (
      await runnerImport(`${root}${path}`, {
        root,
        configFile: false,
        logLevel: "error",
      })
    ).module;
  } catch {
    return {};
  }
};
const timing = await load("src/story-player/autoplay/timing.ts");
const controllerModule = await load(
  "src/story-player/autoplay/autoplay-controller.ts",
);
const { createNavigator } = await load("src/story-player/navigation.ts");

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ASSETS = new Map();
const ws = (text) =>
  text.replace(/ws\/(fixture-[\w-]+)/g, (_, key) => {
    if (!ASSETS.has(key)) ASSETS.set(key, uuid(500 + ASSETS.size));
    return `ws/${ASSETS.get(key)}`;
  });
const lookup = async ({ documentId, kind }) =>
  kind === "story"
    ? null
    : {
        status: "published",
        target: {
          documentId,
          revisionId: uuid(700),
          publicationId: uuid(701),
        },
      };
const resolve = (text) =>
  resolution.resolveStory({
    root: {
      documentId: uuid(1),
      revisionId: uuid(2),
      publicationId: uuid(3),
      text: ws(text),
    },
    lookup,
    design: null,
  });
const schemaChecked = (out) => {
  const { usage: _usage, ...rest } = out;
  return validateManagedModel("StoryManifest", {
    story: uuid(1),
    revisionId: uuid(2),
    resolvedAt: "2026-11-24T00:00:00.000Z",
    ...rest,
  });
};

const DURATIONS = read("autoplay/durations.md");
const EXPECTED = JSON.parse(read("autoplay/durations.expected.json"));
const CASES = JSON.parse(read("autoplay/timing.cases.json")).cases;

test("a duration outside whole seconds 1 to 300 is warning L-414, on a slide and on a scene", () => {
  const found = compile
    .compilePresentation(DURATIONS, null, null)
    .diagnostics.filter((d) => d.code === "L-414")
    .map((d) => ({
      code: d.code,
      severity: d.severity,
      slide: d.slide,
      element: d.element,
      line: d.range?.line,
    }));
  assert.deepEqual(found, EXPECTED.diagnostics);
});

test("the manifest carries each valid duration and the story default, never an invalid one", async () => {
  const out = await resolve(DURATIONS);
  assert.deepEqual(out.defaults, EXPECTED.defaults);
  const sent = Object.fromEntries(
    out.scenes
      .filter((scene) => scene.id in EXPECTED.sceneDurations)
      .map((scene) => [scene.id, scene.duration ?? null]),
  );
  assert.deepEqual(sent, EXPECTED.sceneDurations);
  assert.doesNotThrow(() => schemaChecked(out));

  assert.equal(typeof timing.sceneSeconds, "function", "timing.ts exists");
  const played = Object.fromEntries(
    out.scenes
      .filter((scene) => scene.id in EXPECTED.playedSeconds)
      .map((scene) => [scene.id, timing.sceneSeconds(scene, out.defaults)]),
  );
  assert.deepEqual(played, EXPECTED.playedSeconds);
});

test("each timing case: the scene, the story default, else 8 seconds, shared over the presses", () => {
  assert.equal(typeof timing.pressMilliseconds, "function", "timing.ts exists");
  for (const c of CASES) {
    const seconds = timing.sceneSeconds(c.scene, c.defaults ?? undefined);
    assert.equal(seconds, c.expect.sceneSeconds, c.name);
    const ms = timing.pressMilliseconds(seconds, c.presses);
    for (const expected of c.expect.pressSeconds)
      assert.ok(
        Math.abs(ms / 1000 - expected) < 0.001,
        `${c.name}: ${ms} ms, expected ${expected} s`,
      );
  }
});

test("&autoplay plays once, &autoplay=loop loops, anything else is not autoplay", () => {
  assert.equal(typeof timing.autoplayOf, "function", "timing.ts exists");
  assert.deepEqual(timing.autoplayOf("#story/x&autoplay"), { loop: false });
  assert.deepEqual(timing.autoplayOf("#story/x/s-open&autoplay=loop"), {
    loop: true,
  });
  assert.deepEqual(timing.autoplayOf("#story/x&route=rt-tech&autoplay"), {
    loop: false,
  });
  for (const hash of [
    "#story/x",
    "#story/x&autoplayed",
    "#story/x&autoplay=yes",
    "#story/x&present",
  ])
    assert.equal(timing.autoplayOf(hash), null, hash);
  assert.equal(timing.isAutoplayHash("#story/x&autoplay"), true);
  assert.equal(timing.isAutoplayHash("#doc/x&autoplay"), false);
});

/** A presenter session over the real navigator: continue, back and show move the state. */
function fakeSession(manifest, initial) {
  const nav = createNavigator(manifest);
  let state = initial ?? nav.start();
  let snap = { state, busy: false, ended: false, unavailable: false };
  const listeners = new Set();
  const set = (next) => {
    state = next;
    snap = { ...snap, state };
    for (const listener of listeners) listener();
  };
  return {
    calls: [],
    nav: () => nav,
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async start() {},
    async continue() {
      this.calls.push("continue");
      set(nav.next(state));
    },
    async back() {
      this.calls.push("back");
      set(nav.back(state));
    },
    async show(key) {
      this.calls.push(`show:${key}`);
      set(nav.jump(state, key));
    },
  };
}
function fakeClock() {
  let now = 0;
  let timers = [];
  let id = 0;
  return {
    now: () => now,
    setTimeout(callback, ms) {
      timers.push({ id: ++id, at: now + ms, callback });
      return id;
    },
    clearTimeout(handle) {
      timers = timers.filter((t) => t.id !== handle);
    },
    pending: () => timers.map((t) => t.at - now),
    /** Moves time on by ms, running each timer due on the way. */
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const due = timers[0];
        if (!due || due.at > end) break;
        timers = timers.slice(1);
        now = due.at;
        due.callback();
        // Let the controller's awaited session call settle.
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      }
      now = end;
    },
  };
}

test("autoplay gives each stop its seconds, presses Continue, and stops on the route's last stop", async () => {
  assert.equal(
    typeof controllerModule.createAutoplayController,
    "function",
    "autoplay-controller.ts exists",
  );
  const manifest = await resolve(DURATIONS);
  const session = fakeSession(manifest);
  const clock = fakeClock();
  const controller = controllerModule.createAutoplayController({
    session,
    manifest,
    clock,
  });
  await controller.start();
  const path = [session.snapshot().state.node];
  const times = [controller.snapshot().pressMs];
  for (
    let i = 0;
    i < 20 && controller.snapshot().status === "playing";
    i += 1
  ) {
    await clock.advance(controller.snapshot().remainingMs);
    if (controller.snapshot().status !== "playing") break;
    path.push(session.snapshot().state.node);
    times.push(controller.snapshot().pressMs);
  }
  // The default route: s-open, s-overview (20 s), s-value (invalid 301: default 12), s-next.
  assert.deepEqual(
    [...new Set(path)],
    ["s-open", "s-overview", "s-value", "s-next"],
  );
  assert.equal(times[path.indexOf("s-overview")], 20_000);
  assert.ok(
    session.calls.every((call) => call === "continue"),
    "Continue only",
  );
  assert.equal(controller.snapshot().status, "ended");
  assert.equal(
    session.snapshot().state.node,
    "s-next",
    "it stays on the last stop",
  );
  assert.deepEqual(clock.pending(), [], "no timer left");
  controller.dispose();
});

test("with loop, autoplay starts again at the route's first stop", async () => {
  const manifest = await resolve(DURATIONS);
  const nav = createNavigator(manifest);
  const last = nav.jump(nav.start(), "s-next");
  const session = fakeSession(manifest, { ...last, beat: 0 });
  const clock = fakeClock();
  const controller = controllerModule.createAutoplayController({
    session,
    manifest,
    loop: true,
    clock,
  });
  await controller.start();
  // s-next may hold several presses; play until the show.
  for (
    let i = 0;
    i < 10 && !session.calls.some((c) => c.startsWith("show:"));
    i += 1
  )
    await clock.advance(controller.snapshot().remainingMs);
  assert.ok(session.calls.includes("show:s-open"), session.calls.join());
  assert.equal(session.snapshot().state.node, "s-open");
  assert.equal(controller.snapshot().status, "playing");
  controller.dispose();
});

test("pause keeps the time left, resume plays it out, an arrow step starts the timer again", async () => {
  const manifest = await resolve(DURATIONS);
  const nav = createNavigator(manifest);
  const session = fakeSession(manifest, nav.jump(nav.start(), "s-overview"));
  const clock = fakeClock();
  const controller = controllerModule.createAutoplayController({
    session,
    manifest,
    clock,
  });
  await controller.start();
  const press = controller.snapshot().pressMs;
  await clock.advance(press - 3000);
  controller.pause();
  assert.equal(controller.snapshot().status, "paused");
  assert.equal(controller.snapshot().remainingMs, 3000);
  assert.deepEqual(clock.pending(), [], "paused: no timer runs");
  await clock.advance(60_000);
  assert.equal(session.calls.length, 0, "nothing moves while paused");

  controller.toggle();
  assert.equal(controller.snapshot().status, "playing");
  assert.deepEqual(clock.pending(), [3000], "resume plays out the time left");

  const run = controller.snapshot().run;
  await controller.step("next");
  assert.deepEqual(session.calls, ["continue"]);
  assert.ok(controller.snapshot().run > run, "the timer started again");
  assert.deepEqual(clock.pending(), [controller.snapshot().pressMs]);
  await controller.step("back");
  assert.deepEqual(session.calls, ["continue", "back"]);
  assert.equal(session.snapshot().state.node, "s-overview");
  assert.deepEqual(clock.pending(), [controller.snapshot().pressMs]);
  controller.dispose();
  assert.deepEqual(clock.pending(), [], "dispose clears the timer");
});

test("autoplay starts at the address's scene on the address's route, at its entry", async () => {
  const manifest = schemaChecked(await resolve(DURATIONS));
  const nav = createNavigator(manifest);
  const story = `#story/${manifest.story}`;
  const start = controllerModule.autoplayStartState;
  assert.equal(typeof start, "function", "autoplay-controller.ts exists");
  const first = start(nav, `${story}&autoplay`);
  assert.equal(first.node, "s-open");
  assert.equal(first.route, nav.start().route);

  const tech = start(nav, `${story}&route=rt-tech&autoplay`);
  assert.equal(tech.route, "rt-tech");
  assert.equal(tech.node, "s-open");

  const deep = start(nav, `${story}/sc-arch/2&route=rt-tech&autoplay=loop`);
  assert.equal(deep.node, "sc-arch");
  assert.equal(deep.route, "rt-tech");
  assert.equal(
    deep.beat,
    0,
    "a deep link's beat is not kept: it starts at the entry",
  );
});
