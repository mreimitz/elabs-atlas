/**
 * The browser walks' hosted-mode harness (`scripts/tests/helpers/managed-dev-harness.mjs`):
 * stopping it ends `dev-managed` with its cleanup, also when the pnpm in front of it forwards
 * the interrupt late (the walk's teardown check, code 130 under load, 2026-11-24).
 *
 * The process tree is a stub: a "pnpm" that forwards a SIGINT it receives to its child 1.2 s
 * later (pnpm under load), and a "dev-managed" that follows `createInterruptPolicy`'s rule (a
 * repeat within a second is the same key press, a later one skips the cleanup and exits 130).
 */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  startDevManagedHarness,
  stopDevManagedHarness,
  waitForHarnessEvent,
} from "./helpers/managed-dev-harness.mjs";

const DEV_MANAGED = `
let first = null;
let stopping = null;
process.on("SIGINT", () => {
  const now = Date.now();
  if (first === null) first = now;
  else if (now - first < 1000) return;
  else {
    console.error("Stopped at once; the cleanup was skipped.");
    process.exit(130);
  }
  // The cleanup takes a while (stopping the servers, removing the container).
  stopping ??= setTimeout(() => {
    console.log(JSON.stringify({ event: "dev-managed-stopped" }));
    process.exit(0);
  }, 2000);
});
console.log(JSON.stringify({ event: "dev-managed-starting", pid: process.pid }));
console.log(JSON.stringify({ event: "dev-managed-ready" }));
setInterval(() => {}, 1000);
`;

const PNPM = `
import { spawn } from "node:child_process";
const child = spawn(process.execPath, [process.argv[2]], { stdio: "inherit" });
process.on("SIGINT", () => setTimeout(() => child.kill("SIGINT"), 1200));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
`;

test("stopping the harness ends dev-managed with its cleanup when pnpm forwards the interrupt late", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-harness-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const devManaged = join(dir, "dev-managed.mjs");
  const pnpm = join(dir, "pnpm.mjs");
  await writeFile(devManaged, DEV_MANAGED);
  await writeFile(pnpm, PNPM);
  const harness = startDevManagedHarness([], {
    command: [process.execPath, [pnpm, devManaged]],
  });
  await waitForHarnessEvent(
    harness,
    (event) => event.event === "dev-managed-ready",
    "the stub ready line",
    20000,
  );
  const stopped = await stopDevManagedHarness(harness);
  assert.deepEqual(
    { code: stopped.code, signal: stopped.signal },
    { code: 0, signal: null },
    `dev-managed got one interrupt and finished its cleanup (${harness.errors.join("")})`,
  );
  assert.ok(
    harness.events.some((event) => event.event === "dev-managed-stopped"),
    "dev-managed reported its cleanup done",
  );
  assert.ok(
    !harness.errors.join("").includes("cleanup was skipped"),
    "the cleanup was not skipped",
  );
});
