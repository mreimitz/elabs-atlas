/**
 * DG-493: the pure part of Pins. At most eight, the ninth refused with its message and the list
 * left as it was; pin and unpin by one toggle; reorder by drag (move to a place) and by keyboard
 * (one step, none past either end); remove. No React, no network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/home-pins-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const ref = (n, type = "document") => ({ type, id: `id-${n}` });
const ids = (list) => list.map((pin) => pin.id);
const refs = (n) => Array.from({ length: n }, (_, i) => ref(i + 1));

test("the limit is eight", () => {
  assert.equal(ui.PIN_LIMIT, 8);
  assert.equal(ui.canPinMore(refs(7)), true);
  assert.equal(ui.canPinMore(refs(8)), false);
});

test("a toggle pins at the end, and unpins what is pinned", () => {
  const pinned = ui.togglePin(refs(2), ref(3, "folder"));
  assert.equal(pinned.ok, true);
  assert.deepEqual(pinned.list, [ref(1), ref(2), ref(3, "folder")]);
  const unpinned = ui.togglePin(pinned.list, ref(2));
  assert.deepEqual(unpinned, { ok: true, list: [ref(1), ref(3, "folder")] });
  // The same id as a folder is another pin.
  assert.equal(ui.isPinned([ref(1)], ref(1, "folder")), false);
});

test("the ninth pin is refused with a clear message and the list is unchanged", () => {
  const eight = refs(8);
  const refused = ui.togglePin(eight, ref(9));
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "limit");
  assert.match(refused.message, /up to 8/);
  // At eight, unpinning one still works.
  assert.equal(ui.togglePin(eight, ref(8)).list.length, 7);
});

test("a toggle keeps only the type and the id of each pin", () => {
  const row = { ...ref(1), title: "A", kind: "doc", place: "Public" };
  assert.deepEqual(ui.togglePin([row], ref(2)).list, [ref(1), ref(2)]);
});

test("drag moves a pin to a place, clamped into the list", () => {
  const list = refs(4);
  assert.deepEqual(ids(ui.movePin(list, 0, 2)), [
    "id-2",
    "id-3",
    "id-1",
    "id-4",
  ]);
  assert.deepEqual(ids(ui.movePin(list, 3, 0)), [
    "id-4",
    "id-1",
    "id-2",
    "id-3",
  ]);
  assert.deepEqual(ids(ui.movePin(list, 1, 99)), [
    "id-1",
    "id-3",
    "id-4",
    "id-2",
  ]);
  assert.deepEqual(ids(ui.movePin(list, 9, 0)), ids(list));
  assert.deepEqual(ids(list), ["id-1", "id-2", "id-3", "id-4"]);
});

test("the keyboard moves a pin one step, and none past either end", () => {
  const list = refs(3);
  assert.deepEqual(ids(ui.nudgePin(list, 1, "up")), ["id-2", "id-1", "id-3"]);
  assert.deepEqual(ids(ui.nudgePin(list, 1, "down")), ["id-1", "id-3", "id-2"]);
  assert.deepEqual(ids(ui.nudgePin(list, 0, "up")), ids(list));
  assert.deepEqual(ids(ui.nudgePin(list, 2, "down")), ids(list));
});

test("remove takes out the pin at an index and keeps the order", () => {
  assert.deepEqual(ids(ui.removePinAt(refs(4), 1)), ["id-1", "id-3", "id-4"]);
});
