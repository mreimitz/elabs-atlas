/**
 * DG-535: the ink commands the editor and MCP share (src/spec/whiteboard-ink-edit.mjs): adding a
 * stroke, Smart assist, erasing whole strokes, and the limits for new ink (the unit half of I11).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { insertObjects } from "../../src/spec/whiteboard-edit.mjs";
import { unitBounds } from "../../src/spec/whiteboard-geometry.mjs";
import {
  WHITEBOARD_STROKE_LIMIT,
  addStroke,
  convertStrokes,
  erasableStrokes,
  eraseStrokes,
  strokesInRect,
  tooManyInkPoints,
} from "../../src/spec/whiteboard-ink-edit.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const { strokes } = JSON.parse(
  readFileSync(
    new URL("./fixtures/whiteboards/strokes-v1.json", import.meta.url),
    "utf8",
  ),
);
const drawn = (id) => strokes.find((stroke) => stroke.id === id).points;

function boardOf(text) {
  const { board, diagnostics } = loadWhiteboard(text);
  assert.deepEqual(diagnostics, [], "the result is a valid board");
  return board;
}
const objectOf = (text, id) => boardOf(text).objects.find((o) => o.id === id);
const idsOf = (text) => boardOf(text).objects.map(({ id }) => id);
const board = (objects, rest = "") =>
  `# kept comment\nwhiteboard: 1\ntitle: Ink\nobjects:${objects ? `\n${objects}` : " []\n"}${rest}`;

/** A closed outline through `corners`, sampled every few units as a hand would leave it. */
const outline = (...corners) =>
  [...corners, corners[0]].flatMap(([x, y], i, all) => {
    const next = all[i + 1];
    if (!next) return [[x, y]];
    return Array.from({ length: 20 }, (_, k) => [
      x + ((next[0] - x) * k) / 20,
      y + ((next[1] - y) * k) / 20,
    ]);
  });
/** The fixture has no triangle and no diamond. */
const OUTLINES = {
  triangle: outline([100, 0], [200, 160], [0, 160]),
  diamond: outline([100, 0], [200, 80], [100, 160], [0, 80]),
};

const PEN = { brush: "pen", width: 3, color: "ink-1" };
const ok = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
};

test("a stroke is stored from its first point, with its brush, width, colour and pressure", () => {
  const text = board("");
  const result = ok(
    addStroke(
      text,
      [
        [10.123, 20.456, 0.25],
        [40, 20, 0.5],
        [60, 70, 0.987],
      ],
      { brush: "marker", width: 6, color: "accent-2" },
    ),
  );
  assert.ok(result.text.startsWith("# kept comment\n"));
  assert.equal(result.fitted, false);
  const ink = objectOf(result.text, result.ids[0]);
  assert.deepEqual(
    { at: ink.at, points: ink.points, brush: ink.brush, width: ink.width },
    {
      at: { x: 10.12, y: 20.46 },
      points: [
        [0, 0, 0.25],
        [29.88, -0.46, 0.5],
        [49.88, 49.54, 0.99],
      ],
      brush: "marker",
      width: 6,
    },
  );
  assert.equal(ink.color, "accent-2");
  // A tap is a dot.
  const dot = ok(addStroke(text, [[5, 5]], PEN));
  assert.deepEqual(objectOf(dot.text, dot.ids[0]).points, [[0, 0]]);
  // Nothing usable is refused, never stored.
  assert.equal(addStroke(text, [[NaN, 1]], PEN).reason, "bad-argument");
});

test("a stroke joins the unlocked frame that holds all of it, its drawn width included", () => {
  const text = board(
    "  - { id: f1, type: frame, box: { x: 0, y: 0, w: 100, h: 100 }, members: [] }\n",
  );
  const inside = ok(
    addStroke(
      text,
      [
        [10, 10],
        [50, 50],
      ],
      PEN,
    ),
  );
  assert.deepEqual(objectOf(inside.text, "f1").members, inside.ids);
  // The centre line is inside; a highlighter's width (12 × 4) reaches over the edge.
  const wide = ok(
    addStroke(
      text,
      [
        [10, 10],
        [50, 50],
      ],
      { ...PEN, brush: "highlighter", width: 12 },
    ),
  );
  assert.deepEqual(objectOf(wide.text, "f1").members, []);
});

