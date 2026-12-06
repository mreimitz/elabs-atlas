// DG-532 study extras, part 2: Add connected item and Tidy selection (DG-545) and Paste as
// stickies (DG-536) as pure board maths (src/whiteboard-study/quick-actions.ts): the measured
// values of the specifications, one edit per action, and previews equal to what is committed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const {
  CONNECTED_GAP,
  CONNECTED_PLACEHOLDER,
  STICKY_PASTE_GAP,
  STICKY_PASTE_LIMIT,
  TIDY_GAP,
  addConnected,
  applyTidy,
  canAddConnected,
  connectedBox,
  parseGap,
  placeStickies,
  splitStickies,
  stickyBoxes,
  tidyBoxes,
  tidyItems,
} = await load("src/whiteboard-study/quick-actions.ts");
const { recordEdit, undoEdit } = await load("src/whiteboard-study/model.ts");

const board = (objects = []) => ({ whiteboard: 1, title: "Quick", objects });
const shape = {
  id: "s1",
  type: "shape",
  shape: "rect",
  box: { x: 100, y: 200, w: 192, h: 96 },
  label: "API",
  color: "accent-2",
};

test("the spec's proposed defaults: 48 between connected items, 100 notes, 16 gaps", () => {
  assert.equal(CONNECTED_GAP, 48);
  assert.equal(CONNECTED_PLACEHOLDER, "Label");
  assert.equal(STICKY_PASTE_LIMIT, 100);
  assert.equal(STICKY_PASTE_GAP, 16);
  assert.equal(TIDY_GAP, 16);
});

test("a connected item keeps the source's size, 48 units away on each side", () => {
  const box = shape.box;
  assert.deepEqual(connectedBox(box, "right"), {
    x: 340,
    y: 200,
    w: 192,
    h: 96,
  });
  assert.deepEqual(connectedBox(box, "left"), {
    x: -140,
    y: 200,
    w: 192,
    h: 96,
  });
  assert.deepEqual(connectedBox(box, "down"), {
    x: 100,
    y: 344,
    w: 192,
    h: 96,
  });
  assert.deepEqual(connectedBox(box, "up"), { x: 100, y: 56, w: 192, h: 96 });
});

test("add connected item adds the same type and a bound connector in one undo step", () => {
  const before = board([shape]);
  const result = addConnected(before, new Set(["s2"]), "s1", "right");
  assert.ok(result);
  assert.equal(result.objectId, "s3", "a retired ID is never reused");
  const added = result.board.objects.find((o) => o.id === result.objectId);
  assert.equal(added.type, "shape");
  assert.equal(added.shape, "rect");
  assert.equal(added.label, "Label");
  assert.equal(added.color, "accent-2");
  const connector = result.board.objects.at(-1);
  assert.equal(connector.id, result.connectorId);
  assert.equal(connector.type, "connector");
  assert.deepEqual(connector.from, { object: "s1", anchor: "right" });
  assert.deepEqual(connector.to, { object: "s3", anchor: "left" });
  assert.deepEqual(
    result.board.objects.map((o) => o.id),
    ["s1", "s3", result.connectorId],
    "the object goes on top, the connector above it",
  );
  const history = recordEdit({ past: [], future: [] }, before);
  const undone = undoEdit(history, result.board);
  assert.deepEqual(undone.board, before, "one undo removes both");
});

test("add connected item starts only from a shape, a sticky or a text", () => {
  assert.equal(canAddConnected(shape), true);
  assert.equal(
    canAddConnected({ id: "n1", type: "sticky", box: shape.box, text: "" }),
    true,
  );
  assert.equal(
    canAddConnected({ id: "f1", type: "frame", box: shape.box, members: [] }),
    false,
  );
  assert.equal(
    addConnected(
      board([{ id: "f1", type: "frame", box: shape.box, members: [] }]),
      new Set(),
      "f1",
      "down",
    ),
    null,
  );
});

