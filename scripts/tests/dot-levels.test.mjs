// DG-534 (owner 2026-12-06): the paper's dots keep one on-screen size at every zoom, their
// spacing steps through powers of two of the 16-unit grid, the in-between dots fade instead of
// popping, every dot sits on the grid from the origin, and the painter moves them without a
// React render while the halo repaints at most every 100 ms on a whiteboard.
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

const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      server: { fs: { strict: false } },
    })
  ).module;
const levels = await load("src/ground/dot-levels.ts");
const painter = await load("src/ground/ground-painter.ts");
const ground = await load("src/ground/dot-ground.tsx");
const paperModule = await load("src/ground/dot-paper.tsx");
const { createElement: h, act, Profiler } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ReactFlowProvider, useStoreApi } = await import("@xyflow/react");
const { dotLevels, dotOpacity, dotTiles, DOT_SIZE } = levels;

/** Zooms from 0.1 to 4, `factor` apart. */
function zooms(factor) {
  const out = [];
  for (let z = 0.1; z <= 4 + 1e-9; z *= factor) out.push(z);
  out.push(4);
  return out;
}

test("the level table at the zooms the owner reviews (G2)", () => {
  assert.deepEqual(dotLevels(0.1), [
    { gap: 256, opacity: 1 },
    { gap: 128, opacity: 0.128 },
  ]);
  assert.deepEqual(dotLevels(0.25), [{ gap: 64, opacity: 1 }]);
  assert.deepEqual(dotLevels(0.5), [{ gap: 32, opacity: 1 }]);
  assert.deepEqual(dotLevels(1), [{ gap: 16, opacity: 1 }], "today's 100 %");
  assert.deepEqual(dotLevels(2), [{ gap: 8, opacity: 1 }]);
  assert.deepEqual(dotLevels(4), [{ gap: 8, opacity: 1 }], "the finest level");
  // Between two steps: the 8-unit dots fade in from 150 % and are full at 200 %.
  assert.deepEqual(dotLevels(1.5), [{ gap: 16, opacity: 1 }]);
  assert.deepEqual(dotLevels(1.75), [
    { gap: 16, opacity: 1 },
    { gap: 8, opacity: 0.554 },
  ]);
  const mid = dotLevels(1.75)[1].opacity;
  assert.ok(mid > 0.5 && mid < 1, `more than half in at 175 %: ${mid}`);
});

test("on-screen spacing stays 12 to 32 px, the base 16 to 32, across 10 % to 400 % (G2)", () => {
  for (const zoom of zooms(1.001)) {
    const [base, fine] = dotLevels(zoom);
    const pitch = base.gap * zoom;
    assert.ok(pitch >= 16 - 1e-9 && pitch <= 32 + 1e-9, `base at ${zoom}`);
    assert.ok(Number.isInteger(Math.log2(base.gap / 8)) && base.gap >= 8);
    if (fine) {
      assert.equal(fine.gap, base.gap / 2);
      assert.ok(fine.gap * zoom >= 12, `fine at ${zoom}`);
      assert.ok(fine.opacity > 0 && fine.opacity <= 1);
    }
  }
});

test("no dot's opacity jumps more than 0.1 for any 1 % zoom change (G2)", () => {
  // One point of each lattice class: on the 8-unit grid only, on 16, 32 ... 1024, and mixed.
  const points = [[0, 0]];
  for (let gap = 8; gap <= 1024; gap *= 2)
    points.push([gap, 0], [0, gap], [gap, gap], [gap, 3 * gap]);
  let largest = 0;
  for (const zoom of zooms(1.0005)) {
    const next = Math.min(4, zoom * 1.01);
    for (const [x, y] of points) {
      const jump = Math.abs(dotOpacity(x, y, next) - dotOpacity(x, y, zoom));
      if (jump > largest) largest = jump;
      assert.ok(jump <= 0.1, `${x},${y} from ${zoom} to ${next}: ${jump}`);
    }
  }
  // The check can tell: dots do fade in and out over the range.
  assert.ok(largest > 0.02, `fades happen: ${largest}`);
  // Off the 8-unit grid nothing is ever drawn.
  assert.equal(dotOpacity(4, 0, 4), 0);
});

