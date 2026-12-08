/**
 * DG-534 acceptance E1: selection membership on `wb-small` (src/spec/whiteboard-geometry.mjs,
 * product calls P2 and P3). Click, marquee (touching and enclosing) and Select all answer the same
 * ID set on the fixture with one locked and one grouped object; the locked object is excluded with
 * reason `locked`. Frames select only on their title band or when a marquee encloses them; frame
 * members are independent units; a grouped object selects as its outermost group. The fixture has
 * no group and the dialect has no `locked` yet in this branch, so both are added to the loaded
 * board in memory. `expandForMove` lists what a move writes (groups, frames and layouts with their
 * members).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import * as geometry from "../../src/spec/whiteboard-geometry.mjs";

// A namespace import: in a tree without one of these, only the tests that use it fail.
const {
  HIT_TOLERANCE,
  TITLE_BAND,
  boundsOf,
  connectorEnds,
  expandForMove,
  selectAll,
  selectAt,
  selectIds,
  selectRect,
  unitBounds,
  unitOf,
} = geometry;

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

/** wb-small with `n2` and `t-note` grouped as `g-pair` (on top) and, unless told not to, `n3` locked. */
function fixture({ lock = "n3", nested = false } = {}) {
  const { board, diagnostics } = loadWhiteboard(small);
  assert.deepEqual(diagnostics, []);
  board.objects.push({
    id: "g-pair",
    type: "group",
    members: ["n2", "t-note"],
  });
  if (nested) {
    // g-pair inside g-outer with n1: the outermost group is the unit.
    board.objects.push({
      id: "g-outer",
      type: "group",
      members: ["g-pair", "n1"],
    });
  }
  if (lock) board.objects.find((o) => o.id === lock).locked = true;
  return board;
}

const SELECTABLE = [
  "f-ingest",
  "f-store",
  "n1",
  "s-api",
  "c-calls",
  "s-db",
  "p-schema",
  "c-free",
  "i-mark",
  "g-pair",
];
const LOCKED = [{ id: "n3", reason: "locked" }];

/** One click point on each unit not inside a group, plus one on each grouped member. */
const CLICKS = {
  "f-ingest": { x: -180, y: -90 }, // title band
  "f-store": { x: 1100, y: -90 }, // title band
  n1: { x: -100, y: 0 },
  n2: { x: -100, y: 300 },
  "s-api": { x: 180, y: 100 },
  "c-calls": { x: 490, y: 100 },
  "t-note": { x: 400, y: 250 },
  "s-db": { x: 790, y: 60 },
  "p-schema": { x: 800, y: 350 },
  n3: { x: 1060, y: 60 },
  "c-free": { x: 1000.25, y: 320.125 },
  "i-mark": { x: -139.5, y: 386.25 },
};

function clickUnion(board) {
  const ids = new Set();
  const excluded = new Map();
  for (const point of Object.values(CLICKS)) {
    const result = selectAt(board, point);
    for (const id of result.ids) ids.add(id);
    for (const e of result.excluded) excluded.set(e.id, e);
  }
  const order = (id) => board.objects.findIndex((o) => o.id === id);
  const sort = (list) => [...list].sort((a, b) => order(a) - order(b));
  return {
    ids: sort(ids),
    excluded: sort(excluded.keys()).map((id) => excluded.get(id)),
  };
}

test("E1: click, marquee and Select all return the same ID set; the locked object is excluded", () => {
  const board = fixture();
  const all = selectAll(board);
  assert.deepEqual(all, { ids: SELECTABLE, excluded: LOCKED });
  const everything = { x: -1000, y: -1000, w: 3000, h: 3000 };
  assert.deepEqual(selectRect(board, everything, "touching"), all);
  assert.deepEqual(selectRect(board, everything, "enclosing"), all);
  assert.deepEqual(clickUnion(board), all);
  // A marquee drawn up and to the left is the same rectangle.
  assert.deepEqual(
    selectRect(board, { x: 2000, y: 2000, w: -3000, h: -3000 }, "touching"),
    all,
  );
});

