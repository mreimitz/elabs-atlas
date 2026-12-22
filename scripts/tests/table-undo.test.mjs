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

// Review A2. Revert note: without `remapEntry` and `UndoStack.remap` (table-undo.ts) both are
// undefined and the test throws; an entry that still names r-1 after the row came back as n-1
// would make the next undo miss the row ("row gone") or delete the wrong id.
test("review A2: rows made again under new ids are renamed in every entry of both stacks, groups and the row a made row follows included", () => {
  const ids = new Map([["r-1", "n-1"]]);
  const cells = undo.entryOf([
    edit("r-1", "no", "B", "A"),
    edit("r-2", "no", "C", "A"),
  ]);
  assert.deepEqual(undo.remapEntry(cells, ids), {
    kind: "cells",
    cells: [
      { rowId: "n-1", key: "no", before: "A", after: "B" },
      { rowId: "r-2", key: "no", before: "A", after: "C" },
    ],
  });
  const rows = {
    kind: "rows",
    rows: [{ rowId: "r-5", cells: {}, position: "1.5", after: "r-1" }],
  };
  assert.deepEqual(undo.remapEntry(rows, ids), {
    kind: "rows",
    rows: [{ rowId: "r-5", cells: {}, position: "1.5", after: "n-1" }],
  });
  const deleted = {
    kind: "deleted",
    rows: [{ rowId: "r-1", cells: { no: "B" } }],
  };
  const group = { kind: "group", parts: [cells, deleted] };
  assert.deepEqual(undo.remapEntry(group, ids).parts[1], {
    kind: "deleted",
    rows: [{ rowId: "n-1", cells: { no: "B" } }],
  });
  // An entry that names none of the ids is kept as it is.
  const other = undo.entryOf([edit("r-2", "no", "C", "A")]);
  assert.equal(undo.remapEntry(other, ids), other);

  const stack = undo.createUndoStack();
  stack.record(cells);
  stack.record(other);
  stack.keepForRedo(deleted);
  stack.remap(ids);
  assert.equal(stack.takeUndo(), other);
  assert.equal(stack.takeUndo().cells[0].rowId, "n-1");
  assert.equal(stack.takeRedo().rows[0].rowId, "n-1");
});

test("DG-587: steps of tables that belong together have one order; a new change ends redo in all of them", async () => {
  const homes = (
    await runnerImport(`${root}src/managed/tables/table-undo-home.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
  const family = [
    { id: "a", title: "Suppliers" },
    { id: "b", title: "Orders" },
  ];
  const step = (rowId) => ({ kind: "cells", cells: [{ rowId, key: "k" }] });
  const a = homes.openUndoHome("a", family);
  a.stack.record(step("a1"));
  const b = homes.openUndoHome("b", family);
  assert.equal(homes.nextHome(b, family, "undo"), a);
  b.stack.record(step("b1"));
  a.stack.record(step("a2"));
  const seen = [];
  for (;;) {
    const at = homes.nextHome(b, family, "undo");
    if (!at) break;
    const entry = at.stack.takeUndo();
    at.stack.keepForRedo(entry);
    seen.push(entry.cells[0].rowId);
  }
  assert.deepEqual(seen, ["a2", "b1", "a1"]);
  // Redo starts with what was undone last.
  assert.equal(homes.nextHome(b, family, "redo"), a);
  b.stack.record(step("b2"));
  assert.equal(homes.nextHome(b, family, "redo"), null);
  // A table out of the family is not reached, and one of another family is forgotten.
  assert.equal(homes.nextHome(b, [family[1]], "undo"), b);
  homes.openUndoHome("elsewhere", []);
  assert.notEqual(homes.openUndoHome("a", family), a);
});
