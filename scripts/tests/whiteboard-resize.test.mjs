/**
 * DG-534 acceptance E2: resize geometry (src/spec/whiteboard-geometry.mjs, product call P4). Every
 * one of the 8 handles, with and without aspect lock, with a plain drag and a drag across the
 * opposite edge, on a box straddling the origin, gives an exact box; sizes never fall below 8;
 * edges round to 0.01. Each object type of `wb-small` (plus an image and a layout added in memory)
 * resizes to exactly the handle's box; ink and free connector points scale; a multi-object resize
 * scales every member from the selection bounds; a connector bound to a resized shape keeps its
 * binding and its ends move to the new anchor points. Fix round 1: a flat box (zero width or
 * height) ignores the aspect lock and never yields NaN; a layout resize scales its cells inside
 * the new box and maps each cell's members, and the shrunk board validates.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  loadWhiteboard,
  validateWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import {
  HANDLES,
  MIN_SIZE,
  anchorPoint,
  boundsOf,
  connectorEnds,
  defaultAspectLocked,
  resizeBox,
  scaleObjects,
  unitBounds,
  withPatches,
} from "../../src/spec/whiteboard-geometry.mjs";

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

function fixture() {
  const { board, diagnostics } = loadWhiteboard(small);
  assert.deepEqual(diagnostics, []);
  board.objects.push(
    {
      id: "m-shot",
      type: "image",
      media: "media-1",
      box: { x: -300, y: 500, w: 120, h: 80 },
      alt: "",
    },
    {
      id: "l-grid",
      type: "layout",
      layout: "grid",
      box: { x: -40, y: 600, w: 200, h: 100 },
      cells: [
        { id: "cell-a", box: { x: 0, y: 0, w: 100, h: 100 }, members: ["m-a"] },
        {
          id: "cell-b",
          box: { x: 100, y: 0, w: 100, h: 100 },
          members: ["m-b"],
        },
      ],
      title: "",
    },
    {
      id: "m-a",
      type: "sticky",
      box: { x: -30, y: 610, w: 80, h: 80 },
      text: "",
      color: "note-1",
    },
    {
      id: "m-b",
      type: "sticky",
      box: { x: 70, y: 620, w: 60, h: 40 },
      text: "",
      color: "note-1",
    },
    { id: "g-pair", type: "group", members: ["n2", "t-note"] },
    {
      id: "c-flat",
      type: "connector",
      from: { point: { x: 10, y: 50 } },
      to: { point: { x: 90, y: 50 } },
      label: "",
      color: "ink-1",
      line: "clean",
      pattern: "solid",
      arrow: "end",
    },
  );
  return board;
}
const byId = (board, id) => board.objects.find((o) => o.id === id);
/** The diagnostics of a board as a source value (the normalized `overview: null` dropped). */
const problems = (board) => {
  const { overview, ...value } = board;
  return validateWhiteboard(overview ? board : value).map(
    (d) => `${d.code} ${d.path}`,
  );
};
const HANDLE_AXES = {
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
  nw: [-1, -1],
};
/** Every number in a value, at any depth. */
const numbers = (value) =>
  typeof value === "number"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(numbers)
      : [];

const START = { x: -20, y: -10, w: 40, h: 20 };
const box = (x, y, w, h) => ({ x, y, w, h });
/** A drag of each handle that crosses the opposite edge: 60 across a width of 40, 30 across 20. */
const crossing = (handle) => {
  const h = {
    n: [0, -1],
    ne: [1, -1],
    e: [1, 0],
    se: [1, 1],
    s: [0, 1],
    sw: [-1, 1],
    w: [-1, 0],
    nw: [-1, -1],
  }[handle];
  return { x: -h[0] * 60, y: -h[1] * 30 };
};