test("a highlighter goes under the text it covers and above everything else", () => {
  const box = "box: { x: 0, y: 0, w: 100, h: 40 }";
  const text = board(
    `  - { id: n1, type: sticky, ${box} }\n  - { id: t1, type: text, ${box}, text: A }\n  - { id: t2, type: text, ${box}, text: B }\n`,
  );
  const line = [
    [10, 20],
    [90, 20],
  ];
  const style = { ...PEN, brush: "highlighter" };
  const under = ok(addStroke(text, line, style));
  assert.deepEqual(idsOf(under.text), ["n1", under.ids[0], "t1", "t2"]);
  const top = ok(addStroke(text, line, PEN));
  assert.deepEqual(idsOf(top.text), ["n1", "t1", "t2", top.ids[0]]);
  // A note over the text: below the note the mark would be hidden, so it goes on top.
  const covered = board(
    `  - { id: t1, type: text, ${box}, text: A }\n  - { id: n1, type: sticky, ${box} }\n`,
  );
  const above = ok(addStroke(covered, line, style));
  assert.deepEqual(idsOf(above.text), ["t1", "n1", above.ids[0]]);
  const only = board(`  - { id: t1, type: text, ${box}, text: A }\n`);
  const bottom = ok(addStroke(only, line, style));
  assert.deepEqual(idsOf(bottom.text), [bottom.ids[0], "t1"]);
});

test("Smart assist stores the fitted shape and hands back the raw stroke's text", () => {
  const text = board("");
  const expected = {
    line: ["connector", "none"],
    arrow: ["connector", "end"],
    rectangle: ["shape", "rect"],
    ellipse: ["shape", "ellipse"],
    triangle: ["shape", "triangle"],
    diamond: ["shape", "diamond"],
  };
  for (const [kind, [type, detail]] of Object.entries(expected)) {
    const points =
      OUTLINES[kind] ?? strokes.find((s) => s.expected?.type === kind).points;
    const options = { assist: true };
    const result = ok(
      addStroke(text, points, { ...PEN, color: "accent-3" }, options),
    );
    assert.equal(result.fitted, true, kind);
    const made = objectOf(result.text, result.ids[0]);
    assert.equal(made.type, type);
    assert.equal(type === "shape" ? made.shape : made.arrow, detail);
    assert.equal(made.color, "accent-3");
    assert.equal(objectOf(result.raw.text, result.raw.ids[0]).type, "ink");
    assert.equal(
      result.raw.text,
      ok(addStroke(text, points, { ...PEN, color: "accent-3" })).text,
      "the raw text is the stroke as it is stored without Smart assist",
    );
    assert.deepEqual(idsOf(result.text), result.ids);
  }
  const marked = ok(
    addStroke(
      text,
      drawn("line-1"),
      { ...PEN, brush: "highlighter" },
      { assist: true },
    ),
  );
  assert.equal(marked.fitted, false, "a highlighter is never fitted");
});

test("a converted stroke keeps its layer, group, frame, step and bound connector", () => {
  const points = JSON.stringify(drawn("rectangle-1"));
  const text = board(
    [
      "  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 40, h: 40 } }",
      `  - { id: i1, type: ink, at: { x: 0, y: 0 }, points: ${points} }`,
      "  - { id: n2, type: sticky, box: { x: 0, y: 0, w: 40, h: 40 } }",
      "  - { id: g1, type: group, members: [n1, i1] }",
      "  - { id: c1, type: connector, from: { object: i1, anchor: right }, to: { object: n2, anchor: left } }",
      "",
    ].join("\n"),
    "steps:\n  - { id: st1, view: { objects: [i1, n2] } }\n",
  );
  const result = ok(convertStrokes(text, ["n2", "i1"]));
  const [kept, made] = result.ids;
  assert.equal(kept, "n2");
  assert.notEqual(made, "i1");
  const after = boardOf(result.text);
  assert.deepEqual(
    after.objects.map(({ id }) => id),
    ["n1", made, "n2", "g1", "c1"],
  );
  assert.deepEqual(objectOf(result.text, "g1").members, ["n1", made]);
  assert.equal(objectOf(result.text, "c1").from.object, made);
  assert.deepEqual(after.steps[0].view.objects, [made, "n2"]);
  // A line takes no connector: the bound end stays where it was drawn.
  const line = text.replace(points, JSON.stringify(drawn("line-1")));
  const asLine = ok(convertStrokes(line, ["i1"]));
  const before = unitBounds(boardOf(line), "i1");
  const { point } = objectOf(asLine.text, "c1").from;
  assert.ok(Math.abs(point.x - (before.x + before.w)) < 0.011);
  assert.ok(Math.abs(point.y - (before.y + before.h / 2)) < 0.011);
  // Nothing to fit changes nothing.
  const dot = board(
    "  - { id: i1, type: ink, at: { x: 0, y: 0 }, points: [[0, 0]] }\n",
  );
  assert.deepEqual(convertStrokes(dot, ["i1"]), {
    ok: true,
    text: dot,
    changed: false,
    ids: ["i1"],
  });
  const locked = line.replace("{ id: i1,", "{ id: i1, locked: true,");
  assert.equal(convertStrokes(locked, ["i1"]).reason, "locked");
});

