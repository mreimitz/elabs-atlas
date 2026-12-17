/**
 * DG-538: whiteboard layouts. Acceptance L1: the hit test, a connector end, the drawing and the
 * focus bounds give the same box for every cell of every preset, at negative coordinates and with
 * spanned cells, and the comparison fails when one of them is off by one unit of gap. The unit
 * halves of L4 (a resize keeps a connector on its cell; undo restores every box), L5 (48 units, a
 * full cell) and L6 (49 cells, 21 layouts); and the layout commands: make, change, fill, empty and
 * remove, with authored text kept and every refusal leaving nothing written.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  connect,
  duplicate,
  insertObjects,
  removeObjects,
  updateObjects,
} from "../../src/spec/whiteboard-edit.mjs";
import {
  boundsOf,
  connectorEnds,
  resizeBox,
  scaleObjects,
  topmostAt,
  unitBounds,
  withPatches,
} from "../../src/spec/whiteboard-geometry.mjs";
import {
  CELL_FULL,
  addLayout,
  changeLayout,
  emptyCells,
  fillCell,
  removeLayout,
} from "../../src/spec/whiteboard-layout-edit.mjs";
import {
  LAYOUT_PRESETS,
  cellAt,
  cellBounds,
  layoutCells,
  moveTrackLine,
  presetLayout,
  smallestLayout,
} from "../../src/spec/whiteboard-layout.mjs";
import {
  loadWhiteboard,
  validateWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import { sceneOf } from "../../src/whiteboard/scene.ts";

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

function boardOf(text) {
  const { board, diagnostics } = loadWhiteboard(text);
  assert.deepEqual(diagnostics, [], "the result is a valid board");
  return board;
}
const objectIn = (text, id) =>
  boardOf(text).objects.find((object) => object.id === id);
function done(result) {
  assert.equal(result.ok, true, result.detail);
  boardOf(result.text);
  return result;
}
function refused(result, reason, detail) {
  assert.equal(result.ok, false, "the command is refused");
  assert.equal(result.reason, reason);
  assert.match(result.detail, detail);
  assert.equal(result.text, undefined, "a refusal answers no text");
}
/** `wb-small` with a layout, and its IDs. */
function withLayout(args, text = small) {
  const made = done(addLayout(text, args));
  return { text: made.text, id: made.ids[0], cells: made.cells };
}
const at = { x: 2000, y: 0 };

// ── L1: one calculation, four readers ──────────────────────────────────────

/**
 * A cell's box as the hit test sees it: the outermost points that still answer the cell. It walks
 * in whole hundredths of a unit, the precision boxes are stored in.
 */
function hitBox(layout, id) {
  const near = cellBounds(layout, id);
  const centre = {
    x: Math.round((near.x + near.w / 2) * 100),
    y: Math.round((near.y + near.h / 2) * 100),
  };
  const edge = (axis, step) => {
    let reached = centre[axis];
    for (const size of [6400, 800, 100, 10, 1])
      for (;;) {
        const next = { ...centre, [axis]: reached + step * size };
        // A gap lies between two cells, so the next cell never answers for this one.
        if (cellAt(layout, { x: next.x / 100, y: next.y / 100 }) !== id) break;
        reached = next[axis];
      }
    return reached;
  };
  const [left, top] = [edge("x", -1), edge("y", -1)];
  return {
    x: left / 100,
    y: top / 100,
    w: (edge("x", 1) - left) / 100,
    h: (edge("y", 1) - top) / 100,
  };
}

/** A cell's box as connectors see it: where their ends on its four sides lie. */
function endBox(board, id) {
  const end = (anchor) =>
    connectorEnds(board, {
      id: "probe",
      type: "connector",
      from: { object: id, anchor },
      to: { point: { x: 0, y: 0 } },
    }).from;
  const [left, right] = [end("left").x, end("right").x];
  const [top, bottom] = [end("top").y, end("bottom").y];
  return {
    x: left,
    y: top,
    w: Math.round((right - left) * 100) / 100,
    h: Math.round((bottom - top) * 100) / 100,
  };
}

const drawnBoxes = (board, layoutId) =>
  sceneOf(board).items.find((item) => item.id === layoutId).cells;

