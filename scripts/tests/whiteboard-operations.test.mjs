import assert from "node:assert/strict";
import test from "node:test";
import {
  WHITEBOARD_OPERATIONS_MAX,
  applyWhiteboardOperations,
} from "../../server/managed/whiteboard-operations.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

// DG-533 (MCP slice): structured board changes edit the text in place.
const BOARD = `title: Review
whiteboard: 1
# the team's notes
objects:
  - id: n1 # first note
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 120 }
    text: One
  - id: n2
    type: sticky
    box: { x: 200, y: 0, w: 160, h: 120 }
    text: Two
`;

test("add, update, remove and reorder change only what they name and keep comments", () => {
  const result = applyWhiteboardOperations(BOARD, [
    {
      op: "add",
      list: "objects",
      item: {
        id: "n3",
        type: "sticky",
        box: { x: 400, y: 0, w: 160, h: 120 },
        text: "Three",
      },
    },
    { op: "update", id: "n2", set: { text: "Two, changed" } },
    { op: "reorder", id: "n3", index: 0 },
    { op: "remove", id: "n1" },
  ]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.text, /# the team's notes/);
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(
    diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  assert.deepEqual(
    board.objects.map((o) => [o.id, o.text]),
    [
      ["n3", "Three"],
      ["n2", "Two, changed"],
    ],
  );
});

test("the first operation that cannot be applied refuses the whole list, by index and reason", () => {
  const cases = [
    [[{ op: "paint" }], "unknown-op"],
    [[{ op: "remove", id: "nope" }], "not-found"],
    [
      [{ op: "add", list: "objects", item: { id: "n1", type: "sticky" } }],
      "duplicate-id",
    ],
    [[{ op: "update", id: "n1", set: { type: "shape" } }], "bad-argument"],
    [[{ op: "reorder", id: "n1", index: 9 }], "bad-argument"],
  ];
  for (const [operations, reason] of cases) {
    const result = applyWhiteboardOperations(BOARD, [
      { op: "update", id: "n2", set: { text: "kept?" } },
      ...operations,
    ]);
    assert.equal(result.ok, false);
    assert.equal(result.index, 1, reason);
    assert.equal(result.reason, reason);
    assert.match(result.message, /^Operation 1: /);
  }
  const tooMany = Array.from({ length: WHITEBOARD_OPERATIONS_MAX + 1 }, () => ({
    op: "remove",
    id: "n1",
  }));
  assert.equal(applyWhiteboardOperations(BOARD, tooMany).ok, false);
  assert.equal(
    applyWhiteboardOperations("objects: [", [{ op: "x" }]).reason,
    "unreadable",
  );
});