const EXPECTED = {
  plain: {
    n: box(-20, -6, 40, 16),
    ne: box(-20, -6, 52, 16),
    e: box(-20, -10, 52, 20),
    se: box(-20, -10, 52, 24),
    s: box(-20, -10, 40, 24),
    sw: box(-8, -10, 28, 24),
    w: box(-8, -10, 28, 20),
    nw: box(-8, -6, 28, 16),
  },
  plainAspect: {
    n: box(-16, -6, 32, 16),
    ne: box(-20, -16, 52, 26),
    e: box(-20, -13, 52, 26),
    se: box(-20, -10, 52, 26),
    s: box(-24, -10, 48, 24),
    sw: box(-8, -10, 28, 14),
    w: box(-8, -7, 28, 14),
    nw: box(-8, -4, 28, 14),
  },
  crossing: {
    n: box(-20, 10, 40, 10),
    ne: box(-40, 10, 20, 10),
    e: box(-40, -10, 20, 20),
    se: box(-40, -20, 20, 10),
    s: box(-20, -20, 40, 10),
    sw: box(20, -20, 20, 10),
    w: box(20, -10, 20, 20),
    nw: box(20, 10, 20, 10),
  },
  crossingAspect: {
    n: box(-10, 10, 20, 10),
    ne: box(-40, 10, 20, 10),
    e: box(-40, -5, 20, 10),
    se: box(-40, -20, 20, 10),
    s: box(-10, -20, 20, 10),
    sw: box(20, -20, 20, 10),
    w: box(20, -5, 20, 10),
    nw: box(20, 10, 20, 10),
  },
};

test("E2: each of the 8 handles, with and without aspect lock, plain and across the opposite edge", () => {
  assert.deepEqual(HANDLES, ["n", "ne", "e", "se", "s", "sw", "w", "nw"]);
  for (const handle of HANDLES) {
    const plain = { x: 12, y: 4 };
    assert.deepEqual(
      resizeBox(START, handle, plain),
      EXPECTED.plain[handle],
      `${handle} plain`,
    );
    assert.deepEqual(
      resizeBox(START, handle, plain, { aspect: true }),
      EXPECTED.plainAspect[handle],
      `${handle} plain, aspect`,
    );
    assert.deepEqual(
      resizeBox(START, handle, crossing(handle)),
      EXPECTED.crossing[handle],
      `${handle} crossing`,
    );
    assert.deepEqual(
      resizeBox(START, handle, crossing(handle), { aspect: true }),
      EXPECTED.crossingAspect[handle],
      `${handle} crossing, aspect`,
    );
  }
  assert.throws(() => resizeBox(START, "middle", { x: 0, y: 0 }), TypeError);
});

test("E2: the fixed edge stays and the handle's own axis alone changes without aspect lock", () => {
  for (const handle of HANDLES) {
    const out = resizeBox(START, handle, { x: 12, y: 4 });
    if (handle.includes("e")) assert.equal(out.x, START.x, handle);
    if (handle.includes("w"))
      assert.equal(out.x + out.w, START.x + START.w, handle);
    if (handle.includes("s")) assert.equal(out.y, START.y, handle);
    if (handle.includes("n"))
      assert.equal(out.y + out.h, START.y + START.h, handle);
    if (handle === "n" || handle === "s") assert.equal(out.w, START.w, handle);
    if (handle === "e" || handle === "w") assert.equal(out.h, START.h, handle);
  }
});

test("E2: aspect lock: the axis whose scale moved further from 1 drives a corner", () => {
  // Width 1.5x against height 1.1x: width drives.
  assert.deepEqual(
    resizeBox(START, "se", { x: 20, y: 2 }, { aspect: true }),
    box(-20, -10, 60, 30),
  );
  // Height 2x against width 1.05x: height drives.
  assert.deepEqual(
    resizeBox(START, "se", { x: 2, y: 20 }, { aspect: true }),
    box(-20, -10, 80, 40),
  );
  // Height 0.2x (0.8 from 1) against width 1.5x (0.5 from 1): height drives, then the minimum
  // size lifts the scale to 0.4 so the height is 8.
  assert.deepEqual(
    resizeBox(START, "se", { x: 20, y: -16 }, { aspect: true }),
    box(-20, -10, 16, 8),
  );
  // Crossing on one axis only: x flips (scale -1.5 drives), y keeps its direction.
  assert.deepEqual(
    resizeBox(START, "ne", { x: -100, y: 0 }, { aspect: true }),
    box(-80, -20, 60, 30),
  );
  // An edge handle scales the other dimension about the fixed edge's midpoint.
  assert.deepEqual(
    resizeBox(START, "e", { x: 40, y: 99 }, { aspect: true }),
    box(-20, -20, 80, 40),
  );
  assert.deepEqual(
    resizeBox(START, "n", { x: 99, y: -10 }, { aspect: true }),
    box(-30, -20, 60, 30),
  );
});

