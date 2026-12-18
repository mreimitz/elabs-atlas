// DG-533: a whiteboard's never-reused IDs (server/managed/whiteboard-ids.mjs), its read budget
// (server/managed/safe-yaml.mjs `WHITEBOARD_READ_BUDGET`) and its compare mode
// (server/managed/snapshot-assembly.mjs `compareExactTexts`).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import * as whiteboardIds from "../../server/managed/whiteboard-ids.mjs";
import { ID_PREFIXES } from "../../src/spec/whiteboard-edit.mjs";
import { managedValidator, revision } from "./helpers/managed-ui-fixtures.mjs";
import {
  safeYaml,
  WHITEBOARD_READ_BUDGET,
} from "../../server/managed/safe-yaml.mjs";
import { compareExactTexts } from "../../server/managed/snapshot-assembly.mjs";
import { assetKind } from "../../server/managed/asset-kinds.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

// A namespace import: in a tree without `highestRetiredIds` only its tests fail.
const {
  declaredIds,
  everSeenWhiteboardIds,
  highestRetiredIds,
  proveReturnedThings,
  retiredWhiteboardIds,
  returnedWhiteboardThings,
  reusedWhiteboardIdProblems,
  whiteboardIdSets,
} = whiteboardIds;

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

// DG-534: what getRevision answers of the retired set, and the browser's guard on it.
const root = fileURLToPath(new URL("../../", import.meta.url));
const { parseRevision } = (
  await runnerImport(`${root}src/managed/guards.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("DG-534: highestRetiredIds answers the highest generated ID per prefix, never a retired ID of another form", () => {
  assert.deepEqual(highestRetiredIds([]), []);
  assert.deepEqual(
    highestRetiredIds([
      "n2",
      "n10",
      "n9",
      "s7",
      "im3",
      "i12",
      // An author's own words, and forms the allocator never makes.
      "project-heron",
      "n-12",
      "n0",
      "n0099",
      "N50",
      "n51x",
      "x52",
      "st9",
      "a9",
      "n1e3",
      // Past the safe integers.
      "n9007199254740992",
      "n1000000000000000000000",
      // A duplicated layout's cell counts as its layout; a cell named otherwise does not.
      "l5c1",
      "l4",
      "l05c9",
      "l9c0",
      "l9cx",
    ]),
    ["i12", "im3", "l5", "n10", "s7", "st9"],
  );
  assert.deepEqual(highestRetiredIds(["n9007199254740991"]), [
    "n9007199254740991",
  ]);
});

test("DG-534: a board stored with an empty, overlong or odd ID still answers a revision the browser opens", () => {
  // What a private board can have stored: IDs the dialect refuses, declared and then deleted.
  const ids = [
    "",
    "x".repeat(65),
    `n${"9".repeat(80)}`,
    "n1\nn2",
    "__proto__",
    "constructor",
    ...Array.from({ length: 12_000 }, (_, i) => `word-${i}`),
    ...Object.values(ID_PREFIXES).map((prefix) => `${prefix}9007199254740991`),
  ];
  const text = (list) =>
    `title: Draft\nwhiteboard: 1\nobjects:\n${list.map((id) => `  - { id: ${JSON.stringify(id)}, type: sticky }\n`).join("")}`;
  const stored = everSeenWhiteboardIds(ids.slice(6), text(ids.slice(0, 6)));
  const retired = retiredWhiteboardIds(stored, text(["n1"]));
  for (const id of ["", "x".repeat(65)]) assert.ok(retired.includes(id), id);
  const body = {
    ...revision(),
    highestRetiredIds: highestRetiredIds(retired),
  };
  assert.equal(
    body.highestRetiredIds.length,
    new Set(Object.values(ID_PREFIXES)).size,
  );
  const validate = managedValidator("Revision");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.deepEqual(parseRevision(body, "Revision"), body);
});

test("DG-534: whiteboardIdSets answers the stored set and what it leaves retired, as reading them apart does", () => {
  const text = sticky(["n1", "n4"]);
  const { everSeen, retired } = whiteboardIdSets(["n1", "n2", "word"], text);
  assert.deepEqual(everSeen, ["n1", "n2", "n4", "word"]);
  assert.deepEqual(retired, ["n2", "word"]);
  assert.deepEqual(retired, retiredWhiteboardIds(everSeen, text));
  assert.deepEqual(whiteboardIdSets(null, text).retired, []);
});

test("DG-534 C: an earlier revision proves a deleted ID only for the same kind of thing", () => {
  // Every kind of thing of one board, gone and back: the earlier text proves all of them.
  const all = [...declaredIds(EVERY_TYPE)];
  const open = returnedWhiteboardThings(EVERY_TYPE, all);
  assert.deepEqual([...open.keys()].sort(), all.sort());
  proveReturnedThings(open, EVERY_TYPE);
  assert.equal(open.size, 0);
  const left = (earlier, text, retired) => {
    const returned = returnedWhiteboardThings(text, retired);
    proveReturnedThings(returned, earlier);
    return [...returned.keys()].sort();
  };
  const board = (rest) => `title: T\nwhiteboard: 1\n${rest}`;
  const things = {
    sticky: board("objects: [{ id: x1, type: sticky }]"),
    shape: board("objects: [{ id: x1, type: shape }]"),
    untyped: board("objects: [{ id: x1 }]"),
    cell: board("objects: [{ id: l1, type: layout, cells: [{ id: x1 }] }]"),
    area: board("areas: [{ id: x1 }]"),
    step: board("steps: [{ id: x1 }]"),
    unreadable: "objects: [unclosed",
  };
  for (const [earlier, was] of Object.entries(things))
    for (const [now, text] of Object.entries(things))
      if (now !== "unreadable")
        assert.deepEqual(
          left(was, text, ["x1"]),
          earlier === now ? [] : ["x1"],
          `${earlier} comes back as ${now}`,
        );
  // Two revisions together prove what neither does alone; an ID that is not retired needs none.
  const two = returnedWhiteboardThings(sticky(["n1", "n2", "n3"]), [
    "n2",
    "n3",
  ]);
  assert.deepEqual([...two.keys()], ["n2", "n3"]);
  proveReturnedThings(two, sticky(["n2"]));
  assert.deepEqual([...two.keys()], ["n3"]);
  proveReturnedThings(two, sticky(["n3"]));
  assert.equal(two.size, 0);
  // One ID for two things: one of them alone does not bring the ID back.
  assert.deepEqual(
    left(
      things.sticky,
      board("objects: [{ id: x1, type: sticky }]\nareas: [{ id: x1 }]"),
      ["x1"],
    ),
    ["x1"],
  );
});
