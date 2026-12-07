// DG-534, the owner's issue (2026-12-06): "when i zoom in and out, they weirdly become very
// large or very small". The paper as every canvas mounts it, `<DotGround />` in a flow
// provider, keeps its dot 1.25 px across at every zoom, follows the camera without a React
// render, and draws its dots on the grid from the origin. It imports only the component and
// the flow package, so it runs against the paper as it was before the change too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;

const { DotGround } = (
  await runnerImport(`${root}src/ground/dot-ground.tsx`, {
    server: { fs: { strict: false } },
  })
).module;
const { createElement: h, act, Profiler } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ReactFlowProvider, useStoreApi } = await import("@xyflow/react");

/** A `translate(a, b)` pattern transform's shift; none: no shift. */
function shift(pattern) {
  const match = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(
    pattern.getAttribute("patternTransform") ?? "",
  );
  return match ? [Number(match[1]), Number(match[2])] : [0, 0];
}

test("the paper's dots keep their size across zooms, move without a render and sit on the grid", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  let store;
  let commits = 0;
  function Capture() {
    store = useStoreApi();
    return null;
  }
  await act(async () =>
    view.render(
      h(
        Profiler,
        { id: "paper", onRender: () => commits++ },
        h(ReactFlowProvider, null, h(Capture), h(DotGround)),
      ),
    ),
  );
  try {
    const svg = host.querySelector("svg.dot-ground");
    assert.ok(svg, "the paper renders");
    const settled = commits;
    const camera = [37, -21];
    for (const zoom of [0.1, 0.25, 1, 4]) {
      await act(async () =>
        store.setState({ transform: [camera[0], camera[1], zoom] }),
      );
      const circles = [...svg.querySelectorAll("circle")];
      assert.ok(circles.length > 0, `dots at ${zoom}`);
      for (const circle of circles)
        assert.equal(
          circle.getAttribute("r"),
          "0.625",
          `the dot is 1.25 px across at ${zoom * 100} %`,
        );
      // The base pattern (the first) draws a dot a whole number of gaps from the origin.
      const pattern = svg.querySelector("pattern");
      const size = Number(pattern.getAttribute("width"));
      const gap = size / zoom;
      assert.ok(
        Number.isInteger(Math.log2(gap / 8)),
        `a power-of-two gap: ${gap}`,
      );
      const circle = pattern.querySelector("circle");
      const [dx, dy] = shift(pattern);
      const screen = [
        Number(pattern.getAttribute("x")) +
          dx +
          Number(circle.getAttribute("cx")),
        Number(pattern.getAttribute("y")) +
          dy +
          Number(circle.getAttribute("cy")),
      ];
      for (const axis of [0, 1]) {
        const tiles = (screen[axis] - camera[axis]) / zoom / gap;
        assert.ok(
          Math.abs(tiles - Math.round(tiles)) < 1e-6,
          `a dot on the grid at ${zoom * 100} %: ${tiles} gaps`,
        );
      }
    }
    assert.equal(commits, settled, "no React render per camera frame");
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});
