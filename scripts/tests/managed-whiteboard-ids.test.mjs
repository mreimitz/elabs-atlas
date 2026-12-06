// DG-533: a whiteboard's never-reused IDs (server/managed/whiteboard-ids.mjs), its read budget
// (server/managed/safe-yaml.mjs `WHITEBOARD_READ_BUDGET`) and its compare mode
// (server/managed/snapshot-assembly.mjs `compareExactTexts`).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  declaredIds,
  everSeenWhiteboardIds,
  retiredWhiteboardIds,
  reusedWhiteboardIdProblems,
} from "../../server/managed/whiteboard-ids.mjs";
import {
  safeYaml,
  WHITEBOARD_READ_BUDGET,
} from "../../server/managed/safe-yaml.mjs";
import { compareExactTexts } from "../../server/managed/snapshot-assembly.mjs";
import { assetKind } from "../../server/managed/asset-kinds.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const EVERY_TYPE = readFileSync(
  new URL("./fixtures/whiteboards/wb-every-type.yaml", import.meta.url),
  "utf8",
);
const sticky = (ids) =>
  `whiteboard: 1\ntitle: Chain\nobjects:\n${ids
    .map(
      (id, i) =>
        `  - { id: ${id}, type: sticky, box: { x: ${i * 200}, y: 0, w: 100, h: 100 } }\n`,
    )
    .join("")}`;
const bigBoard = (count) =>
  `title: Big board\nwhiteboard: 1\nobjects:\n${Array.from(
    { length: count },
    (_, i) =>
      `  - { id: n${i}, type: sticky, box: { x: ${i}, y: 0, w: 160, h: 160 }, text: a }\n`,
  ).join("")}`;

test("declaredIds counts the IDs nested in layout cells, areas and steps, never a reference", () => {
  const ids = declaredIds(EVERY_TYPE);
  for (const id of ["l1", "l1c1", "l1c2", "a1", "st1", "st5", "c1"])
    assert.ok(ids.has(id), id);
  // `members: [p1]`, `to: { object: s1 }` and `view: { frame: f1 }` name other things.
  assert.deepEqual([...ids].sort(), [
    "a1",
    "c1",
    "f1",
    "g1",
    "i1",
    "im1",
    "l1",
    "l1c1",
    "l1c2",
    "n1",
    "p1",
    "s1",
    "st1",
    "st2",
    "st3",
    "st4",
    "st5",
    "t1",
  ]);
  assert.deepEqual([...declaredIds("objects: [unclosed")], []);
  assert.deepEqual([...declaredIds(null)], []);
});

test("an ID retired along a board's chain stays retired and its reuse is refused with reused-id", () => {
  // Revision 1 declares n1 and n2; revision 2 deletes n2; revision 3 deletes n1 too.
  const r1 = sticky(["n1", "n2"]),
    r2 = sticky(["n1"]),
    r3 = sticky(["n3"]);
  const seen1 = everSeenWhiteboardIds(null, r1),
    seen2 = everSeenWhiteboardIds(seen1, r2),
    seen3 = everSeenWhiteboardIds(seen2, r3);
  assert.deepEqual(seen1, ["n1", "n2"]);
  assert.deepEqual(seen2, ["n1", "n2"]);
  // The set never shrinks: n1 and n2 stay after both are gone.
  assert.deepEqual(seen3, ["n1", "n2", "n3"]);
  assert.deepEqual(retiredWhiteboardIds(seen2, r2), ["n2"]);
  assert.deepEqual(retiredWhiteboardIds(seen3, r3), ["n1", "n2"]);
  // A save after revision 3 that gives n2 to a new sticky is refused.
  const reuse = loadWhiteboard(sticky(["n3", "n2"]), {
    retiredIds: retiredWhiteboardIds(seen3, r3),
  });
  assert.deepEqual(
    reuse.diagnostics.map((d) => [d.code, d.path]),
    [["reused-id", "objects[1].id"]],
  );
  // Keeping a live ID is not a reuse.
  assert.deepEqual(
    loadWhiteboard(sticky(["n3"]), {
      retiredIds: retiredWhiteboardIds(seen3, r3),
    }).diagnostics,
    [],
  );
  // A revision written without a save (an approval) is refused in a save's words.
  const problems = reusedWhiteboardIdProblems(
    sticky(["n3", "n2"]),
    retiredWhiteboardIds(seen3, r3),
  );
  assert.equal(problems.length, 1);
  assert.match(
    problems[0].message,
    /^objects\[1\]\.id: .*"n2".*deleted earlier/,
  );
  assert.deepEqual(reusedWhiteboardIdProblems(sticky(["n2"]), []), []);
  // A head without a stored set retires nothing; duplicates and non-strings are dropped.
  assert.deepEqual(retiredWhiteboardIds(null, r3), []);
  assert.deepEqual(everSeenWhiteboardIds(["n9", "n9", 7], r2), ["n1", "n9"]);
});

test("the whiteboard read budget admits a board past the default budget, which still refuses it", () => {
  const board = bigBoard(2000);
  assert.ok(Buffer.byteLength(board) <= assetKind("whiteboard").maxBytes);
  assert.throws(
    () => safeYaml(board),
    (e) => e.code === "read-budget-exceeded",
  );
  assert.equal(safeYaml(board, WHITEBOARD_READ_BUDGET).ok, true);
});

test("the whiteboard compare mode reads a large board with the whiteboard budget, a diagram of the same text keeps the default", () => {
  assert.equal(assetKind("whiteboard").compare, "whiteboard");
  const before = bigBoard(2000),
    after = before.replace("text: a }", "text: b }");
  const board = compareExactTexts({ before, after, kind: "whiteboard" });
  assert.equal(board.semanticStatus, "available");
  assert.deepEqual(board.changes, [
    { kind: "property", path: "$.objects[0].text", change: "changed" },
  ]);
  assert.match(board.exactYamlDiff, /^- {2}- \{ id: n0, .*text: a \}$/m);
  assert.throws(
    () => compareExactTexts({ before, after, kind: "diagram" }),
    (e) => e.code === "read-budget-exceeded",
  );
});
