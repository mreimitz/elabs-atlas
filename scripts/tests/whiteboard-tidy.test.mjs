import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alignWhiteboardBoxes,
  distributeWhiteboardBoxes,
  layoutConnectedItem,
  tidyWhiteboardBoxes,
} from "../../src/spec/whiteboard-arrange.mjs";

const box = (x, y, w, h) => ({ x, y, w, h });
const items = [
  { id: "b", box: box(81, -20, 20, 5) },
  { id: "locked", locked: true, box: box(-500, -500, 250, 100) },
  { id: "c", box: box(20, 40, 10, 10) },
  { id: "a", box: box(-10, 20, 30, 15) },
];
const entries = (result) => Object.fromEntries(result.boxes);

test("P8 tidy places unequal boxes in row, column and grid while reporting locks", () => {
  const before = structuredClone(items);
  for (const [layout, options, expected] of [
    [
      "row",
      { gap: 8 },
      {
        a: box(-10, -20, 30, 15),
        c: box(28, -20, 10, 10),
        b: box(46, -20, 20, 5),
      },
    ],
    [
      "column",
      { gap: 8 },
      {
        b: box(-10, -20, 20, 5),
        a: box(-10, -7, 30, 15),
        c: box(-10, 16, 10, 10),
      },
    ],
    [
      "grid",
      { columns: 2 },
      {
        b: box(-10, -20, 20, 5),
        a: box(26, -20, 30, 15),
        c: box(-10, 11, 10, 10),
      },
    ],
    [
      "grid",
      { columns: 1, gap: 8 },
      {
        b: box(-10, -20, 20, 5),
        a: box(-10, -7, 30, 15),
        c: box(-10, 16, 10, 10),
      },
    ],
  ]) {
    const preview = tidyWhiteboardBoxes(items, layout, options);
    assert.deepEqual(entries(preview), expected);
    assert.deepEqual(preview.lockedIds, ["locked"]);
    assert.deepEqual(
      tidyWhiteboardBoxes([...items].reverse(), layout, options),
      preview,
    );
  }
  assert.deepEqual(items, before);
  assert.deepEqual(tidyWhiteboardBoxes(items.slice(0, 2), "row"), {
    boxes: new Map(),
    lockedIds: ["locked"],
  });
});

test("all six alignments reference movable selection bounds", () => {
  for (const [alignment, id, expected] of [
    ["left", "b", box(-10, -20, 20, 5)],
    ["centre", "b", box(35.5, -20, 20, 5)],
    ["right", "c", box(91, 40, 10, 10)],
    ["top", "a", box(-10, -20, 30, 15)],
    ["middle", "a", box(-10, 7.5, 30, 15)],
    ["bottom", "a", box(-10, 35, 30, 15)],
  ]) {
    const result = alignWhiteboardBoxes(items, alignment);
    assert.deepEqual(result.boxes.get(id), expected);
    assert.deepEqual(result.lockedIds, ["locked"]);
    assert.equal(result.boxes.has("locked"), false);
  }
});

test("distribution uses equal edge gaps, keeps the end objects and preserves the other axis", () => {
  const horizontal = distributeWhiteboardBoxes(items, "horizontal");
  assert.deepEqual(entries(horizontal), {
    a: items[3].box,
    b: items[0].box,
    c: box(45.5, 40, 10, 10),
  });
  const vertical = distributeWhiteboardBoxes(items, "vertical");
  assert.deepEqual(entries(vertical), {
    b: items[0].box,
    c: items[2].box,
    a: box(-10, 5, 30, 15),
  });
  assert.deepEqual(vertical.lockedIds, ["locked"]);
  assert.equal(
    distributeWhiteboardBoxes(items.slice(0, 3), "horizontal").boxes.size,
    0,
  );
});

test("P7 connected geometry places a same-size box 48 units from each side with bound ends", () => {
  const source = Object.freeze({
    id: "source",
    box: Object.freeze(box(-10, 17, 80, 40)),
  });
  for (const [direction, x, y, from, to] of [
    ["left", -138, 17, "left", "right"],
    ["right", 118, 17, "right", "left"],
    ["up", -10, -71, "top", "bottom"],
    ["down", -10, 105, "bottom", "top"],
  ]) {
    assert.deepEqual(layoutConnectedItem(source, "new", direction), {
      box: box(x, y, 80, 40),
      from: { object: "source", anchor: from },
      to: { object: "new", anchor: to },
    });
  }
});

