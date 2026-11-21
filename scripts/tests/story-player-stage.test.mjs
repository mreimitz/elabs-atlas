/**
 * DG-367: the player's one stage (src/story-player/stage/player-stage.ts) as the story page, the
 * reader, the presenter and the audience window drive it (RS-32 motion contract, sections 2 and
 * 3). In jsdom, with `Element.animate` stubbed so a transition runs until `finish()` or the next
 * step ends it:
 *
 * - Back plays the mirror of the transition that entered the scene left, by name and direction;
 * - Back over `auto` with no pair left plays the mirror of that step's ordinary result;
 * - quick steps (Next pressed again and again inside one transition) never leave more than one
 *   leave layer, the last scene stands alone, and no container the runtime keeps is removed;
 * - reduced motion plays nothing but still reports what was authored;
 * - the presenter's frame carries the transition it resolved; the window channel accepts that
 *   and refuses anything else; a second stage given it plays the same transition.
 *
 * Run: node --test scripts/tests/story-player-stage.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createPlayerStage, shownScene } = await load(
  "src/story-player/stage/player-stage.ts",
);
const { parsePresentMessage } = await load(
  "src/story-player/present/channel.ts",
);
const { createPresenterSession, NO_CAPABILITIES } = await load(
  "tests/story-player/present-session-entry.ts",
);

const conceptManifest = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);

/** A jsdom page whose animations run until `end()` (or a cancel) finishes them. */
function page() {
  const dom = new JSDOM("<!doctype html><body><main></main></body>", {
    url: "https://atlas.test/",
  });
  const { window } = dom;
  Object.assign(globalThis, {
    window,
    document: window.document,
    getComputedStyle: window.getComputedStyle.bind(window),
  });
  const running = new Set();
  window.HTMLElement.prototype.animate = function (frames, timing) {
    let settle;
    const finished = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    finished.catch(() => undefined);
    const animation = {
      target: this,
      frames,
      timing,
      finished,
      cancel() {
        running.delete(animation);
        settle.reject(new window.DOMException("cancelled", "AbortError"));
      },
      addEventListener() {},
    };
    running.add(animation);
    return animation;
  };
  const host = window.document.querySelector("main");
  host.style.width = "800px";
  host.style.height = "450px";
  return {
    dom,
    host,
    running,
    /** The layers, leave first (containers keep their place in the document: z-index stacks). */
    layers: () =>
      Array.from(host.querySelectorAll(":scope > [data-stage-layer]"))
        .map((el) => `${el.dataset.stageLayer}:${el.dataset.key}`)
        .sort((x, y) => y.localeCompare(x)),
  };
}

/** A container as the runtime keeps one: a slide drawn with its own transition. */
function scene(
  host,
  key,
  { transition = null, autoAnimate = false, ids = [] } = {},
) {
  const el = document.createElement("section");
  el.dataset.key = key;
  el.dataset.storyStage = "";
  el.hidden = true;
  const frame = document.createElement("div");
  if (transition) frame.dataset.slideTransition = transition;
  if (autoAnimate) frame.dataset.slideAutoAnimate = "true";
  for (const id of ids) {
    const box = document.createElement("div");
    box.dataset.id = id;
    box.textContent = id;
    frame.append(box);
  }
  el.append(frame);
  host.append(el);
  return el;
}

const manifestOf = (keys) => ({
  scenes: keys.map((id) => ({ id })),
  connections: [],
});

/** One step as a session takes it: prepare, the runtime enters `to`, play. */
function step(player, from, to, nav, fromEl, toEl) {
  player.prepare(fromEl, toEl);
  return player.play({ from, to, nav }, fromEl, toEl);
}

test("Back plays the mirror of the transition that entered the scene left, by name", async () => {
  const { dom, host, layers } = page();
  const a = scene(host, "a", { transition: "fade" });
  const b = scene(host, "b", { transition: "zoom" });
  // The connection taken decides the step into `b` (it outranks the scene's own transition).
  const manifest = {
    ...manifestOf(["a", "b"]),
    connections: [
      {
        id: "c-ab",
        from: "a",
        to: "b",
        meaning: "continue",
        transition: "slide",
      },
    ],
  };
  const player = createPlayerStage(host, {
    manifest: () => manifest,
    reducedMotion: () => false,
  });
  player.show(a);
  const on = step(player, "a", "b", "continue", a, b);
  assert.deepEqual(
    { transition: on.transition, direction: on.direction },
    { transition: "slide", direction: "forward" },
  );
  assert.equal(host.dataset.transition, "slide");
  assert.equal(host.dataset.direction, "forward");
  assert.deepEqual(layers(), ["leave:a", "enter:b"]);
  player.finish();
  assert.deepEqual(layers(), ["enter:b"]);

  // Neither scene's own transition decides going back: the step that entered `b` does.
  const back = step(player, "b", "a", "back", b, a);
  assert.deepEqual(
    { transition: back.transition, direction: back.direction },
    { transition: "slide", direction: "back" },
  );
  assert.equal(host.dataset.transition, "slide");
  assert.equal(host.dataset.direction, "back");
  assert.deepEqual(layers(), ["leave:b", "enter:a"]);
  player.finish();
  dom.window.close();
});

