/** Run from the repository root: node --test scripts/tests/motion-enter.test.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const motion = (
  await runnerImport(`${root}/src/motion.ts`, {
    root,
    configFile: false,
    logLevel: "silent",
  })
).module;

test("DG-86: the canvas entry stages run zones, nodes, edges, labels within the slower rung", () => {
  const { ENTER, ENTER_TOTAL_MS } = motion;
  assert.ok(
    ENTER.zone < ENTER.node &&
      ENTER.node < ENTER.edge &&
      ENTER.edge < ENTER.label,
  );
  assert.ok(ENTER_TOTAL_MS <= 700, `entry takes ${ENTER_TOTAL_MS}ms`);
  assert.ok(
    ENTER_TOTAL_MS >= ENTER.label + ENTER.sweep + ENTER.duration,
    "the flag outlives the last fade",
  );
  // Without a document the helpers report reduced motion, so no entry is ever flagged.
  assert.equal(motion.prefersReducedMotion(), true);
  assert.equal(motion.motionMs("base"), 0);
});

test("DG-86: the entry sweeps along the flow axis, stages in order, and tolerates unknown positions", async () => {
  const entry = (
    await runnerImport(`${root}/src/panes/canvas-entry.ts`, {
      root,
      configFile: false,
      logLevel: "silent",
    })
  ).module;
  const { ENTER } = motion;
  const delays = entry.entryDelays([
    { kind: "zone", at: 0 },
    { kind: "node", at: 0 },
    { kind: "node", at: 500 },
    { kind: "node", at: 1000 },
    { kind: "edge", at: 500 },
    { kind: "label", at: 1000 },
    { kind: "node", at: Number.NaN },
  ]);
  assert.deepEqual(delays, [
    ENTER.zone,
    ENTER.node,
    ENTER.node + ENTER.sweep / 2,
    ENTER.node + ENTER.sweep,
    ENTER.edge + ENTER.sweep / 2,
    ENTER.label + ENTER.sweep,
    ENTER.node,
  ]);
  assert.ok(
    delays[1] < delays[2] && delays[2] < delays[3],
    "left before right",
  );
  assert.ok(
    delays[0] < delays[1] && delays[1] < delays[4],
    "zones, nodes, then edges at the same spot",
  );
  assert.deepEqual(
    entry.entryDelays([{ kind: "node", at: 7 }]),
    [ENTER.node],
    "one element: no sweep",
  );
  assert.equal(entry.entryAxis("LR"), "x");
  assert.equal(entry.entryAxis("TB"), "y");
  assert.equal(entry.entryAxis(undefined), "x");
});
