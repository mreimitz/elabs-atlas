import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  SUITE_TIMEOUT_MS,
  runSuite,
  suiteTimeoutMs,
} from "../db-suite-run.mjs";

// The DB harness runs each integration suite through runSuite (scripts/test-managed-db.mjs). A
// suite whose database connection dropped used to wait forever and hold the machine's heavy-run
// lock (docs/findings/2026-12-06-catalog-race-suite-hang.md); these suites stand in for one.
const runner = fileURLToPath(new URL("../db-suite-run.mjs", import.meta.url));

function suiteDir() {
  return mkdtempSync(path.join(tmpdir(), "atlas-db-suite-run-"));
}

// A suite that never ends and starts a helper process of its own, as a test's server or worker
// would. It writes the helper's pid, so the test can check nothing outlives the run.
function hangingSuite(dir) {
  const pidFile = path.join(dir, "helper.pid");
  const suite = path.join(dir, "hangs.test.mjs");
  writeFileSync(
    suite,
    `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import test from "node:test";
test("waits for a connection that never answers", async () => {
  const helper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  writeFileSync(${JSON.stringify(pidFile)}, String(helper.pid));
  await new Promise(() => setInterval(() => {}, 1000));
});
`,
  );
  return { suite, pidFile };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

test("the bound comes from ATLAS_DB_SUITE_TIMEOUT_MS when it is a positive number", () => {
  assert.equal(suiteTimeoutMs({}), SUITE_TIMEOUT_MS);
  assert.equal(suiteTimeoutMs({ ATLAS_DB_SUITE_TIMEOUT_MS: "2500" }), 2500);
  assert.equal(
    suiteTimeoutMs({ ATLAS_DB_SUITE_TIMEOUT_MS: "0" }),
    SUITE_TIMEOUT_MS,
  );
  assert.equal(
    suiteTimeoutMs({ ATLAS_DB_SUITE_TIMEOUT_MS: "soon" }),
    SUITE_TIMEOUT_MS,
  );
  // Longer than the slowest suite of the 2026-12-05 full runs (about 400 s).
  assert.ok(SUITE_TIMEOUT_MS >= 600_000);
});

test("a suite that finishes reports its own exit status", async () => {
  const dir = suiteDir();
  const passes = path.join(dir, "passes.test.mjs");
  const fails = path.join(dir, "fails.test.mjs");
  writeFileSync(
    passes,
    `import test from "node:test";\ntest("ok", () => {});\n`,
  );
  writeFileSync(
    fails,
    `import test from "node:test";\ntest("no", () => { throw new Error("red"); });\n`,
  );
  const quiet = { ...process.env, NODE_TEST_CONTEXT: undefined };
  assert.deepEqual(await runSuite(passes, { env: quiet, timeoutMs: 60_000 }), {
    status: 0,
    timedOut: false,
    interrupted: false,
  });
  assert.deepEqual(await runSuite(fails, { env: quiet, timeoutMs: 60_000 }), {
    status: 1,
    timedOut: false,
    interrupted: false,
  });
});

test("a buffered suite's output comes back with its result instead of being shown", async () => {
  // DG-597: suites run on parallel workers print whole, one after another, never interleaved.
  const dir = suiteDir();
  const suite = path.join(dir, "talks.test.mjs");
  writeFileSync(
    suite,
    `import test from "node:test";
test("speaks", () => { console.log("to standard output"); console.error("to standard error"); });
test("no", () => { throw new Error("red"); });
`,
  );
  const quiet = { ...process.env, NODE_TEST_CONTEXT: undefined };
  const result = await runSuite(suite, {
    env: quiet,
    timeoutMs: 60_000,
    buffered: true,
  });
  assert.equal(result.status, 1);
  assert.equal(result.timedOut, false);
  assert.match(result.output, /to standard output/);
  assert.match(result.output, /to standard error/);
  assert.match(result.output, /not ok 2 - no/);
});

test("a suite that never ends is stopped at the bound, with everything it started", async () => {
  const dir = suiteDir();
  const { suite, pidFile } = hangingSuite(dir);
  const started = Date.now();
  const result = await runSuite(suite, {
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    timeoutMs: 2_000,
  });
  const ms = Date.now() - started;
  assert.deepEqual(result, { status: 1, timedOut: true, interrupted: false });
  assert.ok(ms < 15_000, `took ${ms} ms`);
  assert.ok(existsSync(pidFile), "the suite never started its helper");
  const helper = Number(readFileSync(pidFile, "utf8"));
  assert.ok(
    await waitFor(() => !alive(helper), 3_000),
    `helper ${helper} outlived the run`,
  );
});

test("a run stopped by hand ends the suite and its helpers, and reports it", async () => {
  const dir = suiteDir();
  const { suite, pidFile } = hangingSuite(dir);
  const caller = path.join(dir, "caller.mjs");
  writeFileSync(
    caller,
    `import { runSuite } from ${JSON.stringify(runner)};
const result = await runSuite(${JSON.stringify(suite)}, { env: process.env, timeoutMs: 60_000 });
console.log(JSON.stringify(result));
`,
  );
  const child = spawn(process.execPath, [caller], {
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  const closed = new Promise((resolve) => child.on("close", resolve));
  try {
    assert.ok(
      await waitFor(() => existsSync(pidFile), 15_000),
      "suite did not start",
    );
    child.kill("SIGINT");
    const code = await Promise.race([
      closed,
      new Promise((resolve) =>
        setTimeout(() => resolve("still running"), 10_000),
      ),
    ]);
    assert.equal(code, 0, output);
  } finally {
    child.kill("SIGKILL");
  }
  // The caller gets control back (to remove its container) and learns why the suite ended.
  const result = JSON.parse(output.trim().split("\n").at(-1));
  assert.deepEqual(result, { status: 130, timedOut: false, interrupted: true });
  const helper = Number(readFileSync(pidFile, "utf8"));
  assert.ok(
    await waitFor(() => !alive(helper), 3_000),
    `helper ${helper} outlived the run`,
  );
});
