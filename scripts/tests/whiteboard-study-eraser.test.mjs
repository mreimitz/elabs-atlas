// DG-532 study extras, review carry-over: Escape during an eraser gesture brings back the strokes
// the eraser dimmed and leaves the board as it was; releasing removes them as one edit. The end
// of a gesture is `endErase` (src/whiteboard-study/ink.ts), which the surface's Escape
// (`cancelInk`) and pointer release (`inkUp`) both call. The key event itself reaching
// `cancelInk` needs a browser and is not covered here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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
const { NOTHING_DIMMED, buildInk, endErase, strokesUnderEraser } = await load(
  "src/whiteboard-study/ink.ts",
);

const stroke = (id, y) =>
  buildInk(id, [
    { x: 0, y },
    { x: 100, y },
  ]);
const board = {
  whiteboard: 1,
  title: "Eraser",
  objects: [stroke("ink1", 0), stroke("ink2", 50), stroke("ink3", 200)],
};
const dimmed = () =>
  new Set(
    strokesUnderEraser(board.objects, { x: 50, y: -10 }, { x: 50, y: 60 }, 8),
  );

test("the eraser's path dims the strokes it crosses", () => {
  assert.deepEqual([...dimmed()], ["ink1", "ink2"]);
});

test("Escape mid-erase restores every dimmed stroke and leaves the board untouched", () => {
  const ended = endErase(board, dimmed(), "cancel");
  assert.equal(ended.board, board, "the same board: no edit, nothing to undo");
  assert.equal(ended.dimmed.size, 0, "no stroke stays dimmed");
  assert.equal(ended.dimmed, NOTHING_DIMMED);
  assert.deepEqual(ended.removed, []);
});

test("releasing the eraser removes the dimmed strokes as one edit", () => {
  const ended = endErase(board, dimmed(), "release");
  assert.deepEqual(
    ended.board.objects.map((o) => o.id),
    ["ink3"],
  );
  assert.deepEqual(ended.removed, ["ink1", "ink2"]);
  assert.equal(ended.dimmed.size, 0);
  assert.deepEqual(
    board.objects.map((o) => o.id),
    ["ink1", "ink2", "ink3"],
    "the board before the edit is not changed",
  );
});

test("releasing an eraser that touched nothing makes no edit", () => {
  const ended = endErase(board, new Set(), "release");
  assert.equal(ended.board, board);
  assert.deepEqual(ended.removed, []);
});
