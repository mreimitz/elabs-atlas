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
