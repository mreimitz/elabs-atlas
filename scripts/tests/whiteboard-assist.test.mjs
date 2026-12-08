import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fitWhiteboardStroke } from "../../src/spec/whiteboard-assist.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL("./fixtures/whiteboards/strokes-v1.json", import.meta.url),
    "utf8",
  ),
);

test("I1 fixture includes the full twenty-stroke acceptance mix", () => {
  assert.match(fixture.provenance, /^Generated /);
  const counts = {};
  for (const { expected } of fixture.strokes) {
    const type = expected?.type ?? "scribble";
    counts[type] = (counts[type] ?? 0) + 1;
  }
  assert.deepEqual(counts, {
    line: 5,
    arrow: 3,
    rectangle: 4,
    ellipse: 3,
    scribble: 5,
  });
});

for (const { id, points, expected } of fixture.strokes) {
  test(`I1 ${id} has the expected fit and leaves its raw stroke intact`, () => {
    const before = JSON.stringify(points);
    const frozen = Object.freeze(points.map(Object.freeze));
    const result = fitWhiteboardStroke(frozen);
    if (expected) {
      assert.equal(result?.type, expected.type);
      for (const key of ["x", "y", "w", "h"])
        assert.ok(
          Math.abs(result.box[key] - expected.box[key]) <= 1,
          `${key} expected ${expected.box[key]}, got ${result.box[key]}`,
        );
    } else {
      assert.equal(result, null);
    }
    assert.deepEqual(fitWhiteboardStroke(frozen), result);
    assert.equal(JSON.stringify(frozen), before);
  });
}

test("closed upright triangles and diamonds fit their intended geometry", () => {
  assert.deepEqual(
    fitWhiteboardStroke([
      [0, -10],
      [60, 55],
      [-60, 55],
      [0, -10],
    ]),
    {
      type: "triangle",
      box: { x: -60, y: -10, w: 120, h: 65 },
    },
  );
  assert.deepEqual(
    fitWhiteboardStroke([
      [0, -40],
      [60, 0],
      [0, 40],
      [-60, 0],
      [0, -40],
    ]),
    {
      type: "diamond",
      box: { x: -60, y: -40, w: 120, h: 80 },
    },
  );
});

test("a line is accepted only below the six-percent error limit", () => {
  for (const span of [100, 1000]) {
    assert.equal(
      fitWhiteboardStroke([
        [0, 0],
        [span / 2, span * 0.059],
        [span, 0],
      ])?.type,
      "line",
    );
    assert.equal(
      fitWhiteboardStroke([
        [0, 0],
        [span / 2, span * 0.061],
        [span, 0],
      ]),
      null,
    );
  }
});

test("arrow fitting returns the shaft endpoints and requires a two-sided head", () => {
  const from = [0, 0];
  const tip = [120, 0];
  const left = [100, -12];
  const right = [100, 12];
  const arrow = fitWhiteboardStroke([from, [40, 1], tip, left, tip, right]);
  assert.equal(arrow?.type, "arrow");
  assert.deepEqual(arrow.from, { x: 0, y: 0 });
  assert.deepEqual(arrow.to, { x: 120, y: 0 });
  assert.deepEqual(arrow.head, [
    { x: 100, y: -12 },
    { x: 100, y: 12 },
  ]);
  assert.equal(fitWhiteboardStroke([from, tip, left]), null);
});

test("empty points and stationary dots have no assist fit", () => {
  assert.equal(fitWhiteboardStroke([]), null);
  assert.equal(
    fitWhiteboardStroke([
      [1, 2, 0.1],
      [1, 2, 0.8],
    ]),
    null,
  );
});

test("a mark under eight units stays a dot or a tick", () => {
  const tick = (length) =>
    fitWhiteboardStroke([
      [5, 5],
      [5 + length / 2, 5],
      [5 + length, 5],
    ]);
  for (const length of [0.3, 2, 7.9]) assert.equal(tick(length), null);
  assert.equal(tick(8).type, "line");
});

test("the first shaft tip wins when the second pass overshoots it", () => {
  const trace = [
    [0, 0],
    [30, 0],
    [60, 0],
    [90, 0],
    [120, 0],
    [150, 0],
    [141, -4.5],
    [132, -9],
    [141, -4.5],
    [150.3, 0.2],
    [141, 4.5],
    [132, 9],
  ];
  const fit = fitWhiteboardStroke(trace);
  assert.equal(fit?.type, "arrow");
  assert.deepEqual(fit.to, { x: 150, y: 0 });
});

