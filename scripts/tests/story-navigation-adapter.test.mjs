/**
 * DG-289a, the scene adapter contract and runtime (src/story-player/adapter.ts) driven by the
 * navigation controller over the recording stub adapter (tests/story-player/stub-adapter.ts):
 *
 * - acceptance 6, the lifecycle order (pause → capture on leave, restore → focus on return,
 *   dispose on leaving the adjacent cache);
 * - acceptance 7, a mid-session re-fetch with a scene turned restricted;
 * - the concept §14 cases that need the runtime: resource lifecycle, permission loss, demo
 *   failure.
 *
 * Run: node --test scripts/tests/story-navigation-adapter.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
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
  DEFAULT_ADJACENT_CACHE,
  NO_CAPABILITIES,
  controlsFor,
  createSceneRuntime,
  navigate,
} = await load("src/story-player/adapter.ts");
const {
  UNAVAILABLE_TITLE,
  applyRefetchedManifest,
  createNavigator,
  dropCaptures,
} = await load("src/story-player/navigation.ts");
const { createPlaceholderAdapter } = await load(
  "src/story-player/placeholder-adapter.ts",
);
const { createStubFactory } = await load("tests/story-player/stub-adapter.ts");

const manifest = (name) =>
  JSON.parse(
    readFileSync(
      `${root}tests/fixtures/stories/nav/${name}.manifest.json`,
      "utf8",
    ),
  );

/** A player over one manifest: controller, runtime, stub adapters and a jsdom stage. */
function player(name, { stub = {}, cacheSize, edit } = {}) {
  const m = manifest(name);
  if (edit) edit(m);
  const dom = new JSDOM("<!doctype html><main></main>");
  const doc = dom.window.document;
  const containers = new Map();
  const container = (key) => {
    if (!containers.has(key)) {
      const el = doc.createElement("section");
      el.dataset.scene = key;
      doc.querySelector("main").append(el);
      containers.set(key, el);
    }
    return containers.get(key);
  };
  const factory = createStubFactory(stub);
  const errors = [];
  const runtime = createSceneRuntime({
    manifest: m,
    adapterFor: factory.adapterFor,
    container,
    cacheSize,
    onAdapterError: (...args) => errors.push(args),
  });
  const p = {
    manifest: m,
    nav: createNavigator(m),
    runtime,
    factory,
    errors,
    container,
    doc,
    state: null,
    async start(route) {
      p.state = p.nav.start(route);
      await runtime.enter(p.state, p.nav.adjacent(p.state));
      return p.state;
    },
    async go(operation) {
      p.state = await navigate(runtime, p.nav, p.state, operation);
      return p.state;
    },
  };
  return p;
}

test("acceptance 6: leaving pauses then captures, returning restores before focus without reloading, and a scene leaving the adjacent cache is disposed", async () => {
  const p = player("concept");
  const { factory, nav } = p;
  const overviewView = { camera: { x: 4, zoom: 1.5 } };
  factory.setCapture("s-overview", overviewView);
  await p.start();
  await p.go((c) => nav.next(p.state, { capture: c }));
  assert.equal(p.state.node, "s-overview");
  factory.log.length = 0;
  await p.go((c) => nav.explore(p.state, "cn-arch", { capture: c }));
  assert.equal(p.state.node, "s-arch");
  assert.deepEqual(
    factory.log.map((c) => `${c.key} ${c.call}`),
    [
      "s-overview pause",
      "s-overview capture",
      "s-arch load",
      "s-arch render",
      "s-arch focus",
      // s-open, one step back from the overview, is not one step away from s-arch: evicted.
      "s-open dispose",
    ],
  );
  assert.equal(p.state.stack[0].capture, overviewView);

  factory.log.length = 0;
  await p.go((c) => nav.return(p.state, { capture: c }));
  assert.equal(p.state.node, "s-overview");
  assert.deepEqual(
    factory.log.map((c) => `${c.key} ${c.call}`),
    [
      "s-arch pause",
      "s-arch capture",
      "s-overview restore",
      "s-overview focus",
    ],
  );
  assert.equal(
    factory.log.find((c) => c.call === "restore").arg,
    overviewView,
    "restore receives the captured object itself",
  );
  assert.equal(factory.created.filter((k) => k === "s-overview").length, 1);

  assert.deepEqual(p.runtime.mounted(), ["s-overview", "s-arch"]);

  // Linear A → B → C: A stays cached while it is Back from B, and is disposed at C.
  const linear = player("concept");
  await linear.start();
  await linear.go(() => linear.nav.next(linear.state));
  assert.deepEqual(linear.runtime.mounted(), ["s-overview", "s-open"]);
  assert.ok(!linear.factory.callsOf("s-open").includes("dispose"));
  await linear.go(() => linear.nav.next(linear.state));
  assert.equal(linear.state.node, "s-value");
  assert.deepEqual(linear.factory.callsOf("s-open"), [
    "load",
    "render",
    "focus",
    "pause",
    "capture",
    "dispose",
  ]);
  assert.deepEqual(linear.runtime.mounted(), ["s-value", "s-overview"]);
  assert.equal(DEFAULT_ADJACENT_CACHE, 2);
});

