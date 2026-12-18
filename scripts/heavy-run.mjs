// `node scripts/heavy-run.mjs <label> -- <command> [args…]`: run a heavy command under the
// machine-wide lock (scripts/heavy-lock.mjs). `pnpm test` goes through it, so a whole suite
// started outside `pnpm gate` queues behind the other heavy runs instead of competing with them.
//
// It also limits how many test files run at once. `pnpm gate --full` reaches the whole suite
// through `pnpm check` and `pnpm test`, and until 2026-12-07 that path had no limit:
// ATLAS_GATE_TEST_CONCURRENCY was set and ignored, and Node started 15 files at once on 16
// cores. CI has its machine to itself and keeps Node's default.
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { limitTestArgs, testConcurrency } from "./gate-plan.mjs";
import { holdHeavyLock, refuseProofRun } from "./heavy-lock.mjs";
import { killTree, watchMemory } from "./memory-guard.mjs";

const argv = process.argv.slice(2);
const dash = argv.indexOf("--");
if (dash < 1 || dash === argv.length - 1) {
  console.error(
    "usage: node scripts/heavy-run.mjs <label> -- <command> [args…]",
  );
  process.exit(2);
}
const label = argv.slice(0, dash).join(" ");
const [command, ...rest] = argv.slice(dash + 1);
const override = process.env.ATLAS_GATE_TEST_CONCURRENCY;
const args =
  process.env.CI === "true" && !override
    ? rest
    : limitTestArgs(
        rest,
        testConcurrency({
          cores: availableParallelism(),
          slots: 1,
          heavy: true,
          override,
        }),
      );

const proof = refuseProofRun(`\`${label}\` (the whole suite)`);
await holdHeavyLock(label, { proof });
const child = spawn(command, args, { stdio: "inherit", env: process.env });
const stopWatching = watchMemory((free) => {
  console.error(
    `${label}: ended, because only ${free} % of this machine's memory was free. This is the machine, not a test.`,
  );
  killTree(child.pid);
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => child.kill(signal));
child.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
child.on("close", (code, signal) => {
  stopWatching();
  process.exit(code ?? (signal ? 128 : 1));
});