/** The cells on which the four readers do not agree to the hundredth of a unit. */
function disagreements(board, layoutId, readers = {}) {
  const layout = board.objects.find((object) => object.id === layoutId);
  const drawn = (readers.drawn ?? drawnBoxes)(board, layoutId);
  return layout.cells.flatMap(({ id }) => {
    const boxes = {
      hit: (readers.hit ?? hitBox)(layout, id),
      end: (readers.end ?? endBox)(board, id),
      drawn: drawn.find((cell) => cell.id === id)?.box,
      focus: (readers.focus ?? unitBounds)(board, id),
    };
    const said = Object.values(boxes).map(({ x, y, w, h }) =>
      JSON.stringify([x, y, w, h]),
    );
    return new Set(said).size === 1 ? [] : [{ id, boxes }];
  });
}

const CASES = [
  ...LAYOUT_PRESETS.map((preset) => [preset, { preset, box: at }]),
  [
    "negative coordinates",
    { preset: "bento", box: { x: -1333.25, y: -900.5, w: 611.5, h: 407 } },
  ],
  [
    "a spanned cell and unequal tracks",
    {
      box: { x: -50, y: 900, w: 900, h: 500 },
      columns: [1, 2, 3],
      rows: [2, 1],
      gap: 10,
      cells: [
        { column: 1, row: 1, columnSpan: 2 },
        { column: 3, row: 1, rowSpan: 2 },
        { column: 1, row: 2 },
      ],
    },
  ],
];

for (const [name, args] of CASES)
  test(`L1: the hit test, connector ends, drawing and focus agree: ${name}`, () => {
    const { text, id } = withLayout(args);
    assert.deepEqual(disagreements(boardOf(text), id), []);
  });

test("L1 ◆: one reader with a gap one unit too wide is caught", () => {
  const { text, id } = withLayout({ preset: "grid", box: at });
  const board = boardOf(text);
  const wide = (object) =>
    object.id === id ? { ...object, gap: object.gap + 1 } : object;
  const off = { ...board, objects: board.objects.map(wide) };
  const layout = off.objects.find((object) => object.id === id);
  for (const planted of [
    { hit: (_, cell) => hitBox(layout, cell) },
    { end: (_, cell) => endBox(off, cell) },
    { drawn: () => drawnBoxes(off, id) },
    { focus: (_, cell) => unitBounds(off, cell) },
  ])
    assert.ok(
      disagreements(board, id, planted).length > 0,
      `a wrong ${Object.keys(planted)[0]} box is found`,
    );
});

test("cell boxes are the ones a person would calculate", () => {
  const { text, id } = withLayout({ preset: "grid", box: at });
  // 720 less two gaps of 16 is 688, in three; 480 less one gap is 464, in two.
  assert.deepEqual(
    layoutCells(objectIn(text, id)).map(({ box }) => box),
    [
      { x: 2000, y: 0, w: 229.33, h: 232 },
      { x: 2245.33, y: 0, w: 229.34, h: 232 },
      { x: 2490.67, y: 0, w: 229.33, h: 232 },
      { x: 2000, y: 248, w: 229.33, h: 232 },
      { x: 2245.33, y: 248, w: 229.34, h: 232 },
      { x: 2490.67, y: 248, w: 229.33, h: 232 },
    ],
  );
  const bento = withLayout({ preset: "bento", box: at });
  assert.deepEqual(layoutCells(objectIn(bento.text, bento.id))[0].box, {
    x: 2000,
    y: 0,
    w: 352,
    h: 480,
  });
  const card = withLayout({ preset: "card", box: at });
  assert.deepEqual(layoutCells(objectIn(card.text, card.id)), [
    { id: card.cells[0], box: { x: 2000, y: 32, w: 720, h: 448 } },
  ]);
});

// ── Making a layout ────────────────────────────────────────────────────────

test("a layout is added on top; the rest of the text stays as it was written", () => {
  const { text, id, cells } = withLayout({ preset: "bento", box: at });
  assert.ok(
    text.includes(
      "# Hand-written: this comment, the key order below and the flow",
    ),
  );
  for (const line of small.split("\n").filter((line) => line.trim()))
    assert.ok(text.includes(line), `kept: ${line}`);
  const board = boardOf(text);
  assert.equal(board.objects.at(-1).id, id);
  assert.equal(new Set(cells).size, 5);
  assert.deepEqual(
    board.objects.at(-1).cells.map((cell) => cell.members),
    [[], [], [], [], []],
  );
});

