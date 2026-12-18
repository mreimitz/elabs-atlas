// DG-539: a board's walkthrough: the step commands, where a step looks, and what happens to a step
// whose target is removed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { removeObjects, translate } from "../../src/spec/whiteboard-edit.mjs";
import { addLayout } from "../../src/spec/whiteboard-layout-edit.mjs";
import { unitBounds } from "../../src/spec/whiteboard-geometry.mjs";
import {
  addStep,
  orderSteps,
  removeSteps,
  STEP_CAPTION_MAX,
  stepBox,
  stepCamera,
  stepDiagnostics,
  stepViewOf,
  updateStep,
} from "../../src/spec/whiteboard-steps.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

const boardOf = (text) => {
  const result = loadWhiteboard(text);
  assert.deepEqual(result.diagnostics, [], "the result is a valid board");
  return result.board;
};
const done = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
};
const refused = (result, reason, message) => {
  assert.equal(result.ok, false);
  assert.equal(result.reason, reason);
  if (message) assert.match(result.detail, message);
};
const stepIn = (text, id) => boardOf(text).steps.find((step) => step.id === id);
const order = (text) => boardOf(text).steps.map((step) => step.id);

test("a step is added at the end, after another or first, with an ID of its own", () => {
  const last = done(
    addStep(small, {
      view: { frame: "f-store" },
      title: " Storage ",
      caption: "Thirty days.",
    }),
  );
  const [id] = last.ids;
  assert.deepEqual(order(last.text), ["st-1", "st-2", "st-3", id]);
  assert.deepEqual(stepIn(last.text, id), {
    ...stepIn(last.text, id),
    id,
    title: "Storage",
    caption: "Thirty days.",
    view: { frame: "f-store" },
  });
  // Every other line of the file is the author's, untouched.
  const before = small.split("\n");
  const after = last.text.split("\n");
  assert.ok(before.every((line) => line === "" || after.includes(line)));

  const second = done(
    addStep(last.text, { view: { area: "a-hot" }, after: "st-1" }),
  );
  assert.notEqual(second.ids[0], id);
  assert.deepEqual(order(second.text), [
    "st-1",
    second.ids[0],
    "st-2",
    "st-3",
    id,
  ]);
  const first = done(
    addStep(small, {
      view: { rect: { x: 1.234, y: 2, w: 30, h: 40 } },
      after: null,
    }),
  );
  assert.equal(order(first.text)[0], first.ids[0]);
  assert.deepEqual(stepIn(first.text, first.ids[0]).view, {
    rect: { x: 1.23, y: 2, w: 30, h: 40 },
  });
  // A board without steps gets its first one; a removed step's ID is not given out again.
  const none = done(removeSteps(small, ["st-1", "st-2", "st-3"])).text;
  assert.doesNotMatch(none, /^steps:/m);
  const again = done(
    addStep(none, { view: { frame: "f-store" } }, { retiredIds: [id] }),
  );
  assert.notEqual(again.ids[0], id);
});

test("a step that cannot be is refused and nothing is written", () => {
  for (const view of [
    undefined,
    {},
    { frame: "f-store", area: "a-hot" },
    { objects: [] },
    { rect: { x: 0, y: 0, w: 0, h: 10 } },
    { rect: { x: 0, y: 0, w: 10, h: 10 }, was: "frame" },
    { camera: "f-store" },
  ])
    refused(addStep(small, { view }), "bad-argument");
  // A target the board does not have, or of another kind, is refused by the board's own rules.
  assert.equal(addStep(small, { view: { frame: "f-none" } }).ok, false);
  assert.equal(addStep(small, { view: { frame: "s-db" } }).ok, false);
  refused(
    addStep(small, { view: { area: "a-hot" }, after: "st-9" }),
    "not-found",
    /"st-9"/,
  );
  const long = "x".repeat(STEP_CAPTION_MAX + 1);
  refused(
    addStep(small, { view: { area: "a-hot" }, caption: long }),
    "bad-argument",
    /600 characters/,
  );
  refused(updateStep(small, "st-1", { caption: long }), "bad-argument");
  refused(updateStep(small, "st-1", {}), "bad-argument");
  refused(updateStep(small, "st-9", { title: "x" }), "not-found");
  refused(orderSteps(small, ["st-1", "st-2"]), "bad-argument");
  refused(orderSteps(small, ["st-1", "st-2", "st-2"]), "bad-argument");
  refused(orderSteps(small, ["st-1", "st-2", "st-9"]), "not-found");
  refused(removeSteps(small, ["st-9"]), "not-found");
  refused(removeSteps(small, []), "bad-argument");
});

