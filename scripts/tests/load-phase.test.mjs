// DG-285 (RS-24 A16/A17): an open says nothing for its first 150 ms, then that it is opening,
// and from 10 s on that it is taking longer than expected, in every document kind's wording.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { LOAD_PHASE_MS, loadPhaseAt } = await load("src/managed/load-phase.ts");
const { documentLabels } = await load("src/managed/document-labels.ts");

test("the phases follow RS-24's 150 ms and 10 s", () => {
  assert.deepEqual(LOAD_PHASE_MS, { show: 150, slow: 10_000 });
  assert.equal(loadPhaseAt(0), "quiet");
  assert.equal(loadPhaseAt(149), "quiet");
  assert.equal(loadPhaseAt(150), "loading");
  assert.equal(loadPhaseAt(9_999), "loading");
  assert.equal(loadPhaseAt(10_000), "slow");
  assert.equal(loadPhaseAt(60_000), "slow");
});

test("every kind says it is taking longer without claiming a failure", () => {
  for (const kind of [null, "diagram", "doc", "image", "project", "product"]) {
    const labels = documentLabels(kind);
    assert.equal(labels.slow, "This is taking longer than expected.", kind);
    assert.doesNotMatch(labels.slow, /fail|could not|error/i, kind);
    assert.equal(labels.retry, "Try again", kind);
  }
});
