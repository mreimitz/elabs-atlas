/**
 * DG-585 (slice: grid editing): undo and redo of the person's own changes. One gesture is one
 * step; only cells that really landed are kept; a new change ends redo; the history is bounded.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const undo = (
  await runnerImport(`${root}src/managed/tables/table-undo.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const edit = (rowId, key, value, previous) => ({
  rowId,
  key,
  value,
  previous,
});

test("one gesture over several cells is one entry, and reversing it writes every old value expecting the new one", () => {
  const entry = undo.entryOf([
    edit("r-1", "days", 5, 3),
    edit("r-2", "days", 5, 4),
    edit("r-3", "days", 5, null),
    edit("r-4", "days", 5, 1),
  ]);
  assert.equal(entry.kind, "cells");
  assert.equal(entry.cells.length, 4);
  assert.deepEqual(undo.reverseEdits(entry), [
    edit("r-1", "days", 3, 5),
    edit("r-2", "days", 4, 5),
    edit("r-3", "days", null, 5),
    edit("r-4", "days", 1, 5),
  ]);
});

test("a gesture whose writes all failed leaves no entry", () => {
  assert.equal(undo.entryOf([]), null);
});

test("undo, redo and a new change: redo ends when something new is done", () => {
  const stack = undo.createUndoStack();
  const a = undo.entryOf([edit("r-1", "no", "B", "A")]);
  const b = undo.entryOf([edit("r-1", "no", "C", "B")]);
  stack.record(a);
  stack.record(b);
  assert.deepEqual(stack.size, { undo: 2, redo: 0 });
  const taken = stack.takeUndo();
  assert.equal(taken, b);
  stack.keepForRedo(taken);
  assert.deepEqual(stack.size, { undo: 1, redo: 1 });
  assert.equal(stack.takeRedo(), b);
  stack.keepForUndo(b);
  stack.keepForRedo(b);
  stack.record(undo.entryOf([edit("r-1", "no", "D", "C")]));
  assert.deepEqual(stack.size, { undo: 3, redo: 0 });
  const empty = undo.createUndoStack();
  assert.equal(empty.takeUndo(), null);
  assert.equal(empty.takeRedo(), null);
});

test("the history is bounded, oldest first", () => {
  const stack = undo.createUndoStack();
  for (let i = 0; i < undo.UNDO_LIMIT + 5; i++)
    stack.record(undo.entryOf([edit("r-1", "n", i + 1, i)]));
  assert.equal(stack.size.undo, undo.UNDO_LIMIT);
  let last = null;
  for (let i = 0; i < undo.UNDO_LIMIT; i++) last = stack.takeUndo();
  assert.equal(last.cells[0].after, 6, "the five oldest were dropped");
});

test("an entry for made rows reverses to nothing a cell write can do", () => {
  assert.deepEqual(
    undo.reverseEdits({
      kind: "rows",
      rows: [{ rowId: "r-9", cells: { no: "x" } }],
    }),
    [],
  );
});