test("Back over auto with no pair left plays the mirror of that step's ordinary result", async () => {
  const { dom, host } = page();
  const a = scene(host, "a", { ids: ["p-aaa"] });
  const b = scene(host, "b", {
    transition: "slide",
    autoAnimate: true,
    ids: ["p-aaa"],
  });
  const player = createPlayerStage(host, {
    manifest: () => manifestOf(["a", "b"]),
    reducedMotion: () => false,
  });
  player.show(a);
  const on = step(player, "a", "b", "continue", a, b);
  assert.equal(on.transition, "auto", "the shared box pairs: auto plays");
  player.finish();

  // The box is gone from the scene going back to: nothing pairs.
  a.querySelector('[data-id="p-aaa"]').remove();
  const back = step(player, "b", "a", "back", b, a);
  assert.deepEqual(
    { transition: back.transition, direction: back.direction },
    { transition: "slide", direction: "back" },
  );
  player.finish();

  // With the pair still there, Back plays auto mirrored.
  const again = step(player, "a", "b", "continue", a, b);
  assert.equal(again.transition, "slide");
  player.finish();
  const box = document.createElement("div");
  box.dataset.id = "p-aaa";
  box.textContent = "p-aaa";
  a.querySelector(":scope > div").append(box);
  const forward = step(player, "b", "a", "continue", b, a);
  player.finish();
  assert.equal(forward.transition, "fade", "a plain scene entered: fade");
  const auto = step(player, "a", "b", "continue", a, b);
  assert.equal(auto.transition, "auto");
  player.finish();
  const autoBack = step(player, "b", "a", "back", b, a);
  assert.deepEqual(
    { transition: autoBack.transition, direction: autoBack.direction },
    { transition: "auto", direction: "back" },
  );
  player.finish();
  dom.window.close();
});

test("quick steps never leave more than one leave layer; containers are released, never removed", async () => {
  const { dom, host, layers } = page();
  const keys = ["a", "b", "c", "d"];
  const els = Object.fromEntries(
    keys.map((key) => [key, scene(host, key, { transition: "fade" })]),
  );
  const player = createPlayerStage(host, {
    manifest: () => manifestOf(keys),
    reducedMotion: () => false,
  });
  player.show(els.a);
  const path = ["a", "b", "c", "d", "a", "b"];
  for (let i = 1; i < path.length; i += 1) {
    // No animation is ended: every press lands inside the transition before it.
    const played = step(
      player,
      path[i - 1],
      path[i],
      "continue",
      els[path[i - 1]],
      els[path[i]],
    );
    assert.equal(played.transition, "fade");
    const leave = layers().filter((layer) => layer.startsWith("leave:"));
    assert.ok(leave.length <= 1, `press ${i}: ${layers().join()}`);
    assert.deepEqual(layers(), [`leave:${path[i - 1]}`, `enter:${path[i]}`]);
  }
  player.finish();
  assert.deepEqual(layers(), ["enter:b"]);
  assert.equal(host.dataset.transition, undefined);
  for (const key of keys) {
    assert.equal(els[key].parentElement, host, `${key} is still mounted`);
    assert.equal(els[key].hidden, key !== "b", `${key} hidden unless shown`);
    assert.equal(els[key].inert, false, `${key} takes input again`);
  }
  dom.window.close();
});

test("reduced motion and render mode play nothing but report what was authored", async () => {
  for (const options of [
    { reducedMotion: () => true },
    { reducedMotion: () => false, renderMode: true },
  ]) {
    const { dom, host, layers, running } = page();
    const a = scene(host, "a");
    const b = scene(host, "b", { transition: "slide" });
    const player = createPlayerStage(host, {
      manifest: () => manifestOf(["a", "b"]),
      ...options,
    });
    player.show(a);
    const played = step(player, "a", "b", "continue", a, b);
    assert.equal(played.transition, "none");
    assert.equal(played.duration, 0);
    assert.equal(running.size, 0);
    assert.deepEqual(layers(), ["enter:b"]);
    assert.equal(host.dataset.transition, "none");
    assert.equal(host.dataset.direction, "forward");
    if (options.renderMode)
      assert.equal(played.authored.transition, "none", "render mode: none");
    else assert.equal(played.authored.transition, "slide");
    assert.equal(a.hidden, true);
    dom.window.close();
  }
});

