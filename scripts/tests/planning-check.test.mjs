// DG-353: `pnpm planning:check` (scripts/planning-check.mjs). A checkout without the planning
// bundle says so and passes; with the bundle, the validator and the OKF tool's tests both run
// and either one's failure fails the check. Each case copies the script into a scratch
// repository with a stand-in tool.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../planning-check.mjs", import.meta.url));

function checkout(t, { bundle, validate = 0, unit = true }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-planning-check-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  write("scripts/planning-check.mjs", fs.readFileSync(script, "utf8"));
  write(
    ".claude/okf/okf.py",
    `import sys\nprint("validated", sys.argv[1:])\nsys.exit(${validate})\n`,
  );
  write(
    ".claude/okf/tests/test_tool.py",
    `import unittest\n\nclass T(unittest.TestCase):\n    def test_tool(self):\n        self.assertTrue(${unit ? "True" : "False"})\n`,
  );
  if (bundle) write("planning/project.md", "{}\n");
  const run = spawnSync(
    process.execPath,
    [path.join(dir, "scripts/planning-check.mjs")],
    { encoding: "utf8" },
  );
  return { code: run.status, output: run.stdout + run.stderr };
}

test("a checkout without the planning bundle says so and passes", (t) => {
  const run = checkout(t, { bundle: false, validate: 1, unit: false });
  assert.equal(run.code, 0, run.output);
  assert.equal(run.output, "no planning bundle in this checkout: skipped\n");
});

test("with the bundle, the validator and the tool's tests run", (t) => {
  const run = checkout(t, { bundle: true });
  assert.equal(run.code, 0, run.output);
  assert.match(run.output, /validated \['validate'\]/);
  assert.match(run.output, /Ran 1 test/);
  assert.doesNotMatch(run.output, /skipped/);
});

test("with the bundle, a failed validation or a failed tool test fails the check", (t) => {
  const invalid = checkout(t, { bundle: true, validate: 3 });
  assert.equal(invalid.code, 3, invalid.output);
  assert.doesNotMatch(invalid.output, /Ran 1 test/);
  const failing = checkout(t, { bundle: true, unit: false });
  assert.equal(failing.code, 1, failing.output);
  assert.match(failing.output, /FAILED/);
});