test("a layout joins the frame it is drawn in", () => {
  const made = done(addLayout(small, { box: at }, { frame: "f-store" }));
  assert.ok(objectIn(made.text, "f-store").members.includes(made.ids[0]));
});

test("a new layout refuses what it cannot draw", () => {
  const box = { ...at, w: 300, h: 200 };
  refused(
    addLayout(small, { preset: "mosaic", box }),
    "bad-argument",
    /preset/,
  );
  refused(addLayout(small, { columns: [1], box }), "bad-argument", /both/);
  refused(addLayout(small, {}), "bad-argument", /box/);
  // Four tracks of 48 and three gaps of 16 need 240.
  refused(
    addLayout(small, { preset: "bento", box: { ...at, w: 239, h: 200 } }),
    "bad-argument",
    /under 48 units.*at least 240 by 112/,
  );
  done(addLayout(small, { preset: "bento", box: { ...at, w: 240, h: 112 } }));
  refused(
    addLayout(small, {
      box,
      columns: [1],
      rows: [1],
      cells: [{ column: 1, row: 1, box: { x: 0, y: 0, w: 9, h: 9 } }],
    }),
    "bad-argument",
    /not box/,
  );
});

test("objects and cells share one set of IDs, given ones included", () => {
  const { text, id, cells } = withLayout({ box: at });
  const own = (cellId) => ({
    box: at,
    columns: [1, 1],
    rows: [1],
    cells: [
      { id: cellId, column: 1, row: 1 },
      { column: 2, row: 1 },
    ],
  });
  refused(addLayout(text, own("n1")), "duplicate-id", /n1/);
  refused(addLayout(text, own(cells[0])), "duplicate-id", /./);
  refused(addLayout(text, { box: at, id: cells[0] }), "duplicate-id", /./);
  refused(
    insertObjects(text, [
      {
        id: cells[0],
        type: "sticky",
        box: { ...at, w: 10, h: 10 },
        text: "",
      },
    ]),
    "duplicate-id",
    /./,
  );
  const twice = {
    ...own("c-one"),
    cells: [
      { id: "c-one", column: 1, row: 1 },
      { id: "c-one", column: 2, row: 1 },
    ],
  };
  refused(addLayout(text, twice), "duplicate-id", /c-one/);
  refused(
    changeLayout(text, id, {
      cells: [
        { id: cells[0], column: 1, row: 1 },
        { id: cells[0], column: 2, row: 1 },
      ],
    }),
    "duplicate-id",
    /./,
  );
  // A copy gets its own cell IDs, and its board still opens.
  const copy = done(duplicate(text, [id]));
  const copied = objectIn(copy.text, copy.copies[id]);
  assert.equal(
    new Set([...cells, ...copied.cells.map((cell) => cell.id)]).size,
    12,
  );
  // A stored board that holds an object and a cell of the same ID never was valid.
  const same = boardOf(text);
  same.objects.find((object) => object.id === id).cells[0].id = "n1";
  assert.ok(
    validateWhiteboard(same).some(({ code }) => code === "duplicate-id"),
  );
});

// ── Content ────────────────────────────────────────────────────────────────

test("content is fitted 8 units inside its cell; pictures keep their proportions", () => {
  const { text, id, cells } = withLayout({ preset: "card", box: at });
  // The cell is 720 by 448 from y 32; its content space 704 by 432.
  const note = done(fillCell(text, id, cells[0], "n1"));
  assert.deepEqual(objectIn(note.text, "n1").box, {
    x: 2008,
    y: 40,
    w: 704,
    h: 432,
  });
  assert.deepEqual(objectIn(note.text, id).cells[0].members, ["n1"]);
  assert.ok(!objectIn(note.text, "f-ingest").members.includes("n1"));
  // 400 by 180 fits 704 wide: 316.8 high, in the middle.
  const asset = done(fillCell(text, id, cells[0], "p-schema"));
  assert.deepEqual(objectIn(asset.text, "p-schema").box, {
    x: 2008,
    y: 97.6,
    w: 704,
    h: 316.8,
  });
});

