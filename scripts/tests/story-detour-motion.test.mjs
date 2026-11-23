/**
 * DG-442: a detour moves up and down. A step into a detour slides the scene in from below and a
 * step out of one from above (the presenter's frame carries it to the audience); keys pressed
 * while a scene loads are each read at the place the step before them reached; and a focused
 * diagram node in a story scene leaves the arrows to the story.
 *
 * The reader's quick keys are tested beside its other moves (story-pad-model.test.mjs).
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
const { sceneEnters } = await load(
  "src/story-player/stage/transition-resolve.ts",
);
const { createPlayerStage } = await load(
  "src/story-player/stage/player-stage.ts",
);
const { parsePresentMessage } = await load(
  "src/story-player/present/channel.ts",
);
const { createPresenterSession, NO_CAPABILITIES } = await load(
  "tests/story-player/present-session-entry.ts",
);
const { nodeTakesArrow } = await load("src/interaction/node-nav.ts");

const conceptManifest = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);

const place = (...vias) => ({ stack: vias.map((via) => ({ via })) });

test("a step into a detour enters from below, a step out of one from above (DG-442)", () => {
  // Along a route: right, Back and Return from the left.
  assert.equal(sceneEnters(place(), place(), "continue", "next"), "right");
  assert.equal(sceneEnters(place(), place(), "back", "back"), "left");
  assert.equal(sceneEnters(place(), place(), "goto"), "right");
  // Deeper: from below, whatever the key or meaning.
  assert.equal(sceneEnters(place(), place("cn-arch"), "explore"), "below");
  assert.equal(
    sceneEnters(place("cn-arch"), place("cn-arch", "cn-sec"), "explore"),
    "below",
  );
  assert.equal(sceneEnters(place(), place("cn-arch"), "back", "back"), "below");
  // Shallower (up, a return, a detour that rejoins its route): from above.
  assert.equal(sceneEnters(place("cn-arch"), place(), "return", "up"), "above");
  assert.equal(sceneEnters(place("cn-arch"), place(), "back", "back"), "above");
  assert.equal(sceneEnters(place("cn-arch"), place(), "continue"), "above");
  // A sibling detour at the same depth: Down from below, Up and Back from above.
  const arch = place("cn-arch");
  const engine = place("cn-engine");
  assert.equal(sceneEnters(arch, engine, "explore", "down"), "below");
  assert.equal(sceneEnters(engine, arch, "explore", "up"), "above");
  assert.equal(sceneEnters(engine, arch, "back", "back"), "above");
  // Inside one detour, along it: right and left.
  assert.equal(sceneEnters(arch, arch, "continue", "next"), "right");
  assert.equal(sceneEnters(arch, arch, "back", "back"), "left");
});

/** A jsdom page whose animations run until `finish()` ends them. */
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
  return { dom, host, running };
}

function scene(host, key) {
  const el = document.createElement("section");
  el.dataset.key = key;
  el.dataset.storyStage = "";
  el.hidden = true;
  const frame = document.createElement("div");
  frame.dataset.slideTransition = "slide";
  el.append(frame);
  host.append(el);
  return el;
}

/** The transform each layer starts from: `enter:key` and `leave:key`. */
const starts = (running) =>
  Object.fromEntries(
    [...running].map((a) => [
      `${a.target.dataset.stageLayer}:${a.target.dataset.key}`,
      [a.frames[0].transform, a.frames.at(-1).transform],
    ]),
  );