test("E2: width and height never fall below 8, also when the drag ends on the fixed edge", () => {
  assert.equal(MIN_SIZE, 8);
  assert.deepEqual(
    resizeBox(START, "e", { x: -36, y: 0 }),
    box(-20, -10, 8, 20),
  );
  assert.deepEqual(
    resizeBox(START, "e", { x: -40, y: 0 }),
    box(-20, -10, 8, 20),
  );
  assert.deepEqual(
    resizeBox(START, "e", { x: -44, y: 0 }),
    box(-28, -10, 8, 20),
  );
  assert.deepEqual(resizeBox(START, "nw", { x: 40, y: 20 }), box(12, 2, 8, 8));
  assert.deepEqual(
    resizeBox(START, "w", { x: 40, y: 0 }, { aspect: true }),
    box(4, -4, 16, 8),
  );
  assert.deepEqual(
    resizeBox(START, "s", { x: 0, y: -20 }, { aspect: true }),
    box(-8, -10, 16, 8),
  );
  assert.deepEqual(
    resizeBox(START, "e", { x: -36, y: 0 }, { min: 2 }),
    box(-20, -10, 4, 20),
  );
});

test("E2: edges round to 0.01 and the size follows the rounded edges", () => {
  const start = box(0, 0, 30, 30);
  assert.deepEqual(
    resizeBox(start, "e", { x: 10 / 3, y: 0 }),
    box(0, 0, 33.33, 30),
  );
  assert.deepEqual(
    resizeBox(start, "e", { x: 10 / 3, y: 0 }, { aspect: true }),
    box(0, -1.67, 33.33, 33.34),
  );
  assert.deepEqual(
    resizeBox(box(-0.01, 0, 10, 10), "w", { x: 0.004, y: 0 }),
    box(-0.01, 0, 10, 10),
  );
  assert.ok(
    !Object.is(resizeBox(box(-0.003, 0, 10, 10), "e", { x: 0, y: 0 }).x, -0),
  );
});

test("E2: images and placements are aspect-locked by default; nothing else is", () => {
  const board = fixture();
  const locked = board.objects.filter(defaultAspectLocked).map((o) => o.id);
  assert.deepEqual(locked, ["p-schema", "m-shot"]);
  assert.equal(defaultAspectLocked(null), false);
});

test("E2: every boxed object type resizes to exactly the handle's box", () => {
  const board = fixture();
  const boxed = [
    "f-ingest",
    "n1",
    "s-api",
    "t-note",
    "p-schema",
    "m-shot",
    "l-grid",
  ];
  assert.deepEqual(
    [...new Set(boxed.map((id) => byId(board, id).type))],
    ["frame", "sticky", "shape", "text", "placement", "image", "layout"],
  );
  for (const id of boxed)
    for (const handle of HANDLES)
      for (const aspect of [false, true])
        for (const delta of [{ x: 12, y: 4 }, crossing(handle)]) {
          const from = unitBounds(board, id);
          const to = resizeBox(from, handle, delta, { aspect });
          const patches = scaleObjects(board, [id], from, to);
          assert.deepEqual(
            patches.get(id).box,
            to,
            `${id} ${handle} ${aspect}`,
          );
          if (id !== "l-grid")
            assert.deepEqual([...patches], [[id, { box: to }]], id);
        }
  // Pinned numbers for two of them.
  const sApi = unitBounds(board, "s-api");
  assert.deepEqual(
    resizeBox(sApi, "se", { x: 50, y: 30 }),
    box(80, 40, 250, 150),
  );
  const schema = byId(board, "p-schema");
  assert.deepEqual(
    resizeBox(
      schema.box,
      "e",
      { x: 100, y: 0 },
      { aspect: defaultAspectLocked(schema) },
    ),
    box(700, 177.5, 500, 225),
  );
});

