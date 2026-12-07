import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import {
  loadWhiteboard,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import * as edits from "../../src/spec/whiteboard-edit.mjs";
import {
  declaredIds,
  declaredThings,
  highestRetiredIds,
} from "../../src/spec/whiteboard-ids.mjs";
import whiteboardSchema from "../../src/spec/whiteboard-schema.mjs";

const board = "whiteboard: 1\r\ntitle: 'Work' # heading\r\nobjects: []\r\n";
const add = (text, axis, at, options) =>
  edits.addGuide(text, { axis, at }, options);
const take = (result) => {
  assert.ok(result.ok, result.detail);
  return result.text;
};

test("reusable guides keep old sources valid, preserve bytes and remove the empty list", () => {
  assert.deepEqual(loadWhiteboard(board).board.guides, []);
  const first = take(add(board, "x", -24.5));
  assert.ok(first.startsWith(board));
  assert.equal(first.replaceAll("\r\n", "").includes("\n"), false);
  const both = take(add(first, "y", 30.25));
  assert.deepEqual(loadWhiteboard(both).board.guides, [
    { id: "r1", axis: "x", at: -24.5 },
    { id: "r2", axis: "y", at: 30.25 },
  ]);
  assert.equal(take(edits.removeGuide(both, "r2")), first);
  assert.equal(take(edits.removeGuide(first, "r1")), board);
  assert.equal(edits.removeGuide(board, "r1").reason, "not-found");
});

test("guides share live, retired and restored board IDs", () => {
  const source = `whiteboard: 1
title: Work
objects:
  - { id: r1, type: sticky, box: { x: 0, y: 0, w: 20, h: 20 } }
  - { id: f1, type: frame, box: { x: 0, y: 0, w: 50, h: 50 }, members: [] }
areas:
  - { id: r2, name: Studio, rect: { x: 0, y: 0, w: 20, h: 20 } }
steps:
  - { id: r3, view: { frame: f1 } }
`;
  const added = add(source, "x", 0, { avoidIds: ["r4"], retiredIds: ["r5"] });
  assert.deepEqual(added.ids, ["r6"]);
  assert.deepEqual(highestRetiredIds(["r2", "r3", "r5"]), ["r5"]);
  assert.ok(declaredIds(added.text).has("r6"));
  assert.ok(edits.declaredIds(loadWhiteboard(added.text).board).has("r6"));
  assert.ok(declaredThings(parseWhiteboard(added.text).value).has("r6 guide"));
  assert.equal(
    edits.insertObjects(added.text, [
      { id: "r6", type: "sticky", box: { x: 0, y: 0, w: 20, h: 20 } },
    ]).reason,
    "duplicate-id",
  );
  for (const id of ["r1", "r2", "r3"]) {
    const { diagnostics } = loadWhiteboard(
      `${source}guides: [{ id: ${id}, axis: x, at: 0 }]\n`,
    );
    assert.deepEqual(
      diagnostics.map(({ code, path }) => [code, path]),
      [["duplicate-id", "guides[0].id"]],
    );
  }
  assert.equal(
    loadWhiteboard(added.text, { retiredIds: ["r6"] }).diagnostics[0].code,
    "reused-id",
  );
});

test("guide axis, coordinate, shape and limit agree with the generated schema", () => {
  const generated = JSON.parse(
    readFileSync(
      new URL("../../schema/whiteboard.v1.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(generated, whiteboardSchema);
  const schemaAccepts = new Ajv2020().compile(generated);
  const head = "whiteboard: 1\ntitle: Work\nobjects: []\n";
  for (const [item, code] of [
    ["{id: r1, axis: z, at: 1}", "not-in-enum"],
    ["{id: r1, axis: x, at: 1.234}", "bad-geometry"],
    ["{id: r1, axis: x, at: '12'}", "bad-geometry"],
    ["{id: r1, axis: x}", "missing-prop"],
    ["{id: r1, axis: x, at: 1, label: a}", "unknown-prop"],
    ["false", "wrong-type"],
  ]) {
    const text = `${head}guides: [${item}]\n`;
    assert.equal(loadWhiteboard(text).diagnostics[0].code, code);
    assert.equal(schemaAccepts(parseWhiteboard(text).value), false);
  }
  assert.equal(
    loadWhiteboard(`${head}guides: null\n`).diagnostics[0].code,
    "wrong-type",
  );
  assert.equal(
    loadWhiteboard(`${head}guides: [{id: r1, axis: x, at: .inf}]\n`)
      .diagnostics[0].code,
    "bad-geometry",
  );
  const full = `${head}guides:\n${Array.from({ length: 100 }, (_, i) => `  - {id: r${i + 1}, axis: x, at: ${i}}\n`).join("")}`;
  assert.equal(loadWhiteboard(full).board.guides.length, 100);
  const refused = add(full, "y", 0);
  assert.ok(!refused.ok);
  assert.deepEqual(
    refused.diagnostics.map(({ code, limit }) => [code, limit]),
    [["capacity-exceeded", "guides"]],
  );
  assert.equal(schemaAccepts(parseWhiteboard(full).value), true);
  assert.equal(
    schemaAccepts(
      parseWhiteboard(`${full}  - { id: r101, axis: y, at: 0 }\n`).value,
    ),
    false,
  );
});

test("an edit session sees guide changes and leaves the other source bytes alone", () => {
  const session = {};
  const text = `whiteboard: 1\ntitle: 'Session' # retain this\nobjects: []\n`;
  const first = take(add(text, "x", 1, { session }));
  const second = take(add(first, "y", -2, { session }));
  const removed = take(edits.removeGuide(second, "r1", { session }));
  const remaining = edits.sessionBoard(removed, session);
  assert.deepEqual(remaining.value.guides, [{ id: "r2", axis: "y", at: -2 }]);
  assert.ok(removed.startsWith(text));
  const cleared = take(edits.removeGuide(removed, "r2", { session }));
  assert.equal(cleared, text);
  assert.equal(
    Object.hasOwn(edits.sessionBoard(cleared, session).value, "guides"),
    false,
  );
});