test("a slide into a detour pushes up; out of it pushes down; along a route it stays sideways (DG-442)", () => {
  const { dom, host, running } = page();
  const a = scene(host, "a");
  const b = scene(host, "b");
  const player = createPlayerStage(host, {
    manifest: () => ({ scenes: [{ id: "a" }, { id: "b" }], connections: [] }),
    reducedMotion: () => false,
  });
  player.show(a);

  player.prepare(a, b);
  const down = player.play(
    { from: "a", to: "b", nav: "explore", enters: "below" },
    a,
    b,
  );
  assert.equal(down.transition, "slide");
  assert.equal(down.authored.enters, "below");
  assert.equal(host.dataset.enters, "below");
  assert.deepEqual(starts(running), {
    "enter:b": ["translateY(100%)", "none"],
    "leave:a": ["none", "translateY(-100%)"],
  });
  player.finish();
  assert.equal(host.dataset.enters, undefined, "the mark goes with the step");

  player.prepare(b, a);
  const up = player.play(
    { from: "b", to: "a", nav: "return", enters: "above" },
    b,
    a,
  );
  assert.equal(up.authored.enters, "above");
  assert.equal(host.dataset.enters, "above");
  assert.deepEqual(starts(running), {
    "enter:a": ["translateY(-100%)", "none"],
    "leave:b": ["none", "translateY(100%)"],
  });
  player.finish();

  // Along a route nothing names a side: the slide is sideways, and the default is not reported.
  player.prepare(a, b);
  const along = player.play({ from: "a", to: "b", nav: "continue" }, a, b);
  assert.equal(along.authored.enters, undefined);
  assert.equal(host.dataset.enters, "right");
  assert.deepEqual(starts(running), {
    "enter:b": ["translateX(100%)", "none"],
    "leave:a": ["none", "translateX(-100%)"],
  });
  player.finish();

  // The audience stage plays the side the presenter's frame names.
  player.prepare(b, a);
  const given = player.play({ from: "b", to: "a", nav: "explore" }, b, a, {
    transition: "slide",
    direction: "forward",
    enters: "below",
  });
  assert.equal(given.authored.enters, "below");
  assert.equal(starts(running)["enter:a"][0], "translateY(100%)");
  player.finish();
  dom.window.close();
});

/** A presenter session on the concept story whose published state frames are kept. */
function presenter() {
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
      // Each scene takes a moment to load: keys pressed meanwhile wait their turn.
      load: () => new Promise((resolve) => setTimeout(resolve, 5)),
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
        const port = new BroadcastChannel(`detour-motion-${Math.random()}`);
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
  const at = () => {
    const { state } = session.snapshot();
    return [state.node, state.stack.length];
  };
  return { dom, session, frames, at };
}

test("the presenter reads each quick key at the place the key before it reached (DG-442)", async () => {
  const { dom, session, at } = presenter();
  try {
    await session.start();
    assert.deepEqual(at(), ["s-open", 0]);
    // Right then Down at once: Down is read on the overview, which has detours.
    const right = session.move("next");
    const down = session.move("down");
    await Promise.all([right, down]);
    assert.deepEqual(at(), ["s-arch", 1]);
    // Up, Up at once: the second finds no way up on the route and does nothing.
    await Promise.all([session.move("up"), session.move("up")]);
    assert.deepEqual(at(), ["s-overview", 0]);
    // Three Rights at once go three scenes on.
    await Promise.all([
      session.move("next"),
      session.move("next"),
      session.move("next"),
    ]);
    assert.deepEqual(at(), ["s-evidence", 0]);
  } finally {
    session.dispose();
    dom.window.close();
  }
});

test("the presenter's frame names the side a detour step enters from; the channel checks it (DG-442)", async () => {
  const { dom, session, frames } = presenter();
  try {
    await session.start();
    await session.move("next");
    assert.deepEqual(
      frames.at(-1).motion,
      { transition: "fade", direction: "forward" },
      "along the route: no side named, as before",
    );
    await session.move("down");
    const down = frames.at(-1);
    assert.equal(down.sceneId, "s-arch");
    assert.deepEqual(down.motion, {
      transition: "fade",
      direction: "forward",
      enters: "below",
    });
    await session.move("up");
    const up = frames.at(-1);
    assert.equal(up.sceneId, "s-overview");
    assert.equal(up.motion.enters, "above");

    assert.deepEqual(parsePresentMessage(down)?.motion, down.motion);
    for (const enters of ["sideways", 1, null])
      assert.equal(
        parsePresentMessage({ ...down, motion: { ...down.motion, enters } }),
        null,
      );
  } finally {
    session.dispose();
    dom.window.close();
  }
});

test("a focused diagram node keeps the arrows, except in a story scene (DG-442)", () => {
  const key = (k, mods = {}) => ({
    key: k,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...mods,
  });
  const editor = { onNode: true, storyScene: false };
  const story = { onNode: true, storyScene: true };
  for (const k of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    assert.equal(nodeTakesArrow(key(k), editor), true, `${k} in the editor`);
    assert.equal(nodeTakesArrow(key(k), story), false, `${k} in a story`);
  }
  assert.equal(
    nodeTakesArrow(key("ArrowUp"), { onNode: false, storyScene: false }),
    false,
    "not on a node",
  );
  assert.equal(nodeTakesArrow(key("Enter"), editor), false);
  assert.equal(
    nodeTakesArrow(key("ArrowUp", { shiftKey: true }), editor),
    false,
  );
});