test("rotated arrows keep the shaft tip under seeded pen jitter", () => {
  const head = 18 / Math.sqrt(2);
  const trace = [
    [0, 0],
    [30, 0],
    [60, 0],
    [90, 0],
    [120, 0],
    [150, 0],
    [150 - head / 2, -head / 2],
    [150 - head, -head],
    [150 - head / 2, -head / 2],
    [150, 0],
    [150 - head / 2, head / 2],
    [150 - head, head],
  ];
  let state = 535;
  const noise = (amplitude) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return ((state / 2 ** 32) * 2 - 1) * amplitude;
  };
  for (const amplitude of [0.25, 0.75]) {
    for (let i = 0; i < 40; i++) {
      const angle = (i * 2 * Math.PI) / 40;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const samples = trace.map(([x, y]) => [
        x * c - y * s + noise(amplitude),
        x * s + y * c + noise(amplitude),
      ]);
      const fit = fitWhiteboardStroke(samples);
      assert.equal(fit?.type, "arrow", `rotation ${i}, jitter ${amplitude}`);
      assert.ok(
        Math.hypot(fit.to.x - samples[5][0], fit.to.y - samples[5][1]) < 0.01,
      );
    }
  }
});

const nearMisses = {
  "open C": [
    [0, 41],
    [0, 80],
    [100, 80],
    [100, 0],
    [0, 0],
    [0, 25],
  ],
  "open U": [
    [0, 0],
    [0, 85],
    [70, 85],
    [70, 0],
  ],
  Z: [
    [0, 0],
    [90, 0],
    [0, 65],
    [90, 65],
  ],
  N: [
    [0, 80],
    [0, 0],
    [60, 80],
    [60, 0],
  ],
  L: [
    [0, 0],
    [0, 80],
    [60, 80],
  ],
  V: [
    [0, 0],
    [30, 70],
    [60, 0],
  ],
  "check mark": [
    [0, 40],
    [20, 65],
    [72, 0],
  ],
  "one wing": [
    [0, 0],
    [150, 0],
    [132, -12],
  ],
  "thin closed box": [
    [0, 0],
    [100, 0],
    [100, 9],
    [0, 9],
    [0, 0],
  ],
  "arc with 15% sag": [
    [0, 0],
    [25, 11],
    [50, 15],
    [75, 11],
    [100, 0],
  ],
  "incomplete coverage": [
    [0, 0],
    [100, 0],
    [0, 100],
    [100, 100],
    [0, 0],
  ],
  "short fragment near a rectangle boundary": [
    [25.75, 2.25],
    [50, 0],
    [95.75, 4.25],
    [100, 7],
    [95.75, 9.75],
    [50, 14],
    [4.25, 9.75],
    [0, 7],
    [4.25, 4.25],
    [13.75, 3.37],
  ],
  "overtraced rectangle": [
    [0, 0],
    [100, 0],
    [100, 80],
    [0, 80],
    [0, 0],
    [100, 0],
    [100, 80],
    [0, 80],
    [0, 0],
  ],
  "long straight-band zigzag": [
    [0, 0],
    ...Array.from({ length: 9 }, (_, i) => [(i + 1) * 10, i % 2 ? -5 : 5]),
    [100, 0],
  ],
  "wing too close to the shaft": [
    [0, 0],
    [150, 0],
    [132, -5],
    [150, 0],
    [132, 5],
  ],
  "wing too far to the side": [
    [0, 0],
    [150, 0],
    [135, -55],
    [150, 0],
    [135, 55],
  ],
  "wing too close to the tip": [
    [0, 0],
    [150, 0],
    [132, -9],
    [150, 0],
    [145, 12],
  ],
  "wing too far behind the tip": [
    [0, 0],
    [150, 0],
    [90, -12],
    [150, 0],
    [132, 12],
  ],
  "head traced repeatedly": [
    [0, 0],
    [150, 0],
    [132, -9],
    [150, 0],
    [132, -9],
    [150, 0],
    [132, 9],
  ],
};

for (const [name, trace] of Object.entries(nearMisses)) {
  test(`Smart assist leaves ${name} unconverted`, () => {
    assert.equal(fitWhiteboardStroke(trace), null);
  });
}

function ellipseTrace(rx, ry, distortion = () => 0) {
  return Array.from({ length: 73 }, (_, i) => {
    const angle = (i * Math.PI) / 36;
    const grow = distortion(i);
    return [(rx + grow) * Math.cos(angle), (ry + grow) * Math.sin(angle)];
  });
}

test("a shallow ellipse chooses the closest template even when a rectangle fits", () => {
  assert.equal(fitWhiteboardStroke(ellipseTrace(50, 5.5))?.type, "ellipse");
});

test("a slight off-axis bump remains within the smooth ellipse tolerance", () => {
  assert.equal(
    fitWhiteboardStroke(ellipseTrace(50, 50, (i) => (i === 5 ? 5 : 0)))?.type,
    "ellipse",
  );
});

test("a fitted width is the difference between the rounded edges", () => {
  assert.deepEqual(
    fitWhiteboardStroke([
      [0.0049, 0],
      [10.0051, 0],
    ])?.box,
    { x: 0, y: 0, w: 10.01, h: 0 },
  );
});
