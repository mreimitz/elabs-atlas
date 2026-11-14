/**
 * DG-289: a link to another scene of the open story (a `hashchange`) is seen by the route, and
 * the page's own `replaceState` is not.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const dom = new JSDOM("<!doctype html><body></body>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { useHashJumps } = await load("src/story-player/page/use-hash-jumps.ts");
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { act } = React;

test("a hash change moves the route's jump count; the page's replaceState does not", async () => {
  const seen = [];
  const Probe = () => {
    seen.push(useHashJumps());
    return null;
  };
  const host = document.createElement("div");
  const view = createRoot(host);
  await act(async () => view.render(React.createElement(Probe)));
  const last = () => seen[seen.length - 1];
  assert.equal(last(), 0);

  await act(async () => {
    window.history.replaceState(null, "", "#story/x/s-one");
  });
  assert.equal(last(), 0, "the page writing its own address is not a jump");

  await act(async () => {
    window.location.hash = "#story/x/s-two";
    await new Promise((done) => setTimeout(done, 20));
  });
  assert.equal(last(), 1, "a link to another scene is a jump");
  await act(async () => view.unmount());
});