test("DG-367: the scene left stays mounted while it leaves, even when it is not adjacent to the scene entered, and goes at the next step", async () => {
  const p = player("concept");
  const { nav, factory } = p;
  await p.start();
  await p.go((c) => nav.next(p.state, { capture: c }));
  assert.equal(p.state.node, "s-overview");
  // A jump from Scene search or the map, then Back: the scene left is not one step from the
  // scene entered, but the stage still fades it out (its container is the leave layer).
  await p.go((c) => nav.jump(p.state, "s-next", { capture: c }));
  assert.equal(p.state.node, "s-next");
  await p.go(() => nav.back(p.state));
  assert.equal(p.state.node, "s-overview");
  assert.ok(
    !nav.adjacent(p.state).includes("s-next"),
    "the case needs a scene left that is not adjacent",
  );
  assert.ok(
    !factory.callsOf("s-next").includes("dispose"),
    "the scene left is not disposed while it leaves",
  );
  assert.ok(p.runtime.mounted().includes("s-next"));
  // The next step forgets it: the cache stays bounded by what is adjacent.
  await p.go((c) => nav.next(p.state, { capture: c }));
  assert.equal(p.state.node, "s-value");
  assert.equal(factory.callsOf("s-next").at(-1), "dispose");
  assert.ok(!p.runtime.mounted().includes("s-next"));
  assert.ok(p.runtime.mounted().length <= 1 + DEFAULT_ADJACENT_CACHE);
});

test("acceptance 6: the cache size is a parameter; a scene still adjacent but over the cap is disposed, and a return to it mounts it again", async () => {
  const p = player("concept", { cacheSize: 0 });
  const { nav, factory } = p;
  factory.setCapture("s-open", { cam: "open" });
  await p.start();
  await p.go((c) => nav.next(p.state, { capture: c }));
  // s-open is Back from the overview, so adjacent, but the cap of 0 keeps nothing.
  assert.ok(nav.adjacent(p.state).includes("s-open"));
  assert.deepEqual(p.runtime.mounted(), ["s-overview"]);
  assert.equal(factory.callsOf("s-open").at(-1), "dispose");
  factory.log.length = 0;
  await p.go(() => nav.back(p.state));
  assert.equal(p.state.node, "s-open");
  assert.deepEqual(factory.callsOf("s-open"), [
    "load",
    "render",
    'restore({"cam":"open"})',
    "focus",
  ]);
  p.runtime.dispose();
  assert.equal(factory.callsOf("s-open").at(-1), "dispose");
  assert.deepEqual(p.runtime.mounted(), []);
});

test("acceptance 6: a beat inside the scene moves the beat only; a return to a scene at a beat goes to it before restore and focus", async () => {
  const p = player("branch");
  const { nav, factory } = p;
  factory.setCapture("sc-arch", { camera: "engine" });
  await p.start();
  await p.go(() => nav.next(p.state));
  factory.log.length = 0;
  await p.go(() => nav.next(p.state));
  assert.deepEqual([p.state.node, p.state.beat], ["sc-arch", 1]);
  assert.deepEqual(factory.callsOf("sc-arch"), ["beats.goTo(1)"]);
  factory.log.length = 0;
  await p.go((c) => nav.explore(p.state, undefined, { capture: c }));
  await p.go((c) => nav.return(p.state, { capture: c }));
  assert.deepEqual(factory.callsOf("sc-arch"), [
    "pause",
    "capture",
    "beats.goTo(1)",
    'restore({"camera":"engine"})',
    "focus",
  ]);
});

test("concept §14 resource lifecycle: media is paused on leave and nothing plays by itself on return", async () => {
  const p = player("branch");
  const { nav, factory } = p;
  await p.start();
  await p.go(() => nav.next(p.state));
  await p.go(() => nav.explore(p.state));
  await p.go(() => nav.return(p.state));
  const arch = factory.callsOf("sc-arch");
  assert.equal(arch.filter((c) => c === "load").length, 1);
  assert.ok(arch.indexOf("pause") < arch.lastIndexOf("focus"));
  // The adapter contract has no play call: the runtime can only load, render, step, restore,
  // focus, pause, capture and dispose. A return never re-renders.
  const calls = new Set(factory.log.map((c) => c.call));
  for (const call of calls)
    assert.ok(
      [
        "load",
        "render",
        "focus",
        "pause",
        "capture",
        "restore",
        "dispose",
        "beats.goTo",
      ].includes(call),
      call,
    );
  assert.equal(arch.filter((c) => c === "render").length, 1);
  assert.deepEqual(
    controlsFor(factory.adapterFor(p.manifest.scenes[2]).capabilities),
    {
      stepBeats: true,
      keysStayLocal: false,
      outsideExit: false,
      pauseOnLeave: true,
      restoresView: true,
    },
  );
});

