// DG-556: a pointer on the chart becomes a value of the chart, and a drag writes values.
import assert from "node:assert/strict";
import test from "node:test";

import {
  dragPatch,
  markBox,
  markFieldsAt,
  notePlace,
  pixelOfX,
  rangeAt,
  roundToSpan,
  seriesAt,
  valueAtPixel,
  xAtPixel,
} from "../../src/chart/chart-plot-geometry.mjs";

/** Five months over 400 px, 0 to 100 over 200 px: two lines. */
const line = {
  width: 400,
  height: 200,
  lying: false,
  type: "date",
  values: ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"],
  positions: [0, 100, 200, 300, 400],
  band: 0,
  value: {
    low: { value: 0, px: 200 },
    high: { value: 100, px: 0 },
    scale: "linear",
  },
  series: [
    {
      key: "a",
      line: [
        [0, 180],
        [100, 160],
        [200, 140],
        [300, 120],
        [400, 100],
      ],
    },
    { key: "b", line: [[0, 20], [100, 20], null, [300, 40], [400, 60]] },
  ],
};
/** Three names in bands, standing and lying. */
const bars = {
  ...line,
  width: 300,
  type: "text",
  values: ["North", "South", "West"],
  positions: [50, 150, 250],
  band: 80,
  series: [],
};
const lying = {
  ...bars,
  width: 200,
  height: 300,
  lying: true,
  value: {
    low: { value: 0, px: 0 },
    high: { value: 100, px: 200 },
    scale: "linear",
  },
};

test("a reference line is dragged to a value, never to a pixel, and stays in the plot", () => {
  const mark = { kind: "reference-line", id: "l", value: 10 };
  assert.deepEqual(dragPatch(line, mark, "value", { x: 5, y: 50 }), {
    value: 75,
  });
  assert.deepEqual(dragPatch(line, mark, "value", { x: 5, y: -90 }), {
    value: 100,
  });
  assert.deepEqual(dragPatch(lying, mark, "value", { x: 50, y: 5 }), {
    value: 25,
  });
  // A stream has no value axis.
  assert.equal(
    dragPatch({ ...line, value: null }, mark, "value", { x: 5, y: 50 }),
    null,
  );
});

test("values are whole on a wide axis and finer on a narrow one", () => {
  assert.equal(roundToSpan(41.37, 100), 41);
  assert.equal(roundToSpan(41.37, 100, true), 41.4);
  assert.equal(roundToSpan(1.2345, 2), 1.2);
  assert.equal(Object.is(roundToSpan(-0.2, 100), 0), true);
});

test("a logarithmic axis is read as one", () => {
  const log = {
    ...line,
    value: {
      low: { value: 1, px: 200 },
      high: { value: 10000, px: 0 },
      scale: "log",
    },
  };
  assert.equal(valueAtPixel(log, 100), 100);
});

test("the text of a note goes to any date and value; what it points at is a point of the data", () => {
  const note = { kind: "note", id: "n" };
  assert.deepEqual(dragPatch(line, note, "text", { x: 150, y: 50 }), {
    textAt: { x: "2026-02-15", y: 75 },
  });
  // Nearest x value first, then the nearest series there: March has no value of b.
  assert.deepEqual(dragPatch(line, note, "point", { x: 210, y: 10 }), {
    at: { x: "2026-03", series: "a" },
  });
  assert.deepEqual(dragPatch(line, note, "point", { x: 290, y: 10 }), {
    at: { x: "2026-04", series: "b" },
  });
  // On names, the text stands at one of them.
  assert.equal(xAtPixel(bars, 190), "South");
  assert.ok(Math.abs(pixelOfX(line, "2026-02-15") - 150) < 4);
});

test("a range is resized by either edge, its edges never pass each other", () => {
  const range = {
    kind: "range",
    id: "r",
    axis: "x",
    from: "2026-02",
    to: "2026-04",
  };
  assert.deepEqual(dragPatch(line, range, "from", { x: 190, y: 0 }), {
    from: "2026-03",
  });
  assert.equal(dragPatch(line, range, "from", { x: 310, y: 0 }), null);
  assert.deepEqual(dragPatch(line, range, "to", { x: 390, y: 0 }), {
    to: "2026-05",
  });
  const tall = { kind: "range", id: "r", axis: "y", from: 20, to: 40 };
  assert.deepEqual(dragPatch(line, tall, "to", { x: 0, y: 100 }), { to: 50 });
  assert.equal(dragPatch(line, tall, "to", { x: 0, y: 160 }), null);
});

test("the edge of a range over bars is the edge of the bar's band, standing and lying", () => {
  const range = {
    kind: "range",
    id: "r",
    axis: "x",
    from: "North",
    to: "North",
  };
  assert.deepEqual(markBox(bars, range), {
    left: 10,
    right: 90,
    top: 0,
    bottom: 200,
  });
  assert.deepEqual(dragPatch(bars, range, "to", { x: 188, y: 0 }), {
    to: "South",
  });
  assert.deepEqual(markBox(lying, range), {
    left: 0,
    right: 200,
    top: 10,
    bottom: 90,
  });
  assert.deepEqual(dragPatch(lying, range, "to", { x: 0, y: 188 }), {
    to: "South",
  });
});

test("a click finds the line it is on, or the smallest range it is in", () => {
  assert.equal(seriesAt(line, { x: 50, y: 173 }, 8), "a");
  assert.equal(seriesAt(line, { x: 50, y: 100 }, 8), null);
  const ranges = [
    { id: "wide", axis: "x", from: "2026-01", to: "2026-05" },
    { id: "small", axis: "x", from: "2026-02", to: "2026-03" },
  ];
  assert.equal(rangeAt(line, ranges, { x: 150, y: 100 }), "small");
  assert.equal(rangeAt(line, ranges, { x: 350, y: 100 }), "wide");
});

test("a mark is added where the pointer is", () => {
  assert.deepEqual(markFieldsAt(line, "note", { x: 95, y: 30 }), {
    at: { x: "2026-02", series: "b" },
  });
  assert.deepEqual(markFieldsAt(bars, "reference-line", { x: 10, y: 100 }), {
    value: 50,
  });
  assert.deepEqual(markFieldsAt(line, "range", { x: 390, y: 0 }), {
    axis: "x",
    from: "2026-04",
    to: "2026-05",
  });
});

test("a note's text keeps its automatic place until it is moved; a moved one has a line to its point", () => {
  const point = { x: 100, y: 160 };
  const auto = notePlace("Second line opens", point, null, 400, 200);
  assert.equal(auto.connector, null);
  assert.equal(auto.anchor, "start");
  assert.equal(auto.x, 96);
  assert.equal(auto.first, 150);
  const moved = notePlace(
    "Second line opens",
    point,
    { x: 300, y: 40 },
    400,
    200,
  );
  assert.ok(moved.box.left > 200 && moved.box.bottom < 60);
  // The line ends on the ring round the point, 5 px from its middle.
  const { x2, y2 } = moved.connector;
  assert.ok(Math.abs(Math.hypot(x2 - 100, y2 - 160) - 5) < 1e-6);
  // On a narrow drawing the text is still inside the plot.
  const narrow = notePlace(
    "Second line opens",
    { x: 90, y: 90 },
    { x: 200, y: 0 },
    200,
    100,
  );
  assert.ok(narrow.box.right <= 200 && narrow.box.top >= 0);
});
