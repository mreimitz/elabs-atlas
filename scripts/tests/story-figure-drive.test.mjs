/**
 * DG-475 milestone 2: an illustration scene's beats drive its live figure
 * (src/story-player/adapters/figure-drive.ts, wired in canvas-scene.tsx), in Node:
 *
 * - each beat's target: a beat without a figure keeps the last earlier figure beat (progress 0
 *   before any), its state included;
 * - one beat forward tweens the progress from the value shown (about 600 ms on frames) and then
 *   names the state; back, a jump, a restore, a deep link, the first beat after entering, and
 *   every move under reduced motion settle at once;
 * - a beat's state is named after its progress (a null name holds rest), and a beat without one
 *   releases every part an earlier beat held;
 * - a figure that attaches (mounted, or mounted again) is settled at the value shown;
 * - `pause` takes the scene's figures off stage; entering again puts them back;
 * - a scene without figure beats keeps the illustration's own steps (the drive drives nothing).
 *
 * The live figure node's side of the stage (disposed off stage, mounted again on entry) is in
 * scripts/tests/illustration-live-host.test.mjs.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-figure-drive.test.mjs
 */
import assert from "node:assert/strict";
import { test, afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  CANVAS_SCENE_IDS,
  canvasSceneManifest,
} from "../../tests/fixtures/story-player/canvas-scenes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;

const noCss = {
  name: "story-figure-drive-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-figure-drive-css" : null),
  load: (id) =>
    id === "\0story-figure-drive-css" ? "export default '';" : null,
};
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [noCss],
    })
  ).module;

const drives = await load("src/story-player/adapters/figure-drive.ts");
const {
  FIGURE_TWEEN_MS,
  createFigureDrive,
  figureBeatTargets,
  figureMove,
  tweenProgress,
} = drives;
const { createIllustrationAdapter } = await load(
  "src/story-player/adapters/illustration.tsx",
);
const { createDiagramAdapter } = await load(
  "src/story-player/adapters/diagram.tsx",
);

/** Frames and time the test moves by hand. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const pending = new Map();
  return {
    request(callback) {
      const id = next++;
      pending.set(id, callback);
      return id;
    },
    cancel(id) {
      pending.delete(id);
    },
    now: () => now,
    pending: () => pending.size,
    /** Advances time by `ms` and runs the frames that were waiting. */
    tick(ms) {
      now += ms;
      const due = [...pending.values()];
      pending.clear();
      for (const callback of due) callback();
    },
    /** Runs frames until none waits (at most `limit`), `ms` apart. */
    run(ms = 16, limit = 200) {
      for (let i = 0; i < limit && pending.size; i++) this.tick(ms);
    },
  };
}

/** A live figure's host contract, recording each call in order. */
function fakeFigure() {
  const calls = [];
  return {
    calls,
    progress(t) {
      calls.push(["progress", t]);
    },
    state(part, name) {
      calls.push(["state", part, name]);
      return true;
    },
    release(part) {
      calls.push(["release", part]);
    },
    /** The last progress it was driven to. */
    at() {
      const last = calls.filter((c) => c[0] === "progress").at(-1);
      return last ? last[1] : undefined;
    },
    clear() {
      calls.length = 0;
    },
  };
}

const LID_OPEN = { part: "lid", name: "open" };
const FIGURES = [
  { progress: 0.25 },
  null,
  { progress: 1, state: LID_OPEN },
  { progress: 0.5 },
  { progress: 1, state: { part: "lid", name: null } },
];

const sceneOf = (id) =>
  canvasSceneManifest().scenes.find((scene) => scene.id === id);
const figureScene = (patch = {}) => ({
  ...sceneOf(CANVAS_SCENE_IDS.illustration),
  beats: FIGURES.length,
  beatIds: ["b-in", "b-hold", "b-open", "b-half", "b-rest"],
  beatFigures: FIGURES,
  ...patch,
});

const setReduced = (on) => {
  if (on) document.documentElement.setAttribute("data-motion-pref", "reduced");
  else document.documentElement.setAttribute("data-motion-pref", "full");
};
afterEach(() => setReduced(false));
setReduced(false);

test("a beat without a figure keeps the last figure beat's, progress 0 before any", () => {
  assert.deepEqual(figureBeatTargets(FIGURES), [
    { progress: 0.25, state: null },
    { progress: 0.25, state: null },
    { progress: 1, state: LID_OPEN },
    { progress: 0.5, state: null },
    { progress: 1, state: { part: "lid", name: null } },
  ]);
  assert.deepEqual(figureBeatTargets([null, { progress: 0.6 }, null], 4), [
    { progress: 0, state: null },
    { progress: 0.6, state: null },
    { progress: 0.6, state: null },
    { progress: 0.6, state: null },
  ]);
  // The state is carried with the progress.
  assert.deepEqual(
    figureBeatTargets([{ progress: 1, state: LID_OPEN }, null])[1],
    {
      progress: 1,
      state: LID_OPEN,
    },
  );
});