test("acceptance 7 and concept §14 permission loss: a re-fetched manifest with scenes turned restricted swaps in the placeholder and drops their captures", async () => {
  const p = player("concept");
  const { nav, factory } = p;
  factory.setCapture("s-overview", { cam: "overview" });
  factory.setCapture("s-arch", { cam: "arch" });
  await p.start();
  await p.go((c) => nav.next(p.state, { capture: c }));
  await p.go((c) => nav.explore(p.state, "cn-arch", { capture: c }));
  await p.go((c) => nav.explore(p.state, "cn-security", { capture: c }));
  assert.deepEqual(
    p.state.stack.map((f) => [f.origin, f.capture]),
    [
      ["s-overview", { cam: "overview" }],
      ["s-arch", { cam: "arch" }],
    ],
  );
  const refetched = structuredClone(p.manifest);
  refetched.scenes = refetched.scenes.map((s) =>
    s.id === "s-arch" || s.id === "s-security"
      ? {
          id: s.id,
          status: "restricted",
          fallback: "Ask the owner for access.",
        }
      : s,
  );
  const { manifest: next, revoked } = applyRefetchedManifest(
    p.manifest,
    refetched,
  );
  assert.deepEqual(revoked.sort(), ["s-arch", "s-security"]);
  factory.log.length = 0;
  await p.runtime.applyManifest(next, revoked);
  // The cached scene and the active one are disposed; the active one shows the placeholder now.
  assert.deepEqual(factory.callsOf("s-arch"), ["dispose"]);
  assert.deepEqual(factory.callsOf("s-security"), ["dispose"]);
  const stage = p.container("s-security");
  assert.equal(
    stage.querySelector(".story-placeholder-title").textContent,
    UNAVAILABLE_TITLE,
  );
  assert.equal(
    stage.querySelector(".story-placeholder-text").textContent,
    "Ask the owner for access.",
  );
  assert.equal(p.doc.activeElement, stage.querySelector(".story-placeholder"));
  assert.ok(
    !stage.textContent.includes("security"),
    "nothing of the source shows",
  );

  // The controller drops the revoked capture; Return lands on the placeholder, with no restore.
  p.state = dropCaptures(p.state, revoked);
  p.nav = createNavigator(next);
  assert.equal(p.state.stack[1].capture, undefined);
  assert.deepEqual(p.state.stack[0].capture, { cam: "overview" });
  factory.log.length = 0;
  await p.go((c) => p.nav.return(p.state, { capture: c }));
  assert.deepEqual([p.state.node, p.state.restore], ["s-arch", undefined]);
  assert.deepEqual(
    factory.log,
    [],
    "no stub adapter is built for a restricted scene",
  );
  assert.equal(
    p.container("s-arch").querySelector(".story-placeholder-title").textContent,
    UNAVAILABLE_TITLE,
  );
  // The readable scenes keep working.
  await p.go((c) => p.nav.return(p.state, { capture: c }));
  assert.equal(p.state.node, "s-overview");
  // s-overview left the cache at s-security (not one step away), so it mounts again.
  assert.deepEqual(factory.callsOf("s-overview"), [
    "load",
    "render",
    'restore({"cam":"overview"})',
    "focus",
  ]);
});

