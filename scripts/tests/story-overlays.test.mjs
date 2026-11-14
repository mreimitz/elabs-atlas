import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
const frame = await server.ssrLoadModule(`${root}src/story/frame-math.ts`);
const nav = await server.ssrLoadModule(`${root}src/story/story-nav.ts`);
await server.close();

const PANE = { width: 1500, height: 900 };
const LIMITS = { minZoom: 0.05, maxZoom: 1.25 };
const title = { x: 16, y: 16, width: 420, height: 110 };
const legend = { x: 16, y: 760, width: 260, height: 124 };
const nav_ = { x: 1300, y: 740, width: 184, height: 150 };
const caption = { x: 484, y: 700, width: 512, height: 190 };
const overlap = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

test("overlay insets keep the free area clear of every overlay", () => {
  const overlays = [title, legend, nav_, caption];
  const i = frame.overlayInsets(PANE, overlays);
  const free = {
    x: i.left,
    y: i.top,
    width: PANE.width - i.left - i.right,
    height: PANE.height - i.top - i.bottom,
  };
  for (const o of overlays) assert.ok(!overlap(free, o), JSON.stringify(o));
  assert.ok(free.width > 0 && free.height > 300);
});

test("framing lands inside the free area, never under the legend or title", () => {
  const overlays = [title, legend, nav_, caption];
  const i = frame.overlayInsets(PANE, overlays);
  const rect = { x: 0, y: 0, width: 600, height: 300 };
  const v = frame.storyFrameViewport([rect], PANE, i, LIMITS);
  const screen = {
    x: v.x + rect.x * v.zoom,
    y: v.y + rect.y * v.zoom,
    width: rect.width * v.zoom,
    height: rect.height * v.zoom,
  };
  for (const o of overlays) assert.ok(!overlap(screen, o));
});

test("a closed legend frees more room than an open one", () => {
  const open = frame.overlayInsets(PANE, [legend, caption]);
  const closed = frame.overlayInsets(PANE, [
    { ...legend, y: 850, height: 34 },
    caption,
  ]);
  assert.ok(closed.bottom <= open.bottom);
});

test("whole-diagram step holds a readable zoom and pans to the first target", () => {
  const all = { x: 0, y: 0, width: 4800, height: 2400 };
  const first = { x: 100, y: 200, width: 160, height: 90 };
  const insets = { top: 16, left: 16, right: 16, bottom: 200 };
  const fit = frame.storyFrameViewport([all], PANE, insets, LIMITS);
  assert.ok(fit.zoom < 0.4);
  const v = frame.storyFrameViewport([all], PANE, insets, LIMITS, 32, {
    readableZoom: frame.STORY_READABLE_ZOOM,
    focus: [first],
  });
  assert.equal(v.zoom, frame.STORY_READABLE_ZOOM);
  const cx = v.x + (first.x + first.width / 2) * v.zoom;
  assert.ok(cx > 0 && cx < PANE.width);
});

test("a collapsed-zone step is capped and keeps its surroundings", () => {
  const card = { x: 500, y: 300, width: 160, height: 90 };
  const insets = { top: 16, left: 16, right: 16, bottom: 200 };
  const plain = frame.storyFrameViewport([card], PANE, insets, LIMITS);
  const capped = frame.storyFrameViewport([card], PANE, insets, LIMITS, 32, {
    maxZoom: frame.STORY_COLLAPSED_MAX_ZOOM,
    context: 160,
  });
  assert.equal(plain.zoom, 1.25);
  assert.ok(capped.zoom <= frame.STORY_COLLAPSED_MAX_ZOOM);
});

test("markers pack into one row within the node width, extra ones become +n", () => {
  for (const [count, width] of [
    [1, 160],
    [3, 160],
    [5, 160],
    [8, 160],
    [4, 60],
  ]) {
    const packed = nav.packMarkers(count, width);
    assert.ok(packed.length <= count);
    for (const m of packed)
      assert.ok(
        m.left >= 0 && m.left + nav.MARKER_SIZE <= width + 1,
        `${count}@${width}`,
      );
    const shown = packed.filter((m) => m.more === undefined).length;
    const more = packed.find((m) => m.more !== undefined);
    assert.equal(shown + (more?.more ?? 0), count);
    // the right end stays free for a pin
    if (width >= 120)
      assert.ok(
        Math.max(...packed.map((m) => m.left)) + nav.MARKER_SIZE <=
          width - nav.PIN_RESERVE + 8,
      );
  }
  assert.equal(nav.packMarkers(3, 160).length, 3);
});

test("callout pins stand right of the markers", () => {
  const packed = nav.packMarkers(8, 160);
  const markerEnd = Math.max(...packed.map((m) => m.left)) + nav.MARKER_SIZE;
  assert.ok(nav.pinLeft(0, 160, 0, 12) >= markerEnd);
});

const story = {
  explicit: true,
  issues: [],
  steps: [0, 1, 2].map((i) => ({ id: `step:${i + 1}` })),
};
test("marker click starts the story at its step", () => {
  assert.equal(nav.stepIndexForNumber(story, 3), 2);
  assert.equal(nav.stepIndexForNumber(story, 9), null);
  assert.equal(nav.markerClickOutcome(null, 2), "start");
  assert.equal(nav.markerClickOutcome(1, 2), "start");
  assert.equal(nav.markerClickOutcome(2, 2), "toggle");
  assert.equal(nav.markerClickOutcome(null, null), "toggle");
});

test("last step: next stays put (end state comes from playback), previous at 1 stays", () => {
  assert.deepEqual(nav.moveOutcome(2, 3, 1), { kind: "finish" });
  assert.deepEqual(nav.moveOutcome(0, 3, -1), { kind: "stay" });
  assert.deepEqual(nav.moveOutcome(0, 3, 1), { kind: "go", index: 1 });
  assert.equal(
    nav.storyEnded({ index: 2, progress: 1, playing: false, count: 3 }),
    true,
  );
  assert.equal(
    nav.storyEnded({ index: 2, progress: 1, playing: true, count: 3 }),
    false,
  );
  assert.equal(
    nav.storyEnded({ index: 1, progress: 1, playing: false, count: 3 }),
    false,
  );
});
