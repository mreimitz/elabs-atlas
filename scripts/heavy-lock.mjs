// The machine-wide lock for heavy runs (whole unit suite, DB suites, browser walk), shared by
// every worktree through the common git directory. `pnpm gate` takes it; so do `pnpm test`,
// `pnpm check`, the DB runner and the walk when started on their own, because sessions that
// ran them directly overloaded the machine next to a gate that was queueing politely
// (2026-10-25: two whole suites and a DB run at once, load 70 on 16 cores).
//
// A process that holds it sets ATLAS_HEAVY_LOCK_HELD=1, so the runs it starts do not wait on
// their own parent.
import { execFileSync, spawn as spawnProcess } from "node:child_process";
import path from "node:path";
import { acquireLock } from "./gate-plan.mjs";

/**
 * Keeps a Mac awake while process `pid` holds the heavy lock: `caffeinate` refuses idle, disk
 * and (on mains power) system sleep and exits with `pid`. The night run of 2026-11-20 cycled
 * through Sleep and DarkWake for an hour; the wall clock jumped, Docker's clock lagged, the DB
 * run took 64 minutes instead of 30 and two suites failed on time alone. Elsewhere, or where
 * `caffeinate` cannot start, it does nothing: staying awake helps a run, it never gates one.
 * Returns whether it started a keeper.
 */
export function keepAwake(
  pid = process.pid,
  { platform = process.platform, spawn = spawnProcess } = {},
) {
  if (platform !== "darwin") return false;
  try {
    const keeper = spawn("caffeinate", ["-ims", "-w", String(pid)], {
      stdio: "ignore",
      detached: true,
    });
    keeper.on("error", () => {});
    keeper.unref();
    return true;
  } catch {
    return false;
  }
}

export function heavyLockFile(cwd = process.cwd()) {
  const shared = execFileSync("git", ["rev-parse", "--git-common-dir"], {
    cwd,
    encoding: "utf8",
  }).trim();
  return path.join(path.resolve(cwd, shared), "atlas-gate", "heavy.lock");
}

// Owner decision 2026-11-01: the proof runs (the CI verify job, every DB suite, the whole walk,
// the whole unit suite) held the lock for most of the day, because each session re-ran them on
// its own, often stale, tree while the others queued. Only the test supervisor starts them,
// once, on merged main, with ATLAS_PROOF=1; a run under one of them (ATLAS_HEAVY_LOCK_HELD) and
// CI pass too. Everyone else runs what their change reaches and hands the branch over.
export function proofRefusal(what, env = process.env) {
  if (
    !what ||
    env.ATLAS_PROOF === "1" ||
    env.ATLAS_HEAVY_LOCK_HELD === "1" ||
    env.CI === "true"
  )
    return null;
  return [
    `${what} is a proof run: only the test supervisor starts it, once, on merged main ` +
      "(owner decision 2026-11-01). Do not set ATLAS_PROOF yourself.",
    "Run what your change reaches instead: `pnpm gate`, " +
      "`node scripts/test-managed-db.mjs --suite <name>[,<name>]`, " +
      "`pnpm gate --walk -- --only <step>[,<step>]`.",
    "Then commit your branch as one commit on main's head and send READY (SHA, what you ran) to " +
      "the supervisor session; it lands the branch and runs the proof. " +
      "`pnpm gate --status` shows what holds the queue.",
  ].join("\n");
}

/** Prints the refusal and exits 2 when `what` is a proof run this process may not start. */
export function refuseProofRun(what) {
  const refusal = proofRefusal(what);
  if (!refusal) return;
  console.error(refusal);
  process.exit(2);
}

/** Waits for and takes the lock; returns its release (also run when this process exits). */
export async function holdHeavyLock(label) {
  if (process.env.ATLAS_HEAVY_LOCK_HELD === "1") return () => {};
  let file;
  try {
    file = heavyLockFile();
  } catch {
    return () => {}; // not a git checkout (an image build): nothing to share the machine with
  }
  const release = await acquireLock(file, {
    label,
    onWait: (holder, { position }) =>
      console.log(
        `${label}: waiting for \`${holder.label}\` (pid ${holder.pid}, ` +
          `${Math.round((Date.now() - holder.started) / 60000)} min, ${holder.cwd}) to finish; ` +
          `number ${position} in the queue (\`pnpm gate --status\` shows it).`,
      ),
  });
  process.env.ATLAS_HEAVY_LOCK_HELD = "1";
  keepAwake();
  return release;
}
