/**
 * DG-289: a scene that loads at once never flashes its title and the loading panel. The shared
 * loading surface (`renderSceneLoading`) stays invisible for `SCENE_LOADING_DELAY_MS` and only
 * then shows; removed before that, it was never seen.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const dom = new JSDOM("<!doctype html><body></body>", {
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  IS_REACT_ACT_ENVIRONMENT: false,
});
const root = fileURLToPath(new URL("../../", import.meta.url));
const { renderSceneLoading, SCENE_LOADING_DELAY_MS } = (
  await runnerImport(`${root}src/story-player/adapters/scene-stage.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const scene = {
  id: "s-arch",
  type: "diagram",
  title: "Architecture",
  explanation: "How the parts connect.",
  beats: 1,
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

test("the loading surface is invisible until its delay has passed", async () => {
  const container = document.createElement("section");
  document.body.append(container);
  const remove = renderSceneLoading(container, scene);
  const host = container.querySelector('[data-slot="scene-loading-root"]');
  assert.ok(host, "the surface is drawn at once");
  assert.match(host.textContent, /Architecture/);
  assert.equal(host.style.visibility, "hidden", "a fast load shows nothing");
  await wait(SCENE_LOADING_DELAY_MS + 50);
  assert.equal(host.style.visibility, "", "a slow load shows its surface");
  remove();
  assert.equal(container.children.length, 0);
  const now = renderSceneLoading(container, scene, { delayMs: 0 });
  const shown = container.querySelector('[data-slot="scene-loading-root"]');
  assert.equal(shown.style.visibility, "", "a zero delay shows it at once");
  now();
});

test("a surface removed before its delay never shows", async () => {
  const container = document.createElement("section");
  document.body.append(container);
  const remove = renderSceneLoading(container, scene);
  const host = container.querySelector('[data-slot="scene-loading-root"]');
  remove();
  await wait(SCENE_LOADING_DELAY_MS + 50);
  assert.equal(host.style.visibility, "hidden");
  assert.equal(host.isConnected, false);
});
