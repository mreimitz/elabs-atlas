import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import {
  eraseWhiteboardStrokes,
  inkOutline,
  simplifyInkPoints,
} from "../../src/spec/whiteboard-ink.mjs";

const { strokes } = JSON.parse(
  readFileSync(
    new URL("./fixtures/whiteboards/strokes-v1.json", import.meta.url),
    "utf8",
  ),
);

for (const { id, points } of strokes) {
  test(`I2 ${id} simplifies and renders identically after storage`, () => {
    const saved = simplifyInkPoints(points);
    assert.ok(saved.length > 0 && saved.length <= 2000);
    assert.deepEqual(simplifyInkPoints(points), saved);
    assert.deepEqual(saved[0], points[0]);
    assert.deepEqual(saved.at(-1), points.at(-1));
    const path = inkOutline(saved, "pen", 3);
    assert.match(path, /^M.+Z$/);
    assert.equal(inkOutline(JSON.parse(JSON.stringify(saved)), "pen", 3), path);
  });
}

test("an overlong jagged stroke is capped while keeping both endpoints and valid source tuples", () => {
  const raw = Array.from({ length: 4500 }, (_, i) =>
    Object.freeze([
      i * 0.7333,
      (i % 2 ? -16 : 16) + i * 0.0333,
      i % 3 === 0 ? 0.12345 : 0.98765,
    ]),
  );
  const points = simplifyInkPoints(Object.freeze(raw));
  assert.equal(points.length, 2000);
  assert.deepEqual(points[0], [0, 16, 0.12]);
  assert.deepEqual(points.at(-1), [3299.12, 133.82, 0.99]);
  assert.ok(
    points.some(([x]) => x > 2000 && x < 3000),
    "the cap must not throw away the tail",
  );
  assert.deepEqual(
    validateWhiteboard({
      title: "Ink test",
      whiteboard: 1,
      objects: [
        {
          id: "stroke-1",
          type: "ink",
          at: { x: 0, y: 0 },
          points,
          brush: "marker",
          width: 3,
        },
      ],
    }),
    [],
  );
});

test("simplification removes straight oversampling and keeps genuine pressure peaks and absent pressure", () => {
  const flat = Array.from({ length: 500 }, (_, i) => [i / 10, i / 10]);
  assert.deepEqual(simplifyInkPoints(flat), [
    [0, 0],
    [49.9, 49.9],
  ]);
  const withPressure = [
    [0, 0],
    [1, 0, 0],
    [2, 0, 1],
    [3, 0, 0],
    [4, 0],
  ];
  assert.deepEqual(simplifyInkPoints(withPressure), withPressure);
  assert.deepEqual(simplifyInkPoints([[1.234, -2.346, 0.2345]]), [
    [1.23, -2.35, 0.23],
  ]);
  assert.deepEqual(simplifyInkPoints([]), []);
});

test("a dot preserves the reader's brush widths and scales them with pressure", () => {
  const dot = [[0, 0]];
  assert.match(inkOutline(dot, "pen", 2), /^M1 0 A1 1 /);
  assert.match(inkOutline(dot, "marker", 2), /^M2 0 A2 2 /);
  assert.match(inkOutline(dot, "highlighter", 2), /^M4 0 A4 4 /);
  assert.match(inkOutline([[0, 0, 0]], "pen", 4), /^M0\.5 0 A0\.5 0\.5 /);
  assert.equal(inkOutline([], "pen", 2), "");
  assert.equal(
    inkOutline(
      [
        [0, 0],
        [0, 0],
      ],
      "pen",
      2,
    ),
    inkOutline(dot, "pen", 2),
  );
});

