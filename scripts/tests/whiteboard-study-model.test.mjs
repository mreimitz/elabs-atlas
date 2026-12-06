// DG-532 study: the in-memory board model (src/whiteboard-study/model.ts) keeps DG-533's model
// invariants 1-5 and 8 through every edit the study makes.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addObject,
  allocateId,
  objectById,
  parseUnits,
  formatUnits,
  recordEdit,
  redoEdit,
  removeObjects,
  reorderObjects,
  round2,
  setObjectBox,
  translateObjects,
  undoEdit,
  withMembers,
} from "../../src/whiteboard-study/model.ts";
import { loadStudyBoard } from "../../src/whiteboard-study/sample-board.ts";

test("wb-small is the plan's small board: 12 objects, 2 frames, both sides of the origin", () => {
  const board = loadStudyBoard();
  assert.equal(board.objects.length, 12);
  assert.equal(board.objects.filter((o) => o.type === "frame").length, 2);
  const xs = board.objects.filter((o) => o.box).map((o) => o.box.x);
  assert.ok(xs.some((x) => x < 0) && xs.some((x) => x > 0));
  assert.equal(
    new Set(board.objects.map((o) => o.id)).size,
    12,
    "IDs are unique",
  );
  for (const key of ["selection", "viewport", "history", "presence"])
    assert.equal(
      key in board,
      false,
      `${key} is never in the board (invariant 8)`,
    );
});

test("moving a frame moves its explicit members once, and nothing it merely contains", () => {
  const board = loadStudyBoard();
  // t1 lies outside f1 and is not a member; put a non-member inside f1's box to prove
  // containment alone moves nothing (invariant 5).
  const withStray = addObject(board, {
    id: "stray",
    type: "sticky",
    box: { x: -400, y: 0, w: 32, h: 32 },
  });
  const moved = translateObjects(withStray, ["f1"], 16, -32);
  assert.deepEqual(objectById(moved, "f1").box, {
    x: -480,
    y: -208,
    w: 560,
    h: 416,
  });
  assert.deepEqual(objectById(moved, "n1").box, {
    x: -432,
    y: -144,
    w: 160,
    h: 160,
  });
  assert.deepEqual(objectById(moved, "stray").box, {
    x: -400,
    y: 0,
    w: 32,
    h: 32,
  });
  // A bound connector is unchanged: its ends follow their objects (invariant 4).
  assert.deepEqual(objectById(moved, "c1"), objectById(board, "c1"));
  // Selecting the frame and a member moves the member once, not twice.
  const once = translateObjects(board, ["f1", "n1"], 8, 0);
  assert.equal(objectById(once, "n1").box.x, -440);
  assert.deepEqual([...withMembers(board, ["f1"])].sort(), [
    "c1",
    "f1",
    "n1",
    "n2",
    "s1",
  ]);
});

test("typing a frame's position moves its members; resizing it does not", () => {
  const board = loadStudyBoard();
  const typed = setObjectBox(board, "f2", { x: 160, y: -176, w: 592, h: 416 });
  assert.equal(objectById(typed, "s2").box.x, 208);
  const resized = setObjectBox(board, "f2", {
    x: 128,
    y: -176,
    w: 640,
    h: 416,
  });
  assert.equal(objectById(resized, "s2").box.x, 176);
});

test("unchanged objects keep their identity through an edit", () => {
  const board = loadStudyBoard();
  const moved = translateObjects(board, ["n3"], 16, 0);
  assert.equal(objectById(moved, "s1"), objectById(board, "s1"));
  assert.notEqual(objectById(moved, "n3"), objectById(board, "n3"));
});

test("geometry keeps at most two decimals", () => {
  const board = loadStudyBoard();
  const moved = translateObjects(board, ["n3"], 0.1 + 0.2, 1 / 3);
  assert.deepEqual(objectById(moved, "n3").box, {
    x: 800.3,
    y: -79.67,
    w: 160,
    h: 160,
  });
  assert.equal(round2(-0.001), 0);
  assert.equal(parseUnits("-12.346"), -12.35);
  assert.equal(parseUnits("abc"), null);
  assert.equal(parseUnits(""), null);
  assert.equal(parseUnits(formatUnits(-1600.5)), -1600.5);
});

test("removing a bound object turns the connector end into a free point where it was", () => {
  const board = loadStudyBoard();
  const next = removeObjects(board, ["s1"]);
  assert.equal(objectById(next, "s1"), undefined);
  assert.deepEqual(objectById(next, "c1").to, { point: { x: -264, y: 112 } });
  assert.deepEqual(objectById(next, "f1").members, ["n1", "n2", "c1"]);
  const steps = removeObjects(board, ["n3"]).steps;
  assert.deepEqual(steps[2].view, { objects: [] });
});

test("IDs are never reused after deletion within a session", () => {
  const board = loadStudyBoard();
  const retired = new Set(["n4"]);
  assert.equal(allocateId(board, retired, "n"), "n5");
  assert.equal(allocateId(board, new Set(), "n"), "n4");
});

test("z-order is the list order and only changes on request", () => {
  const board = loadStudyBoard();
  const ids = (b) => b.objects.map((o) => o.id);
  const front = reorderObjects(board, ["f1"], "front");
  assert.equal(ids(front).at(-1), "f1");
  const back = reorderObjects(front, ["f1"], "back");
  assert.deepEqual(ids(back), ids(board));
  const forward = reorderObjects(board, ["n1"], "forward");
  assert.deepEqual(ids(forward).slice(3, 5), ["n2", "n1"]);
});

test("undo and redo restore exact boards", () => {
  const a = loadStudyBoard();
  const b = translateObjects(a, ["n1"], 8, 8);
  let history = recordEdit({ past: [], future: [] }, a);
  const undone = undoEdit(history, b);
  assert.equal(undone.board, a);
  history = undone.history;
  const redone = redoEdit(history, a);
  assert.equal(redone.board, b);
  assert.equal(undoEdit({ past: [], future: [] }, a), null);
});

test("an ink stroke moves by its origin; its relative points stay as authored", () => {
  const board = addObject(loadStudyBoard(), {
    id: "i1",
    type: "ink",
    at: { x: -40, y: 24 },
    points: [
      [0, 0, 0.5],
      [12.5, -3, 0.75],
    ],
  });
  const moved = translateObjects(board, ["i1"], 16, -8);
  assert.deepEqual(objectById(moved, "i1").at, { x: -24, y: 16 });
  assert.deepEqual(
    objectById(moved, "i1").points,
    objectById(board, "i1").points,
  );
});

test("removing a frame a step shows keeps that step on the same place, as a rectangle", () => {
  const board = loadStudyBoard();
  const step = board.steps.find((s) => s.view.frame === "f1");
  const next = removeObjects(board, ["f1"]);
  assert.deepEqual(next.steps.find((s) => s.id === step.id).view, {
    rect: objectById(board, "f1").box,
  });
});
