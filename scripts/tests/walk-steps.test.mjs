// DG-246: the browser walk's step selection (`--only`, `--from`, declared needs) and the gate's
// rerun command for the steps a walk's log names as failed.
import assert from "node:assert/strict";
import test from "node:test";
import { rerunArgs, walkRerun, WALK_FAILED_STEPS } from "../gate-plan.mjs";
import { selectSteps } from "./helpers/walk-steps.mjs";

const steps = [
  { name: "beaWalk" },
  { name: "keysWalk" },
  { name: "parityWalk", needs: ["keysWalk"] },
  { name: "explorerWalk" },
  { name: "laterWalk", needs: ["parityWalk"] },
];
const names = (selection) => selection.steps.map((step) => step.name);

test("no selection runs every step in order", () => {
  const selection = selectSteps(steps);
  assert.deepEqual(
    names(selection),
    steps.map((step) => step.name),
  );
  assert.deepEqual(selection.added, []);
});

test("--only runs the named steps in walk order, whatever order they were given in", () => {
  assert.deepEqual(
    names(selectSteps(steps, { only: ["explorerWalk", "beaWalk"] })),
    ["beaWalk", "explorerWalk"],
  );
});

test("a selected step's needs run first, transitively, and are reported", () => {
  const selection = selectSteps(steps, { only: ["laterWalk"] });
  assert.deepEqual(names(selection), ["keysWalk", "parityWalk", "laterWalk"]);
  assert.deepEqual(selection.added, [
    { step: "parityWalk", for: "laterWalk" },
    { step: "keysWalk", for: "parityWalk" },
  ]);
});

test("--from runs that step and every later one, with needs from before it", () => {
  assert.deepEqual(names(selectSteps(steps, { from: "parityWalk" })), [
    "keysWalk",
    "parityWalk",
    "explorerWalk",
    "laterWalk",
  ]);
});

test("an unknown step is refused with the list of steps", () => {
  assert.throws(
    () => selectSteps(steps, { only: ["explorer"] }),
    /Unknown walk step explorer\. The steps, in order:\n {2}beaWalk\n/,
  );
  assert.throws(
    () => selectSteps(steps, { from: "nope" }),
    /Unknown walk step nope/,
  );
  assert.throws(
    () => selectSteps(steps, { only: ["beaWalk"], from: "keysWalk" }),
    /cannot be combined/,
  );
});

test("a need that is no earlier step is a mistake in the walk", () => {
  assert.throws(
    () => selectSteps([{ name: "a", needs: ["b"] }, { name: "b" }]),
    /a needs b, which is no earlier step/,
  );
});

test("the rerun arguments replace --only and --from and keep the rest", () => {
  assert.deepEqual(
    rerunArgs(
      ["--origin", "http://localhost:5182", "--only", "x", "--from=y"],
      ["a", "b"],
    ),
    ["--origin", "http://localhost:5182", "--only", "a,b"],
  );
  assert.deepEqual(rerunArgs(["--only=x"], ["a"]), ["--only", "a"]);
});

test("the gate reads the last failed-steps line of a walk's log", () => {
  const log = [
    "FAIL something",
    `${WALK_FAILED_STEPS} old`,
    `${WALK_FAILED_STEPS} explorerWalk, historyWalk`,
    "0/3 checks passed",
  ].join("\n");
  assert.deepEqual(walkRerun(log, ["--origin", "http://localhost:5182"]), {
    steps: ["explorerWalk", "historyWalk"],
    command:
      "pnpm gate --walk -- --origin http://localhost:5182 --only explorerWalk,historyWalk",
  });
  assert.equal(walkRerun("FAIL hosted mode started\n", []), null);
});
