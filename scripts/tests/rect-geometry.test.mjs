// DG-327 step 1b: the frame-agnostic rectangle layer's pure geometry
// (src/story-editor/rect-geometry.ts): drag proposals, bounds, the values a drop writes and the
// keyboard nudge, in frame units (slide canvas px here, page shares at the end).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  RESIZE_HANDLES,
  axisModes,
  changedKeys,
  keepInside,
  nudgeRect,
  proposeRect,
} from "../../src/story-editor/rect-geometry.ts";

const frame = { x: 0, y: 0, w: 1920, h: 1080 };
const rect = { x: 100, y: 200, w: 300, h: 150 };

test("there are eight resize handles and each axis mode follows its handle", () => {
  assert.equal(RESIZE_HANDLES.length, 8);
  assert.deepEqual(axisModes("move"), { x: "move", y: "move" });
  assert.deepEqual(axisModes("nw"), { x: "start", y: "start" });
  assert.deepEqual(axisModes("e"), { x: "end", y: "none" });
  assert.deepEqual(axisModes("s"), { x: "none", y: "end" });
});

test("a move shifts the rectangle; a resize keeps the opposite edge and the minimum size", () => {
  assert.deepEqual(proposeRect(rect, "move", 10, -5, 24), {
    x: 110,
    y: 195,
    w: 300,
    h: 150,
  });
  assert.deepEqual(proposeRect(rect, "se", 20, 30, 24), {
    x: 100,
    y: 200,
    w: 320,
    h: 180,
  });
  // The west edge moves right by 400: the width stops at 24, the east edge stays at 400.
  const west = proposeRect(rect, "w", 400, 0, 24);
  assert.equal(west.w, 24);
  assert.equal(west.x + west.w, 400);
});

test("keepInside holds a moved rectangle in its bounds and says which axis it changed", () => {
  const kept = keepInside({ ...rect, x: -40, y: 1000 }, frame, "move");
  assert.deepEqual(kept.rect, { x: 0, y: 930, w: 300, h: 150 });
  assert.deepEqual(kept.moved, { x: true, y: true });
  const inside = keepInside(rect, frame, "move");
  assert.deepEqual(inside.moved, { x: false, y: false });
  const east = keepInside({ ...rect, w: 2000 }, frame, "e");
  assert.equal(east.rect.x + east.rect.w, 1920);
});

test("a drop writes only the values its handle moved", () => {
  assert.deepEqual(changedKeys("move"), ["x", "y"]);
  assert.deepEqual(changedKeys("se"), ["w", "h"]);
  assert.deepEqual(changedKeys("nw"), ["x", "w", "y", "h"]);
  assert.deepEqual(changedKeys("n"), ["y", "h"]);
});

test("a nudge moves inside the bounds, and with resize grows the right or bottom edge", () => {
  const opts = { resize: false, bounds: frame, minSize: 24 };
  assert.deepEqual(nudgeRect(rect, 10, 0, opts), {
    rect: { x: 110, y: 200, w: 300, h: 150 },
    keys: ["x", "y"],
  });
  assert.equal(nudgeRect({ ...rect, x: 0 }, -1, 0, opts).rect.x, 0);
  const grow = nudgeRect(rect, 0, 10, { ...opts, resize: true });
  assert.deepEqual(grow, {
    rect: { x: 100, y: 200, w: 300, h: 160 },
    keys: ["h"],
  });
  const shrink = nudgeRect({ ...rect, w: 30 }, -10, 0, {
    ...opts,
    resize: true,
  });
  assert.deepEqual(shrink.rect, { x: 100, y: 200, w: 24, h: 150 });
  assert.deepEqual(shrink.keys, ["w"]);
});

test("the same geometry works in page shares (0..1)", () => {
  const page = { x: 0, y: 0, w: 1, h: 1 };
  const area = { x: 0.1, y: 0.1, w: 0.5, h: 0.2 };
  const moved = keepInside(
    proposeRect(area, "move", 0.6, 0, 0.02),
    page,
    "move",
  );
  assert.ok(Math.abs(moved.rect.x - 0.5) < 1e-9);
  assert.equal(moved.moved.x, true);
  const shrunk = proposeRect(area, "e", -0.9, 0, 0.02);
  assert.equal(shrunk.w, 0.02);
});
