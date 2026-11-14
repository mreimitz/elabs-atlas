/**
 * DG-260: the organizer's ordering rules (`src/managed/profile/organizer-order.ts`): drag and key
 * moves, remove, swap without duplicates, and appending uploads up to the list's limit. Pure
 * module only: no browser, no request.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const order = (
  await runnerImport(`${root}src/managed/profile/organizer-order.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const LIST = Object.freeze(["a", "b", "c", "d"]);

test("moveItem moves one entry and leaves the input untouched", () => {
  assert.deepEqual(order.moveItem(LIST, 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(order.moveItem(LIST, 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(order.moveItem(LIST, 1, 1), ["a", "b", "c", "d"]);
  // Clamped target; an index outside the list changes nothing.
  assert.deepEqual(order.moveItem(LIST, 0, 99), ["b", "c", "d", "a"]);
  assert.deepEqual(order.moveItem(LIST, 7, 0), [...LIST]);
  assert.deepEqual(LIST, ["a", "b", "c", "d"]);
});

test("dropTarget turns a drop before or after a row into the new index", () => {
  const drop = (from, over, position) =>
    order.moveItem(LIST, from, order.dropTarget(from, over, position));
  assert.deepEqual(drop(0, 2, "before"), ["b", "a", "c", "d"]);
  assert.deepEqual(drop(0, 2, "after"), ["b", "c", "a", "d"]);
  assert.deepEqual(drop(3, 0, "before"), ["d", "a", "b", "c"]);
  assert.deepEqual(drop(3, 1, "after"), ["a", "b", "d", "c"]);
  assert.deepEqual(drop(1, 1, "before"), [...LIST]);
  assert.deepEqual(drop(1, 0, "after"), [...LIST]);
});

test("moveBy steps one place and stops at either end", () => {
  assert.deepEqual(order.moveBy(LIST, 1, 1), {
    list: ["a", "c", "b", "d"],
    index: 2,
  });
  assert.deepEqual(order.moveBy(LIST, 1, -1), {
    list: ["b", "a", "c", "d"],
    index: 0,
  });
  assert.deepEqual(order.moveBy(LIST, 0, -1), { list: [...LIST], index: 0 });
  assert.deepEqual(order.moveBy(LIST, 3, 1), { list: [...LIST], index: 3 });
});

test("removeAt drops one entry", () => {
  assert.deepEqual(order.removeAt(LIST, 2), ["a", "b", "d"]);
  assert.deepEqual(order.removeAt(LIST, 9), [...LIST]);
});

test("replaceAt swaps in place and refuses a duplicate", () => {
  assert.deepEqual(order.replaceAt(LIST, 1, "x"), ["a", "x", "c", "d"]);
  assert.deepEqual(order.replaceAt(LIST, 1, "b"), [...LIST]);
  assert.equal(order.replaceAt(LIST, 1, "c"), null);
  assert.equal(order.replaceAt(LIST, 4, "x"), null);
  assert.equal(order.replaceAt(LIST, -1, "x"), null);
});

test("appendUnique adds new entries in order up to the limit", () => {
  assert.deepEqual(order.appendUnique(LIST, ["e", "a", "e", "f"], 64), {
    list: ["a", "b", "c", "d", "e", "f"],
    skipped: 0,
  });
  assert.deepEqual(order.appendUnique(LIST, ["e", "f", "g"], 5), {
    list: ["a", "b", "c", "d", "e"],
    skipped: 2,
  });
});