test("grid reads slightly staggered boxes as one visual row and sizes it to its tallest item", () => {
  const input = [
    { id: "right", box: box(80, 0, 20, 20) },
    { id: "left", box: box(0, 1, 25, 30) },
    { id: "next", box: box(20, 41, 14, 5) },
  ];
  assert.deepEqual(
    entries(tidyWhiteboardBoxes(input, "grid", { columns: 2, gap: 8 })),
    {
      left: box(0, 0, 25, 30),
      right: box(33, 0, 20, 20),
      next: box(0, 38, 14, 5),
    },
  );
});

test("grid row membership uses the first box's height and then sorts the row by x, y and ID", () => {
  const input = [
    { id: "first", box: box(80, 0, 20, 10) },
    { id: "tall", box: box(0, 1, 20, 18) },
    { id: "next", box: box(-20, 2, 20, 20) },
  ];
  assert.deepEqual(
    entries(tidyWhiteboardBoxes(input, "grid", { columns: 3, gap: 0 })),
    {
      tall: box(-20, 0, 20, 18),
      first: box(0, 0, 20, 10),
      next: box(20, 0, 20, 20),
    },
  );
});

test("equal positions use ID order instead of input order", () => {
  const input = [
    { id: "z", box: box(0, 0, 10, 20) },
    { id: "a", box: box(0, 0, 30, 20) },
  ];
  assert.deepEqual(entries(tidyWhiteboardBoxes(input, "row", { gap: 0 })), {
    a: box(0, 0, 30, 20),
    z: box(30, 0, 10, 20),
  });
});

test("grid defaults to the rounded-up square root and floors a fractional column count", () => {
  const input = Array.from({ length: 5 }, (_, i) => ({
    id: String(i),
    box: box(0, i * 30, 10, 10),
  }));
  assert.deepEqual(
    [...tidyWhiteboardBoxes(input, "grid").boxes.values()],
    [
      box(0, 0, 10, 10),
      box(26, 0, 10, 10),
      box(52, 0, 10, 10),
      box(0, 26, 10, 10),
      box(26, 26, 10, 10),
    ],
  );
  assert.deepEqual(
    [
      ...tidyWhiteboardBoxes(input, "grid", {
        columns: 2.9,
        gap: 0,
      }).boxes.values(),
    ],
    [
      box(0, 0, 10, 10),
      box(10, 0, 10, 10),
      box(0, 10, 10, 10),
      box(10, 10, 10, 10),
      box(0, 20, 10, 10),
    ],
  );
});

test("negative gaps become zero and nonfinite layout numbers use the defaults", () => {
  const input = [
    { id: "a", box: box(0, 0, 10, 20) },
    { id: "b", box: box(40, 0, 20, 20) },
  ];
  assert.deepEqual(
    tidyWhiteboardBoxes(input, "row", { gap: -5 }).boxes.get("b"),
    box(10, 0, 20, 20),
  );
  for (const invalid of [Infinity, NaN])
    assert.deepEqual(
      entries(
        tidyWhiteboardBoxes(input, "grid", { columns: invalid, gap: invalid }),
      ),
      {
        a: box(0, 0, 10, 20),
        b: box(26, 0, 20, 20),
      },
    );
});

test("unknown alignments and directions are rejected with their actual value", () => {
  assert.throws(() => alignWhiteboardBoxes(items, "diagonal"), {
    name: "TypeError",
    message: /diagonal/,
  });
  assert.throws(() => distributeWhiteboardBoxes(items, "across"), {
    name: "TypeError",
    message: /across/,
  });
  assert.throws(() => layoutConnectedItem(items[0], "new", "north"), {
    name: "TypeError",
    message: /north/,
  });
});

test("grid row cells at equal X sort by Y, then ID at equal Y", () => {
  const input = [
    { id: "z", box: box(20, 1, 10, 12) },
    { id: "a", box: box(20, 1, 11, 12) },
    { id: "begin", box: box(20, 0, 12, 20) },
  ];
  const result = tidyWhiteboardBoxes(input, "grid", { columns: 3, gap: 0 });
  assert.deepEqual(entries(result), {
    begin: box(20, 0, 12, 20),
    a: box(32, 0, 11, 12),
    z: box(43, 0, 10, 12),
  });
});