test("ten lines make ten notes in five columns", () => {
  const text = Array.from({ length: 10 }, (_, i) => `Note ${i + 1}`).join("\n");
  const split = splitStickies(text);
  assert.equal(split.ok, true);
  assert.equal(split.cells.length, 10);
  assert.equal(split.columns, 5);
  assert.deepEqual(
    split.cells.map((c) => [c.row, c.col]),
    [
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [1, 0],
      [1, 1],
      [1, 2],
      [1, 3],
      [1, 4],
    ],
  );
});

test("a 2x5 tab-separated table makes ten notes in row order with the table's columns", () => {
  const text = "a\tb\tc\td\te\nf\tg\th\ti\tj";
  const split = splitStickies(text);
  assert.equal(split.ok, true);
  assert.equal(split.columns, 5);
  assert.deepEqual(
    split.cells.map((c) => c.text),
    ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"],
  );
  assert.deepEqual(split.cells[5], { text: "f", row: 1, col: 0 });
});

test("101 lines are refused whole with the limit", () => {
  const text = Array.from({ length: 101 }, (_, i) => `n${i}`).join("\n");
  assert.deepEqual(splitStickies(text), {
    ok: false,
    reason: "limit",
    count: 101,
  });
  const hundred = Array.from({ length: 100 }, (_, i) => `n${i}`).join("\n");
  assert.equal(splitStickies(hundred).ok, true);
});

test("empty lines are skipped, and text with only empty lines makes no note", () => {
  const split = splitStickies("one\n\n  \r\ntwo\r\n\nthree\n");
  assert.equal(split.ok, true);
  assert.deepEqual(
    split.cells.map((c) => c.text),
    ["one", "two", "three"],
  );
  assert.deepEqual(splitStickies("\n \n"), { ok: false, reason: "empty" });
});

test("pasted notes sit on a centred grid with 16 between them, top-left on the grid", () => {
  const split = splitStickies("a\nb\nc\nd\ne\nf");
  const boxes = stickyBoxes(split.cells, split.columns, { x: 0, y: 0 });
  // Five columns of 160 with four gaps of 16 = 864 wide; two rows = 336 high. The top-left
  // (-432, -168) rounds to the 16-unit grid: (-432, -160).
  assert.deepEqual(boxes[0], { x: -432, y: -160, w: 160, h: 160 });
  assert.deepEqual(boxes[1], { x: -256, y: -160, w: 160, h: 160 });
  assert.deepEqual(boxes[5], { x: -432, y: 16, w: 160, h: 160 });
  for (const box of boxes) {
    assert.equal(Math.abs(box.x % 16), 0);
    assert.equal(Math.abs(box.y % 16), 0);
  }
});

test("placing pasted notes is one edit at the previewed boxes, in order", () => {
  const split = splitStickies("first\nsecond\nthird");
  const boxes = stickyBoxes(split.cells, split.columns, { x: 400, y: 300 });
  const before = board([shape]);
  const placed = placeStickies(before, new Set(), split.cells, boxes);
  assert.deepEqual(placed.ids, ["n1", "n2", "n3"]);
  const notes = placed.board.objects.filter((o) => o.type === "sticky");
  assert.deepEqual(
    notes.map((n) => n.text),
    ["first", "second", "third"],
  );
  assert.deepEqual(
    notes.map((n) => n.box),
    boxes,
  );
  const undone = undoEdit(
    recordEdit({ past: [], future: [] }, before),
    placed.board,
  );
  assert.deepEqual(undone.board, before, "one undo removes every pasted note");
});

const scattered = board([
  {
    id: "a",
    type: "shape",
    shape: "rect",
    box: { x: 300, y: 40, w: 100, h: 50 },
  },
  {
    id: "b",
    type: "shape",
    shape: "rect",
    box: { x: 0, y: 100, w: 80, h: 60 },
  },
  {
    id: "c",
    type: "shape",
    shape: "rect",
    box: { x: 150, y: 10, w: 120, h: 40 },
  },
  {
    id: "k",
    type: "connector",
    from: { object: "a", anchor: "left" },
    to: { object: "b", anchor: "right" },
  },
]);