test("concept §14 demo failure: a scene whose adapter fails shows its fallback, reports only its key, and navigation carries on unchanged", async () => {
  const healthy = player("branch");
  await healthy.start();
  await healthy.go(() => healthy.nav.next(healthy.state));
  await healthy.go(() => healthy.nav.next(healthy.state));
  await healthy.go(() => healthy.nav.next(healthy.state));

  const p = player("branch", { stub: { failLoad: ["sc-demo"] } });
  await p.start();
  await p.go(() => p.nav.next(p.state));
  await p.go(() => p.nav.next(p.state));
  await p.go(() => p.nav.next(p.state));
  assert.equal(p.state.node, "sc-demo");
  assert.deepEqual(p.state, healthy.state, "the controller state is the same");
  assert.deepEqual(p.errors, [["sc-demo"]]);
  assert.deepEqual(p.factory.callsOf("sc-demo"), ["load", "dispose"]);
  const stage = p.container("sc-demo");
  assert.equal(
    stage.querySelector(".story-placeholder-title").textContent,
    "Live app",
  );
  assert.equal(
    stage.querySelector(".story-placeholder-text").textContent,
    "A sales app screenshot",
  );
  await p.go(() => p.nav.next(p.state));
  assert.equal(p.state.node, "s-end");

  // Without a fallback, the failure shows the neutral placeholder.
  const bare = player("branch", {
    stub: { failLoad: ["sc-demo"] },
    edit: (m) => {
      delete m.scenes.find((s) => s.id === "sc-demo").fallback;
    },
  });
  await bare.start();
  await bare.go(() => bare.nav.next(bare.state));
  await bare.go(() => bare.nav.next(bare.state));
  await bare.go(() => bare.nav.next(bare.state));
  assert.equal(
    bare.container("sc-demo").querySelector(".story-placeholder-title")
      .textContent,
    UNAVAILABLE_TITLE,
  );
  assert.equal(
    bare.container("sc-demo").querySelector(".story-placeholder-text"),
    null,
  );
});

test("the placeholder renders author text as text, never markup, and replaces only its own card on dispose", () => {
  const { document } = new JSDOM("<!doctype html><div id=stage></div>").window;
  const stage = document.getElementById("stage");
  const adapter = createPlaceholderAdapter({
    id: "s-x",
    status: "withdrawn",
    fallback: '<img src=x onerror="alert(1)"> Ask Ana.',
  });
  assert.deepEqual(adapter.capabilities, NO_CAPABILITIES);
  adapter.render(stage);
  const card = stage.querySelector(".story-placeholder");
  assert.equal(card.getAttribute("role"), "group");
  assert.equal(stage.querySelector("img"), null);
  assert.equal(
    stage.querySelector(".story-placeholder-text").textContent,
    '<img src=x onerror="alert(1)"> Ask Ana.',
  );
  assert.equal(
    adapter.accessibleDescription(),
    `${UNAVAILABLE_TITLE}. <img src=x onerror="alert(1)"> Ask Ana.`,
  );
  adapter.dispose();
  assert.equal(stage.children.length, 0);
});

test("controls follow capabilities: a frame needs an outside exit and keeps keys local, a native surface keeps keys local", () => {
  const base = { ...NO_CAPABILITIES };
  assert.deepEqual(controlsFor(base), {
    stepBeats: false,
    keysStayLocal: false,
    outsideExit: false,
    pauseOnLeave: false,
    restoresView: false,
  });
  assert.deepEqual(controlsFor({ ...base, frame: true }), {
    stepBeats: false,
    keysStayLocal: true,
    outsideExit: true,
    pauseOnLeave: true,
    restoresView: false,
  });
  assert.equal(controlsFor({ ...base, native: true }).keysStayLocal, true);
  assert.equal(controlsFor({ ...base, native: true }).outsideExit, false);
});

test("a scene without the capture capability is never asked to capture or restore", async () => {
  const p = player("concept", {
    stub: { capabilities: { capture: false } },
  });
  p.factory.setCapture("s-overview", { cam: 1 });
  await p.start();
  await p.go((c) => p.nav.next(p.state, { capture: c }));
  await p.go((c) => p.nav.explore(p.state, "cn-arch", { capture: c }));
  await p.go((c) => p.nav.return(p.state, { capture: c }));
  assert.deepEqual(p.factory.callsOf("s-overview"), [
    "load",
    "render",
    "focus",
    "pause",
    "focus",
  ]);
  assert.equal(p.state.restore, undefined);
});

test("a session disposed while a scene is still rendering disposes that scene, never focuses it and keeps nothing mounted", async () => {
  const m = manifest("concept");
  const doc = new JSDOM("<!doctype html><main></main>").window.document;
  const factory = createStubFactory();
  let finishRender;
  const rendering = new Promise((resolve) => (finishRender = resolve));
  const runtime = createSceneRuntime({
    manifest: m,
    adapterFor: (scene) => {
      const stub = factory.adapterFor(scene);
      return {
        ...stub,
        async render(container) {
          stub.render(container);
          await rendering;
        },
      };
    },
    container: () => doc.createElement("section"),
  });
  const nav = createNavigator(m);
  const state = nav.start();
  const entering = runtime.enter(state, nav.adjacent(state));
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(factory.callsOf(state.node), ["load", "render"]);
  runtime.dispose();
  finishRender();
  await entering;
  assert.deepEqual(factory.callsOf(state.node), ["load", "render", "dispose"]);
  assert.deepEqual(runtime.mounted(), []);
});
