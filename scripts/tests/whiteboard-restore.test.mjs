/**
 * DG-541: bringing objects of an earlier revision back (src/spec/whiteboard-restore.mjs), the one
 * command the browser's "Restore selected" and the MCP `restore` verb share. Acceptance: the unit
 * halves of R12 (a group of three shapes and the two connectors between them come back with their
 * IDs and members, and what was added later stays) and R13 (an ID in use and a rebound connector
 * are named).
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  removeObjects,
  insertObjects,
} from "../../src/spec/whiteboard-edit.mjs";
import {
  removedObjects,
  restoreObjects,
} from "../../src/spec/whiteboard-restore.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const shape = (id, x, y = 0) =>
  `  - { id: ${id}, type: shape, shape: rect, box: { x: ${x}, y: ${y}, w: 100, h: 60 } }`;
const board = (...objects) =>
  ["whiteboard: 1", "title: Plan", "objects:", ...objects, ""].join("\n");

const OLD = board(
  shape("floor", 0, 300),
  shape("a", 0),
  shape("b", 200),
  shape("c", 400),
  "  - { id: ab, type: connector, from: { object: a, anchor: right }, to: { object: b, anchor: left } }",
  "  - { id: bc, type: connector, from: { object: b, anchor: right }, to: { object: c, anchor: left } }",
  "  - { id: g, type: group, members: [a, b, c] }",
  shape("top", 0, 400),
);

const read = (text) => {
  const { board: loaded, diagnostics } = loadWhiteboard(text);
  assert.deepEqual(diagnostics, []);
  return loaded;
};
const ids = (text) => read(text).objects.map((object) => object.id);
const one = (text, id) => read(text).objects.find((object) => object.id === id);
const good = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
};
const without = (text, ...gone) => good(removeObjects(text, gone)).text;
const codes = (result) => result.notes.map((note) => [note.code, note.id]);

test("a deleted group comes back with its members, its connectors, its IDs and its layer", () => {
  const bare = without(OLD, "g", "a", "b", "c", "ab", "bc");
  const later = good(
    insertObjects(bare, [
      { id: "later", type: "sticky", box: { x: 900, y: 0, w: 160, h: 160 } },
    ]),
  ).text;
  assert.deepEqual(ids(later), ["floor", "top", "later"]);
  const result = good(restoreObjects(later, OLD, ["g"]));
  assert.deepEqual(ids(result.text), [
    "floor",
    "a",
    "b",
    "c",
    "ab",
    "bc",
    "g",
    "top",
    "later",
  ]);
  assert.deepEqual(result.notes, []);
  assert.deepEqual(result.ids, ["a", "b", "c", "ab", "bc", "g"]);
  for (const id of result.ids)
    assert.deepEqual(one(result.text, id), one(OLD, id), id);
  assert.deepEqual(one(result.text, "later"), one(later, "later"));
});

test("removedObjects names what an earlier revision has and the board does not", () => {
  const later = without(OLD, "c", "bc");
  assert.deepEqual(removedObjects(later, OLD).sort(), ["bc", "c"]);
  assert.deepEqual(removedObjects(OLD, OLD), []);
});

test("what is still on the board is left as it is and named", () => {
  const moved = without(OLD, "c").replace(
    "id: a, type: shape, shape: rect, box: { x: 0",
    "id: a, type: shape, shape: rect, box: { x: 7",
  );
  const result = good(restoreObjects(moved, OLD, ["a", "c"]));
  assert.equal(one(result.text, "a").box.x, 7);
  assert.deepEqual(codes(result)[0], ["still-there", "a"]);
  const nothing = restoreObjects(OLD, OLD, ["a"]);
  assert.equal(nothing.ok, false);
  assert.match(nothing.detail, /still on the board/);
});

test("an object returns to the group it was in when the group is still there", () => {
  const later = without(OLD, "c");
  assert.deepEqual(one(later, "g").members, ["a", "b"]);
  const result = good(restoreObjects(later, OLD, ["c"]));
  assert.deepEqual([...one(result.text, "g").members].sort(), ["a", "b", "c"]);
});

test("an ID in use by something else gets a new one, and what came with it follows", () => {
  const later = good(
    insertObjects(without(OLD, "g", "a", "b", "c", "ab", "bc"), [
      { id: "b", type: "sticky", box: { x: 900, y: 0, w: 160, h: 160 } },
    ]),
  ).text;
  const result = good(restoreObjects(later, OLD, ["g"]));
  const fresh = result.restored.b;
  assert.notEqual(fresh, "b");
  assert.equal(one(result.text, "b").type, "sticky");
  assert.equal(one(result.text, "ab").to.object, fresh);
  assert.equal(one(result.text, "bc").from.object, fresh);
  assert.deepEqual(one(result.text, "g").members, ["a", fresh, "c"]);
  const note = result.notes.find((n) => n.code === "id-in-use");
  assert.deepEqual([note.id, note.newId], ["b", fresh]);
  assert.deepEqual(
    result.notes
      .filter((n) => n.code === "rebound")
      .map((n) => n.id)
      .sort(),
    ["ab", "bc", "g"],
  );
});

test("a connector whose end is gone comes back with that end free where it was drawn", () => {
  const later = without(OLD, "g", "a", "b", "c", "ab", "bc");
  const result = good(restoreObjects(later, OLD, ["ab", "a"]));
  const back = one(result.text, "ab");
  assert.equal(back.from.object, "a");
  assert.deepEqual(back.to.point, { x: 200, y: 30 });
  const note = result.notes.find((n) => n.code === "unbound");
  assert.deepEqual([note.id, note.end], ["ab", "to"]);
});

test("a member that is in another group now keeps it; a group of one does not come back", () => {
  const ungrouped = OLD.replace(
    "  - { id: g, type: group, members: [a, b, c] }\n",
    "",
  );
  const regrouped = ungrouped.replace(
    "  - { id: top,",
    "  - { id: h, type: group, members: [b, c] }\n  - { id: top,",
  );
  const result = restoreObjects(regrouped, OLD, ["g"]);
  assert.equal(result.ok, false);
  const gone = without(regrouped, "a");
  const second = good(restoreObjects(gone, OLD, ["g"]));
  assert.deepEqual(
    second.ids.filter((id) => id === "g"),
    [],
  );
  assert.ok(ids(second.text).includes("a"));
  assert.deepEqual(one(second.text, "h").members, ["b", "c"]);
  assert.ok(
    codes(second).some(([code, id]) => code === "left-out" && id === "g"),
  );
});

const LAID = board(
  shape("s1", 20, 20),
  shape("s2", 320, 20),
  "  - id: grid",
  "    type: layout",
  "    layout: grid",
  "    box: { x: 0, y: 0, w: 600, h: 300 }",
  "    cells:",
  "      - { id: grid-1, box: { x: 0, y: 0, w: 300, h: 300 }, members: [s1] }",
  "      - { id: grid-2, box: { x: 300, y: 0, w: 300, h: 300 }, members: [s2] }",
  "  - { id: f, type: frame, title: One, box: { x: -20, y: -20, w: 700, h: 400 }, members: [grid] }",
);

test("a layout comes back with its cells; a filled cell keeps what it holds now", () => {
  read(LAID);
  const empty = without(LAID, "grid", "s1", "s2");
  const result = good(restoreObjects(empty, LAID, ["grid"]));
  assert.deepEqual(one(result.text, "grid"), one(LAID, "grid"));
  assert.deepEqual(one(result.text, "f").members, ["grid"]);

  const swapped = good(
    insertObjects(without(LAID, "s1"), [
      { id: "new", type: "sticky", box: { x: 20, y: 20, w: 100, h: 100 } },
    ]),
  )
    .text.replace(
      "grid-1, box: { x: 0, y: 0, w: 300, h: 300 }",
      "grid-1, box: { x: 0, y: 0, w: 300, h: 300 }, members: [new]",
    )
    .replace(", members: []", "");
  const beside = good(restoreObjects(swapped, LAID, ["s1"]));
  assert.deepEqual(one(beside.text, "grid").cells[0].members, ["new"]);
  assert.ok(
    codes(beside).some(([code, id]) => code === "left-out" && id === "s1"),
  );
});

test("unknown IDs, an empty list and an unreadable earlier version are refused", () => {
  const bare = without(OLD, "c");
  assert.equal(restoreObjects(bare, OLD, ["nope"]).reason, "not-found");
  assert.equal(restoreObjects(bare, OLD, []).reason, "bad-argument");
  assert.equal(
    restoreObjects(bare, "whiteboard: 9\n", ["c"]).reason,
    "invalid",
  );
});