test("only one beat forward on a shown stage with motion on tweens; every other move settles", () => {
  const on = { entering: false, reduced: false };
  assert.equal(figureMove(2, 3, on), "tween");
  assert.equal(figureMove(3, 2, on), "settle", "back");
  assert.equal(figureMove(0, 2, on), "settle", "a jump");
  assert.equal(figureMove(2, 2, on), "settle", "the same beat");
  assert.equal(
    figureMove(2, 3, { ...on, entering: true }),
    "settle",
    "entering",
  );
  assert.equal(figureMove(2, 3, { ...on, reduced: true }), "settle", "reduced");
  assert.equal(FIGURE_TWEEN_MS, 600);
  assert.equal(tweenProgress(0.2, 0.8, 0), 0.2);
  assert.equal(tweenProgress(0.2, 0.8, FIGURE_TWEEN_MS), 0.8);
  assert.equal(
    tweenProgress(0.2, 0.8, 300),
    0.5,
    "eased, half way at the middle",
  );
  let last = 0.2;
  for (let t = 50; t < FIGURE_TWEEN_MS; t += 50) {
    const value = tweenProgress(0.2, 0.8, t);
    assert.ok(value > last && value < 0.8, `rises at ${t} ms`);
    last = value;
  }
});

test("a tween runs on frames from the value shown, then names the beat's state", () => {
  const clock = fakeClock();
  const drive = createFigureDrive(clock);
  const figure = fakeFigure();
  drive.attach(figure);
  drive.show({ progress: 0.25, state: null }, "settle");
  assert.deepEqual(figure.calls, [["progress", 0.25]]);
  figure.clear();
  drive.show({ progress: 1, state: LID_OPEN }, "tween");
  assert.deepEqual(figure.calls, [], "nothing moves before the first frame");
  assert.equal(drive.tweening(), true);
  clock.tick(150);
  const early = figure.at();
  assert.ok(early > 0.25 && early < 1, `part way: ${early}`);
  assert.equal(
    figure.calls.some((c) => c[0] === "state"),
    false,
    "the state waits for the end of the tween",
  );
  clock.tick(300);
  assert.ok(figure.at() > early);
  clock.tick(200);
  assert.equal(drive.tweening(), false);
  assert.deepEqual(figure.calls.slice(-2), [
    ["progress", 1],
    ["state", "lid", "open"],
  ]);
  assert.equal(drive.shown(), 1);
});

test("a settle is at once: progress first, then the state; a beat without one releases the hold", () => {
  const drive = createFigureDrive(fakeClock());
  const figure = fakeFigure();
  drive.attach(figure);
  drive.show({ progress: 1, state: LID_OPEN }, "settle");
  assert.deepEqual(figure.calls, [
    ["progress", 1],
    ["state", "lid", "open"],
  ]);
  figure.clear();
  drive.show({ progress: 0.5, state: null }, "settle");
  assert.deepEqual(figure.calls, [
    ["progress", 0.5],
    ["release", "lid"],
  ]);
  figure.clear();
  drive.show({ progress: 0.4, state: null }, "settle");
  assert.deepEqual(figure.calls, [["progress", 0.4]], "nothing left to let go");
  // A beat whose state is null holds the part at rest: no release, and the hold is kept.
  drive.show({ progress: 1, state: LID_OPEN }, "settle");
  figure.clear();
  const REST = { part: "lid", name: null };
  drive.show({ progress: 1, state: REST }, "settle");
  assert.deepEqual(figure.calls, [
    ["progress", 1],
    ["state", "lid", null],
  ]);
  const late = fakeFigure();
  drive.attach(late);
  assert.deepEqual(
    late.calls,
    [
      ["progress", 1],
      ["state", "lid", null],
    ],
    "a figure mounted later is held at rest too",
  );
  figure.clear();
  drive.show({ progress: 0.8, state: null }, "settle");
  assert.deepEqual(
    figure.calls,
    [
      ["progress", 0.8],
      ["release", "lid"],
    ],
    "the rest hold is released by a beat without a state",
  );
});

test("a settle during a tween ends it at once", () => {
  const clock = fakeClock();
  const drive = createFigureDrive(clock);
  const figure = fakeFigure();
  drive.attach(figure);
  drive.show({ progress: 0, state: null }, "settle");
  drive.show({ progress: 1, state: null }, "tween");
  clock.tick(100);
  drive.show({ progress: 0.3, state: null }, "settle");
  assert.equal(drive.tweening(), false);
  assert.equal(clock.pending(), 0);
  assert.equal(figure.at(), 0.3);
});