test("E2 (fix 2): a layout resize scales its cells inside the new box and maps each cell's members", () => {
  const board = fixture();
  assert.deepEqual(problems(board), []);
  const from = unitBounds(board, "l-grid");
  const to = resizeBox(from, "se", { x: -100, y: -50 });
  assert.deepEqual(to, box(-40, 600, 100, 50));
  const patches = scaleObjects(board, ["l-grid"], from, to);
  assert.deepEqual(
    [...patches],
    [
      [
        "l-grid",
        {
          box: to,
          cells: [
            { id: "cell-a", box: box(0, 0, 50, 50), members: ["m-a"] },
            { id: "cell-b", box: box(50, 0, 50, 50), members: ["m-b"] },
          ],
        },
      ],
      // m-a maps from cell-a (-40, 600, 100, 100) to (-40, 600, 50, 50).
      ["m-a", { box: box(-35, 605, 40, 40) }],
      // m-b maps from cell-b (60, 600, 100, 100) to (10, 600, 50, 50).
      ["m-b", { box: box(15, 610, 30, 20) }],
    ],
  );
  const after = withPatches(board, patches);
  assert.deepEqual(problems(after), [], "the shrunk board validates");
  // The input layout is untouched.
  assert.deepEqual(byId(board, "l-grid").cells[1].box, box(100, 0, 100, 100));
  // A member selected with its layout still maps by its cell.
  assert.deepEqual(
    scaleObjects(board, ["m-a", "l-grid"], from, to).get("m-a"),
    { box: box(-35, 605, 40, 40) },
  );
});

test("E2 (fix 2): every handle, aspect and crossing on a layout leaves a valid board", () => {
  const board = fixture();
  const from = unitBounds(board, "l-grid");
  for (const handle of HANDLES)
    for (const aspect of [false, true])
      for (const delta of [
        { x: 12, y: 4 },
        { x: -150, y: -80 },
        crossing(handle),
        { x: -1000 / 3, y: -170 / 3 },
      ]) {
        const to = resizeBox(from, handle, delta, { aspect });
        const patches = scaleObjects(board, ["l-grid"], from, to);
        const label = `${handle} ${aspect} ${JSON.stringify(delta)}`;
        assert.ok(numbers([...patches]).every(Number.isFinite), label);
        assert.deepEqual(problems(withPatches(board, patches)), [], label);
        for (const cell of patches.get("l-grid").cells) {
          assert.ok(cell.box.x >= 0 && cell.box.y >= 0, label);
          assert.ok(cell.box.x + cell.box.w <= to.w, label);
          assert.ok(cell.box.y + cell.box.h <= to.h, label);
        }
      }
});

test("E2: ink scales `at` and its points from its bounds; its width stays", () => {
  const board = fixture();
  const from = unitBounds(board, "i-mark");
  // A marker of width 2 draws 4 units wide (DG-535).
  assert.deepEqual(from, box(-182, 378, 96, 10.25));
  const to = resizeBox(from, "se", { x: 96, y: 0 });
  assert.deepEqual(to, box(-182, 378, 192, 10.25));
  assert.deepEqual(scaleObjects(board, ["i-mark"], from, to).get("i-mark"), {
    at: { x: -178, y: 380 },
    points: [
      [0, 0, 0.5],
      [81, 6.25, 0.6],
      [184, 4],
    ],
  });
  // Dragging the west handle across the east edge: points keep their order and scale by 1.
  const flipped = resizeBox(from, "w", { x: 192, y: 0 });
  assert.deepEqual(flipped, box(-86, 378, 96, 10.25));
  const patch = scaleObjects(board, ["i-mark"], from, flipped).get("i-mark");
  assert.deepEqual(patch, {
    at: { x: -84, y: 380 },
    points: [
      [0, 0, 0.5],
      [40.5, 6.25, 0.6],
      [92, 4],
    ],
  });
  assert.equal(
    withPatches(board, new Map([["i-mark", patch]])).objects.find(
      (o) => o.id === "i-mark",
    ).width,
    2,
  );
});

test("E2: a free connector end scales; its bound end is never written", () => {
  const board = fixture();
  const from = unitBounds(board, "c-free");
  assert.deepEqual(from, box(1000, 180, 0.5, 280.25));
  const to = resizeBox(from, "se", { x: 10, y: 0 });
  assert.deepEqual(to, box(1000, 180, 10.5, 280.25));
  assert.deepEqual(
    [...scaleObjects(board, ["c-free"], from, to)],
    [["c-free", { to: { point: { x: 1010.5, y: 460.25 } } }]],
  );
  // A flat connector (zero height) is moved, not divided by zero, on its flat axis.
  const flat = unitBounds(board, "c-flat");
  assert.deepEqual(flat, box(10, 50, 80, 0));
  const tall = resizeBox(flat, "s", { x: 0, y: 4 });
  assert.deepEqual(tall, box(10, 50, 80, 8));
  assert.deepEqual(
    scaleObjects(board, ["c-flat"], flat, box(10, 60, 160, 8)).get("c-flat"),
    {
      from: { point: { x: 10, y: 60 } },
      to: { point: { x: 170, y: 60 } },
    },
  );
  // c-calls is bound at both ends: a scale writes nothing for it.
  const calls = unitBounds(board, "c-calls");
  assert.equal(
    scaleObjects(board, ["c-calls"], calls, box(0, 0, 800, 8)).size,
    0,
  );
});

