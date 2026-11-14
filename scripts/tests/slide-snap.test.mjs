// DG-225 deliverable a: snapping math for box drag and resize (src/story/slide-snap.ts).
// Geometry from the RS-18 template contract: title-content's content region (71, 289,
// 1778 × 661) and the master's fixed chrome, canvas px.
import assert from "node:assert/strict";
import { test } from "node:test";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  SNAP_THRESHOLD_PX,
  snapBox,
  toCanvasRect,
  toRegionPercent,
} from "../../src/story/slide-snap.ts";

const content = { x: 71, y: 289, w: 1778, h: 661 };
const region = { kind: "region", id: "content", rect: content };
const chrome = contract.fixed.map((zone) => ({
  kind: "chrome",
  id: zone.zone,
  rect: { x: zone.x, y: zone.y, w: zone.w, h: zone.h },
}));
const box = { kind: "box", id: "b-1" };

test("the threshold is 8 screen px, converted to canvas px by the scale", () => {
  assert.equal(SNAP_THRESHOLD_PX, 8);
  // At half size 8 screen px are 16 canvas px: 15 px from the region's left edge snaps.
  const near = snapBox({
    subject: box,
    rect: { x: 86, y: 500, w: 200, h: 100 },
    targets: [region],
    scale: 0.5,
    mode: { y: "none" },
  });
  assert.deepEqual(near.rect, { x: 71, y: 500, w: 200, h: 100 });
  assert.deepEqual(near.guides, [
    {
      axis: "x",
      at: 71,
      anchor: "start",
      target: { kind: "region", id: "content", anchor: "start" },
    },
  ]);
  // 17 px does not; at full size even 9 px does not.
  const far = snapBox({
    subject: box,
    rect: { x: 88, y: 500, w: 200, h: 100 },
    targets: [region],
    scale: 0.5,
    mode: { y: "none" },
  });
  assert.deepEqual(far.rect, { x: 88, y: 500, w: 200, h: 100 });
  assert.deepEqual(far.guides, []);
  const full = snapBox({
    subject: box,
    rect: { x: 80, y: 500, w: 200, h: 100 },
    targets: [region],
    scale: 1,
    mode: { y: "none" },
  });
  assert.equal(full.rect.x, 80);
});

test("at most one snap per axis: the nearest line wins, centres included", () => {
  // Box centre 963 is 3 px from the region centre 960; its left edge 863 is 5 px from a
  // sibling's right edge 858. The centre wins; one guide per axis.
  const sibling = {
    kind: "sibling",
    id: "b-2",
    rect: { x: 658, y: 300, w: 200, h: 100 },
  };
  const result = snapBox({
    subject: box,
    rect: { x: 863, y: 305, w: 200, h: 100 },
    targets: [sibling, region],
    scale: 1,
  });
  assert.deepEqual(result.rect, { x: 860, y: 300, w: 200, h: 100 });
  assert.deepEqual(
    result.guides.map((g) => [
      g.axis,
      g.at,
      g.anchor,
      g.target.id,
      g.target.anchor,
    ]),
    [
      ["x", 960, "centre", "content", "centre"],
      ["y", 300, "start", "b-2", "start"],
    ],
  );
});

test("fixed chrome contributes its edges, not its centre; a box ignores itself", () => {
  // The logo zone is x 61…187; its centre 124 is no snap line.
  const atCentre = snapBox({
    subject: box,
    rect: { x: 120, y: 900, w: 8, h: 8 },
    mode: { x: "start", y: "none" },
    targets: chrome,
    scale: 1,
  });
  assert.equal(atCentre.rect.x, 120);
  const atEdge = snapBox({
    subject: box,
    rect: { x: 190, y: 900, w: 50, h: 8 },
    mode: { x: "start", y: "none" },
    targets: chrome,
    scale: 1,
  });
  assert.deepEqual(atEdge.rect, { x: 187, y: 900, w: 53, h: 8 });
  assert.equal(atEdge.guides[0].target.id, "logo");
  const self = snapBox({
    subject: box,
    rect: { x: 400, y: 400, w: 100, h: 100 },
    targets: [
      { kind: "sibling", id: "b-1", rect: { x: 403, y: 403, w: 100, h: 100 } },
    ],
    scale: 1,
  });
  assert.deepEqual(self.guides, []);
});

test("a resize snaps only the dragged edge and never turns the box inside out", () => {
  const result = snapBox({
    subject: box,
    rect: { x: 200, y: 400, w: 1645, h: 300 },
    mode: { x: "end", y: "end" },
    targets: [region],
    scale: 1,
  });
  // Right edge 1845 → region right 1849; bottom 700 → no line within 8.
  assert.deepEqual(result.rect, { x: 200, y: 400, w: 1649, h: 300 });
  const tiny = snapBox({
    subject: box,
    rect: { x: 75, y: 400, w: 3, h: 50 },
    mode: { x: "end", y: "none" },
    targets: [region],
    scale: 1,
  });
  // The only line in reach of the right edge (78) is the region's left edge 71: w would be -4.
  assert.deepEqual(tiny.rect, { x: 75, y: 400, w: 3, h: 50 });
});

test("fixed chrome cannot be moved; invalid requests are refused", () => {
  const moved = snapBox({
    subject: { kind: "chrome", id: "logo" },
    rect: { x: 61, y: 991, w: 126, h: 70 },
    targets: [region],
    scale: 1,
  });
  assert.equal(moved.ok, false);
  assert.equal(moved.reason, "fixed-chrome");
  const zero = snapBox({
    subject: box,
    rect: { x: 0, y: 0, w: 1, h: 1 },
    targets: [],
    scale: 0,
  });
  assert.equal(zero.reason, "invalid-request");
});

test("canvas px and region per cent convert both ways", () => {
  const percent = toRegionPercent(
    { x: 960, y: 619.5, w: 444.5, h: 165.25 },
    content,
  );
  assert.deepEqual(percent, { x: 50, y: 50, w: 25, h: 25 });
  assert.deepEqual(toCanvasRect(percent, content), {
    x: 960,
    y: 619.5,
    w: 444.5,
    h: 165.25,
  });
});
