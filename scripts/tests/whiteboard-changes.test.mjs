/**
 * DG-541: what changed between two texts of one board (src/spec/whiteboard-changes.mjs), which
 * History's comparison, the MCP comparison and the browser's recovery share.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { changesFor } from "../../server/managed/revision-digest.mjs";
import {
  WHITEBOARD_OBJECT_KINDS,
  changeName,
  whiteboardChanges,
} from "../../src/spec/whiteboard-changes.mjs";
import {
  OBJECT_TYPES,
  loadWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/src/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const board = (objects, rest = []) =>
  [
    "whiteboard: 1",
    "title: Plan",
    "objects:",
    ...objects.map((line) => `  - ${line}`),
    ...rest,
    "",
  ].join("\n");
const sticky = (id, text, x = 0) =>
  `{ id: ${id}, type: sticky, box: { x: ${x}, y: 0, w: 160, h: 160 }, text: ${text} }`;
const shape = (id, more = "") =>
  `{ id: ${id}, type: shape, shape: rect, box: { x: 0, y: 300, w: 100, h: 60 }${more} }`;

const brief = (changes) =>
  changes.map((entry) => [entry.change, entry.kind, entry.id]);

test("objects are compared by ID: added, changed with its fields, removed", () => {
  const before = board([sticky("n1", "Buy milk"), shape("r1"), shape("r2")]);
  const after = board([
    sticky("n1", "Buy bread", 40),
    shape("r2"),
    shape("r3"),
  ]);
  const changes = whiteboardChanges(before, after);
  assert.deepEqual(brief(changes), [
    ["changed", "sticky", "n1"],
    ["added", "shape", "r3"],
    ["removed", "shape", "r1"],
  ]);
  assert.deepEqual(changes[0].fields, [
    { name: "position", before: "0, 0", after: "40, 0" },
    { name: "text", before: "Buy milk", after: "Buy bread" },
  ]);
  assert.deepEqual(
    changes.map((entry) => entry.label),
    [
      "Buy bread: position 0, 0 → 40, 0; text Buy milk → Buy bread",
      "Added shape Rectangle r3",
      "Removed shape Rectangle r1",
    ],
  );
});

test("a default written out, key order and comments are no change", () => {
  assert.deepEqual(
    whiteboardChanges(
      board([shape("r1")]),
      board([shape("r1", ", pattern: solid, locked: false")], ["# a note"]),
    ),
    [],
  );
});

test("the same ID with another type is one object gone and one new", () => {
  assert.deepEqual(
    brief(whiteboardChanges(board([sticky("a", "One")]), board([shape("a")]))),
    [
      ["added", "shape", "a"],
      ["removed", "sticky", "a"],
    ],
  );
});

test("only the object that moved in the layers is a change", () => {
  const four = ["a", "b", "c", "d"];
  const of = (ids) => board(ids.map((id) => shape(id)));
  const changes = whiteboardChanges(of(four), of(["d", "a", "b", "c"]));
  assert.deepEqual(brief(changes), [["changed", "shape", "d"]]);
  assert.deepEqual(changes[0].fields, [
    { name: "layer", before: "4 of 4", after: "1 of 4" },
  ]);
  // A removal shifts the others; it does not move them.
  assert.deepEqual(brief(whiteboardChanges(of(four), of(["b", "c", "d"]))), [
    ["removed", "shape", "a"],
  ]);
});

test("a layout's cells are its fields; areas, steps, guides and settings are entries", () => {
  const layout = (members) =>
    `{ id: l1, type: layout, layout: grid, box: { x: 0, y: 0, w: 416, h: 200 }, columns: [1, 1], rows: [1], cells: [{ id: l1c1, column: 1, row: 1, members: [${members}] }, { id: l1c2, column: 2, row: 1, members: [] }] }`;
  const before = board([sticky("n1", "One"), layout("n1")]);
  const after = board(
    [sticky("n1", "One"), layout("")],
    [
      "areas:",
      "  - { id: e1, name: Risks, rect: { x: 0, y: 0, w: 100, h: 100 } }",
      "steps:",
      "  - { id: s1, title: Start, view: { area: e1 } }",
      "guides:",
      "  - { id: gd1, axis: x, at: 40 }",
    ],
  ).replace("title: Plan", "title: New plan");
  for (const text of [before, after])
    assert.deepEqual(loadWhiteboard(text).diagnostics, []);
  const changes = whiteboardChanges(before, after);
  assert.deepEqual(brief(changes), [
    ["changed", "layout", "l1"],
    ["added", "area", "e1"],
    ["added", "step", "s1"],
    ["added", "guide", "gd1"],
    ["changed", "setting", null],
  ]);
  assert.deepEqual(changes[0].fields, [
    {
      name: "cell l1c1",
      before: "column 1, row 1, holding n1",
      after: "column 1, row 1",
    },
  ]);
  assert.equal(changes[4].label, "Setting title: Plan → New plan");
});

test("a text that is no board compares as an empty one and nothing throws", () => {
  const text = board([shape("r1")]);
  for (const broken of ["", "::: [", "- 1", "whiteboard: 1\nobjects: 3"])
    assert.deepEqual(
      brief(whiteboardChanges(broken, text)).filter(
        ([, kind]) => kind === "shape",
      ),
      [["added", "shape", "r1"]],
      JSON.stringify(broken),
    );
});

test("the server's comparison uses it, and its words are the board's own", async () => {
  const before = board([shape("r1")]);
  const after = board([]).replace("objects:", "objects: []");
  assert.deepEqual(
    await changesFor("whiteboard", before, after),
    whiteboardChanges(before, after),
  );
  assert.deepEqual(
    [...WHITEBOARD_OBJECT_KINDS].sort(),
    [...OBJECT_TYPES].sort(),
  );
  const { outlineName } = await load("whiteboard/outline-tree.ts");
  const { EDITOR_LABELS } = await load("whiteboard/editor/editor-labels.ts");
  for (const type of OBJECT_TYPES) {
    const shapes =
      type === "shape" ? Object.keys(EDITOR_LABELS.shapes) : [null];
    for (const kind of shapes) {
      const item = { id: "x1", type, shape: kind };
      assert.equal(changeName(type, item), outlineName(item));
    }
  }
});

test("a changed object reads without its kind twice", async () => {
  const { structuredLines } = await load("history/compare/compare-model.ts");
  const [entry] = whiteboardChanges(
    board([shape("r1")]),
    board([shape("r1", ", color: ink-2")]),
  );
  assert.deepEqual(structuredLines(entry), [
    "Rectangle r1 color changed: ink-1 → ink-2",
  ]);
});