test("E2: a group scales its members from the group bounds; members never fall below 8", () => {
  const board = fixture();
  const from = unitBounds(board, "g-pair");
  assert.deepEqual(from, box(-160, 180, 600, 160));
  const to = resizeBox(from, "se", { x: 600, y: 160 });
  assert.deepEqual(
    [...scaleObjects(board, ["g-pair"], from, to)],
    [
      ["n2", { box: box(-160, 180, 320, 320) }],
      ["t-note", { box: box(320, 260, 720, 120) }],
    ],
  );
  assert.deepEqual(
    [...scaleObjects(board, ["g-pair"], from, box(-160, 180, 60, 16))],
    [
      ["n2", { box: box(-160, 180, 16, 16) }],
      ["t-note", { box: box(-136, 184, 36, 8) }],
    ],
  );
  assert.deepEqual(
    [...scaleObjects(board, ["g-pair"], from, box(-160, 180, 16, 16))],
    [
      ["n2", { box: box(-160, 180, 8, 16) }],
      ["t-note", { box: box(-153.6, 184, 9.6, 8) }],
    ],
  );
});

test("E2: a multi-object resize scales from the selection bounds; bound connectors keep their binding and re-route", () => {
  const board = fixture();
  const ids = ["s-api", "c-calls", "s-db"];
  const from = boundsOf(board, ids);
  assert.deepEqual(from, box(80, 40, 800, 120));
  const to = resizeBox(from, "nw", { x: -80, y: -12 });
  assert.deepEqual(to, box(0, 28, 880, 132));
  const patches = scaleObjects(board, ids, from, to);
  assert.deepEqual(
    [...patches],
    [
      ["s-api", { box: box(0, 28, 220, 132) }],
      ["s-db", { box: box(682, 28, 198, 132) }],
    ],
  );
  const after = withPatches(board, patches);
  const calls = byId(after, "c-calls");
  assert.deepEqual(calls, byId(board, "c-calls"), "the binding is unchanged");
  assert.deepEqual(calls.from, { object: "s-api", anchor: "right" });
  assert.deepEqual(calls.to, { object: "s-db", anchor: "left" });
  const ends = connectorEnds(after, calls);
  assert.deepEqual(ends, {
    from: anchorPoint(byId(after, "s-api").box, "right"),
    to: anchorPoint(byId(after, "s-db").box, "left"),
  });
  assert.deepEqual(ends, { from: { x: 220, y: 94 }, to: { x: 682, y: 94 } });
  // The input board is untouched.
  assert.deepEqual(byId(board, "s-api").box, box(80, 40, 200, 120));
});

test("E2: resizing one shape re-routes the connector bound to it", () => {
  const board = fixture();
  const from = unitBounds(board, "s-api");
  for (const handle of HANDLES) {
    const to = resizeBox(from, handle, crossing(handle));
    const after = withPatches(board, scaleObjects(board, ["s-api"], from, to));
    const calls = byId(after, "c-calls");
    assert.deepEqual(calls.from, { object: "s-api", anchor: "right" }, handle);
    assert.deepEqual(
      connectorEnds(after, "c-calls"),
      {
        from: anchorPoint(to, "right"),
        to: { x: 700, y: 100 },
      },
      handle,
    );
  }
  // se across the origin of its own box: s-api { 80, 40, 200, 120 } dragged by (-300, -200).
  const to = resizeBox(from, "se", { x: -300, y: -200 });
  assert.deepEqual(to, box(-20, -40, 100, 80));
  const after = withPatches(board, scaleObjects(board, ["s-api"], from, to));
  assert.deepEqual(connectorEnds(after, "c-calls").from, { x: 80, y: 0 });
});

