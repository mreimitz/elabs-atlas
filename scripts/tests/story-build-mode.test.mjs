// DG-368 (RS-32 plan 3.5, operations contract section 3): the slide editor's Build mode model,
// src/story-editor/build-mode.ts. Every Build mode action is story operations (setBuildOrder for
// add, remove and reorder, setBuild for behaviour and timing) run as one batch, so one undo
// step; the bytes it writes are the operation fixtures' bytes where an action matches one.
//
// Run: node --test scripts/tests/story-build-mode.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const mode = await server.ssrLoadModule(
  `${root}src/story-editor/build-mode.ts`,
);
const actions = await server.ssrLoadModule(
  `${root}src/story-editor/slide-actions.ts`,
);

const read = (path) => readFileSync(`${root}${path}`, "utf8");
const ops = "tests/fixtures/stories-rework/operations/";
const base = read("tests/fixtures/stories-rework/base.md");
const ids = read(
  "tests/fixtures/stories-rework/identity/ids-primitives.after.md",
);
const orderAfter = read(`${ops}build-order.after.md`);
const setAfter = read(`${ops}build-set.after.md`);
const orderFixture = JSON.parse(read(`${ops}build-order.json`));

const slideOf = (text, id) => {
  const compiled = compilePresentation(text, contract, undefined, {
    purpose: "save",
  });
  const slide = compiled.tree.slides.find((s) => s.id === id);
  assert.ok(slide, `slide ${id} compiles`);
  return slide;
};
const modelOf = (text, id) => mode.buildModel(slideOf(text, id));

/** Runs a plan as the pane does: one applyEditorOperations run, one text. */
function run(text, plan) {
  assert.equal(plan.ok, true, plan.message);
  const result = actions.applyEditorOperations(text, plan.operations);
  assert.equal(result.ok, true, result.message);
  return result.text;
}
const lineOf = (text, id) =>
  text
    .split("\n")
    .find((l) => l.includes(`{#${id} `) || l.includes(`{#${id}}`));

test("reads a slide's builds as ordered steps with their behaviour", () => {
  const model = modelOf(orderAfter, "s-overview");
  assert.deepEqual(
    model.items.map((i) => [i.id, i.behaviour, i.step, i.key, i.value]),
    [
      ["b-sources", "appears", 1, "reveal", "1-"],
      ["b-engine", "appears", 2, "reveal", "2-"],
    ],
  );
  assert.deepEqual(
    [...mode.buildBadges(model)],
    [
      ["b-sources", 1],
      ["b-engine", 2],
    ],
  );
  assert.deepEqual(
    model.elements.map((e) => e.id),
    ["b-sources", "b-engine"],
  );
  // On the ids fixture the cards carry ids too, and none builds.
  const ided = modelOf(ids, "s-value");
  assert.deepEqual(
    ided.elements.map((e) => [e.id, e.kind, e.label]),
    [
      ["p-aac", "card-row", "p-aac"],
      ["p-aad", "card", "Fewer reports"],
      ["p-aae", "card", "Faster answers"],
    ],
  );
  assert.deepEqual(ided.items, []);
});

test("the behaviours map to step values both ways", () => {
  for (const [value, behaviour, step] of [
    ["3-", "appears", 3],
    ["2", "appears-then-leaves", 2],
    ["1-1", "leaves", 2],
    ["1-3", "leaves", 4],
    ["2-3", "custom", 2],
    ["1,3", "custom", 1],
  ]) {
    assert.deepEqual(mode.behaviourOf(value), { behaviour, step }, value);
    if (behaviour !== "custom")
      assert.equal(mode.stepValue(behaviour, step), value, value);
  }
  assert.equal(mode.behaviourOf("0-"), null);
  // Beat 0 shows no build, so nothing leaves at step 1.
  assert.equal(mode.stepValue("leaves", 1), null);
});

test("two clicks on base.md write build-order.after.md byte for byte, the second as the fixture's setBuildOrder", () => {
  const first = mode.togglePlan(
    modelOf(base, "s-overview"),
    "s-overview",
    "b-sources",
  );
  const once = run(base, first);
  const second = mode.togglePlan(
    modelOf(once, "s-overview"),
    "s-overview",
    "b-engine",
  );
  assert.deepEqual(second.operations, orderFixture.operations);
  assert.equal(run(once, second), orderAfter);
});

test("a click on an element in the build removes it; the rest close up", () => {
  const model = modelOf(orderAfter, "s-overview");
  const plan = mode.togglePlan(model, "s-overview", "b-sources");
  assert.deepEqual(plan.operations, [
    { op: "setBuildOrder", slideId: "s-overview", order: [["b-engine"]] },
  ]);
  const next = run(orderAfter, plan);
  assert.match(
    lineOf(next, "b-sources"),
    /^:::box\{#b-sources x=4 y=10 w=28 h=40\}$/,
  );
  assert.match(lineOf(next, "b-engine"), / reveal=1-\}$/);
});

test("drag and move reorder the steps; with previous joins a step", () => {
  const model = modelOf(orderAfter, "s-overview");
  const swapped = run(orderAfter, mode.movePlan(model, "s-overview", 1, 0));
  assert.match(lineOf(swapped, "b-engine"), / reveal=1-\}$/);
  assert.match(lineOf(swapped, "b-sources"), / reveal=2-\}$/);
  const joined = run(
    orderAfter,
    mode.withPreviousPlan(model, "s-overview", 1, true),
  );
  assert.match(lineOf(joined, "b-engine"), / reveal=1-\}$/);
  assert.match(lineOf(joined, "b-sources"), / reveal=1-\}$/);
  const joinedModel = modelOf(joined, "s-overview");
  assert.equal(mode.withPrevious(joinedModel.items, 1), true);
  // Back apart: the second row is its own step again.
  const apart = run(
    joined,
    mode.withPreviousPlan(joinedModel, "s-overview", 1, false),
  );
  assert.equal(apart, orderAfter);
});