test("E13 (MCP select by IDs): named objects select as their units, as Select all and a click do", () => {
  assert.equal(typeof selectIds, "function", "the module exports selectIds");
  const board = fixture();
  assert.deepEqual(
    selectIds(
      board,
      board.objects.map((object) => object.id),
    ),
    selectAll(board),
  );
  assert.deepEqual(selectIds(board, ["n2", "t-note", "n3", "missing"]), {
    ids: ["g-pair"],
    excluded: [{ id: "n3", reason: "locked" }],
  });
  assert.deepEqual(selectIds(board, ["n2"]), selectAt(board, CLICKS.n2));
  assert.deepEqual(selectIds(board, []), { ids: [], excluded: [] });
});

test("E1: a grouped object selects as its outermost group, by click and by marquee", () => {
  const board = fixture();
  assert.equal(unitOf(board, "n2"), "g-pair");
  assert.equal(unitOf(board, "g-pair"), "g-pair");
  assert.equal(unitOf(board, "n1"), "n1");
  assert.equal(unitOf(board, "missing"), null);
  assert.deepEqual(selectAt(board, CLICKS.n2), {
    ids: ["g-pair"],
    excluded: [],
  });
  assert.deepEqual(selectAt(board, CLICKS["t-note"]), {
    ids: ["g-pair"],
    excluded: [],
  });
  // Touching one member is enough to take the whole group; enclosing needs both members.
  const overN2 = { x: -150, y: 200, w: 10, h: 10 };
  assert.deepEqual(selectRect(board, overN2, "touching").ids, ["g-pair"]);
  assert.deepEqual(selectRect(board, overN2, "enclosing").ids, []);
  assert.deepEqual(
    selectRect(board, { x: -160, y: 180, w: 600, h: 160 }, "enclosing").ids,
    ["g-pair"],
  );
  const nested = fixture({ nested: true });
  assert.equal(unitOf(nested, "n2"), "g-outer");
  assert.equal(unitOf(nested, "g-pair"), "g-outer");
  assert.deepEqual(selectAt(nested, CLICKS.n1).ids, ["g-outer"]);
  assert.deepEqual(selectAll(nested).ids, [
    "f-ingest",
    "f-store",
    "s-api",
    "c-calls",
    "s-db",
    "p-schema",
    "c-free",
    "i-mark",
    "g-outer",
  ]);
});

test("E1: a locked member locks its whole group; locked wins over out-of-scope", () => {
  const board = fixture({ lock: "t-note" });
  assert.deepEqual(selectAt(board, CLICKS.n2), {
    ids: [],
    excluded: [{ id: "g-pair", reason: "locked" }],
  });
  assert.deepEqual(selectAll(board).excluded, [
    { id: "g-pair", reason: "locked" },
  ]);
  const lockedGroup = fixture({ lock: "g-pair" });
  assert.deepEqual(selectAll(lockedGroup).excluded, [
    { id: "g-pair", reason: "locked" },
  ]);
  // A click on a locked object reports it and does not fall through to the frame under it.
  assert.deepEqual(selectAt(fixture(), CLICKS.n3), {
    ids: [],
    excluded: LOCKED,
  });

  const scoped = selectAll(fixture(), { scope: ["s-api", "n2", "n3"] });
  assert.deepEqual(scoped.ids, ["s-api"]);
  assert.deepEqual(scoped.excluded, [
    { id: "f-ingest", reason: "out-of-scope" },
    { id: "f-store", reason: "out-of-scope" },
    { id: "n1", reason: "out-of-scope" },
    { id: "c-calls", reason: "out-of-scope" },
    { id: "s-db", reason: "out-of-scope" },
    { id: "p-schema", reason: "out-of-scope" },
    { id: "n3", reason: "locked" },
    { id: "c-free", reason: "out-of-scope" },
    { id: "i-mark", reason: "out-of-scope" },
    // n2 is in scope, but its group and t-note are not.
    { id: "g-pair", reason: "out-of-scope" },
  ]);
  assert.deepEqual(
    selectAll(fixture(), { scope: ["g-pair", "n2", "t-note"] }).ids,
    ["g-pair"],
  );
  // The group's own ID is in scope but t-note is not.
  assert.deepEqual(selectAll(fixture(), { scope: ["g-pair", "n2"] }).excluded, [
    { id: "f-ingest", reason: "out-of-scope" },
    { id: "f-store", reason: "out-of-scope" },
    { id: "n1", reason: "out-of-scope" },
    { id: "s-api", reason: "out-of-scope" },
    { id: "c-calls", reason: "out-of-scope" },
    { id: "s-db", reason: "out-of-scope" },
    { id: "p-schema", reason: "out-of-scope" },
    { id: "n3", reason: "locked" },
    { id: "c-free", reason: "out-of-scope" },
    { id: "i-mark", reason: "out-of-scope" },
    { id: "g-pair", reason: "out-of-scope" },
  ]);
});

