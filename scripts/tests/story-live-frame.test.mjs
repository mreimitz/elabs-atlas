/**
 * Owner report 2026-11-15: a diagram scene in Present follows the presenter live. The presenter
 * sends the area it shows (src/story-player/live-frame.ts), the audience fits that area whole into
 * its own, differently shaped window, and the right-click pointer is placed on a diagram scene
 * against that fitted area (src/story-player/present/presenter-pointer.tsx).
 *
 * Run: node --test scripts/tests/story-live-frame.test.mjs
 */
import assert from "node:assert/strict";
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
const { frameOfViewport, viewportForFrame, fittedRect, isSceneFrame } =
  await load("src/story-player/live-frame.ts");
const { currentSlide, mountPointerMarker } = await load(
  "src/story-player/present/presenter-pointer.tsx",
);

const close = (actual, expected, message) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${message}: ${actual} vs ${expected}`,
  );

test("the audience shows the presenter's area whole and centred, whatever its window's shape", () => {
  // The presenter's stage: 800x600, zoomed to 2 and panned.
  const presenter = { x: -300, y: -100, zoom: 2 };
  const frame = frameOfViewport(presenter, { width: 800, height: 600 });
  assert.deepEqual(frame, { x: 150, y: 50, width: 400, height: 300 });
  // A wide audience screen: the height decides, the area is centred across.
  const audience = viewportForFrame(frame, { width: 1920, height: 1080 });
  close(audience.zoom, 3.6, "zoom");
  const centre = {
    x: (1920 / 2 - audience.x) / audience.zoom,
    y: (1080 / 2 - audience.y) / audience.zoom,
  };
  close(centre.x, 350, "centre x");
  close(centre.y, 200, "centre y");
  // Every corner of the presenter's area is on the audience screen.
  for (const [fx, fy] of [
    [150, 50],
    [550, 350],
  ]) {
    const sx = fx * audience.zoom + audience.x;
    const sy = fy * audience.zoom + audience.y;
    assert.ok(
      sx >= -1e-9 && sx <= 1920 + 1e-9 && sy >= -1e-9 && sy <= 1080 + 1e-9,
    );
  }
  // The same window shape gives the presenter's own viewport back.
  const same = viewportForFrame(frame, { width: 800, height: 600 });
  close(same.x, presenter.x, "x");
  close(same.y, presenter.y, "y");
  close(same.zoom, presenter.zoom, "zoom");
  assert.equal(frameOfViewport(presenter, { width: 0, height: 600 }), null);
  assert.equal(
    viewportForFrame({ ...frame, width: 0 }, { width: 10, height: 10 }),
    null,
  );
  assert.equal(isSceneFrame({ ...frame, note: "x" }), false);
});

test("right-click pointing finds a diagram scene, and the audience places the point against the presenter's fitted area", () => {
  const dom = new JSDOM(
    '<div id="stage"><section data-story-stage><div data-slot="canvas-scene" aria-roledescription="Diagram"></div></section></div>',
  );
  const stage = dom.window.document.querySelector("#stage");
  const canvas = stage.querySelector("[data-slot=canvas-scene]");
  assert.equal(
    currentSlide(stage),
    canvas,
    "a diagram scene is a pointing surface",
  );
  // The audience's canvas is 1920x1080; the presenter's area is 4:3, so it sits centred, 1440 wide.
  stage.getBoundingClientRect = canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 1920,
    height: 1080,
  });
  assert.deepEqual(
    fittedRect({ left: 0, top: 0, width: 1920, height: 1080 }, 4 / 3),
    {
      left: 240,
      top: 0,
      width: 1440,
      height: 1080,
    },
  );
  const marker = mountPointerMarker(stage, () => 4 / 3);
  marker.show({ x: 0.5, y: 0.25, color: "#00aa66" });
  const circle = stage.querySelector("[data-slot=story-pointer]");
  assert.equal(circle.parentElement.style.left, "240px");
  assert.equal(circle.parentElement.style.width, "1440px");
  assert.equal(circle.style.left, "720px");
  assert.equal(circle.style.top, "270px");
  marker.dispose();
  // Without the presenter's area (the presenter's own marker), the whole canvas is the surface.
  const own = mountPointerMarker(stage);
  own.show({ x: 0.5, y: 0.25, color: "#00aa66" });
  const mine = stage.querySelector("[data-slot=story-pointer]");
  assert.equal(mine.parentElement.style.width, "1920px");
  own.dispose();
});
