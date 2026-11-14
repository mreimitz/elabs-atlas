#!/usr/bin/env node
// `pnpm planning:check`: validate the OKF planning bundle (`planning/`) and run its tool's tests
// (.claude/okf/tests/, which read the real bundle). A checkout without the bundle, such as the
// neutral export (scripts/export-neutral-snapshot.mjs leaves `planning/` out), has nothing to
// check: it says so in one line and passes. With the bundle present, both steps run as before
// and the first failure's exit code is this script's.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

if (!existsSync(join(root, "planning"))) {
  console.log("no planning bundle in this checkout: skipped");
  process.exit(0);
}

for (const args of [
  [".claude/okf/okf.py", "validate"],
  ["-m", "unittest", "discover", "-s", ".claude/okf/tests", "-p", "test_*.py"],
]) {
  const run = spawnSync("python3", args, { cwd: root, stdio: "inherit" });
  if (run.error) throw run.error;
  if (run.status !== 0) process.exit(run.status ?? 1);
}