test("a new object goes straight into a cell, drawn above its layout", () => {
  const { text, id, cells } = withLayout({ box: at });
  const made = done(
    fillCell(text, id, cells[4], { type: "sticky", text: "Here" }),
  );
  const board = boardOf(made.text);
  const order = board.objects.map((object) => object.id);
  assert.ok(order.indexOf(made.ids[0]) > order.indexOf(id));
  assert.deepEqual(unitBounds(board, made.ids[0]), {
    x: 2253.33,
    y: 256,
    w: 213.34,
    h: 216,
  });
  // An object that lay under the layout comes above it.
  const below = done(fillCell(text, id, cells[0], "n2"));
  const after = boardOf(below.text).objects.map((object) => object.id);
  assert.ok(after.indexOf("n2") > after.indexOf(id));
});

test("L5: a full cell refuses a second object, and the text stays", () => {
  const { text, id, cells } = withLayout({ box: at });
  const one = done(fillCell(text, id, cells[0], "n1")).text;
  const second = fillCell(one, id, cells[0], "n2");
  refused(second, "bad-argument", /^This cell already has content\.$/);
  assert.equal(second.detail, CELL_FULL);
  // Moving the content from cell to cell empties the first.
  const moved = done(fillCell(one, id, cells[1], "n1"));
  assert.deepEqual(
    objectIn(moved.text, id)
      .cells.slice(0, 2)
      .map((cell) => cell.members),
    [[], ["n1"]],
  );
});

test("a cell holds objects only: no connector, frame, layout or part of a group", () => {
  const { text, id, cells } = withLayout({ box: at });
  const two = withLayout({ box: { x: 3000, y: 0 } }, text);
  refused(fillCell(text, id, cells[0], "c-free"), "wrong-type", /connector/);
  refused(fillCell(text, id, cells[0], "f-store"), "wrong-type", /frame/);
  refused(fillCell(two.text, id, cells[0], two.id), "wrong-type", /layout/);
  refused(fillCell(text, id, "nowhere", "n1"), "not-found", /nowhere/);
  refused(fillCell(text, id, cells[0], "nothing"), "not-found", /nothing/);
  refused(fillCell(text, "n1", cells[0], "n2"), "wrong-type", /./);
  const locked = done(
    updateObjects(text, [{ id: "n1", set: { locked: true } }]),
  ).text;
  refused(fillCell(locked, id, cells[0], "n1"), "locked", /n1/);
});

test("content leaves its cell where it is, or where it is dropped", () => {
  const { text, id, cells } = withLayout({ box: at });
  const full = done(fillCell(text, id, cells[0], "n1")).text;
  const before = objectIn(full, "n1").box;
  const free = done(emptyCells(full, ["n1"], { dx: -500, dy: 40.5 })).text;
  assert.deepEqual(objectIn(free, id).cells[0].members, []);
  assert.deepEqual(objectIn(free, "n1").box, {
    ...before,
    x: before.x - 500,
    y: before.y + 40.5,
  });
  refused(emptyCells(full, ["n2"]), "bad-argument", /in no cell/);
});

// ── Changing a layout ──────────────────────────────────────────────────────

test("new tracks and a new gap fit the content of every changed cell again", () => {
  const { text, id, cells } = withLayout({ box: at });
  let full = done(fillCell(text, id, cells[0], "n1")).text;
  full = done(fillCell(full, id, cells[5], "n2")).text;
  const next = done(
    changeLayout(full, id, { columns: [1, 1, 2], gap: 20 }),
  ).text;
  const layout = objectIn(next, id);
  assert.deepEqual(
    layout.cells.map((cell) => cell.id),
    cells,
  );
  // 720 less two gaps of 20 is 680, in four parts of 170.
  assert.deepEqual(cellBounds(layout, cells[0]), {
    x: 2000,
    y: 0,
    w: 170,
    h: 230,
  });
  assert.deepEqual(objectIn(next, "n1").box, {
    x: 2008,
    y: 8,
    w: 154,
    h: 214,
  });
  assert.deepEqual(objectIn(next, "n2").box, {
    x: 2388,
    y: 258,
    w: 324,
    h: 214,
  });
});