test("a figure that attaches is settled at the value shown, with the held state", () => {
  const drive = createFigureDrive(fakeClock());
  drive.show({ progress: 1, state: LID_OPEN }, "settle");
  const figure = fakeFigure();
  const detach = drive.attach(figure);
  assert.deepEqual(figure.calls, [
    ["progress", 1],
    ["state", "lid", "open"],
  ]);
  detach();
  figure.clear();
  drive.show({ progress: 0.2, state: null }, "settle");
  assert.deepEqual(figure.calls, [], "a detached figure is not driven");
  // Without a beat's figure (a scene with no figure beats) an attached figure is left alone.
  const free = fakeFigure();
  createFigureDrive(fakeClock()).attach(free);
  assert.deepEqual(free.calls, []);
});

test("leaving the stage tells the figure node, and a tween cut short comes back settled", () => {
  const clock = fakeClock();
  const drive = createFigureDrive(clock);
  let told = 0;
  drive.subscribe(() => told++);
  const figure = fakeFigure();
  const detach = drive.attach(figure);
  drive.show({ progress: 0, state: null }, "settle");
  drive.show({ progress: 1, state: LID_OPEN }, "tween");
  clock.tick(100);
  drive.setStage(false);
  detach(); // the node disposes its live figure
  assert.equal(drive.onStage(), false);
  assert.equal(told, 1);
  assert.equal(drive.tweening(), false);
  drive.setStage(false);
  assert.equal(told, 1, "told once per change");
  drive.setStage(true);
  assert.equal(told, 2);
  const again = fakeFigure();
  drive.attach(again);
  assert.equal(again.at(), 1, "mounted again at the beat's settled value");
});

test("a figure's host element carries the drive's value while driven, read-only, and loses it when let go", () => {
  const clock = fakeClock();
  const drive = createFigureDrive(clock);
  const host = document.createElement("div");
  const mark = () => ({
    progress: host.getAttribute("data-figure-progress"),
    state: host.getAttribute("data-figure-state"),
  });
  // Without a beat's figure nothing is driven, so nothing is shown.
  const free = createFigureDrive(fakeClock());
  const freeHost = document.createElement("div");
  free.attach(fakeFigure(), freeHost);
  assert.equal(freeHost.hasAttribute("data-figure-progress"), false);
  drive.show({ progress: 0.3, state: null }, "settle");
  const detach = drive.attach(fakeFigure(), host);
  assert.deepEqual(mark(), { progress: "0.3", state: null }, "as it attaches");
  // One beat forward: each frame shows the tween's value, then the beat's.
  drive.show({ progress: 1, state: null }, "tween");
  clock.tick(150);
  const part = Number(mark().progress);
  assert.ok(part > 0.3 && part < 1, `part way: ${part}`);
  clock.run();
  assert.deepEqual(mark(), { progress: "1", state: null });
  drive.show({ progress: 1, state: { part: "lid", name: "lift" } }, "settle");
  assert.deepEqual(mark(), { progress: "1", state: "lid:lift" });
  drive.show({ progress: 1, state: { part: "lid", name: null } }, "settle");
  assert.deepEqual(mark(), { progress: "1", state: "lid:rest" });
  drive.show({ progress: 0.3, state: null }, "settle");
  assert.deepEqual(
    mark(),
    { progress: "0.3", state: null },
    "a beat without a state lets go",
  );
  assert.equal(drives.figureProgressMark(1 / 3), "0.3333");
  detach();
  assert.deepEqual(mark(), { progress: null, state: null }, "let go: gone");
  const again = document.createElement("div");
  drive.attach(fakeFigure(), again);
  assert.equal(again.getAttribute("data-figure-progress"), "0.3");
  drive.dispose();
  assert.equal(again.hasAttribute("data-figure-progress"), false, "disposed");
});

/** An illustration adapter on a fake clock, with a stand-in figure attached. */
function figureAdapter(scene = figureScene()) {
  const clock = fakeClock();
  const adapter = createIllustrationAdapter(scene, {
    load: async () => ({ source: "", path: "atlas:managed:figure" }),
    providers: (children) => children,
    figureClock: clock,
  });
  const figure = fakeFigure();
  adapter.figure.attach(figure);
  return { adapter, clock, figure };
}

test("a scene with figure beats takes the story's beats, not the illustration's steps", () => {
  const { adapter } = figureAdapter();
  assert.equal(adapter.beats.count(), 5);
  assert.deepEqual(adapter.beatIds(), [
    "b-in",
    "b-hold",
    "b-open",
    "b-half",
    "b-rest",
  ]);
  assert.equal(adapter.caption(), null);
  adapter.dispose();
  // Without `beatFigures` (or with none named) the illustration's steps stay the beats.
  for (const scene of [
    sceneOf(CANVAS_SCENE_IDS.illustration),
    figureScene({ beatFigures: [null, null] }),
  ]) {
    const { adapter: plain, figure } = figureAdapter(scene);
    plain.focus();
    plain.beats.goTo(2);
    assert.equal(plain.beats.count(), Math.max(1, scene.beats ?? 1));
    assert.deepEqual(
      figure.calls,
      [],
      "no figure beats: the figure plays by itself",
    );
    assert.equal(plain.figure.shown(), null);
    plain.dispose();
  }
});