test("behaviour writes the open or the range step; a leaving element is not moved to step 1", () => {
  const model = modelOf(orderAfter, "s-overview");
  const refused = mode.behaviourPlan(
    model,
    "s-overview",
    "b-sources",
    "leaves",
  );
  assert.equal(refused.ok, false);
  assert.match(refused.message, /needs a step before it/);
  const leaving = run(
    orderAfter,
    mode.behaviourPlan(model, "s-overview", "b-engine", "leaves"),
  );
  assert.match(lineOf(leaving, "b-engine"), / reveal=1-1\}$/);
  const leavingModel = modelOf(leaving, "s-overview");
  assert.deepEqual(
    leavingModel.items.map((i) => [i.id, i.behaviour, i.step]),
    [
      ["b-sources", "appears", 1],
      ["b-engine", "leaves", 2],
    ],
  );
  const moved = mode.movePlan(leavingModel, "s-overview", 1, 0);
  assert.equal(moved.ok, false);
  // Not every row appears, so a reorder writes setBuild per element, not setBuildOrder.
  const temporary = run(
    orderAfter,
    mode.behaviourPlan(model, "s-overview", "b-sources", "appears-then-leaves"),
  );
  assert.match(lineOf(temporary, "b-sources"), / reveal=1\}$/);
  const plan = mode.movePlan(
    modelOf(temporary, "s-overview"),
    "s-overview",
    1,
    0,
  );
  assert.ok(plan.operations.every((o) => o.op === "setBuild"));
  const reordered = run(temporary, plan);
  assert.match(lineOf(reordered, "b-engine"), / reveal=1-\}$/);
  assert.match(lineOf(reordered, "b-sources"), / reveal=2\}$/);
});

test("a click and four settings give p-aae build-set's line; Clear builds gives it back", () => {
  let text = ids;
  const step = (plan) => {
    text = run(text, plan);
  };
  step(mode.togglePlan(modelOf(text, "s-value"), "s-value", "p-aae"));
  step(mode.timingPlan("s-value", "p-aae", "animate", "slide-up"));
  step(mode.timingPlan("s-value", "p-aae", "speed", "fast"));
  step(mode.timingPlan("s-value", "p-aae", "delay", 2));
  step(mode.timingPlan("s-value", "p-aae", "easing", "enter"));
  assert.equal(lineOf(text, "p-aae"), lineOf(setAfter, "p-aae"));
  const model = modelOf(text, "s-value");
  assert.deepEqual(
    { ...model.items[0] },
    {
      id: "p-aae",
      kind: "card",
      label: "Faster answers",
      key: "reveal",
      value: "1-",
      behaviour: "appears",
      step: 1,
      animate: "slide-up",
      exit: null,
      speed: "fast",
      delay: 2,
      easing: "enter",
    },
  );
  assert.equal(run(text, mode.clearPlan(model, "s-value")), ids);
});

test("a removed element loses its timing keys with its step; a custom step is kept by a reorder", () => {
  const text = run(ids, {
    ok: true,
    operations: [
      {
        op: "setBuild",
        slideId: "s-value",
        elementId: "p-aad",
        set: { reveal: "2-3" },
      },
      {
        op: "setBuild",
        slideId: "s-value",
        elementId: "p-aae",
        set: { reveal: "1-", animate: "grow" },
      },
      {
        op: "setBuild",
        slideId: "s-value",
        elementId: "p-aac",
        set: { reveal: "2-" },
      },
    ],
  });
  const model = modelOf(text, "s-value");
  assert.deepEqual(
    model.custom.map((i) => [i.id, i.step]),
    [["p-aad", 2]],
  );
  assert.deepEqual(
    model.items.map((i) => i.id),
    ["p-aae", "p-aac"],
  );
  const swapped = run(text, mode.movePlan(model, "s-value", 1, 0));
  assert.match(lineOf(swapped, "p-aad"), / reveal=2-3\}$/);
  const removed = run(text, mode.removePlan(model, "s-value", "p-aae"));
  assert.equal(lineOf(removed, "p-aae"), lineOf(ids, "p-aae"));
  assert.match(lineOf(removed, "p-aac"), / reveal=1-\}$/);
  assert.match(lineOf(removed, "p-aad"), / reveal=2-3\}$/);
});

test("the design's motion lists, with the section 1 defaults", () => {
  const motion = parse(
    read("tests/fixtures/stories-rework/motion/motion.design.yaml"),
  ).motion;
  assert.deepEqual(mode.designMotion({ motion }), {
    animations: ["appear", "slide-up", "grow"],
    exits: ["disappear", "slide-down", "shrink"],
    speeds: { fast: 200, base: 400, slow: 700 },
    easings: ["standard", "enter", "exit"],
  });
  assert.deepEqual(
    mode.designMotion({
      motion: { transitions: ["none"], animations: ["appear"] },
    }),
    {
      animations: ["appear"],
      exits: ["disappear"],
      speeds: { fast: 200, base: 400, slow: 700 },
      easings: ["standard", "enter", "exit"],
    },
  );
});