test("fewer tracks cut spans and leave content on the board; more tracks get cells", () => {
  const { text, id, cells } = withLayout({ preset: "bento", box: at });
  let full = done(fillCell(text, id, cells[0], "n1")).text;
  full = done(fillCell(full, id, cells[2], "n2")).text;
  const bound = done(
    connect(full, { from: cells[2], to: "s-api", id: "c-cell" }),
  ).text;
  const was = objectIn(bound, "n2").box;
  const less = done(changeLayout(bound, id, { columns: [1] })).text;
  const layout = objectIn(less, id);
  assert.deepEqual(
    layout.cells.map(({ id: cell, columnSpan, rowSpan }) => ({
      cell,
      columnSpan,
      rowSpan,
    })),
    [{ cell: cells[0], columnSpan: 1, rowSpan: 2 }],
  );
  assert.deepEqual(objectIn(less, "n2").box, was);
  assert.equal(objectIn(less, "c-cell"), undefined, "its cell went");
  assert.ok(objectIn(less, "c-calls"), "other connectors stay");
  const more = done(changeLayout(less, id, { columns: [1, 1] })).text;
  assert.equal(objectIn(more, id).cells.length, 3);
});

test("an older layout that gives cell boxes keeps them: its tracks and gap cannot change", () => {
  const text = done(
    insertObjects(small, [
      {
        id: "l-old",
        type: "layout",
        layout: "grid",
        box: { ...at, w: 200, h: 100 },
        cells: [
          { id: "old-a", box: { x: 0, y: 0, w: 90, h: 100 }, members: [] },
          { id: "old-b", box: { x: 110, y: 0, w: 90, h: 100 }, members: [] },
        ],
      },
    ]),
  ).text;
  for (const set of [
    { columns: [1, 1] },
    { rows: [1] },
    { gap: 4 },
    { cells: [] },
  ])
    refused(
      changeLayout(text, "l-old", set),
      "bad-argument",
      /gives its cell boxes and has no tracks.*Add a new layout/,
    );
  const filled = done(fillCell(text, "l-old", "old-b", "n1")).text;
  const wide = done(changeLayout(filled, "l-old", { box: { w: 400 } })).text;
  assert.deepEqual(cellBounds(objectIn(wide, "l-old"), "old-b"), {
    x: 2220,
    y: 0,
    w: 180,
    h: 100,
  });
  assert.deepEqual(objectIn(wide, "n1").box, {
    x: 2228,
    y: 8,
    w: 164,
    h: 84,
  });
});

test("L5: a track line stops at 48 units, and the command refuses less", () => {
  const { text, id } = withLayout({ preset: "card-grid", box: at });
  const layout = objectIn(text, id);
  const stopped = moveTrackLine(layout, "columns", 0, -5000);
  assert.equal(stopped[0], 48);
  const next = done(changeLayout(text, id, { columns: stopped })).text;
  assert.equal(layoutCells(objectIn(next, id))[0].box.w, 48);
  const far = moveTrackLine(layout, "columns", 1, 5000);
  assert.equal(far[2], 48);
  refused(
    changeLayout(text, id, { columns: [40, 324, 324] }),
    "bad-argument",
    /under 48 units/,
  );
  refused(
    changeLayout(text, id, { box: { w: 100 } }),
    "bad-argument",
    /at least 176 by 48/,
  );
  assert.deepEqual(smallestLayout(layout), { w: 176, h: 48 });
});

test("a layout takes a title, another kind and its lock; an empty change is refused", () => {
  const { text, id } = withLayout({ box: at });
  const named = done(changeLayout(text, id, { title: "Options" })).text;
  assert.equal(objectIn(named, id).title, "Options");
  refused(changeLayout(text, id, {}), "bad-argument", /sets nothing/);
  refused(changeLayout(text, "n1", { gap: 1 }), "wrong-type", /./);
  const locked = done(
    updateObjects(text, [{ id, set: { locked: true } }]),
  ).text;
  refused(changeLayout(locked, id, { gap: 1 }), "locked", /./);
});