test("stepping forward tweens; back, a jump, a restore and a deep link settle at once", () => {
  const { adapter, clock, figure } = figureAdapter();
  adapter.focus();
  assert.equal(figure.at(), 0.25, "entering settles at the first beat");
  figure.clear();
  // Beat 1 names no figure: the figure stays at beat 0's value.
  adapter.beats.next();
  clock.run();
  assert.ok(figure.calls.every((c) => c[0] === "progress" && c[1] === 0.25));
  figure.clear();
  adapter.beats.next();
  assert.deepEqual(figure.calls, [], "one beat forward waits for frames");
  clock.tick(200);
  assert.ok(figure.at() > 0.25 && figure.at() < 1);
  clock.run();
  assert.deepEqual(figure.calls.slice(-2), [
    ["progress", 1],
    ["state", "lid", "open"],
  ]);
  figure.clear();
  adapter.beats.previous();
  assert.deepEqual(
    figure.calls,
    [
      ["progress", 0.25],
      ["release", "lid"],
    ],
    "back settles at once and releases the hold",
  );
  assert.equal(clock.pending(), 0);
  figure.clear();
  adapter.beats.goTo(4);
  assert.equal(figure.at(), 1, "a jump settles at once");
  assert.equal(clock.pending(), 0);
  // A restore settles, even one beat forward of the beat shown.
  adapter.beats.goTo(2);
  figure.clear();
  adapter.restore({
    kind: "canvas",
    scene: adapter.capture().scene,
    beat: 3,
    viewport: null,
  });
  assert.equal(figure.at(), 0.5);
  assert.equal(clock.pending(), 0);
  adapter.dispose();
  // A deep link into a new scene at beat 1 settles too (the runtime calls goTo, then focus).
  const linked = figureAdapter();
  linked.adapter.beats.goTo(1);
  linked.adapter.focus();
  assert.equal(linked.figure.at(), 0.25);
  assert.equal(linked.clock.pending(), 0);
  linked.adapter.dispose();
});

test("under reduced motion one beat forward settles at once", () => {
  setReduced(true);
  const { adapter, clock, figure } = figureAdapter();
  adapter.focus();
  adapter.beats.goTo(1);
  figure.clear();
  adapter.beats.next();
  assert.deepEqual(figure.calls, [
    ["progress", 1],
    ["state", "lid", "open"],
  ]);
  assert.equal(clock.pending(), 0);
  adapter.dispose();
});

test("pause takes the figure off stage; entering again settles it at the beat", () => {
  const { adapter, clock, figure } = figureAdapter();
  adapter.focus();
  adapter.beats.goTo(1);
  adapter.beats.next();
  clock.tick(100);
  assert.equal(adapter.figure.onStage(), true);
  adapter.pause();
  assert.equal(adapter.figure.onStage(), false, "off stage, the figure stops");
  assert.equal(clock.pending(), 0, "no tween runs off stage");
  // Entered again by Return at the same beat (restore, then focus): settled, no tween.
  figure.clear();
  adapter.restore(adapter.capture());
  adapter.focus();
  assert.equal(adapter.figure.onStage(), true);
  assert.deepEqual(figure.calls, [
    ["progress", 1],
    ["state", "lid", "open"],
  ]);
  // Entered by Continue (focus only): back to the first beat, settled.
  adapter.pause();
  figure.clear();
  adapter.focus();
  assert.equal(adapter.figure.onStage(), true);
  assert.equal(figure.at(), 0.25);
  assert.equal(clock.pending(), 0);
  // Entered at beat 1 by the runtime (goTo, then focus) right after leaving: no tween either.
  adapter.pause();
  adapter.beats.goTo(1);
  assert.equal(clock.pending(), 0);
  adapter.dispose();
});

test("every canvas scene takes its live figures off stage when it is left", () => {
  const diagram = createDiagramAdapter(sceneOf(CANVAS_SCENE_IDS.diagram), {
    load: async () => ({ source: "", path: "atlas:managed:diagram" }),
    providers: (children) => children,
  });
  diagram.focus();
  assert.equal(diagram.figure.onStage(), true);
  diagram.pause();
  assert.equal(diagram.figure.onStage(), false);
  diagram.focus();
  assert.equal(diagram.figure.onStage(), true);
  diagram.dispose();
});
