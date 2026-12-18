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
import { loadavg } from "node:os";
import { acquireSlot, heavySlotFiles } from "./gate-plan.mjs";

// Owner, 2026-12-18: six sessions queued behind one heavy run at a time. A DB run starts its
// own container and a walk its own throwaway server on a free port, so focused runs can share
// the machine: up to HEAVY_SLOTS at once, a second or third only while the one-minute load
// stays under HEAVY_SHARE_LOAD. A proof run still has the machine to itself.
// ATLAS_HEAVY_SLOTS and ATLAS_HEAVY_SHARE_LOAD override.
export const HEAVY_SLOTS = Math.max(
  1,
  Math.floor(Number(process.env.ATLAS_HEAVY_SLOTS)) || 3,
);
export const HEAVY_SHARE_LOAD =
  Number(process.env.ATLAS_HEAVY_SHARE_LOAD) || 10;

/** Whether the machine has room for one more focused heavy run next to those running. */
export function heavyRoom(load = loadavg()[0]) {
  return load < HEAVY_SHARE_LOAD;
}

/** The heavy-lock pool for the checkout at `cwd`. */
export function heavyLockFiles(cwd = process.cwd()) {
  return heavySlotFiles(heavyLockFile(cwd), HEAVY_SLOTS);
}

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
//
// Owner decision 2026-12-18 (DG-597): an item lands after its focused checks and the full proof
// runs once a night. On 2026-12-18 daytime proof runs held the lock and focused fix reruns
// waited up to 210 minutes. A proof run now starts only from 22:00 to 07:00 local time, and in
// the queue every focused run goes before it. ATLAS_PROOF_DAYTIME=1 lets one start in the day:
// set it only on the owner's explicit yes for that run.
export const PROOF_WINDOW = { from: 22, to: 7 };

/** Whether `now` falls in the night window in which a proof run may start. */
export function inProofWindow(now = new Date()) {
  const hour = now.getHours();
  return hour >= PROOF_WINDOW.from || hour < PROOF_WINDOW.to;
}

/** Whether a proof run may take the lock at `now` (the night window, or the owner's yes). */
export function proofMayStart(env = process.env, now = new Date()) {
  return env.ATLAS_PROOF_DAYTIME === "1" || inProofWindow(now);
}

export function proofRefusal(what, env = process.env, now = new Date()) {
  if (!what || env.ATLAS_HEAVY_LOCK_HELD === "1" || env.CI === "true")
    return null;
  if (env.ATLAS_PROOF === "1")
    return proofMayStart(env, now)
      ? null
      : [
          `${what} is a proof run, and proof runs start only from ` +
            `${PROOF_WINDOW.from}:00 to 0${PROOF_WINDOW.to}:00 (owner decision 2026-12-18, DG-597): ` +
            "in the day the lock belongs to focused runs.",
          "Start it again after 22:00. Only on the owner's explicit yes for this run may " +
            "ATLAS_PROOF_DAYTIME=1 start it now.",
        ].join("\n");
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

/**
 * Prints the refusal and exits 2 when `what` is a proof run this process may not start.
 * Returns whether this process is a proof run, for `holdHeavyLock`'s `proof` option.
 */
export function refuseProofRun(what) {
  const refusal = proofRefusal(what);
  if (refusal) {
    console.error(refusal);
    process.exit(2);
  }
  return Boolean(what);
}

/**
 * Waits for and takes the lock; returns its release (also run when this process exits). A
 * `proof` run waits behind every focused run in the queue and takes the lock only inside the
 * night window (`proofMayStart`).
 */
export async function holdHeavyLock(label, { proof = false } = {}) {
  if (process.env.ATLAS_HEAVY_LOCK_HELD === "1") return () => {};
  let files;
  try {
    files = heavyLockFiles();
  } catch {
    return () => {}; // not a git checkout (an image build): nothing to share the machine with
  }
  const release = await acquireSlot(files, {
    label,
    proof,
    shareWhen: () => heavyRoom(),
    mayStart: () => !proof || proofMayStart(),
    onHold: () =>
      console.log(
        `${label}: first in line, but a proof run starts only from ${PROOF_WINDOW.from}:00 ` +
          `to 0${PROOF_WINDOW.to}:00; waiting for the night window.`,
      ),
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