/** Every dot centre a tile draws in a screen window, as flow positions. */
function drawn(tile, camera, span = 400) {
  const out = [];
  for (let i = -2; i * tile.size < span; i++)
    for (let j = -2; j * tile.size < span; j++)
      for (const [cx, cy] of tile.dots)
        out.push([
          (tile.x + i * tile.size + cx - camera.x) / camera.zoom,
          (tile.y + j * tile.size + cy - camera.y) / camera.zoom,
        ]);
  return out;
}

const near = (value, gap) => {
  const rest = Math.abs(value / gap - Math.round(value / gap));
  return rest < 1e-6;
};

test("every drawn dot sits on its level's grid from the origin, at one size (G2, G3)", () => {
  for (const camera of [
    { x: 0, y: 0, zoom: 1 },
    { x: 37.5, y: -912.25, zoom: 0.1 },
    { x: -4410.7, y: 1208.3, zoom: 1.8 },
    { x: 13, y: 7, zoom: 3.3 },
    { x: 250.5, y: 99, zoom: 0.93 },
  ]) {
    const tiles = dotTiles(camera.x, camera.y, camera.zoom);
    for (const [index, tile] of tiles.entries())
      for (const [x, y] of drawn(tile, camera)) {
        assert.ok(near(x, tile.gap) && near(y, tile.gap), `${x},${y}`);
        if (index > 0)
          assert.ok(
            !(near(x, tile.gap * 2) && near(y, tile.gap * 2)),
            "the in-between dots leave the base level's dots alone",
          );
      }
    // Every dot fits inside its tile: none is clipped at a tile's edge.
    for (const tile of tiles)
      for (const [cx, cy] of tile.dots)
        for (const v of [cx, cy])
          assert.ok(v - DOT_SIZE / 2 > 0 && v + DOT_SIZE / 2 < tile.size);
  }
});

test("a dot under a box corner stays put while zooming about any point (G3)", () => {
  // On the 128-unit grid, so every base level from 10 % up draws a dot there.
  const corner = [256, -128];
  for (const pivot of [
    [0, 0],
    [413, 287],
    [-90, 655],
  ]) {
    let camera = { x: 120, y: 80, zoom: 0.4 };
    for (let step = 0; step < 60; step++) {
      const zoom = camera.zoom * 1.05;
      if (zoom > 4) break;
      // Zoom about the pivot: the flow point under it stays under it.
      const fx = (pivot[0] - camera.x) / camera.zoom;
      const fy = (pivot[1] - camera.y) / camera.zoom;
      camera = { x: pivot[0] - fx * zoom, y: pivot[1] - fy * zoom, zoom };
      const screen = [
        camera.x + corner[0] * camera.zoom,
        camera.y + corner[1] * camera.zoom,
      ];
      const [base] = dotTiles(camera.x, camera.y, camera.zoom);
      // The base tile repeats every `size` px from its origin: a dot is there when the
      // corner is a whole number of tiles from the tile's own dot.
      const [cx, cy] = base.dots[0];
      const dot = [
        (screen[0] - base.x - cx) / base.size,
        (screen[1] - base.y - cy) / base.size,
      ].every((tiles) => Math.abs(tiles - Math.round(tiles)) < 1e-6);
      assert.ok(dot, `a dot under the corner at ${zoom}`);
    }
  }
});

/** A rendered `DotPaper` svg in the DOM. */
async function paper() {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render(h(paperModule.DotPaper, { gap: 16, size: 1.25 })),
  );
  return { svg: host.querySelector("svg"), close: () => view.unmount() };
}

/** Lets pending promise callbacks (a decoded mask) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** A decode that is ready at once, still a promise as the browser's. */
const decoded = () => Promise.resolve();

/** A clock the test advances by hand: frames and timers run when `tick` passes them. */
function manualClock() {
  let now = 0;
  let id = 0;
  const frames = new Map();
  const timers = new Map();
  return {
    now: () => now,
    frame(run) {
      frames.set(++id, run);
      return id;
    },
    cancelFrame: (key) => frames.delete(key),
    later(run, ms) {
      timers.set(++id, { run, at: now + ms });
      return id;
    },
    cancelLater: (key) => timers.delete(key),
    tick(ms) {
      for (let t = 0; t < ms; t += 16) {
        now += Math.min(16, ms - t);
        for (const [key, timer] of [...timers])
          if (timer.at <= now) {
            timers.delete(key);
            timer.run();
          }
        const due = [...frames];
        frames.clear();
        for (const [, run] of due) run();
      }
    },
  };
}

