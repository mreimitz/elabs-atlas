// When a whole proof run may run again (owner decision 2026-12-21).
//
// The full walk took 3.5 hours on 2026-12-21. Six steps failed, each was fixed in test code,
// all six passed when walked again alone, and the next full walk was queued "to prove the
// fixes": the same 3.5 hours for a change that touched no line of the app. The owner set
// three rules for the whole proof runs (`pnpm gate --full`, `pnpm gate --db all` and the walk
// without --only):
//
//   1. One runs only when the app itself changed since that kind's last run. A change to
//      tests, docs, planning or instructions alone never starts one.
//   2. After a red run only the failed parts are fixed and run again (`--after-full`, the
//      failed DB suites, the walk's `--only` steps). Green there closes it; nothing runs the
//      whole proof again to prove a fix.
//   3. At most one of each kind a night: none within 12 hours of the last one.
//
// The gate records every whole run that ran (green or red) in the shared git directory and
// refuses the next one of that kind when rule 1 or rule 3 says no. ATLAS_PROOF_REPEAT=1 lets
// one run anyway: set it only on the owner's explicit yes for that run.
import fs from "node:fs";
import path from "node:path";

/** Hours within which a second whole run of one kind is refused (rule 3). */
export const REPEAT_HOURS = 12;

/**
 * Paths that are not the app: tests and their helpers, docs, planning, instructions, CI, and
 * the gate and test runners with their records (a change to how the proof runs is not a
 * change the proof must cover). Everything else (src/, server/, schema/, pack/, catalog/,
 * workspace/, the build and its dependencies) counts as the app, so an unknown path always
 * lets the run go.
 */
const NOT_APP_PREFIXES = [
  "scripts/tests/",
  "scripts/integration/",
  "docs/",
  "planning/",
  ".claude/",
  ".local/",
  ".github/",
];
const NOT_APP_FILES = new Set([
  "scripts/db-suite-durations.json",
  "scripts/db-suite-plan.mjs",
  "scripts/db-suite-run.mjs",
  "scripts/db-suites.mjs",
  "scripts/gate-plan.mjs",
  "scripts/gate-selection-replay.mjs",
  "scripts/gate.mjs",
  "scripts/heavy-lock.mjs",
  "scripts/heavy-run.mjs",
  "scripts/memory-guard.mjs",
  "scripts/proof-ledger.mjs",
  "scripts/register-css-test-loader.mjs",
  "scripts/test-managed-db.mjs",
  "scripts/test-retry-register.json",
  "scripts/test-retry-register.mjs",
  "scripts/walk-step-durations.json",
]);

/** Whether a changed path is part of the app (rule 1). */
export function isAppPath(file) {
  if (NOT_APP_FILES.has(file)) return false;
  if (NOT_APP_PREFIXES.some((prefix) => file.startsWith(prefix))) return false;
  return !file.toLowerCase().endsWith(".md");
}

/** The ledger's file in the gate's shared state folder. */
export function ledgerFile(stateDir) {
  return path.join(stateDir, "proof-ledger.json");
}

export function readLedger(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

/** Records a whole run of `kind` that ran to a result (green or red). */
export function recordProofRun(file, kind, entry) {
  const ledger = readLedger(file);
  ledger[kind] = entry;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(ledger, null, 2)}\n`);
}

const KIND_NAMES = {
  full: "`pnpm gate --full`",
  "db-all": "`pnpm gate --db all`",
  walk: "the whole walk",
};

const RERUN_HINT = {
  full: "`pnpm gate --after-full <commit>` runs what changed and what failed there",
  "db-all":
    "`node scripts/test-managed-db.mjs --suite <name>[,<name>]` runs the failed suites",
  walk: "`pnpm gate --walk -- --only <step>[,<step>]` runs the failed steps",
};

/**
 * Why a whole run of `kind` may not start now, or null when it may.
 * `changedSince(head)` answers the paths changed between `head` and the working tree, or
 * null when `head` is unknown here (then the run may go).
 */
export function proofRepeatRefusal(
  kind,
  { ledger, changedSince, env = process.env, now = new Date() },
) {
  const last = ledger?.[kind];
  if (!last?.head || env.ATLAS_PROOF_REPEAT === "1") return null;
  const name = KIND_NAMES[kind] ?? kind;
  const when = `${last.started} on ${String(last.head).slice(0, 9)} (${last.result ?? "ran"})`;
  const yes =
    "Only on the owner's explicit yes for this run may ATLAS_PROOF_REPEAT=1 start it anyway.";
  const hours = (now.getTime() - Date.parse(last.started)) / 3600000;
  if (hours >= 0 && hours < REPEAT_HOURS)
    return [
      `${name} already ran ${when}, ${hours.toFixed(1)} hours ago: at most one a night ` +
        "(owner decision 2026-12-21).",
      `To prove a fix, run only what failed: ${RERUN_HINT[kind]}.`,
      yes,
    ].join("\n");
  const changed = changedSince(last.head);
  if (changed === null) return null;
  const app = changed.filter(isAppPath);
  if (app.length) return null;
  return [
    `${name} already ran ${when}, and nothing in the app changed since ` +
      `(${changed.length ? `${changed.length} test, doc or planning file(s) only` : "no change"}; ` +
      "owner decision 2026-12-21).",
    `To prove a fix, run only what failed: ${RERUN_HINT[kind]}.`,
    yes,
  ].join("\n");
}
