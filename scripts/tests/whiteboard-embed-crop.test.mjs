/**
 * DG-540: the part of a board a document's `::whiteboard` figure shows (`src/whiteboard/
 * embed-crop.ts`), the shape of its picture (`picture-aspect.ts`), and the rules of the picker's
 * "Show in document" page (`embed-scope-choices.ts`). The drawn figure and the page are proved in
 * the browser by `whiteboardEmbedWalk`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { readBoardScope } from "../../src/spec/whiteboard-embed-scope.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const { embedCrop } = await load("src/whiteboard/embed-crop.ts");
const aspects = await load("src/whiteboard/picture-aspect.ts");
const choices = await load("src/whiteboard/embed-scope-choices.ts");

const { board } = loadWhiteboard(`whiteboard: 1
title: Work
objects:
  - { id: n1, type: sticky, text: "Cache first", box: { x: 0, y: 0, w: 100, h: 60 } }
  - { id: n2, type: sticky, box: { x: 200, y: 100, w: 100, h: 60 } }
  - { id: f1, type: frame, title: Ingest, box: { x: 500, y: 0, w: 400, h: 300 }, members: [] }
areas:
  - { id: a1, name: Hot path, rect: { x: -100, y: -100, w: 90, h: 90 } }
steps:
  - { id: s1, title: Intake, caption: Where work arrives., view: { frame: f1 } }
  - { id: s2, view: { objects: [n1, n2] } }
  - { id: s3, title: Hot, view: { area: a1 } }
`);
assert.ok(board, "the fixture is a board");

const HOME = { x: -10, y: -10, w: 920, h: 320 };
const scope = (value) => readBoardScope(value);
const crop = (value) => embedCrop(board, HOME, value ? scope(value) : null);

test("the whole board is its overview, with no steps", () => {
  assert.deepEqual(crop(null), { removed: false, box: HOME, steps: [] });
  assert.deepEqual(embedCrop(board, null, null), {
    removed: false,
    box: null,
    steps: [],
  });
});

test("a frame gets a tenth on each side; an area and a rectangle are exact", () => {
  assert.deepEqual(crop("frame:f1"), {
    removed: false,
    box: { x: 460, y: -30, w: 480, h: 360 },
    steps: [],
  });
  assert.deepEqual(crop("area:Hot path"), {
    removed: false,
    box: { x: -100, y: -100, w: 90, h: 90 },
    steps: [],
  });
  assert.deepEqual(crop("rect:1.5,2,30,40"), {
    removed: false,
    box: { x: 1.5, y: 2, w: 30, h: 40 },
    steps: [],
  });
});

test("one step is its camera, with its title and caption", () => {
  assert.deepEqual(crop("steps:s1"), {
    removed: false,
    box: { x: 460, y: -30, w: 480, h: 360 },
    steps: [{ id: "s1", name: "Intake", caption: "Where work arrives." }],
  });
});

test("an excerpt holds all its steps and lists them in the order written", () => {
  const shown = crop("steps:s3,s1");
  assert.equal(shown.removed, false);
  // s3 is the area (exact, -100..-10), s1 the frame with its margin (460..940, -30..330).
  assert.deepEqual(shown.box, { x: -100, y: -100, w: 1040, h: 430 });
  assert.deepEqual(
    shown.steps.map(({ id, name }) => [id, name]),
    [
      ["s3", "Hot"],
      ["s1", "Intake"],
    ],
  );
  // A step without a title is named by what it shows.
  const unnamed = crop("steps:s2").steps[0];
  assert.equal(unnamed.id, "s2");
  assert.ok(unnamed.name.length > 0);
  assert.equal(unnamed.caption, "");
});

test("a scope the board no longer has is removed; an excerpt keeps the steps still there", () => {
  for (const gone of [
    "frame:f9",
    "frame:n1",
    "area:Cold path",
    "steps:s9",
    "steps:s8,s9",
  ])
    assert.deepEqual(crop(gone), { removed: true }, gone);
  assert.deepEqual(
    crop("steps:s9,s1").steps.map(({ id }) => id),
    ["s1"],
  );
});

test("a picture keeps its part's shape between twice as tall and four times as wide", () => {
  const { pictureAspect, EMPTY_ASPECT, MIN_ASPECT, MAX_ASPECT } = aspects;
  assert.equal(pictureAspect(null), EMPTY_ASPECT);
  assert.equal(pictureAspect({ x: 0, y: 0, w: 300, h: 200 }), 1.5);
  assert.equal(pictureAspect({ x: 0, y: 0, w: 10, h: 1000 }), MIN_ASPECT);
  assert.equal(pictureAspect({ x: 0, y: 0, w: 1000, h: 10 }), MAX_ASPECT);
  assert.equal(pictureAspect({ x: 0, y: 0, w: 0, h: 10 }), EMPTY_ASPECT);
});

test("the picker's picture is no wider than lets it fit, whole, in its preview", () => {
  const { pictureFitWidth, LEAST_FIT_WIDTH, EMPTY_ASPECT } = aspects;
  // wb-small's overview is 1360 by 560: in a preview 230 high it may be 558 wide, not the
  // dialog's whole width, where it would stand 400 high and hide the Storage frame's lower part.
  const overview = { x: -200, y: -100, w: 1360, h: 560 };
  assert.equal(pictureFitWidth(overview, 230), 558);
  assert.ok((pictureFitWidth(overview, 230) * 560) / 1360 <= 230);
  assert.equal(pictureFitWidth(null, 180), 320);
  assert.equal(pictureFitWidth(null, 180), Math.floor(180 * EMPTY_ASPECT));
  // A very short preview keeps a picture that can be used, and scrolls.
  assert.equal(pictureFitWidth(overview, 20), LEAST_FIT_WIDTH);
  assert.equal(pictureFitWidth(overview, null), null);
  assert.equal(pictureFitWidth(overview, 0), null);
});

test("the page's choice follows the scope, and each choice starts from a scope", () => {
  const { scopeMode, defaultScope } = choices;
  assert.equal(scopeMode(undefined), "whole");
  assert.equal(scopeMode(scope("steps:s1")), "steps");
  for (const value of ["frame:f1", "area:Hot path", "rect:0,0,1,1"])
    assert.equal(scopeMode(scope(value)), "area", value);
  assert.equal(defaultScope("whole", board, HOME), undefined);
  assert.deepEqual(defaultScope("steps", board, HOME), {
    type: "steps",
    ids: ["s1"],
  });
  // The first frame, before any named area.
  assert.deepEqual(defaultScope("area", board, HOME), {
    type: "frame",
    id: "f1",
  });
  // A board with neither starts from its overview, in whole units.
  const { board: bare } = loadWhiteboard(`whiteboard: 1
title: Bare
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 60 } }
`);
  assert.deepEqual(
    defaultScope("area", bare, { x: 0.4, y: -0.6, w: 99.2, h: 60.2 }),
    { type: "rect", rect: { x: 0, y: -1, w: 100, h: 61 } },
  );
  assert.equal(defaultScope("steps", bare, null), undefined);
});

test("Area lists the frames, then the named areas; any other rectangle is custom", () => {
  const { areaChoices, areaChoiceValue, CUSTOM_AREA } = choices;
  assert.deepEqual(
    areaChoices(board).map(({ value, label }) => [value, label]),
    [
      ["frame:f1", "Ingest"],
      ["area:Hot path", "Hot path"],
    ],
  );
  assert.equal(areaChoiceValue(scope("frame:f1")), "frame:f1");
  assert.equal(areaChoiceValue(scope("area:Hot path")), "area:Hot path");
  assert.equal(areaChoiceValue(scope("rect:1,2,3,4")), CUSTOM_AREA);
});

test("an excerpt's ticks stay in walkthrough order and keep at least one step", () => {
  const { tickStep } = choices;
  assert.deepEqual(tickStep(board, ["s3"], "s1", true), ["s1", "s3"]);
  assert.deepEqual(tickStep(board, ["s1", "s3"], "s2", true), [
    "s1",
    "s2",
    "s3",
  ]);
  assert.deepEqual(tickStep(board, ["s1", "s3"], "s1", false), ["s3"]);
  assert.deepEqual(tickStep(board, ["s3"], "s3", false), ["s3"]);
});

test("the selected area is what the figure will show; an incomplete one is none", () => {
  const { selectionBox, validRect } = choices;
  assert.deepEqual(selectionBox(board, HOME, scope("frame:f1")), {
    x: 460,
    y: -30,
    w: 480,
    h: 360,
  });
  assert.equal(selectionBox(board, HOME, scope("frame:f9")), null);
  assert.equal(selectionBox(board, HOME, scope("steps:s1")), null);
  const typing = { type: "rect", rect: { x: 0, y: 0, w: Number.NaN, h: 4 } };
  assert.equal(selectionBox(board, HOME, typing), null);
  assert.equal(validRect({ x: 0, y: 0, w: 0, h: 4 }), false);
  assert.equal(validRect({ x: 0, y: 0, w: 1, h: 4 }), true);
});

test("dragging draws, moves and resizes in whole units; a handle past the far side turns over", () => {
  const { dragRect } = choices;
  const start = { x: 10, y: 10, w: 100, h: 50 };
  assert.deepEqual(
    dragRect(start, "new", { x: 40.2, y: 30 }, { x: 0.4, y: 90.6 }),
    { x: 0, y: 30, w: 40, h: 61 },
  );
  assert.deepEqual(dragRect(start, "move", { x: 0, y: 0 }, { x: -5, y: 7 }), {
    x: 5,
    y: 17,
    w: 100,
    h: 50,
  });
  assert.deepEqual(dragRect(start, "se", { x: 0, y: 0 }, { x: 20, y: -10 }), {
    x: 10,
    y: 10,
    w: 120,
    h: 40,
  });
  assert.deepEqual(dragRect(start, "w", { x: 0, y: 0 }, { x: 150, y: 0 }), {
    x: 110,
    y: 10,
    w: 50,
    h: 50,
  });
  // A rectangle never shrinks below one unit.
  assert.deepEqual(dragRect(start, "n", { x: 0, y: 0 }, { x: 0, y: 50 }), {
    x: 10,
    y: 60,
    w: 100,
    h: 1,
  });
});

test("the arrow keys move the selected area by 8 units, Shift by 1", () => {
  const { nudgeRect } = choices;
  const rect = { x: 10, y: 10, w: 100, h: 50 };
  assert.deepEqual(nudgeRect(rect, "ArrowRight", false), { ...rect, x: 18 });
  assert.deepEqual(nudgeRect(rect, "ArrowUp", true), { ...rect, y: 9 });
  assert.equal(nudgeRect(rect, "Enter", false), null);
});
