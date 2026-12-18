/**
 * DG-539: authoring a walkthrough, through the controller the canvas and the Walkthrough tab call:
 * adding a step on the selection, the words typed into one, the order, removing, and the canvas
 * picking what a step shows. Every change is one undo step, and typed words are never lost.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/whiteboard/editor/${file}.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { EditorStore } = await load("editor-store");
const { EditorController } = await load("editor-controller");

const BOARD = `title: Walk
whiteboard: 1
objects:
  - { id: s1, type: sticky, text: One, box: { x: 0, y: 0, w: 160, h: 160 } }
  - { id: s2, type: sticky, text: Two, box: { x: 400, y: 0, w: 160, h: 160 } }
`;
const STEPS = `${BOARD}steps:
  - { id: st-1, title: First, view: { objects: [s1] } }
  - { id: st-2, title: Second, view: { objects: [s2] } }
  - { id: st-3, title: Third, view: { rect: { x: 0, y: 0, w: 800, h: 400 } } }
`;

function editor(text = STEPS, host = {}) {
  const store = new EditorStore();
  const controller = new EditorController(store, {
    onChange() {},
    later() {},
    viewport: () => ({ width: 1000, height: 600 }),
    ...host,
  });
  controller.load(text);
  assert.deepEqual(store.problems, []);
  return { store, controller, walk: controller.walk };
}
const at = (x, y) => ({
  point: { x, y },
  screen: { x, y },
  button: 0,
  shift: false,
  mod: false,
  alt: false,
});
const click = (controller, x, y) => {
  controller.pointerDown(at(x, y));
  controller.pointerUp();
};
const drag = (controller, from, to) => {
  controller.pointerDown(at(...from));
  controller.pointerMove(at(...to));
  controller.pointerUp();
};
const key = (controller, name) =>
  controller.onKey({ key: name, shift: false, mod: false, alt: false });
const ids = (store) => store.board.steps.map(({ id }) => id);
const step = (store, id) => store.board.steps.find((s) => s.id === id);
function oneStep(store, controller, before) {
  const after = store.text;
  assert.notEqual(after, before);
  controller.undo();
  assert.equal(store.text, before, "one step back gives the text back");
  controller.redo();
  assert.equal(store.text, after);
}

test("a step is added on the selection, after the chosen step", () => {
  const { store, controller, walk } = editor();
  assert.equal(walk.canAdd, false);
  assert.equal(walk.add(), false, "nothing selected: nothing is added");
  walk.select("st-1");
  click(controller, 480, 80);
  assert.deepEqual(store.getSelection(), ["s2"]);
  assert.equal(walk.canAdd, true);
  const before = store.text;
  assert.equal(walk.add(), true);
  const { selected } = walk.state.get();
  assert.deepEqual(ids(store), ["st-1", selected, "st-2", "st-3"]);
  assert.deepEqual(step(store, selected).view, { objects: ["s2"] });
  oneStep(store, controller, before);
});

test("typed words are one history step, and choosing another step or closing the tab keeps them", () => {
  const { store, controller, walk } = editor();
  walk.setOpen(true);
  walk.select("st-1");
  const before = store.text;
  walk.type({ title: "Where it starts" });
  walk.type({ caption: "All writes arrive here." });
  assert.equal(store.text, before, "nothing is written while typing");
  walk.select("st-2");
  assert.equal(step(store, "st-1").title, "Where it starts");
  assert.equal(step(store, "st-1").caption, "All writes arrive here.");
  oneStep(store, controller, before);
  walk.type({ title: "Then here" });
  walk.setOpen(false);
  assert.equal(step(store, "st-2").title, "Then here");
});

test("words typed and then a command on the steps: both are kept", () => {
  const { store, walk } = editor();
  walk.select("st-1");
  walk.type({ title: "Kept" });
  assert.equal(walk.moveBy("st-1", 1), true);
  assert.deepEqual(ids(store), ["st-2", "st-1", "st-3"]);
  assert.equal(step(store, "st-1").title, "Kept");
});

test("the order changes by place and by one; at the ends nothing is written", () => {
  const { store, controller, walk } = editor();
  const before = store.text;
  assert.equal(walk.moveBy("st-1", -1), false);
  assert.equal(walk.moveBy("st-3", 1), false);
  assert.equal(walk.moveTo("st-2", 1), false, "its own place");
  assert.equal(store.text, before);
  assert.equal(walk.moveTo("st-3", 0), true);
  assert.deepEqual(ids(store), ["st-3", "st-1", "st-2"]);
  oneStep(store, controller, before);
});

test("removing a step chooses its neighbour, and asks first when the host has a question", () => {
  const { store, controller, walk } = editor();
  const before = store.text;
  walk.select("st-2");
  walk.remove("st-2");
  assert.deepEqual(ids(store), ["st-1", "st-3"]);
  assert.equal(walk.state.get().selected, "st-3");
  oneStep(store, controller, before);

  let answer;
  const asked = [];
  const other = editor(STEPS, {
    beforeRemoval: (parts, remove) => {
      asked.push(...parts);
      answer = remove;
    },
  });
  other.walk.remove("st-3");
  assert.deepEqual(asked, [{ type: "step", id: "st-3" }]);
  assert.equal(ids(other.store).length, 3, "nothing goes before the answer");
  answer();
  assert.deepEqual(ids(other.store), ["st-1", "st-2"]);
});

test("a drawn area becomes a step; too small a drag makes nothing and the canvas goes on picking", () => {
  const { store, controller, walk } = editor(BOARD);
  const before = store.text;
  walk.pick(null);
  click(controller, 80, 80);
  assert.equal(walk.picking, true);
  assert.equal(store.text, before);
  // The drag starts on an object: it draws, it does not move it.
  drag(controller, [100, 100], [500, 300]);
  assert.equal(walk.picking, false);
  assert.equal(store.board.steps.length, 1);
  assert.deepEqual(store.board.steps[0].view.rect, {
    x: 100,
    y: 100,
    w: 400,
    h: 200,
  });
  assert.equal(store.board.objects[0].box.x, 0);
  oneStep(store, controller, before);
});

test("a new target: the selection at once, else a click on the canvas, or Enter for what it shows", () => {
  const { store, controller, walk } = editor();
  click(controller, 480, 80);
  const before = store.text;
  assert.equal(walk.retarget("st-1"), true);
  assert.deepEqual(step(store, "st-1").view, { objects: ["s2"] });
  oneStep(store, controller, before);

  controller.onKey({ key: "Escape", shift: false, mod: false, alt: false });
  assert.deepEqual(store.getSelection(), []);
  assert.equal(walk.retarget("st-3"), false, "nothing selected: it picks");
  click(controller, 2000, 2000);
  assert.equal(walk.picking, true, "an empty place is no target");
  click(controller, 80, 80);
  assert.deepEqual(step(store, "st-3").view, { objects: ["s1"] });
  assert.equal(walk.picking, false);

  walk.pick("st-2");
  key(controller, "Enter");
  const { rect } = step(store, "st-2").view;
  const camera = store.getCamera();
  assert.ok(Math.abs(rect.w - 1000 / camera.k) <= 2, "what the canvas shows");
});

test("Escape and another tool end the picking and change nothing", () => {
  const { store, controller, walk } = editor();
  const before = store.text;
  walk.pick(null);
  key(controller, "Escape");
  assert.equal(walk.picking, false);
  walk.pick("st-1");
  controller.setTool("hand");
  assert.equal(walk.picking, false);
  assert.equal(store.text, before);
});
