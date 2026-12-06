// DG-532 study extras: images dropped or pasted on the board (src/whiteboard-study/media.ts) get
// an in-memory media ID and a box at the drop point, capped at 480 x 360 board units, several in
// a row 16 units apart, every number with at most two decimals.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  IMAGE_CAP,
  IMAGE_ROW_GAP,
  imageBoxAt,
  imageFiles,
  nextMediaId,
  placedSize,
  rowOfBoxes,
} = (
  await runnerImport(`${root}src/whiteboard-study/media.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("in-memory media IDs are mem-1, mem-2, ... and never repeat in a page", () => {
  const first = nextMediaId();
  const second = nextMediaId();
  assert.match(first, /^mem-\d+$/);
  assert.match(second, /^mem-\d+$/);
  assert.notEqual(first, second);
  assert.equal(Number(second.slice(4)), Number(first.slice(4)) + 1);
});

test("a large picture is scaled into the 480 x 360 cap with its aspect, a small one keeps its size", () => {
  assert.deepEqual(placedSize({ width: 1920, height: 1080 }), {
    w: 480,
    h: 270,
  });
  assert.deepEqual(placedSize({ width: 600, height: 1200 }), {
    w: 180,
    h: 360,
  });
  assert.deepEqual(placedSize({ width: 100, height: 40 }), { w: 100, h: 40 });
  const odd = placedSize({ width: 1000, height: 777 });
  assert.ok(odd.w <= IMAGE_CAP.w && odd.h <= IMAGE_CAP.h);
  assert.equal(Math.round(odd.h * 100) / 100, odd.h);
});

test("an image is centred on the drop point, on either side of the origin", () => {
  assert.deepEqual(imageBoxAt({ x: -100.333, y: 20 }, { w: 100, h: 40 }), {
    x: -150.33,
    y: 0,
    w: 100,
    h: 40,
  });
});

test("several images go in one row centred on the point, 16 units apart, tops aligned", () => {
  const boxes = rowOfBoxes({ x: 0, y: 0 }, [
    { w: 100, h: 50 },
    { w: 200, h: 100 },
  ]);
  assert.equal(boxes.length, 2);
  assert.equal(boxes[1].x - (boxes[0].x + boxes[0].w), IMAGE_ROW_GAP);
  assert.equal(boxes[0].y, boxes[1].y);
  assert.equal(boxes[0].x, -158);
  assert.equal(boxes[0].y, -50);
  assert.deepEqual(rowOfBoxes({ x: 0, y: 0 }, []), []);
});

test("only PNG, JPEG, WebP, SVG and GIF files are taken from a drop or paste", () => {
  const files = [
    { name: "a.png", type: "image/png" },
    { name: "b.pdf", type: "application/pdf" },
    { name: "c.svg", type: "image/svg+xml" },
    { name: "d.tiff", type: "image/tiff" },
  ];
  assert.deepEqual(
    imageFiles(files).map((file) => file.name),
    ["a.png", "c.svg"],
  );
  assert.deepEqual(imageFiles(null), []);
});