test("erase takes whole strokes only, never a locked one or one in a locked group", () => {
  const ink = (id, x, more = "") =>
    `  - { id: ${id}, type: ink, at: { x: ${x}, y: 0 }, points: [[0, 0], [10, 0]], width: 4${more} }`;
  const text = board(
    [
      ink("i1", 0),
      ink("i2", 100),
      ink("i3", 200, ", locked: true"),
      ink("i4", 300),
      "  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 40, h: 40 } }",
      "  - { id: g1, type: group, locked: true, members: [i4, n1] }",
      "",
    ].join("\n"),
  );
  const read = boardOf(text);
  assert.deepEqual(
    erasableStrokes(read).map(({ id }) => id),
    ["i1", "i2"],
  );
  const rect = { x: 5, y: -10, w: 400, h: 20 };
  assert.deepEqual(strokesInRect(read, rect), ["i1", "i2"]);
  assert.deepEqual(strokesInRect(read, rect, "enclosing"), ["i2"]);
  const erased = ok(eraseStrokes(text, ["i1", "i2"]));
  assert.deepEqual(idsOf(erased.text), ["i3", "i4", "n1", "g1"]);
  assert.equal(eraseStrokes(text, ["i1", "n1"]).reason, "wrong-type");
  assert.equal(eraseStrokes(text, ["i3"]).reason, "locked");
});

test("a rectangle passes over a stroke with a locked connector and takes the rest", () => {
  const text = board(
    [
      "  - { id: i1, type: ink, at: { x: 0, y: 0 }, points: [[0, 0], [10, 0]] }",
      "  - { id: i2, type: ink, at: { x: 100, y: 0 }, points: [[0, 0], [10, 0]] }",
      "  - { id: i3, type: ink, at: { x: 200, y: 0 }, points: [[0, 0], [10, 0]] }",
      "  - { id: c1, type: connector, locked: true, from: { object: i1, anchor: bottom }, to: { point: { x: 0, y: 90 } } }",
      "  - { id: c2, type: connector, from: { object: i3, anchor: bottom }, to: { point: { x: 200, y: 90 } } }",
      "",
    ].join("\n"),
  );
  const found = strokesInRect(boardOf(text), { x: -5, y: -5, w: 400, h: 20 });
  assert.deepEqual(found, ["i2", "i3"]);
  assert.deepEqual(idsOf(ok(eraseStrokes(text, found)).text), ["i1", "c1"]);
  assert.equal(eraseStrokes(text, ["i1"]).reason, "locked");
});

test("a board over the byte limit refuses a stroke and says the board is too large", () => {
  const text = `${board("")}# ${"x".repeat(3_000_000)}\n`;
  const refused = addStroke(text, drawn("line-1"), PEN);
  assert.equal(refused.ok, false);
  assert.match(refused.detail, /^The board is too large\. /);
});

test("I11: the 301st stroke is refused; a board already over the limit still edits", () => {
  const lines = (count) =>
    Array.from(
      { length: count },
      (_, i) =>
        `  - { id: i${i + 1}, type: ink, at: { x: ${i}, y: 0 }, points: [[0, 0]] }\n`,
    ).join("");
  const last = ok(
    addStroke(board(lines(WHITEBOARD_STROKE_LIMIT - 1)), [[1, 1]], PEN),
  );
  const refused = addStroke(last.text, [[1, 1]], PEN);
  assert.equal(refused.ok, false);
  assert.deepEqual(
    refused.diagnostics.map(({ code, limit }) => ({ code, limit })),
    [{ code: "capacity-exceeded", limit: "strokes" }],
  );
  const over = board(lines(WHITEBOARD_STROKE_LIMIT + 5));
  assert.equal(boardOf(over).objects.length, WHITEBOARD_STROKE_LIMIT + 5);
  const note = { type: "sticky", box: { x: 0, y: 0, w: 40, h: 40 } };
  ok(insertObjects(over, [note]));
  ok(eraseStrokes(over, ["i1"]));
  assert.equal(tooManyInkPoints(2000), null);
  assert.deepEqual(
    tooManyInkPoints(2001).diagnostics.map(({ code, limit }) => [code, limit]),
    [["capacity-exceeded", "inkPoints"]],
  );
});