test("a step is retitled, retargeted, reordered and removed", () => {
  const edited = done(
    updateStep(small, "st-1", { title: "", caption: "Every write." }),
  ).text;
  assert.ok(!stepIn(edited, "st-1").title);
  assert.equal(stepIn(edited, "st-1").caption, "Every write.");
  assert.deepEqual(stepIn(edited, "st-1").view, { frame: "f-ingest" });
  assert.deepEqual(
    stepIn(
      done(updateStep(small, "st-1", { view: { objects: ["n1", "n2", "n1"] } }))
        .text,
      "st-1",
    ).view,
    { objects: ["n1", "n2"] },
  );
  const turned = done(orderSteps(small, ["st-3", "st-1", "st-2"])).text;
  assert.deepEqual(order(turned), ["st-3", "st-1", "st-2"]);
  // The turned step keeps the author's own key order.
  assert.match(
    turned,
    /- caption: Storage keeps events for 30 days\.\n {4}id: st-3/,
  );
  assert.deepEqual(order(done(removeSteps(turned, ["st-1"])).text), [
    "st-3",
    "st-2",
  ]);
});

test("two steps never share an ID", () => {
  const twice = small.replace("  - id: st-2", "  - id: st-1");
  const result = loadWhiteboard(twice);
  assert.equal(result.board, null);
  assert.ok(result.diagnostics.some((entry) => entry.code === "duplicate-id"));
});

test("a step follows what it shows", () => {
  const at = (text) => stepBox(boardOf(text), stepIn(text, "st-1"));
  assert.deepEqual(at(small), { x: -200, y: -100, w: 760, h: 520 });
  const moved = done(translate(small, ["f-ingest"], 1000, 50)).text;
  assert.deepEqual(stepIn(moved, "st-1").view, { frame: "f-ingest" });
  assert.deepEqual(at(moved), { x: 800, y: -50, w: 760, h: 520 });
});

test("the camera leaves a tenth around a target and takes a drawn area exactly", () => {
  const board = boardOf(small);
  const camera = (view) => stepCamera(board, { view });
  assert.deepEqual(camera({ frame: "f-ingest" }), {
    x: -276,
    y: -152,
    w: 912,
    h: 624,
  });
  assert.deepEqual(camera({ objects: ["s-db", "n3"] }), {
    x: 662,
    y: 4,
    w: 456,
    h: 192,
  });
  const rect = { x: -200, y: -100, w: 1360, h: 300 };
  assert.deepEqual(camera({ area: "a-hot" }), rect);
  assert.deepEqual(camera({ rect }), rect);
  assert.equal(camera({ area: "a-none" }), null);
});

test("a step on a layout cell follows the cell", () => {
  const made = done(
    addLayout(small, { box: { x: 2000, y: 0, w: 600, h: 400 } }),
  );
  const [cell] = made.cells;
  const board = boardOf(made.text);
  assert.deepEqual(stepViewOf(board, [cell]), { cell });
  const added = done(addStep(made.text, { view: { cell } }));
  const shown = boardOf(added.text);
  assert.deepEqual(
    stepBox(shown, stepIn(added.text, added.ids[0])),
    unitBounds(shown, cell),
  );
  assert.deepEqual(stepViewOf(board, made.ids), { layout: made.ids[0] });
  assert.deepEqual(stepViewOf(board, ["f-store"]), { frame: "f-store" });
  assert.deepEqual(stepViewOf(board, ["n1"]), { objects: ["n1"] });
  assert.deepEqual(stepViewOf(board, ["n1", "f-store"]), {
    objects: ["n1", "f-store"],
  });
  assert.equal(stepViewOf(board, []), null);
  // The layout goes: the step shows where its cell was.
  const was = unitBounds(shown, cell);
  const gone = done(removeObjects(added.text, made.ids)).text;
  assert.deepEqual(stepIn(gone, added.ids[0]).view, { rect: was, was: "cell" });
});

test("a step whose target is removed says so, shows its last place and takes a new target", () => {
  const before = stepCamera(boardOf(small), stepIn(small, "st-1"));
  const gone = done(removeObjects(small, ["f-ingest"])).text;
  const board = boardOf(gone);
  assert.deepEqual(stepIn(gone, "st-1").view, {
    rect: { x: -200, y: -100, w: 760, h: 520 },
    was: "frame",
  });
  assert.deepEqual(stepDiagnostics(board), [
    {
      code: "target-removed",
      step: "st-1",
      was: "frame",
      message: "This step's target was removed. It shows its last position.",
    },
  ]);
  assert.deepEqual(stepCamera(board, stepIn(gone, "st-1")), before);
  const fixed = done(
    updateStep(gone, "st-1", { view: { frame: "f-store" } }),
  ).text;
  assert.deepEqual(stepDiagnostics(boardOf(fixed)), []);
  assert.deepEqual(stepDiagnostics(boardOf(small)), []);
});
