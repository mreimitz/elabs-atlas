/**
 * Hosted sidebar drag and drop (owner report 2026-10-07): which drops are accepted and what a
 * drop does once the server's move preview is in. Pure functions only; no DOM.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { folder, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const drop = (
  await runnerImport(`${root}/src/managed/drop-move.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("decideDrop: blocked history is refused, widening needs the dialog, the rest commits at once", () => {
  assert.equal(
    drop.decideDrop({ blockedRestrictedHistory: true, broadensAccess: false }),
    "blocked",
  );
  // Blocked wins over widening: the dialog could never commit it.
  assert.equal(
    drop.decideDrop({ blockedRestrictedHistory: true, broadensAccess: true }),
    "blocked",
  );
  assert.equal(
    drop.decideDrop({ blockedRestrictedHistory: false, broadensAccess: true }),
    "confirm",
  );
  assert.equal(
    drop.decideDrop({ blockedRestrictedHistory: false, broadensAccess: false }),
    "commit",
  );
  // The mover's own drafts open to more people: the server says so with the widening.
  assert.equal(
    drop.decideDrop({
      blockedRestrictedHistory: false,
      broadensAccess: true,
      opensDrafts: true,
    }),
    "confirm",
  );
});

test('decideDrop: a move that locks people out of diagrams opens the dialog for "I understand" (DG-132)', () => {
  const preview = {
    blockedRestrictedHistory: false,
    broadensAccess: false,
    locksOutDiagramUsers: true,
  };
  assert.equal(drop.decideDrop(preview), "confirm");
  assert.equal(
    drop.decideDrop({ ...preview, broadensAccess: true }),
    "confirm",
  );
  // Blocked history still wins: the dialog could never commit it.
  assert.equal(
    drop.decideDrop({ ...preview, blockedRestrictedHistory: true }),
    "blocked",
  );
  assert.equal(
    drop.decideDrop({ ...preview, locksOutDiagramUsers: false }),
    "commit",
  );
});

test("dropAllowed ignores a drop onto itself, a descendant or the current parent", () => {
  const a = folder({ name: "A" });
  const b = folder({ name: "B", parentId: a.id });
  const c = folder({ name: "C", parentId: b.id });
  const other = folder({ name: "Other" });
  const folders = [a, b, c, other];
  const item = (kind, id, currentFolderId) => ({
    kind,
    id,
    name: "x",
    currentFolderId,
    movable: true,
  });
  assert.equal(
    drop.dropAllowed(item("folder", a.id, null), a.id, folders),
    false,
  );
  assert.equal(
    drop.dropAllowed(item("folder", a.id, null), c.id, folders),
    false,
  );
  assert.equal(
    drop.dropAllowed(item("folder", b.id, a.id), a.id, folders),
    false,
  );
  assert.equal(
    drop.dropAllowed(item("folder", b.id, a.id), other.id, folders),
    true,
  );
  assert.equal(
    drop.dropAllowed(item("document", uuid(), a.id), a.id, folders),
    false,
  );
  assert.equal(
    drop.dropAllowed(item("document", uuid(), a.id), c.id, folders),
    true,
  );
});

test("only a row marked movable is dropped on a folder, alone or in a group (DG-537)", () => {
  const target = folder({ name: "Target" });
  const item = {
    kind: "document",
    id: uuid(),
    name: "x",
    currentFolderId: null,
  };
  const marked = { ...item, id: uuid(), movable: true };
  const allowed = (entry) => drop.dropAllowed(entry, target.id, [target]);
  assert.equal(allowed(marked), true);
  for (const movable of [undefined, false, null, 1, "true"])
    assert.equal(allowed({ ...item, movable }), false, String(movable));
  assert.equal(allowed({ ...item, kind: "folder" }), false);
  const group = (...items) => drop.groupDropAllowed(items, target.id, [target]);
  assert.equal(group(marked, { ...item, movable: true }), true);
  assert.equal(group(marked, item), false);
});

test("decodeDrag keeps the mark only when it is exactly true (DG-537)", () => {
  const item = { kind: "folder", id: uuid(), name: "x", currentFolderId: null };
  const decode = (value) => drop.decodeDrag(JSON.stringify(value));
  assert.deepEqual(decode({ ...item, movable: true }), {
    ...item,
    movable: true,
  });
  for (const movable of [false, null, 1, "true", {}])
    assert.deepEqual(decode({ ...item, movable }), item);
});

test("a drag with a document in it allows a copy and a move, folders alone a move (DG-537)", () => {
  const doc = {
    kind: "document",
    id: uuid(),
    name: "d",
    currentFolderId: null,
  };
  const dir = { kind: "folder", id: uuid(), name: "f", currentFolderId: null };
  const started = (item, group) => {
    const data = {};
    const transfer = { setData: (type, value) => (data[type] = value) };
    drop.startDrag(transfer, item, group);
    assert.deepEqual(drop.decodeDrag(data[drop.MANAGED_DRAG_TYPE]), item);
    assert.equal(drop.currentDrag(), item);
    drop.setDragging(null);
    return transfer.effectAllowed;
  };
  assert.equal(started(doc), "copyMove");
  assert.equal(started(dir), "move");
  assert.equal(started(dir, [dir, doc]), "copyMove");
});

test("the drag payload round-trips and refuses anything else", () => {
  const item = {
    kind: "document",
    id: uuid(),
    name: "Plan",
    currentFolderId: uuid(),
  };
  assert.deepEqual(drop.decodeDrag(drop.encodeDrag(item)), item);
  for (const bad of [
    "",
    "{",
    "null",
    '{"kind":"x","id":"a","name":"n"}',
    '{"kind":"folder","id":1,"name":"n"}',
  ])
    assert.equal(drop.decodeDrag(bad), null, bad);
  assert.equal(typeof drop.MANAGED_DRAG_TYPE, "string");
});

test("decodeDrag keeps a document's kind when it names one, and reads a payload without it (DG-537)", () => {
  const old = {
    kind: "document",
    id: uuid(11),
    name: "Plan",
    currentFolderId: uuid(1),
  };
  const decode = (value) => drop.decodeDrag(JSON.stringify(value));
  assert.deepEqual(decode(old), old);
  const named = { ...old, documentKind: "chart" };
  assert.deepEqual(decode(named), named);
  assert.deepEqual(drop.decodeDrag(drop.encodeDrag(named)), named);
  // A kind this page does not know is dropped; the row itself still moves.
  for (const documentKind of ["spreadsheet", 7, null, {}, "__proto__"])
    assert.deepEqual(decode({ ...old, documentKind }), old);
  const folderRow = { ...old, kind: "folder" };
  assert.deepEqual(decode({ ...folderRow, documentKind: "doc" }), folderRow);
});