test("the painter sets the dot tiles directly, the radius one size at every zoom (G2, G4)", async () => {
  const { svg, close } = await paper();
  try {
    assert.ok(svg.matches(".react-flow__background.dot-ground"));
    assert.equal(svg.getAttribute("data-diagram-export"), "exclude");
    const p = painter.paintGround(svg, { clock: manualClock() });
    // One tile pinned by hand: at 100 % with the origin at (40, -30) the 16-unit dots' tile
    // starts at (0, 10), its dot in the middle, so dots fall on x = 40 + 16k, y = -30 + 16k.
    p.camera(40, -30, 1);
    const pinned = svg.querySelector('[data-dot-level="0"]');
    assert.deepEqual(
      ["x", "y", "width", "height"].map((name) => pinned.getAttribute(name)),
      ["0", "10", "16", "16"],
    );
    assert.deepEqual(
      ["cx", "cy"].map((name) =>
        pinned.querySelector("circle").getAttribute(name),
      ),
      ["8", "8"],
    );
    const radii = new Set();
    for (const zoom of [0.1, 0.25, 0.5, 1, 1.75, 2, 4]) {
      p.camera(40, -30, zoom);
      const tiles = dotTiles(40, -30, zoom);
      const base = svg.querySelector('[data-dot-level="0"]');
      assert.equal(Number(base.getAttribute("width")), tiles[0].size);
      assert.equal(Number(base.getAttribute("x")), tiles[0].x);
      const layer = svg.querySelector('[data-dot-layer="1"]');
      assert.equal(
        Number(layer.getAttribute("opacity")),
        tiles[1]?.opacity ?? 0,
        `fine layer at ${zoom}`,
      );
      for (const circle of svg.querySelectorAll("circle"))
        radii.add(circle.getAttribute("r"));
    }
    assert.deepEqual([...radii], ["0.625"], "the dot is 1.25 px across");
    p.dispose();
  } finally {
    await act(async () => close());
  }
});

test("the halo repaints at most every 100 ms while boxes move, and once after (G4)", async () => {
  const { svg, close } = await paper();
  try {
    const clock = manualClock();
    const painted = [];
    const p = painter.paintGround(svg, {
      every: painter.BOARD_REPAINT_MS,
      clock,
      decode: decoded,
      unit: painter.BOARD_MASK_UNIT,
      mask: (rects, plan) => {
        painted.push({ at: clock.now(), x: rects[0].x, unit: plan.unit });
        return "data:image/png;base64,";
      },
    });
    p.camera(0, 0, 1);
    // A one-second drag, one box change a frame.
    for (let frame = 0; frame < 60; frame++) {
      p.boxes([{ x: frame * 4, y: 0, width: 160, height: 80 }]);
      clock.tick(16);
      // Camera frames never repaint the mask.
      p.camera(frame, 0, 1 + frame / 100);
    }
    clock.tick(400);
    await settle();
    assert.ok(painted.length >= 8 && painted.length <= 11, `${painted.length}`);
    for (let i = 1; i < painted.length; i++)
      assert.ok(painted[i].at - painted[i - 1].at >= 100, `gap at ${i}`);
    assert.equal(painted.at(-1).x, 59 * 4, "the last place is painted");
    assert.equal(painted.at(-1).unit, 8, "on the board's coarser mask");
    assert.equal(svg.style.visibility, "visible");
    // Nothing moved: nothing repaints.
    const count = painted.length;
    p.boxes([{ x: 59 * 4, y: 0, width: 160, height: 80 }]);
    clock.tick(400);
    assert.equal(painted.length, count);
    p.dispose();
  } finally {
    await act(async () => close());
  }
});

test("an empty board hugs the area around its origin; an empty diagram hides (G1)", async () => {
  const { svg, close } = await paper();
  try {
    const clock = manualClock();
    const hugged = [];
    const mask = (rects) => {
      hugged.push(rects);
      return "data:image/png;base64,";
    };
    const board = painter.paintGround(svg, {
      empty: painter.EMPTY_BOARD_AREA,
      clock,
      mask,
      decode: decoded,
    });
    board.boxes([]);
    clock.tick(16);
    await settle();
    assert.deepEqual(hugged.at(-1), [
      { x: -240, y: -160, width: 480, height: 320 },
    ]);
    assert.equal(svg.style.visibility, "visible");
    board.dispose();
    const diagram = painter.paintGround(svg, { clock, mask, decode: decoded });
    diagram.boxes([{ x: 0, y: 0, width: 10, height: 10 }]);
    clock.tick(16);
    diagram.boxes([]);
    clock.tick(16);
    await settle();
    assert.equal(svg.style.visibility, "", "back to the stylesheet's hidden");
    diagram.dispose();
  } finally {
    await act(async () => close());
  }
});

