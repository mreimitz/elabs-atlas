import assert from "node:assert/strict";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { chromeFit, fitSize, frameViewport } = await server.ssrLoadModule(
  `${root}src/chrome/fit-padding.ts`,
);

/** A pane with no overlays, as much of the DOM as `chromeFit` reads. */
const pane = (width, height) => ({
  getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
  querySelectorAll: () => [],
  closest: () => null,
});
const node = (id, x, y, width, height) => ({
  id,
  type: "arch/service",
  position: { x, y },
  width,
  height,
  data: {},
});
const limits = { minZoom: 0.1, maxZoom: 2 };

test("fit uses the pane's own box, not a stale store size", () => {
  assert.deepEqual(fitSize(pane(640, 480), { width: 1400, height: 800 }), {
    width: 640,
    height: 480,
  });
  assert.deepEqual(fitSize(pane(0, 0), { width: 1400, height: 800 }), {
    width: 1400,
    height: 800,
  });
  assert.deepEqual(fitSize(null, { width: 10, height: 20 }), {
    width: 10,
    height: 20,
  });
});

test("fit view fills the pane and centres the diagram, wide or narrow pane", () => {
  const nodes = [node("a", 0, 0, 1000, 300), node("b", 1500, 0, 1500, 600)];
  for (const [w, h] of [
    [1500, 800],
    [620, 700],
  ]) {
    const p = pane(w, h);
    const frame = chromeFit(p, nodes, limits);
    const { x, y, zoom } = frameViewport(frame, w, h, limits);
    const left = x;
    const right = w - (x + 3000 * zoom);
    const top = y;
    const bottom = h - (y + 600 * zoom);
    // Bound by the tighter axis: that axis is filled to the frame gap, the other is centred.
    assert.ok(Math.abs(left - right) < 2, `centred horizontally at ${w}`);
    assert.ok(Math.abs(top - bottom) < 2, `centred vertically at ${w}`);
    assert.ok(Math.min(left, top) < 40, `fills the tight axis at ${w}`);
    assert.ok(
      zoom > 0.9 * Math.min((w - 70) / 3000, (h - 70) / 600),
      `zoom at ${w}`,
    );
  }
});

test("fit gives up when a panel leaves the diagram no room at any zoom", () => {
  // A title panel covering most of a small canvas: the whole-box fit has no positive zoom, and
  // the node-aware search used to step its zoom towards it forever (the page froze).
  const original = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({
    backgroundColor: "rgb(255, 255, 255)",
    boxShadow: "none",
  });
  try {
    const panel = {
      getBoundingClientRect: () => ({ left: 8, top: 8, width: 90, height: 90 }),
      children: [],
      dataset: {},
      classList: { contains: (at) => at === "top" || at === "left" },
      parentElement: null,
      closest: () => null,
    };
    const p = { ...pane(100, 100), querySelectorAll: () => [panel] };
    const nodes = [node("a", 0, 0, 1000, 300), node("b", 1500, 0, 1500, 600)];
    const frame = chromeFit(p, nodes, limits);
    assert.deepEqual(frame.bounds, { x: 0, y: 0, width: 3000, height: 600 });
  } finally {
    globalThis.getComputedStyle = original;
  }
});