// ── L4: resize, connectors, undo ───────────────────────────────────────────

test("L4: a resize keeps a connector on its cell, and undo restores every box", () => {
  const { text, id, cells } = withLayout({ box: at });
  let start = done(fillCell(text, id, cells[1], "p-schema")).text;
  start = done(
    connect(start, {
      from: { object: cells[1], anchor: "left" },
      to: "s-db",
      id: "c-cell",
    }),
  ).text;
  const board = boardOf(start);
  const before = unitBounds(board, id);
  const to = resizeBox(before, "se", { x: 180, y: 120 });
  const patches = scaleObjects(board, [id], before, to);
  assert.deepEqual([...patches.keys()].sort(), [id, "p-schema"].sort());
  const shown = withPatches(board, patches);
  const result = done(
    updateObjects(
      start,
      [...patches].map(([id, set]) => ({ id, set })),
    ),
  );
  const after = boardOf(result.text);
  for (const each of [id, "p-schema", cells[1]])
    assert.deepEqual(
      unitBounds(after, each),
      unitBounds(shown, each),
      `${each} is stored as it was shown`,
    );
  const cell = unitBounds(after, cells[1]);
  assert.notDeepEqual(cell, unitBounds(board, cells[1]));
  const ends = connectorEnds(after, "c-cell");
  assert.ok(Math.abs(ends.from.x - cell.x) < 0.02);
  assert.ok(Math.abs(ends.from.y - (cell.y + cell.h / 2)) < 0.02);
  // The whole step is one text, so undo is the text before it.
  assert.deepEqual(boardOf(start), board);
});

test("a click on a layout answers its content first, then the layout", () => {
  const { text, id, cells } = withLayout({ box: at });
  const board = boardOf(done(fillCell(text, id, cells[0], "n1")).text);
  assert.equal(topmostAt(board, { x: 2020, y: 20 }), "n1");
  assert.equal(topmostAt(board, { x: 2300, y: 100 }), id);
  assert.equal(topmostAt(board, { x: 2237, y: 100 }), id, "in the gap");
});

// ── Removing ───────────────────────────────────────────────────────────────

test("a layout goes alone and leaves its content, in the frame and steps it was in", () => {
  const made = done(addLayout(small, { box: at }, { frame: "f-store" }));
  const [id] = made.ids;
  let text = done(fillCell(made.text, id, made.cells[0], "n1")).text;
  text = done(fillCell(text, id, made.cells[1], "n2")).text;
  text = done(
    connect(text, { from: made.cells[0], to: "s-api", id: "c-x" }),
  ).text;
  text = text.replace(
    "view: { area: a-hot }",
    `view: { objects: [${id}, s-api] }`,
  );
  const boxes = ["n1", "n2"].map((note) => objectIn(text, note).box);
  const gone = done(removeLayout(text, id));
  assert.deepEqual(gone.kept, ["n1", "n2"]);
  assert.deepEqual([...gone.ids].sort(), [id, "c-x"].sort());
  const board = boardOf(gone.text);
  assert.deepEqual(
    ["n1", "n2"].map((note) => objectIn(gone.text, note).box),
    boxes,
  );
  assert.ok(objectIn(gone.text, "f-store").members.includes("n1"));
  assert.deepEqual(board.steps[1].view, { objects: ["n1", "n2", "s-api"] });
});

test("a layout removed with everything takes content and connectors with it", () => {
  const { text, id, cells } = withLayout({ box: at });
  const full = done(fillCell(text, id, cells[0], "n1")).text;
  const bound = done(
    connect(full, { from: cells[3], to: "s-api", id: "c-x" }),
  ).text;
  const gone = done(removeObjects(bound, [id]));
  assert.deepEqual([...gone.ids].sort(), [id, "c-x", "n1"].sort());
});

// ── L6: limits ─────────────────────────────────────────────────────────────

