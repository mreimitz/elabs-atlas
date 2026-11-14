// DG-218: comments on an Image asset mark an area of the picture as a `rect` anchor whose
// fractions are of the picture's own pixels. The page draws the picture `object-contain`, so the
// drawn pixels sit letterboxed inside the element; these checks pin the mapping both ways.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { containedBox, imageAnchorOf, imageTargets, anchorPixels, boxBetween } =
  (
    await runnerImport(`${root}/src/comments/image-anchor.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

test("a wide picture in a taller box is letterboxed above and below", () => {
  // 800 x 400 picture in a 400 x 400 element at (10, 20): drawn 400 x 200, 100 down.
  assert.deepEqual(
    containedBox(
      { x: 10, y: 20, width: 400, height: 400 },
      { width: 800, height: 400 },
    ),
    { x: 10, y: 120, width: 400, height: 200 },
  );
});

test("a tall picture in a wider box is pillarboxed left and right", () => {
  assert.deepEqual(
    containedBox(
      { x: 0, y: 0, width: 600, height: 300 },
      { width: 300, height: 600 },
    ),
    { x: 225, y: 0, width: 150, height: 300 },
  );
});

test("an unknown or empty size draws nothing", () => {
  const frame = { x: 0, y: 0, width: 600, height: 300 };
  assert.equal(containedBox(frame, { width: 0, height: 0 }), null);
  assert.equal(
    containedBox({ ...frame, width: 0 }, { width: 10, height: 10 }),
    null,
  );
});

test("a marked area becomes fractions of the drawn picture, clipped to it", () => {
  const picture = { x: 100, y: 50, width: 400, height: 200 };
  assert.deepEqual(
    imageAnchorOf({ x: 200, y: 100, width: 100, height: 50 }, picture),
    { kind: "rect", x: 0.25, y: 0.25, w: 0.25, h: 0.25 },
  );
  // Half of it lies left of the picture: only the part on it is kept.
  assert.deepEqual(
    imageAnchorOf({ x: 50, y: 50, width: 100, height: 200 }, picture),
    { kind: "rect", x: 0, y: 0, w: 0.125, h: 1 },
  );
  // Wholly in the letterbox: no place on the picture.
  assert.equal(
    imageAnchorOf({ x: 0, y: 0, width: 90, height: 40 }, picture),
    null,
  );
});

test("a rect anchor draws as a frame over the same pixels at any size", () => {
  const anchor = { kind: "rect", x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
  const thread = (id, number, a) => ({
    id,
    number,
    anchor: a,
    authorId: "u",
    authorName: "Ada",
    firstLine: "Look here",
    status: "open",
    createdAt: "2026-10-27T10:00:00.000Z",
  });
  const small = imageTargets(
    [
      thread("a", 1, anchor),
      thread("b", 2, { kind: "element", elementId: "api" }),
      thread("c", 3, { kind: "story", stepIndex: 0 }),
    ],
    { x: 0, y: 0, width: 400, height: 200 },
  );
  assert.equal(small.length, 1, "only rect anchors have a place on a picture");
  assert.equal(small[0].kind, "frame");
  assert.deepEqual(small[0].box, { x: 100, y: 100, width: 200, height: 50 });
  const large = imageTargets([thread("a", 1, anchor)], {
    x: 10,
    y: 10,
    width: 800,
    height: 400,
  });
  assert.deepEqual(large[0].box, { x: 210, y: 210, width: 400, height: 100 });
});

test("the anchor names the same pixels of the picture itself", () => {
  assert.deepEqual(
    anchorPixels(
      { kind: "rect", x: 0.25, y: 0.5, w: 0.5, h: 0.25 },
      { width: 1600, height: 900 },
    ),
    { x: 400, y: 450, width: 800, height: 225 },
  );
});

test("a drag spans the box between its two corners, in either direction", () => {
  assert.deepEqual(boxBetween({ x: 30, y: 40 }, { x: 10, y: 5 }), {
    x: 10,
    y: 5,
    width: 20,
    height: 35,
  });
});
