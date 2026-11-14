/** Scene entrance regression: live slide surface, cancellation and late navigation. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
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
const { playSceneEntrance, cancelSceneEntrance } = await load(
  "src/story-player/chrome/scene-transition.ts",
);
const { createPresenterSession, NO_CAPABILITIES } = await load(
  "tests/story-player/present-session-entry.ts",
);
const manifest = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);
function setup() {
  const dom = new JSDOM("<!doctype html><body><main></main></body>", {
    url: "https://atlas.test/",
  });
  const { window } = dom;
  Object.assign(globalThis, {
    window,
    document: window.document,
    getComputedStyle: window.getComputedStyle.bind(window),
  });
  const calls = [];
  window.HTMLElement.prototype.animate = function (frames, timing) {
    const call = { target: this, frames, timing, canceled: false };
    calls.push(call);
    return {
      cancel() {
        call.canceled = true;
      },
      addEventListener() {},
    };
  };
  return { dom, calls, stage: document.querySelector("main") };
}
function slide(stage, transition) {
  const scene = document.createElement("section");
  const frame = document.createElement("div");
  frame.dataset.slideTransition = transition;
  const canvas = document.createElement("div");
  canvas.setAttribute("aria-roledescription", "slide");
  frame.append(canvas);
  scene.append(frame);
  stage.append(scene);
  return { scene, canvas };
}
test("a scene fade animates only the slide, never the background; the next entrance cancels it", () => {
  const { calls, stage, dom } = setup();
  const first = slide(stage, "fade"),
    second = slide(stage, "slide");
  playSceneEntrance(first.scene);
  assert.equal(calls[0].target, first.canvas);
  assert.equal(calls[0].frames[0].opacity, 0);
  playSceneEntrance(second.scene);
  assert.equal(calls[0].canceled, true);
  assert.equal(calls[1].target, second.canvas);
  assert.equal(calls[1].frames[0].transform, "translateX(4%)");
  cancelSceneEntrance(stage);
  assert.equal(calls[1].canceled, true);
  dom.window.close();
});
test("none and reduced motion are instant and cancel a preceding entrance", () => {
  const { calls, stage, dom } = setup();
  const first = slide(stage, "fade"),
    instant = slide(stage, "none");
  playSceneEntrance(first.scene);
  assert.equal(playSceneEntrance(instant.scene), null);
  assert.equal(calls[0].canceled, true);
  document.documentElement.dataset.motionPref = "reduced";
  assert.equal(playSceneEntrance(first.scene), null);
  assert.equal(calls.length, 1);
  dom.window.close();
});
for (const stop of ["end", "dispose", "toggleBlank"])
  test(`an in-flight scene cannot start animation after ${stop}`, async () => {
    const { calls, stage, dom } = setup();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const session = createPresenterSession({
      manifest,
      document,
      rehearse: true,
      persist: false,
      adapterFor: (scene) => ({
        capabilities: NO_CAPABILITIES,
        load: () => (scene.id === "s-overview" ? gate : Promise.resolve()),
        render() {},
        focus() {},
        pause() {},
        dispose() {},
        staticFallback: () => null,
        accessibleDescription: () => scene.id,
      }),
    });
    stage.append(session.stage);
    await session.start();
    const pending = session.continue();
    await Promise.resolve();
    session[stop]();
    release();
    await pending;
    assert.equal(calls.length, 0, "late enter must not animate");
    session.dispose();
    dom.window.close();
  });
