/**
 * DG-596 (M6): the optional `name` of a sticky, text or shape: the source gate, the published
 * schema, normalizing and the edit commands.
 */
import assert from "node:assert/strict";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import {
  duplicate,
  setValueName,
  updateObjects,
} from "../../src/spec/whiteboard-edit.mjs";
import whiteboardSchema from "../../src/spec/whiteboard-schema.mjs";
import {
  loadWhiteboard,
  normalizeWhiteboard,
  parseWhiteboard,
  validateWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

const BOARD = `whiteboard: 1
title: Values
objects:
  # the team sizes
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 120, h: 80 }, text: "12", name: Team A }
  - { id: n2, type: sticky, box: { x: 140, y: 0, w: 120, h: 80 }, text: "8" }
  - { id: t1, type: text, box: { x: 0, y: 100, w: 200, h: 30 }, text: "Total" }
  - { id: s1, type: shape, shape: rect, box: { x: 0, y: 150, w: 100, h: 60 }, label: "5" }
`;
const codes = (text) =>
  validateWhiteboard(parseWhiteboard(text).value).map((d) => d.code);

test("a name on a sticky, text and shape is valid and normalizes only when given", () => {
  assert.deepEqual(codes(BOARD), []);
  const board = loadWhiteboard(BOARD).board;
  assert.equal(board.objects[0].name, "Team A");
  assert.equal("name" in board.objects[1], false);
  const named = BOARD.replace("text: Total", "text: Total, name: Sum").replace(
    'label: "5"',
    'label: "5", name: Five',
  );
  assert.deepEqual(codes(named), []);
  const value = parseWhiteboard(named).value;
  assert.equal(normalizeWhiteboard(value).objects[3].name, "Five");
});

test("a second object with the same name is a duplicate-name problem", () => {
  const text = BOARD.replace('text: "8" }', 'text: "8", name: team a }');
  const found = validateWhiteboard(parseWhiteboard(text).value);
  assert.deepEqual(
    found.map((d) => [d.code, d.path]),
    [["duplicate-name", "objects[1].name"]],
  );
});

test("a blank name or one with braces is refused", () => {
  const blank = BOARD.replace("name: Team A", 'name: " "');
  assert.deepEqual(codes(blank), ["wrong-type"]);
  const braces = BOARD.replace("name: Team A", 'name: "{Team A}"');
  assert.deepEqual(codes(braces), ["out-of-range"]);
});

test("a connector takes no name", () => {
  const text = `${BOARD}  - { id: c1, type: connector, from: { point: { x: 0, y: 0 } }, to: { point: { x: 9, y: 9 } }, name: X }\n`;
  assert.deepEqual(codes(text), ["unknown-prop"]);
});

test("the published schema agrees on names", () => {
  const validate = new Ajv2020({ strict: false }).compile(whiteboardSchema);
  const ok = parseWhiteboard(BOARD).value;
  assert.equal(validate(ok), true, JSON.stringify(validate.errors));
  for (const name of [" ", "{A}", 3]) {
    const bad = structuredClone(ok);
    bad.objects[0].name = name;
    assert.equal(validate(bad), false, `name ${JSON.stringify(name)}`);
  }
});

test("use as a value: setValueName writes one key and keeps comments", () => {
  const result = setValueName(BOARD, "n2", "Team B");
  assert.equal(result.ok, true);
  assert.ok(result.text.includes("# the team sizes"));
  assert.ok(result.text.includes("name: Team B"));
  assert.deepEqual(codes(result.text), []);
  const cleared = setValueName(result.text, "n2", null);
  assert.equal(cleared.ok, true);
  assert.equal(cleared.text, BOARD);
});

test("setValueName refuses a taken name, a connector and a missing object", () => {
  const taken = setValueName(BOARD, "n2", "team a");
  assert.equal(taken.ok, false);
  assert.equal(taken.reason, "invalid");
  assert.ok(taken.diagnostics.some((d) => d.code === "duplicate-name"));
  const withConnector = `${BOARD}  - { id: c1, type: connector, from: { point: { x: 0, y: 0 } }, to: { point: { x: 9, y: 9 } } }\n`;
  assert.equal(setValueName(withConnector, "c1", "X").reason, "wrong-type");
  assert.equal(setValueName(BOARD, "nope", "X").reason, "not-found");
});

test("updateObjects can set and clear a name too", () => {
  const set = updateObjects(BOARD, [{ id: "n2", set: { name: "Team B" } }]);
  assert.equal(set.ok, true);
  const clear = updateObjects(set.text, [{ id: "n2", set: { name: null } }]);
  assert.equal(clear.text, BOARD);
});

test("a duplicate of a named object is no second value", () => {
  const result = duplicate(BOARD, ["n1"]);
  assert.equal(result.ok, true, result.detail);
  const board = loadWhiteboard(result.text).board;
  assert.equal(board.objects.filter((o) => o.name === "Team A").length, 1);
});