test("tidy leaves connectors out and starts at the selection's top-left", () => {
  const items = tidyItems(scattered, ["a", "b", "c", "k"]);
  assert.deepEqual(
    items.map((i) => i.id),
    ["a", "b", "c"],
  );
  const row = tidyBoxes(items, "row", 16);
  assert.deepEqual(row.get("b"), { x: 0, y: 10, w: 80, h: 60 });
  assert.deepEqual(row.get("c"), { x: 96, y: 10, w: 120, h: 40 });
  assert.deepEqual(row.get("a"), { x: 232, y: 10, w: 100, h: 50 });
});

test("tidy column keeps top-to-bottom order and aligns lefts", () => {
  const column = tidyBoxes(tidyItems(scattered, ["a", "b", "c"]), "column", 20);
  assert.deepEqual(column.get("c"), { x: 0, y: 10, w: 120, h: 40 });
  assert.deepEqual(column.get("a"), { x: 0, y: 70, w: 100, h: 50 });
  assert.deepEqual(column.get("b"), { x: 0, y: 140, w: 80, h: 60 });
});

test("tidy grid uses reading order, the widest item per column and the tallest per row", () => {
  const grid = tidyBoxes(tidyItems(scattered, ["a", "b", "c"]), "grid", 16);
  // Two columns (ceil(sqrt(3))): c, a on the first row; b below c.
  assert.deepEqual(grid.get("c"), { x: 0, y: 10, w: 120, h: 40 });
  assert.deepEqual(grid.get("a"), { x: 136, y: 10, w: 100, h: 50 });
  assert.deepEqual(grid.get("b"), { x: 0, y: 76, w: 80, h: 60 });
});

test("applying tidy commits exactly the previewed boxes in one edit", () => {
  const items = tidyItems(scattered, ["a", "b", "c"]);
  const preview = tidyBoxes(items, "grid", 16);
  const next = applyTidy(scattered, items, preview);
  for (const [id, box] of preview)
    assert.deepEqual(next.objects.find((o) => o.id === id).box, box);
  const undone = undoEdit(
    recordEdit({ past: [], future: [] }, scattered),
    next,
  );
  assert.deepEqual(undone.board, scattered);
});

test("a selected frame carries its members; a member is not tidied on its own", () => {
  const framed = board([
    {
      id: "f1",
      type: "frame",
      box: { x: 200, y: 0, w: 300, h: 200 },
      members: ["s1"],
    },
    {
      id: "s1",
      type: "shape",
      shape: "rect",
      box: { x: 220, y: 20, w: 100, h: 50 },
    },
    {
      id: "s2",
      type: "shape",
      shape: "rect",
      box: { x: 0, y: 0, w: 100, h: 50 },
    },
  ]);
  const items = tidyItems(framed, ["f1", "s1", "s2"]);
  assert.deepEqual(
    items.map((i) => i.id),
    ["f1", "s2"],
  );
  const next = applyTidy(framed, items, tidyBoxes(items, "row", 16));
  assert.deepEqual(next.objects.find((o) => o.id === "f1").box, {
    x: 116,
    y: 0,
    w: 300,
    h: 200,
  });
  assert.deepEqual(next.objects.find((o) => o.id === "s1").box, {
    x: 136,
    y: 20,
    w: 100,
    h: 50,
  });
});

test("the gap field takes a number of zero or more, two decimals", () => {
  assert.equal(parseGap("16"), 16);
  assert.equal(parseGap(" 0 "), 0);
  assert.equal(parseGap("12.345"), 12.35);
  assert.equal(parseGap(".5"), 0.5);
  assert.equal(parseGap("-4"), null);
  assert.equal(parseGap(""), null);
  assert.equal(parseGap("ten"), null);
});
