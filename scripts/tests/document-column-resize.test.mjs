/**
 * Owner request 2026-10-19: the arithmetic of a column grid's resize handles. A ratio goes onto
 * the drag scale (at most 12 units), a drag moves whole units between the two columns of its
 * boundary only, each column keeps 1-12 units, and the ratio written is reduced (equal columns
 * write none). The handle's place is the middle of the gap between its two columns.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const math = await load("src/document-editor/engine/column-resize.ts");

test("a written ratio is read, and a missing or malformed one is equal columns", () => {
  assert.deepEqual(math.ratioParts("1:2", 2), [1, 2]);
  assert.deepEqual(math.ratioParts("2:1:1", 3), [2, 1, 1]);
  assert.deepEqual(math.ratioParts(undefined, 3), [1, 1, 1]);
  assert.deepEqual(math.ratioParts("1:2", 3), [1, 1, 1], "count differs");
  assert.deepEqual(math.ratioParts("0:13", 2), [1, 1], "outside 1-12");
});

test("the drag scale multiplies a ratio up to at most 12 units", () => {
  assert.deepEqual(math.scaleParts([1, 2]), [4, 8]);
  assert.deepEqual(math.scaleParts([1, 1]), [6, 6]);
  assert.deepEqual(math.scaleParts([1, 1, 1, 1]), [3, 3, 3, 3]);
  assert.deepEqual(math.scaleParts([1, 2, 1]), [3, 6, 3]);
  assert.deepEqual(math.scaleParts([2, 3]), [4, 6], "5 does not divide 12");
  assert.deepEqual(math.scaleParts([7, 8]), [7, 8], "already past 12");
});

test("a drag moves whole units between the boundary's two columns only", () => {
  assert.deepEqual(math.resizeParts([4, 8], 0, 2), [6, 6]);
  assert.deepEqual(math.resizeParts([4, 8], 0, -1), [3, 9]);
  assert.deepEqual(math.resizeParts([3, 6, 3], 1, -2), [3, 4, 5]);
  assert.deepEqual(
    math.resizeParts([3, 3, 3, 3], 2, 1),
    [3, 3, 4, 2],
    "the other columns keep their widths",
  );
  assert.deepEqual(math.resizeParts([4, 8], 0, 1.4), [5, 7], "whole units");
  assert.deepEqual(math.resizeParts([4, 8], 1, 3), [4, 8], "no such boundary");
});

test("a column keeps at least one unit and at most 12", () => {
  assert.deepEqual(math.resizeParts([4, 8], 0, -10), [1, 11]);
  assert.deepEqual(math.resizeParts([4, 8], 0, 10), [11, 1]);
  assert.deepEqual(math.resizeParts([7, 8], 0, 20), [12, 3], "at most 12");
  assert.deepEqual(math.resizeParts([7, 8], 0, -20), [3, 12]);
  assert.deepEqual(math.boundaryRange([7, 8], 0), [3, 12]);
  assert.deepEqual(math.boundaryRange([3, 6, 3], 1), [1, 8]);
});

test("the ratio written is reduced, and equal columns write none", () => {
  assert.equal(math.ratioToWrite([4, 8]), "1:2");
  assert.equal(math.ratioToWrite([3, 9]), "1:3");
  assert.equal(math.ratioToWrite([5, 7]), "5:7");
  assert.equal(math.ratioToWrite([3, 4, 5]), "3:4:5");
  assert.equal(math.ratioToWrite([6, 6]), null);
  assert.equal(math.ratioToWrite([3, 3, 3, 3]), null);
  assert.deepEqual(math.reduceParts([4, 6, 2]), [2, 3, 1]);
});

test("pointer pixels become whole units of the track", () => {
  assert.equal(math.unitsOf(100, 600, 12), 2);
  assert.equal(math.unitsOf(74, 600, 12), 1);
  assert.equal(math.unitsOf(76, 600, 12), 2);
  assert.equal(math.unitsOf(-120, 600, 12), -2);
  assert.equal(math.unitsOf(100, 0, 12), 0, "no layout: no move");
});

test("a handle sits in the middle of the gap after its column", () => {
  assert.equal(
    math.boundaryOffset([4, 8], 0, "1.5rem"),
    "calc((100% - 1 * 1.5rem) * 0.333333 + 0.5 * 1.5rem)",
  );
  assert.equal(
    math.boundaryOffset([3, 6, 3], 1, "1.5rem"),
    "calc((100% - 2 * 1.5rem) * 0.75 + 1.5 * 1.5rem)",
  );
});

test("successive one-unit steps stay on the same scale", () => {
  // The keyboard writes after each step; the next step starts from the written ratio.
  let ratio = "1:2";
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    const parts = math.scaleParts(math.ratioParts(ratio, 2));
    ratio = math.ratioToWrite(math.resizeParts(parts, 0, -1)) ?? "1:1";
    seen.push(ratio);
  }
  assert.deepEqual(seen, ["1:3", "1:5", "1:11", "1:11"]);
});
