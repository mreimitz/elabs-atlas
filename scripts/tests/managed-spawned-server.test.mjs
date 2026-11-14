import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import {
  SPAWN_TIMEOUT_MS,
  waitForExit,
  waitForServerStarted,
} from "./helpers/spawned-server.mjs";

// The helper the spawned-server tests use: a generous bound, and a failure
// that says what happened and what the process printed.
function child(t, script) {
  const process_ = spawn(process.execPath, ["-e", script], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => {
    if (process_.exitCode === null) process_.kill("SIGKILL");
  });
  let output = "";
  process_.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  return { process: process_, output: () => output };
}

test("the spawn bound is generous for a loaded machine", () => {
  assert.equal(SPAWN_TIMEOUT_MS, 60000);
});

test("start-up resolves on server-started and names an early exit or a timeout", async (t) => {
  const started = child(
    t,
    'console.log(JSON.stringify({event:"server-started"})); setTimeout(() => {}, 30000)',
  );
  await waitForServerStarted(started.process, { output: started.output });

  const failed = child(t, 'console.log("startup-failed"); process.exit(3)');
  await assert.rejects(
    waitForServerStarted(failed.process, { output: failed.output }),
    /exited \(code 3, signal null\) before logging server-started\. It printed:\nstartup-failed/,
  );

  const silent = child(t, "setTimeout(() => {}, 30000)");
  await assert.rejects(
    waitForServerStarted(silent.process, {
      output: silent.output,
      timeoutMs: 200,
    }),
    /did not log server-started within 0\.2 s\. It printed nothing\./,
  );
});

test("exit resolves with code and signal, or kills and names a timeout", async (t) => {
  const quick = child(t, "process.exit(1)");
  assert.deepEqual(await waitForExit(quick.process), [1, null]);
  assert.deepEqual(await waitForExit(quick.process), [1, null]);

  const stuck = child(
    t,
    'console.log("still here"); setInterval(() => {}, 1000)',
  );
  // Start the 0.3 s clock once the child has printed: on a loaded machine
  // starting Node alone can take longer than that.
  await new Promise((resolve) => stuck.process.stdout.once("data", resolve));
  await assert.rejects(
    waitForExit(stuck.process, { output: stuck.output, timeoutMs: 300 }),
    /did not exit within 0\.3 s\. It printed:\nstill here/,
  );
  await new Promise((resolve) => stuck.process.once("exit", resolve));
  assert.equal(stuck.process.signalCode, "SIGKILL");
});

// `exit` can come before the last of the child's output was read; both
// helpers wait for `close`, so the output they report (and the caller's
// collected output once they settle) is complete.
test("an early exit reports the child's final output, and exit waits until it is read", async (t) => {
  // About 1 MiB written right before exiting: far more than one pipe read.
  const loud =
    'process.stdout.write("x".repeat(1 << 20) + "\\nLAST-LINE-MARKER\\n", () => process.exit(4))';
  const failed = child(t, loud);
  await assert.rejects(
    waitForServerStarted(failed.process, { output: failed.output }),
    /exited \(code 4, signal null\)[\s\S]*LAST-LINE-MARKER$/,
  );
  const quit = child(t, loud);
  assert.deepEqual(await waitForExit(quit.process, { output: quit.output }), [
    4,
    null,
  ]);
  assert.ok(quit.output().endsWith("LAST-LINE-MARKER\n"));
  assert.equal(quit.output().length, (1 << 20) + "\nLAST-LINE-MARKER\n".length);
  // Already closed: answered at once, the same way.
  assert.deepEqual(await waitForExit(quit.process), [4, null]);
  // Started, then exited: still the start-up line, not a failure.
  const brief = child(
    t,
    'process.stdout.write(JSON.stringify({event:"server-started"}) + "\\n", () => process.exit(0))',
  );
  await new Promise((resolve) => brief.process.once("close", resolve));
  await waitForServerStarted(brief.process, { output: brief.output });
});
