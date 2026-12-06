// DG-532 study extras, part 2: three stops inside the Story stage (DG-539 W5 and "Reader and
// Story stage"). The study Story (src/whiteboard-study/walkthrough.ts) read by the shipped Story
// navigator: Next walks every walkthrough step before the next scene and Previous walks them
// back; the footer's position line; a step's camera for each of DG-533's five view kinds; the
// camera's ease.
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
  STUDY_SCENES,
  beatRect,
  cubicBezier,
  padRect,
  positionLine,
  stepRect,
  studyStoryManifest,
} = await load("src/whiteboard-study/walkthrough.ts");
const { createNavigator } = await load("src/story-player/navigation.ts");
const { loadStudyBoard } = await load("src/whiteboard-study/sample-board.ts");

const board = loadStudyBoard();
const where = (s) => `${s.node}:${s.beat}`;

test("the study Story is a card, the board with one beat per step, and a card", () => {
  const manifest = studyStoryManifest(board);
  assert.deepEqual(
    manifest.scenes.map((s) => s.id),
    [STUDY_SCENES.intro, STUDY_SCENES.board, STUDY_SCENES.outro],
  );
  assert.equal(manifest.scenes[1].beats, 3);
  assert.deepEqual(manifest.routes[0].stops, [
    "wb-intro",
    "wb-board",
    "wb-outro",
  ]);
});

test("W5: Next walks steps 1, 2 and 3 before the next scene; Previous walks them back", () => {
  const nav = createNavigator(studyStoryManifest(board));
  let s = nav.start();
  const forward = [where(s)];
  while (nav.successor(s).kind !== "end") {
    s = nav.move(s, "next");
    forward.push(where(s));
  }
  assert.deepEqual(forward, [
    "wb-intro:0",
    "wb-board:0",
    "wb-board:1",
    "wb-board:2",
    "wb-outro:0",
  ]);
  const backward = [];
  for (let i = 0; i < 4; i++) {
    s = nav.move(s, "back");
    backward.push(where(s));
  }
  assert.deepEqual(backward, [
    "wb-board:2",
    "wb-board:1",
    "wb-board:0",
    "wb-intro:0",
  ]);
});

test("the footer's position line names the scene, the board and the step", () => {
  assert.equal(
    positionLine({ scene: 2, scenes: 3, board: { step: 2, steps: 3 } }),
    "Scene 2 of 3 · Whiteboard · Step 2 of 3",
  );
  assert.equal(
    positionLine({ scene: 2, scenes: 3, board: { step: 1, steps: 0 } }),
    "Scene 2 of 3 · Whiteboard",
  );
  assert.equal(positionLine({ scene: 1, scenes: 3 }), "Scene 1 of 3");
});

const viewBoard = {
  whiteboard: 1,
  title: "Views",
  objects: [
    {
      id: "f1",
      type: "frame",
      box: { x: 0, y: 0, w: 400, h: 300 },
      members: [],
    },
    {
      id: "s1",
      type: "shape",
      shape: "rect",
      box: { x: 500, y: 50, w: 100, h: 50 },
    },
    {
      id: "s2",
      type: "shape",
      shape: "rect",
      box: { x: 650, y: 200, w: 100, h: 60 },
    },
  ],
  areas: [{ id: "a1", name: "Area", rect: { x: -100, y: -100, w: 50, h: 40 } }],
};

test("a step's camera for each of DG-533's five view kinds", () => {
  const rect = { x: 10, y: 20, w: 30, h: 40 };
  assert.deepEqual(stepRect(viewBoard, { id: "v", view: { rect } }), rect);
  assert.deepEqual(stepRect(viewBoard, { id: "v", view: { area: "a1" } }), {
    x: -100,
    y: -100,
    w: 50,
    h: 40,
  });
  assert.deepEqual(stepRect(viewBoard, { id: "v", view: { frame: "f1" } }), {
    x: 0,
    y: 0,
    w: 400,
    h: 300,
  });
  assert.deepEqual(
    stepRect(viewBoard, { id: "v", view: { objects: ["s1", "s2"] } }),
    { x: 500, y: 50, w: 250, h: 210 },
  );
  assert.deepEqual(stepRect(viewBoard, { id: "v", view: { layout: "f1" } }), {
    x: 0,
    y: 0,
    w: 400,
    h: 300,
  });
  assert.equal(stepRect(viewBoard, { id: "v", view: { frame: "gone" } }), null);
});

test("a beat without a step area falls back to the overview, then to every object", () => {
  assert.deepEqual(beatRect(viewBoard, 0), { x: 0, y: 0, w: 750, h: 300 });
  const overview = { x: 1, y: 2, w: 3, h: 4 };
  assert.deepEqual(beatRect({ ...viewBoard, overview }, 0), overview);
  assert.deepEqual(padRect({ x: 0, y: 0, w: 10, h: 10 }, 32), {
    x: -32,
    y: -32,
    w: 74,
    h: 74,
  });
});

test("the camera's ease is --ease-standard as a function from 0 to 1", () => {
  const ease = cubicBezier(0.2, 0, 0, 1);
  assert.equal(ease(0), 0);
  assert.equal(ease(1), 1);
  assert.ok(
    ease(0.5) > 0.5,
    "a decelerating curve is past halfway at half time",
  );
  let last = 0;
  for (let t = 0.05; t < 1; t += 0.05) {
    const value = ease(t);
    assert.ok(value >= last, "monotonic");
    last = value;
  }
  const linear = cubicBezier(0.25, 0.25, 0.75, 0.75);
  assert.ok(Math.abs(linear(0.3) - 0.3) < 1e-3);
});