test("whole-stroke erasing detects swept crossings and tangency but leaves nearby strokes", () => {
  const visible = {
    id: "visible",
    at: { x: 10, y: -5 },
    points: [
      [-20, 0],
      [20, 0],
    ],
    brush: "pen",
    width: 2,
  };
  const other = { ...visible, id: "other", at: { x: 10, y: 10 } };
  const scene = Object.freeze([Object.freeze(visible), Object.freeze(other)]);
  const before = JSON.stringify(scene);
  assert.deepEqual(
    eraseWhiteboardStrokes(
      scene,
      [
        { x: 5, y: 5 },
        { x: 5, y: -15 },
      ],
      0,
    ),
    ["visible"],
  );
  assert.deepEqual(
    eraseWhiteboardStrokes(
      scene,
      [
        { x: -50, y: -3 },
        { x: 50, y: -3 },
      ],
      1,
    ),
    ["visible"],
  );
  assert.deepEqual(
    eraseWhiteboardStrokes(
      scene,
      [
        { x: -50, y: -2.98 },
        { x: 50, y: -2.98 },
      ],
      1,
    ),
    [],
  );
  assert.deepEqual(
    eraseWhiteboardStrokes(
      scene,
      [
        { x: 5, y: -5 },
        { x: 5, y: 10 },
      ],
      0,
    ),
    ["visible", "other"],
  );
  assert.deepEqual(eraseWhiteboardStrokes(scene, [], 8), []);
  assert.equal(JSON.stringify(scene), before);
});

test("the eraser follows the pressure taper, rounded cap and brush width", () => {
  const taper = {
    id: "taper",
    at: { x: 0, y: 0 },
    points: [
      [0, 0, 0],
      [100, 0, 1],
    ],
    brush: "pen",
    width: 10,
  };
  const marker = {
    id: "dot",
    at: { x: 100, y: 80 },
    points: [[0, 0, 1]],
    brush: "marker",
    width: 2,
  };
  const at = (x, y) => eraseWhiteboardStrokes([taper, marker], [{ x, y }], 0);
  assert.deepEqual(at(2, 3), []);
  assert.deepEqual(at(98, 3), ["taper"]);
  assert.deepEqual(at(104.99, 0), ["taper"]);
  assert.deepEqual(at(105.01, 0), []);
  assert.deepEqual(at(101.99, 80), ["dot"]);
  assert.deepEqual(at(102.01, 80), []);
});

test("older strokes above the new point cap are still renderable and erasable", () => {
  const points = Array.from({ length: 140_000 }, (_, i) => [i % 2, 0]);
  const stroke = { id: "older", at: { x: -26, y: 80 }, points };
  assert.match(inkOutline(points.slice(0, 2001)), /^M.+Z$/);
  assert.deepEqual(eraseWhiteboardStrokes([stroke], [{ x: -26, y: 80 }], 0), [
    "older",
  ]);
});

test("non-finite samples are dropped before simplification and drawing", () => {
  const samples = [
    [Infinity, 0],
    [0, 0],
    [10, NaN],
    [1, 3, -Infinity],
    [20, 1, 0.4],
  ];
  const valid = [
    [0, 0],
    [20, 1, 0.4],
  ];
  assert.deepEqual(simplifyInkPoints(samples), valid);
  assert.equal(inkOutline(samples), inkOutline(valid));
});

test("unknown brush identifiers use the pen width", () => {
  for (const brush of ["unknown", "constructor"])
    assert.equal(inkOutline([[0, 0]], brush), inkOutline([[0, 0]], "pen"));
});

test("simplification keeps a point only when its error exceeds the smoothing tolerance", () => {
  for (const distance of [0.34, 0.36]) {
    const samples = [
      [0, 0],
      [5, distance],
      [10, 0],
    ];
    assert.deepEqual(
      simplifyInkPoints(samples),
      distance < 0.35 ? [samples[0], samples[2]] : samples,
    );
  }
});

test("a corner disc follows the smoothed center while both endpoints stay fixed", () => {
  const outline = inkOutline([
    [0, 0],
    [10, 0],
    [10, 10],
  ]);
  assert.match(outline, /^M1 0 A1 1 /);
  // The center moves by half the radius (0.5) towards the inside of the corner.
  assert.match(outline, /M10\.646 0\.354 A1 1 /);
  assert.match(outline, /M11 10 A1 1 /);
});