test("L6: 49 cells and a 21st layout are refused with nothing written", () => {
  const box = { ...at, w: 4000, h: 4000 };
  const sizes = (n) => Array(n).fill(1);
  done(addLayout(small, { box, columns: sizes(8), rows: sizes(6) }));
  const many = addLayout(small, { box, columns: sizes(7), rows: sizes(7) });
  refused(many, "bad-argument", /49 cells; the limit is 48/);
  let text = small;
  for (let i = 0; i < 20; i += 1)
    text = done(addLayout(text, { preset: "card", box: at })).text;
  const last = addLayout(text, { preset: "card", box: at });
  refused(last, "invalid", /./);
  assert.ok(
    last.diagnostics.some(
      ({ code, limit }) => code === "capacity-exceeded" && limit === "layouts",
    ),
  );
});

/** A board with one layout of `n` columns and `n` rows; `cells` are `[column, row, width, height]`. */
const gridOf = (n, cells) => ({
  title: "Grid",
  whiteboard: 1,
  objects: [
    {
      id: "l1",
      type: "layout",
      layout: "grid",
      box: { x: 0, y: 0, w: 1_000_000, h: 1_000_000 },
      columns: Array(n).fill(1),
      rows: Array(n).fill(1),
      gap: 0,
      cells: cells.map(([column, row, columnSpan, rowSpan], index) => ({
        id: `l1-${index + 1}`,
        column,
        row,
        columnSpan,
        rowSpan,
        members: [],
      })),
    },
  ],
});
const found = (board) =>
  validateWhiteboard(board).map(({ code, limit, path, message }) => ({
    code,
    limit,
    path,
    message,
  }));

test("a layout far over the track limit is refused without walking its columns by rows", () => {
  // No clock: a walk of these 10,000,000,000 places ends in "Map maximum size exceeded".
  const n = 100_000;
  for (const cells of [
    [[1, 1, n, n]],
    [
      [1, 1, n, n],
      [2, 2, n - 1, n - 1],
    ],
  ])
    assert.deepEqual(
      found(gridOf(n, cells))
        .filter(({ code }) => code === "capacity-exceeded")
        .map(({ limit, path }) => [limit, path]),
      [
        ["cells", "objects[0].columns"],
        ["cells", "objects[0].rows"],
      ],
    );
  // The commands refuse at the limit too, for a board that has it and for one that asks for it.
  const board = JSON.stringify(gridOf(3000, [[1, 1, 3000, 3000]]));
  refused(
    changeLayout(board, "l1", { columns: [1] }),
    "invalid",
    /not valid before this change/,
  );
  const sizes = Array(n).fill(1);
  refused(
    addLayout(small, { box: at, columns: sizes, rows: sizes }),
    "bad-argument",
    /100000 columns; the limit is 48/,
  );
});

test("an overlap names the first column and row it shares and the cell there", () => {
  const overlap = (...cells) =>
    found(gridOf(6, cells))
      .filter(({ code }) => code === "membership-conflict")
      .map(({ path, message }) => [path, message]);
  const says = (cell, column, row) =>
    `The cell lies on "${cell}" at column ${column}, row ${row}; cells do not overlap.`;
  assert.deepEqual(overlap([1, 1, 2, 2], [3, 1, 1, 6], [1, 3, 2, 4]), []);
  assert.deepEqual(overlap([3, 3, 2, 2], [1, 1, 3, 3]), [
    ["objects[0].cells[1]", says("l1-1", 3, 3)],
  ]);
  // Two cells are under it: the upper one is named, then the one further left.
  assert.deepEqual(overlap([1, 4, 1, 1], [5, 2, 1, 1], [1, 1, 6, 6]), [
    ["objects[0].cells[2]", says("l1-2", 5, 2)],
  ]);
  assert.deepEqual(overlap([5, 2, 1, 1], [2, 2, 1, 1], [1, 1, 6, 6]), [
    ["objects[0].cells[2]", says("l1-2", 2, 2)],
  ]);
});

test("the presets are the ones the item names", () => {
  const shape = (preset) => {
    const { columns, rows, gap, cells } = presetLayout(preset);
    return [columns.length, rows.length, gap, cells.length];
  };
  assert.deepEqual(LAYOUT_PRESETS.map(shape), [
    [3, 2, 16, 6],
    [4, 2, 16, 5],
    [1, 1, 16, 1],
    [3, 1, 16, 3],
  ]);
  const { text, id } = withLayout({ box: at });
  assert.deepEqual(boundsOf(boardOf(text), [id]), { ...at, w: 720, h: 480 });
});
