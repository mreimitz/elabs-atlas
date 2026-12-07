// DG-537: what a whiteboard's revision stores for the reference index
// (server/managed/whiteboard-placement-index.mjs), without a database.
import test from "node:test";
import assert from "node:assert/strict";
import {
  isDocumentId,
  placementIndex,
} from "../../server/managed/whiteboard-placement-index.mjs";

const A = "aaaaaaaa-0000-4000-8000-00000000000a";
const placement = (id, asset, part) => ({
  id,
  type: "placement",
  asset,
  resolution: "live",
  box: { x: 0, y: 0, w: 100, h: 100 },
  ...(part === undefined ? {} : { part }),
});
const board = (objects) =>
  JSON.stringify({ whiteboard: 1, title: "Board", objects });

test("DG-537: every placement is one entry with its part; other objects are none", () => {
  assert.deepEqual(
    placementIndex(
      board([
        placement("p1", A),
        placement("p2", A.toUpperCase(), "Intro/cover"),
        // Only the type keeps it out: it has everything else of a placement.
        { ...placement("n1", A), type: "sticky", text: A },
      ]),
    ),
    [
      { id: "p1", asset: A, part: null },
      { id: "p2", asset: A, part: "Intro/cover" },
    ],
  );
  assert.deepEqual(placementIndex(board([])), []);
});

test("DG-537: the index never refuses a board: an asset that names no document is left out, a part it cannot hold is the whole document", () => {
  assert.equal(isDocumentId("not-a-document"), false);
  assert.equal(isDocumentId(null), false);
  assert.deepEqual(
    placementIndex(
      board([
        placement("p1", "not-a-document"),
        placement("p2", A, "x".repeat(601)),
        placement("p3", A, "a\u0000b"),
        placement("p4", A, "x".repeat(600)),
      ]),
    ).map((p) => [p.id, p.part?.length ?? null]),
    [
      ["p2", null],
      ["p3", null],
      ["p4", 600],
    ],
  );
});