test("E2 (fix 1): a flat start box ignores the aspect lock and never yields NaN or Infinity", () => {
  const flat = box(10, 50, 80, 0);
  assert.deepEqual(
    resizeBox(flat, "se", { x: 10, y: 0 }, { aspect: true }),
    box(10, 50, 90, 8),
  );
  // The untouched axis keeps its zero size; nothing is divided by it.
  assert.deepEqual(
    resizeBox(flat, "e", { x: 10, y: 0 }, { aspect: true }),
    box(10, 50, 90, 0),
  );
  assert.deepEqual(
    resizeBox(box(0, 0, 0, 280), "n", { x: 0, y: -20 }, { aspect: true }),
    box(0, -20, 0, 300),
  );
  for (const handle of HANDLES)
    for (const start of [flat, box(0, 0, 0, 280), box(5, 5, 0, 0)]) {
      const locked = resizeBox(
        start,
        handle,
        { x: 30, y: -30 },
        { aspect: true },
      );
      assert.deepEqual(
        locked,
        resizeBox(start, handle, { x: 30, y: -30 }),
        handle,
      );
      assert.ok(numbers(locked).every(Number.isFinite), handle);
    }
  assert.throws(() => resizeBox(flat, "e", { x: NaN, y: 0 }), TypeError);
  assert.throws(
    () => resizeBox(box(0, 0, Infinity, 1), "e", { x: 1, y: 0 }),
    TypeError,
  );
  assert.throws(
    () => resizeBox(flat, "e", { x: 1, y: 0 }, { min: 0 }),
    TypeError,
  );
  assert.throws(
    () => scaleObjects(fixture(), ["n1"], flat, box(0, 0, NaN, 1)),
    TypeError,
  );
});

/** The patches a scale must write, mapped here independently of the module. */
function mappedPatches(board, ids, from, to) {
  const r2 = (v) => {
    const r = Math.round(v * 100) / 100;
    return r === 0 ? 0 : r;
  };
  const sx = from.w === 0 ? 1 : to.w / from.w;
  const sy = from.h === 0 ? 1 : to.h / from.h;
  const mx = (x) => to.x + (x - from.x) * sx;
  const my = (y) => to.y + (y - from.y) * sy;
  const point = (p) => ({ x: r2(mx(p.x)), y: r2(my(p.y)) });
  const out = [];
  const visit = (id) => {
    const o = byId(board, id);
    if (o.type === "group") return o.members.forEach(visit);
    if ("box" in o) {
      const x = r2(mx(o.box.x));
      const y = r2(my(o.box.y));
      out.push([
        id,
        {
          box: {
            x,
            y,
            w: Math.max(8, r2(r2(mx(o.box.x + o.box.w)) - x)),
            h: Math.max(8, r2(r2(my(o.box.y + o.box.h)) - y)),
          },
        },
      ]);
    } else if (o.type === "ink")
      out.push([
        id,
        {
          at: point(o.at),
          points: o.points.map(([x, y, ...rest]) => [
            r2(x * sx),
            r2(y * sy),
            ...rest,
          ]),
        },
      ]);
    else if (o.type === "connector") {
      const patch = {};
      if ("point" in o.from) patch.from = { point: point(o.from.point) };
      if ("point" in o.to) patch.to = { point: point(o.to.point) };
      if (patch.from || patch.to) out.push([id, patch]);
    }
  };
  ids.forEach(visit);
  return out;
}

test("E2 (fix 1): connectors, ink and a group across all 8 handles, aspect on and off, plain and crossing", () => {
  const board = fixture();
  let flatLocked = 0;
  for (const id of ["c-free", "c-flat", "i-mark", "g-pair"]) {
    const from = unitBounds(board, id);
    for (const handle of HANDLES)
      for (const aspect of [false, true]) {
        const [hx, hy] = HANDLE_AXES[handle];
        const deltas = [
          { x: 12, y: 4 },
          // Across the opposite edge, also for a zero width or height.
          { x: -hx * (from.w * 2 + 20), y: -hy * (from.h * 2 + 20) },
        ];
        for (const delta of deltas) {
          const label = `${id} ${handle} aspect ${aspect} ${JSON.stringify(delta)}`;
          const to = resizeBox(from, handle, delta, { aspect });
          assert.ok(numbers(to).every(Number.isFinite), label);
          if (from.w === 0 || from.h === 0) {
            assert.deepEqual(to, resizeBox(from, handle, delta), label);
            if (aspect) flatLocked++;
          }
          const patches = [...scaleObjects(board, [id], from, to)];
          assert.ok(numbers(patches).every(Number.isFinite), label);
          assert.deepEqual(
            patches,
            mappedPatches(board, [id], from, to),
            label,
          );
        }
      }
  }
  assert.equal(
    flatLocked,
    16,
    "c-flat ran with the lock on every handle, both drags",
  );
});