test("a box whose dots stop behind it is painted anew at the same place (DG-537)", async () => {
  const { svg, close } = await paper();
  try {
    const clock = manualClock();
    const painted = [];
    const p = painter.paintGround(svg, {
      clock,
      mask: (rects) => `data:,${painted.push(rects)}`,
      decode: () => Promise.resolve(),
    });
    const box = { x: 0, y: 0, width: 200, height: 100 };
    for (const rects of [
      [box],
      [{ ...box, clear: true }],
      [{ ...box, clear: true }],
    ]) {
      p.boxes(rects);
      clock.tick(16);
      await settle();
    }
    assert.deepEqual(painted, [[box], [{ ...box, clear: true }]]);
    p.dispose();
  } finally {
    await act(async () => close());
  }
});

test("a new mask lands only once decoded, with its place in the same step; a stale one never does", async () => {
  const { svg, close } = await paper();
  try {
    const clock = manualClock();
    const pending = [];
    let n = 0;
    const p = painter.paintGround(svg, {
      clock,
      mask: () => `data:image/png;base64,mask${++n}`,
      // The browser decodes on its own time: each decode resolves when the test says so.
      decode: (url) => new Promise((resolve) => pending.push({ url, resolve })),
    });
    p.camera(100, 50, 2);
    p.boxes([{ x: 0, y: 0, width: 200, height: 100 }]);
    clock.tick(16);
    pending.shift().resolve();
    await settle();
    assert.equal(svg.style.maskImage, "url(data:image/png;base64,mask1)");
    const first = svg.style.maskPosition;
    assert.ok(first, "placed");
    // The box moves far: the new mask is drawn but not decoded yet.
    p.boxes([{ x: 4000, y: 0, width: 200, height: 100 }]);
    clock.tick(16);
    assert.equal(pending.length, 1);
    p.camera(100, 50, 2);
    await settle();
    assert.equal(
      svg.style.maskImage,
      "url(data:image/png;base64,mask1)",
      "the old mask stays until the new one is decoded",
    );
    assert.equal(svg.style.maskPosition, first, "at its own place");
    // A third paint overtakes the second before it decodes.
    p.boxes([{ x: 8000, y: 0, width: 200, height: 100 }]);
    clock.tick(16);
    const [second, third] = pending.splice(0);
    second.resolve();
    await settle();
    assert.equal(
      svg.style.maskImage,
      "url(data:image/png;base64,mask1)",
      "an overtaken decode is dropped",
    );
    third.resolve();
    await settle();
    assert.equal(svg.style.maskImage, "url(data:image/png;base64,mask3)");
    assert.notEqual(svg.style.maskPosition, first, "image and place together");
    // The new place is the third mask's plan at the current camera.
    const [x] = svg.style.maskPosition.split(" ").map(parseFloat);
    assert.ok(x > 100 + 7000 * 2, `placed at the moved box: ${x}`);
    p.dispose();
  } finally {
    await act(async () => close());
  }
});

test("DotGround follows the flow camera without a React render (G4, G5)", async () => {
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
        { id: "ground", onRender: () => commits++ },
        h(ReactFlowProvider, null, h(Capture), h(ground.DotGround)),
      ),
    ),
  );
  try {
    const svg = host.querySelector("svg.dot-ground");
    assert.equal(svg.querySelectorAll("pattern").length, 2);
    const before = commits;
    for (const zoom of [0.1, 0.6, 1, 2.5, 4])
      await act(async () => store.setState({ transform: [12, 34, zoom] }));
    assert.equal(commits, before, "no render per camera frame");
    const tiles = dotTiles(12, 34, 4);
    const base = svg.querySelector('[data-dot-level="0"]');
    assert.equal(Number(base.getAttribute("width")), tiles[0].size);
    assert.equal(Number(base.getAttribute("y")), tiles[0].y);
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});