test("E1 (P2): a frame is selected only on its title band or when a marquee encloses its box", () => {
  const board = fixture();
  const band = -100 + TITLE_BAND;
  assert.deepEqual(selectAt(board, { x: -180, y: band }).ids, ["f-ingest"]);
  assert.deepEqual(selectAt(board, { x: -180, y: -100 }).ids, ["f-ingest"]);
  // Below the band a click falls through: nothing under it here, n1 a little to the right.
  assert.deepEqual(selectAt(board, { x: -180, y: band + 0.01 }), {
    ids: [],
    excluded: [],
  });
  assert.deepEqual(selectAt(board, { x: -100, y: 0 }).ids, ["n1"]);
  // Touching the frame's corner is not enough, in either mode.
  const corner = { x: -210, y: -110, w: 20, h: 20 };
  assert.deepEqual(selectRect(board, corner, "touching").ids, []);
  assert.deepEqual(selectRect(board, corner, "enclosing").ids, []);
  // Enclosing the frame's box exactly (edges inclusive) takes the frame and every unit inside;
  // its members are independent units, so c-calls (reaching s-db outside) stays out.
  const frameBox = { x: -200, y: -100, w: 760, h: 520 };
  const inFrame = ["f-ingest", "n1", "s-api", "i-mark", "g-pair"];
  assert.deepEqual(selectRect(board, frameBox, "enclosing").ids, inFrame);
  assert.deepEqual(selectRect(board, frameBox, "touching").ids, [
    "f-ingest",
    "n1",
    "s-api",
    "c-calls",
    "i-mark",
    "g-pair",
  ]);
  assert.deepEqual(
    selectRect(board, { ...frameBox, w: 759.99 }, "enclosing").ids,
    ["n1", "s-api", "i-mark", "g-pair"],
  );
});

test("E1 (P3): marquee edges are inclusive in both modes", () => {
  const board = fixture();
  // n1 is { x: -160, y: -40, w: 160, h: 160 }.
  assert.deepEqual(
    selectRect(board, { x: 0, y: -40, w: 10, h: 10 }, "touching").ids,
    ["n1"],
  );
  assert.deepEqual(
    selectRect(board, { x: 0.01, y: -40, w: 10, h: 10 }, "touching").ids,
    [],
  );
  assert.deepEqual(
    selectRect(board, { x: -160, y: -40, w: 160, h: 160 }, "enclosing").ids,
    ["n1"],
  );
  assert.deepEqual(
    selectRect(board, { x: -159.99, y: -40, w: 160, h: 160 }, "enclosing").ids,
    [],
  );
  // A horizontal connector has zero height and is still met on its line.
  assert.deepEqual(
    selectRect(board, { x: 400, y: 90, w: 10, h: 10 }, "touching").ids,
    ["c-calls"],
  );
  assert.throws(
    () => selectRect(board, { x: 0, y: 0, w: 1, h: 1 }, "inside"),
    TypeError,
  );
});

