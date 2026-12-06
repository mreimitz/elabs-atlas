// One DB integration suite run with a wall-clock bound (scripts/test-managed-db.mjs). A suite
// whose PostgreSQL connection drops can stay alive forever: its cleanup awaits a client that will
// never answer (docs/findings/2026-12-06-catalog-race-suite-hang.md). The bound ends the suite's
// whole process group (the `node --test` runner and the test process it starts), so nothing
// outlives the run and the machine's heavy-run lock is released.
import { spawn } from "node:child_process";

/** The default bound: the longest suite took about 400 s in the full runs of 2026-12-05. */
export const SUITE_TIMEOUT_MS = 15 * 60 * 1000;

/** The bound from `ATLAS_DB_SUITE_TIMEOUT_MS` when it is a positive number, else the default. */
export function suiteTimeoutMs(env = process.env) {
  const value = Number(env.ATLAS_DB_SUITE_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : SUITE_TIMEOUT_MS;
}

/**
 * Runs `node --test <suite>` with inherited output. Resolves `{ status, timedOut, interrupted }`:
 * on time-out the process group gets SIGKILL and `status` is 1; after SIGINT or SIGTERM it is 130.
 */
export function runSuite(suite, { env, timeoutMs = suiteTimeoutMs(env) } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--test", suite], {
      stdio: "inherit",
      env,
      detached: true,
    });
    let timedOut = false;
    const killGroup = () => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group is already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      console.error(
        `DB suite ${suite} did not finish within ${Math.round(timeoutMs / 1000)} s; ended it (a dropped database connection can leave a suite waiting forever)`,
      );
      killGroup();
    }, timeoutMs);
    // A run stopped by hand (Ctrl-C, or the gate passing on its SIGINT) ends the suite's group,
    // which is outside the terminal's foreground group, and resolves `interrupted`, so the caller
    // can still remove its container before it exits.
    let interrupted = false;
    const onSignal = () => {
      interrupted = true;
      killGroup();
    };
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
    child.on("error", (error) => {
      clearTimeout(timer);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      // The runner is gone; end anything it left in its group.
      killGroup();
      resolve({
        status: interrupted ? 130 : timedOut ? 1 : (code ?? 1),
        timedOut,
        interrupted,
      });
    });
  });
}