test("the presenter's frame carries the transition it resolved; the audience stage plays the same", async () => {
  const dom = new JSDOM("<!doctype html><body></body>", {
    url: `https://atlas.test/#story/${conceptManifest.story}&present`,
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    sessionStorage: dom.window.sessionStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  });
  const frames = [];
  const session = createPresenterSession({
    manifest: conceptManifest,
    sessionId: "11111111-1111-4111-8111-111111111111",
    document: dom.window.document,
    hash: dom.window.location.hash,
    persist: false,
    adapterFor: (scene) => ({
      capabilities: NO_CAPABILITIES,
      load: () => Promise.resolve(),
      render() {},
      focus() {},
      pause() {},
      dispose() {},
      staticFallback: () => null,
      accessibleDescription: () => scene.id,
    }),
    channel: {
      now: () => 0,
      setInterval: () => 0,
      clearInterval() {},
      id: () => `tab-${Math.random()}`,
      open: () => {
        const port = new BroadcastChannel(`player-stage-${Math.random()}`);
        port.unref();
        const post = port.postMessage.bind(port);
        port.postMessage = (message) => {
          if (message.type === "state") frames.push(message);
          post(message);
        };
        return port;
      },
    },
  });
  await session.start();
  const opened = frames.length;
  assert.ok(opened > 0, "the first scene is published");
  assert.equal(
    frames.at(-1).motion,
    undefined,
    "the first scene plays nothing",
  );
  await session.continue();
  const forward = frames.at(-1);
  assert.notEqual(forward.sceneId, frames[opened - 1].sceneId);
  assert.deepEqual(forward.motion, {
    transition: "fade",
    direction: "forward",
  });
  await session.back();
  const back = frames.at(-1);
  assert.deepEqual(back.motion, { transition: "fade", direction: "back" });

  // The channel takes the frame as sent, and refuses a motion out of shape.
  assert.deepEqual(parsePresentMessage(forward)?.motion, forward.motion);
  for (const motion of [
    { transition: "spin", direction: "forward" },
    { transition: "fade", direction: "up" },
    { transition: "fade", direction: "forward", speed: 9 },
    "fade",
  ])
    assert.equal(parsePresentMessage({ ...forward, motion }), null);
  session.dispose();
  dom.window.close();

  // The audience window hands the frame's motion to its own stage: the same transition plays.
  const { dom: other, host, layers } = page();
  const a = scene(host, "a");
  const b = scene(host, "b", { transition: "zoom" });
  const audience = createPlayerStage(host, {
    manifest: () => manifestOf(["a", "b"]),
    reducedMotion: () => false,
  });
  audience.show(b);
  audience.prepare(b, a);
  const played = audience.play(
    { from: "b", to: "a", nav: "back" },
    b,
    a,
    back.motion,
  );
  assert.deepEqual(
    { transition: played.transition, direction: played.direction },
    back.motion,
  );
  assert.equal(host.dataset.transition, "fade");
  assert.equal(host.dataset.direction, "back");
  assert.deepEqual(layers(), ["leave:b", "enter:a"]);
  audience.finish();
  other.window.close();
});

test("the scene shown is never the layer leaving, nor a container inert before its leave mark (DG-367)", () => {
  // The stage never moves a container: going back, the layer leaving comes first in the DOM.
  const dom = new JSDOM(`<div id="stage">
    <section data-story-stage data-scene="s-b" data-stage-layer="leave" inert aria-hidden="true"></section>
    <section data-story-stage data-scene="s-a" data-stage-layer="enter"></section>
    <section data-story-stage data-scene="s-c" hidden></section>
  </div>`);
  const stage = dom.window.document.querySelector("#stage");
  assert.equal(shownScene(stage)?.dataset.scene, "s-a");

  // Once the transition is over the leave layer is hidden and nothing else changes.
  const leaving = stage.querySelector('[data-stage-layer="leave"]');
  leaving.removeAttribute("data-stage-layer");
  leaving.hidden = true;
  assert.equal(shownScene(stage)?.dataset.scene, "s-a");

  // Between prepare and play the scene left is inert but not yet marked as the leave layer.
  const prepared = new JSDOM(`<div id="stage">
    <section data-story-stage data-scene="s-b" inert></section>
    <section data-story-stage data-scene="s-a"></section>
  </div>`);
  assert.equal(
    shownScene(prepared.window.document.querySelector("#stage"))?.dataset.scene,
    "s-a",
  );
});

test("prepare ends the running step before the next is drawn, so no stale leave layer shows between prepare and play (DG-367)", () => {
  const { dom, host, layers, running } = page();
  const els = Object.fromEntries(
    ["a", "b", "c"].map((key) => [
      key,
      scene(host, key, { transition: "fade" }),
    ]),
  );
  const player = createPlayerStage(host, {
    manifest: () => manifestOf(["a", "b", "c"]),
    reducedMotion: () => false,
  });
  player.show(els.a);
  step(player, "a", "b", "continue", els.a, els.b);
  assert.deepEqual(layers(), ["leave:a", "enter:b"]);
  assert.ok(running.size > 0, "the first step is still running");

  player.prepare(els.b, els.c);
  assert.equal(running.size, 0, "the running step was finished");
  assert.deepEqual(layers(), ["enter:b"], "no leave layer left from step one");
  assert.equal(els.a.hidden, true);
  assert.equal(els.a.inert, false);
  dom.window.close();
});