test("E1 (P3): unit bounds of a box, a connector, ink and a group", () => {
  const board = fixture();
  assert.deepEqual(unitBounds(board, "s-api"), {
    x: 80,
    y: 40,
    w: 200,
    h: 120,
  });
  assert.deepEqual(unitBounds(board, "c-calls"), {
    x: 280,
    y: 100,
    w: 420,
    h: 0,
  });
  assert.deepEqual(connectorEnds(board, "c-free"), {
    from: { x: 1000, y: 180 },
    to: { x: 1000.5, y: 460.25 },
  });
  // Ink: `at` (-180, 380) plus points, widened by half the drawn width: the
  // default width 2, which a marker draws twice as wide (DG-535).
  assert.deepEqual(unitBounds(board, "i-mark"), {
    x: -182,
    y: 378,
    w: 96,
    h: 10.25,
  });
  assert.deepEqual(unitBounds(board, "g-pair"), {
    x: -160,
    y: 180,
    w: 600,
    h: 160,
  });
  assert.deepEqual(boundsOf(board, ["n1", "s-db"]), {
    x: -160,
    y: -40,
    w: 1040,
    h: 200,
  });
  assert.equal(boundsOf(board, []), null);
});

test("E1 (P3): a click hits the topmost unit; connectors within 6 units, ink within 6 plus half its drawn width", () => {
  const board = fixture();
  assert.equal(HIT_TOLERANCE, 6);
  assert.deepEqual(selectAt(board, { x: 490, y: 106 }).ids, ["c-calls"]);
  assert.deepEqual(selectAt(board, { x: 490, y: 106.01 }).ids, []);
  // Past the segment's end the distance is to the end point.
  assert.deepEqual(selectAt(board, { x: 700, y: 100 }).ids, ["s-db"]);
  assert.deepEqual(selectAt(board, { x: -180, y: 372 }).ids, ["i-mark"]);
  assert.deepEqual(selectAt(board, { x: -180, y: 371.99 }).ids, []);
  assert.deepEqual(selectAt(board, { x: 490, y: 110 }, { tolerance: 10 }).ids, [
    "c-calls",
  ]);
  // c-free (later in `objects`) lies over p-schema.
  assert.deepEqual(selectAt(board, { x: 1000, y: 300 }).ids, ["c-free"]);
  assert.deepEqual(selectAt(board, { x: 1010, y: 300 }).ids, ["p-schema"]);
  // Box edges are inclusive.
  assert.deepEqual(selectAt(board, { x: 280, y: 160 }).ids, ["s-api"]);
});

test("expandForMove: groups to members, frames to frame plus members, deduplicated, in z order", () => {
  const board = fixture();
  assert.deepEqual(expandForMove(board, ["g-pair"]), ["n2", "t-note"]);
  assert.deepEqual(expandForMove(board, ["f-ingest", "n1", "g-pair"]), [
    "f-ingest",
    "n1",
    "n2",
    "s-api",
    "t-note",
  ]);
  // c-calls is bound at both ends: nothing of it is written. c-free has a free end.
  assert.deepEqual(expandForMove(board, ["f-store", "c-free", "c-calls"]), [
    "f-store",
    "s-db",
    "p-schema",
    "n3",
    "c-free",
  ]);
  assert.deepEqual(expandForMove(fixture({ nested: true }), ["g-outer"]), [
    "n1",
    "n2",
    "t-note",
  ]);
  assert.deepEqual(expandForMove(board, ["missing"]), []);
});

test("expandForMove: a layout moves with every cell member, never alone", () => {
  const board = fixture();
  board.objects.push({
    id: "l-grid",
    type: "layout",
    layout: "grid",
    box: { x: -200, y: 500, w: 400, h: 200 },
    cells: [
      { id: "cell-a", box: { x: 0, y: 0, w: 200, h: 200 }, members: ["n1"] },
      {
        id: "cell-b",
        box: { x: 200, y: 0, w: 200, h: 200 },
        members: ["g-pair"],
      },
    ],
    title: "",
  });
  assert.deepEqual(expandForMove(board, ["l-grid"]), [
    "n1",
    "n2",
    "t-note",
    "l-grid",
  ]);
  assert.deepEqual(expandForMove(board, ["l-grid", "n1"]), [
    "n1",
    "n2",
    "t-note",
    "l-grid",
  ]);
});
