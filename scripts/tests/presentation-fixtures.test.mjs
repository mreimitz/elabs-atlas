import { test } from "node:test";
import assert from "node:assert/strict";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  MEASURED_STAGE,
  checkFixture,
  expected,
  isBaseFixture,
  lintFiles,
} from "../../test-kit/presentation-fixtures.mjs";
import { MEASURED_RUNNER_FIXTURES } from "./helpers/presentation-measured.mjs";

// DG-221 step 7: every fixture of the presentation linter against its expected.json entry
// (RS-18 fixture README), under the hand-written contract. The matching rules live in
// test-kit/presentation-fixtures.mjs (the kit's presentation-fixtures view), shared with the DG-222 test of the derived contract.

test("every fixture has an expected.json entry and every entry a fixture", () => {
  const files = ["pilot-ai-analysis.md", ...lintFiles].sort();
  assert.deepEqual(Object.keys(expected).sort(), files);
});

// Every measured expectation, read from expected.json, so the tests below also pass run alone.
// The measured stage runs in the browser (presentation-measured-browser.mjs, DG-223c) over the
// fixtures of MEASURED_RUNNER_FIXTURES; an expectation of a fixture it leaves out is pending.
const measured = Object.entries(expected).flatMap(([file, entries]) =>
  entries
    .filter((entry) => entry.stage === MEASURED_STAGE)
    .map((entry) => ({
      file,
      line: `${file}: ${entry.code} ${entry.severity}`,
    })),
);
const pending = measured
  .filter(({ file }) => !MEASURED_RUNNER_FIXTURES.includes(file))
  .map(({ line }) => line);
// The organization's own deck (the pilot) is the active pack's fixture; its check runs it
// (pack/<id>/checks/presentation-fixtures.test.mjs), under the icon set the deck names.
for (const [file, entries] of Object.entries(expected))
  if (isBaseFixture(file))
    test(`fixture ${file}`, () => checkFixture(file, entries, contract));

test("the measured expectations, each covered by the browser runner (DG-223c)", () => {
  assert.deepEqual(measured.map(({ line }) => line).sort(), [
    "lint/L-201-overflow.md: L-201 error",
    "lint/L-202-off-canvas.md: L-202 error",
    "lint/L-203-overlapping-boxes.md: L-203 warn",
  ]);
  assert.deepEqual(
    pending,
    [],
    `Measured checks no runner covers:\n${pending.map((line) => `- ${line}`).join("\n")}`,
  );
});

test("the browser runner's fixtures exist, once each", () => {
  for (const file of MEASURED_RUNNER_FIXTURES)
    assert.ok(expected[file], `${file} has no expected.json entry`);
  assert.equal(
    new Set(MEASURED_RUNNER_FIXTURES).size,
    MEASURED_RUNNER_FIXTURES.length,
  );
});