test("smoothing rounds close samples fully and never takes a far corner off its stored point", () => {
  // Samples one unit apart: the whole quarter shift applies.
  assert.match(
    inkOutline([
      [0, 0],
      [1, 0],
      [1, 1],
    ]),
    /M1\.875 0\.125 A1 1 /,
  );
  // Corners 60 units apart: an older board keeps the shape it was drawn with.
  const zigzag = [
    [0, 0],
    [60, 40],
    [120, 0],
    [180, 40],
  ];
  for (const [brush, radius] of [
    ["pen", 1.5],
    ["marker", 3],
    ["highlighter", 6],
  ]) {
    const centers = [
      ...inkOutline(zigzag, brush, 3).matchAll(/M(\S+) (\S+) A(\S+) /g),
    ].map(([, right, y, r]) => [Number(right) - Number(r), Number(y)]);
    assert.equal(centers.length, zigzag.length);
    for (const [index, [x, y]] of centers.entries()) {
      const shift = Math.hypot(x - zigzag[index][0], y - zigzag[index][1]);
      assert.ok(shift <= radius / 2 + 0.002, `${brush} ${index}: ${shift}`);
    }
    // The eraser meets the stroke where it is drawn.
    const stroke = {
      id: "z",
      at: { x: 0, y: 0 },
      brush,
      width: 3,
      points: zigzag,
    };
    assert.deepEqual(eraseWhiteboardStrokes([stroke], [{ x: 60, y: 40 }], 0), [
      "z",
    ]);
  }
});

test("rounded stroke coordinates and pressure do not store negative zero", () => {
  assert.deepEqual(simplifyInkPoints([[-0.004, -0.004, -0]]), [[0, 0, 0]]);
});

test("the eraser radius extends the hit on a single dot", () => {
  const dot = { id: "dot", at: { x: 0, y: 0 }, points: [[0, 0]] };
  const cursor = [{ x: 2.5, y: 0 }];
  assert.deepEqual(eraseWhiteboardStrokes([dot], cursor, 1.5), ["dot"]);
  assert.deepEqual(eraseWhiteboardStrokes([dot], cursor, 1.49), []);
});

test("duplicate coordinates keep the largest pressure disc in either order", () => {
  const points = [
    [0, 0, 0],
    [0, 0, 1],
  ];
  const full = inkOutline([[0, 0, 1]], "pen", 4);
  assert.equal(inkOutline(points, "pen", 4), full);
  assert.equal(inkOutline(points.toReversed(), "pen", 4), full);
});

test("pressure discs contained by a larger disc have no external tangent join", () => {
  for (const distance of [1, 1.5]) {
    const outline = inkOutline(
      [
        [0, 0, 0],
        [distance, 0, 1],
      ],
      "pen",
      4,
    );
    assert.equal((outline.match(/M/g) ?? []).length, 2);
    assert.doesNotMatch(outline, /L/);
  }
});

test("a negative eraser radius never erases even at the center of a dot", () => {
  const dot = { id: "dot", at: { x: 0, y: 0 }, points: [[0, 0]] };
  assert.deepEqual(eraseWhiteboardStrokes([dot], [{ x: 0, y: 0 }], -0.25), []);
});

test("very large finite geometry cannot put non-finite numbers in an outline", () => {
  const magnitude = Number.MAX_VALUE;
  const points = [
    [-magnitude, 0],
    [magnitude, 0],
  ];
  assert.deepEqual(simplifyInkPoints(points), points);
  assert.doesNotMatch(inkOutline(points), /NaN|Infinity/);
  assert.doesNotMatch(
    inkOutline([[magnitude, 0]], "highlighter", magnitude),
    /NaN|Infinity/,
  );
});
