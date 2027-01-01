// `pnpm gate`: the check to run while working. It looks at what changed against the branch
// point with main (committed, staged, unstaged and new files) and runs only what that needs:
// Prettier and ESLint on the changed files, an incremental typecheck, the UI audit when src/
// changed, the planning, hook and instruction checks when their folders changed, and the unit
// tests that reach a changed file (scripts/gate-plan.mjs explains the selection).
//
//   pnpm gate                 changed-file checks and affected unit tests
//   pnpm gate --plan          print what would run, run nothing
//   pnpm gate --full          the CI verify job (format:check, lint:claude, planning:check,
//                             hooks:test, check), supervisor only; writes a green stamp
//   pnpm gate --after-full <commit>
//                             after a fix: what changed since <commit>, where --full already
//                             ran, plus what failed there; supervisor only; writes a stamp
//   pnpm gate --db [all]      the affected DB integration suites (or all of them)
//   pnpm gate --walk [-- …]   the hosted browser walk, arguments after -- passed through
//   pnpm gate --status        what holds the machine-wide lock and which heavy runs wait
//   --base <ref>              compare against <ref> instead of the merge base with main
//   --force                   run even when this exact tree already has a green stamp, or
//                             already failed this same command
//
// A green `--full`, `--db all` or `--walk` run stamps the exact working tree (in the shared git
// directory, so every worktree sees it); the same command on the same tree then reports the
// stamp instead of running again. Whole-suite runs, DB suites and the walk take a machine-wide
// lock so two of them never compete for the CPU and flake each other, and at most two
// affected-test runs go at once (ATLAS_GATE_UNIT_SLOTS changes that): six parallel ones made
// each five to eight times slower. Each run starts only a few test files at once
// (testConcurrency in scripts/gate-plan.mjs), so the slots together use at most half the
// cores. Each step prints one line; a failing step prints the end
// of its log and the log's path.
//
// A failed `--full`, `--db` or `--walk` run is remembered for its tree too: the same command
// on the same files refuses to run again (one evening re-ran the walk nine times), and says
// how loaded the machine was when it failed. A walk that never started (exit 75: the machine
// stayed overloaded or the app did not load) is not remembered, since no check failed.
//
// `--after-full <commit>` is the proof after a small fix (owner decision 2026-12-08: never run
// 17,000 tests again because 3 failed). It needs a `--full` run on <commit> whose unit suite
// ran to its end, green or with failures. It then runs the changed-file checks and the unit
// tests reached since <commit>, every test file that failed there, the production build and
// the UI audit. Its stamp names that run, its counts and its failures, so the release record
// never reads as one green full run. It refuses when the change needs the whole suite.
//
// `--full`, `--after-full`, `--db all`, an affected `--db` run planned at more than ten minutes
// (scripts/db-suite-plan.mjs: its busiest parallel worker by recorded durations) and the walk without
// --only are proof runs: they exit 2 unless the test supervisor started them (ATLAS_PROOF=1;
// scripts/heavy-lock.mjs says why).
//
// `--full`, `--db all` and the whole walk also run at most once a night each, and only when the
// app changed since that kind's last run (owner decision 2026-12-21, scripts/proof-ledger.mjs):
// a fix to a red run is proven by running only what failed.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import { availableParallelism, loadavg } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  acquireSlot,
  buildGraph,
  heavySlotFiles,
  liveHolders,
  lockQueue,
  planGate,
  suiteResult,
  testConcurrency,
  treeHash,
  walkRerun,
  walkShardsAsked,
} from "./gate-plan.mjs";
import {
  HEAVY_SLOTS,
  heavyRoom,
  keepAwake,
  PROOF_WINDOW,
  proofMayStart,
  proofRefusal,
} from "./heavy-lock.mjs";
import { activePackId } from "./pack-checks.mjs";
import {
  ledgerFile,
  proofRepeatRefusal,
  readLedger,
  recordProofRun,
} from "./proof-ledger.mjs";
import { dbProofRunName, workerCount } from "./db-suite-plan.mjs";
import {
  classify,
  entryName,
  expiringSoon,
  readRegister,
  recordFlakes,
  retrySteps,
  stepFailures,
  today,
} from "./test-retry-register.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const cache = path.join(root, "node_modules/.cache/atlas-gate");
const bin = (name) => path.join(root, "node_modules/.bin", name);
const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  }).trim();

const argv = process.argv.slice(2);
const dash = argv.indexOf("--");
const own = dash === -1 ? argv : argv.slice(0, dash);
const passthrough = dash === -1 ? [] : argv.slice(dash + 1);
const flag = (name) => own.includes(name);
const option = (name) => {
  const at = own.indexOf(name);
  return at === -1 ? undefined : own[at + 1];
};
const mode = flag("--full")
  ? "full"
  : flag("--after-full")
    ? "after"
    : flag("--db")
      ? "db"
      : flag("--walk")
        ? "walk"
        : "fast";
const dbAll = mode === "db" && option("--db") === "all";

const shared = path.resolve(root, git("rev-parse", "--git-common-dir"));
const stateDir = path.join(shared, "atlas-gate");
const lockFile = path.join(stateDir, "heavy.lock");
const unitSlots = Array.from(
  { length: Math.max(1, Number(process.env.ATLAS_GATE_UNIT_SLOTS) || 2) },
  (_, at) => path.join(stateDir, `unit-${at}.lock`),
);
const durationsFile = path.join(cache, "durations.json");

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

/**
 * The paths changed between `head` and this working tree (committed, staged, unstaged and
 * new files; both sides of a rename), or null when `head` is not a commit here.
 */
function changedSince(head) {
  try {
    git("cat-file", "-e", `${head}^{commit}`);
  } catch {
    return null;
  }
  const lines = (text) => text.split("\n").filter(Boolean);
  return [
    ...new Set([
      ...lines(git("diff", "--name-only", "--no-renames", head)),
      ...lines(git("ls-files", "--others", "--exclude-standard")),
    ]),
  ];
}

function stampFile(kind, tree) {
  return path.join(
    stateDir,
    "stamps",
    `${kind}-${tree}-${process.version}.json`,
  );
}

function failedFile(kind, tree) {
  return path.join(
    stateDir,
    "failed",
    `${kind}-${tree}-${process.version}.json`,
  );
}

// The walk's exit code when it never started (scripts/tests/managed-e2e-browser.mjs).
const WALK_DID_NOT_START = 75;

/**
 * DG-597: a failed `--full`, `--db` or `--walk` step whose failures the retry register lists
 * all, unexpired, runs once more with only those tests (scripts/test-retry-register.mjs). Returns
 * the entries that passed alone, or null when the step stays red.
 */
async function retryListed(step, result) {
  if (!["full", "db", "walk"].includes(mode) || interrupted) return null;
  const failures = stepFailures({
    key: step.key,
    log: fs.readFileSync(result.log, "utf8"),
    cwd: root,
  });
  if (!failures) return null;
  const day = today();
  const { listed, unlisted } = classify(failures, readRegister(root), day);
  if (unlisted.length) {
    if (listed.length)
      console.log(
        `gate: not in the retry register: ${unlisted.join(", ")}; the step is red, so the ` +
          `listed ones (${listed.map(entryName).join(", ")}) are not run again.`,
      );
    return null;
  }
  console.log(
    `gate: every failure is in the retry register (${listed
      .map((entry) => `${entryName(entry)}, owner ${entry.owner}`)
      .join("; ")}); running them once more, alone.`,
  );
  for (const retry of retrySteps(failures, { passthrough })) {
    if (interrupted) return null;
    const again = await run(retry);
    console.log(
      `  ${again.ok ? "ok  " : "FAIL"}  ${retry.label}  ${again.seconds.toFixed(1)}s`,
    );
    if (!again.ok) {
      console.log(
        `\n${tail(again.log)}\n\n  full log: ${again.log}\n` +
          "gate: failed a second time, alone: red.",
      );
      return null;
    }
  }
  const counted = recordFlakes(
    path.join(stateDir, "known-flakes.jsonl"),
    listed,
    {
      command: own.join(" "),
      head: git("rev-parse", "HEAD"),
      log: result.log,
    },
  );
  for (const entry of counted)
    console.log(
      `gate: known flake: ${entryName(entry)} failed in the step and passed alone ` +
        `(${entry.flakes} recorded; owner ${entry.owner}, expires ${entry.expires}).`,
    );
  return counted;
}

function changes(base) {
  const changed = [];
  const deleted = [];
  const entries = git("diff", "--name-status", "--no-renames", "-z", base)
    .split("\0")
    .filter(Boolean);
  for (let i = 0; i < entries.length; i += 2)
    (entries[i] === "D" ? deleted : changed).push(entries[i + 1]);
  for (const file of git("ls-files", "--others", "--exclude-standard", "-z")
    .split("\0")
    .filter(Boolean))
    if (!changed.includes(file)) changed.push(file);
  return {
    changed: changed.filter((file) => fs.existsSync(path.join(root, file))),
    deleted,
  };
}

function baseRef() {
  const asked = mode === "after" ? option("--after-full") : option("--base");
  if (asked) return git("rev-parse", "--verify", `${asked}^{commit}`);
  try {
    return git("merge-base", "main", "HEAD");
  } catch {
    return git("rev-parse", "HEAD");
  }
}

/**
 * The `--full` run a follow-up builds on: what it found on the commit's tree, or why it does
 * not count.
 */
function fullRun(commit) {
  const no = (reason) => ({
    refusal: `${reason} Run \`pnpm gate --full\` instead.`,
  });
  try {
    git("merge-base", "--is-ancestor", commit, "HEAD");
  } catch {
    return no(`${commit} is not an ancestor of HEAD.`);
  }
  const tree = git("rev-parse", `${commit}^{tree}`);
  const green = readJson(stampFile("full", tree), null);
  if (green)
    return {
      commit,
      tree,
      result: "green",
      finished: green.finished,
      failedFiles: [],
    };
  const failed = readJson(failedFile("full", tree), null);
  if (!failed)
    return no(`No \`--full\` run is recorded for ${commit} (tree ${tree}).`);
  if (failed.step !== "check")
    return no(
      `The \`--full\` run on ${commit} stopped at ${failed.step}, before the unit tests.`,
    );
  let log = "";
  try {
    log = fs.readFileSync(failed.log, "utf8");
  } catch {
    return no(`The log of the \`--full\` run is gone (${failed.log}).`);
  }
  const suite = suiteResult(log, failed.cwd);
  if (!suite)
    return no(
      `The unit tests of the \`--full\` run on ${commit} did not run to their end, or a failure names no test file (${failed.log}).`,
    );
  const { files, ...counts } = suite;
  return {
    commit,
    tree,
    result: "failed",
    finished: failed.finished,
    ...counts,
    failedFiles: files,
    log: failed.log,
  };
}

let child = null;
let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    interrupted = true;
    child?.kill(signal);
    process.exitCode = 130;
  });

function run(step) {
  fs.mkdirSync(path.join(cache, "logs"), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const log = path.join(cache, "logs", `${stamp}-${step.key}.log`);
  const out = fs.openSync(log, "w");
  const started = Date.now();
  return new Promise((resolve) => {
    child = spawn(step.cmd, step.args, {
      cwd: root,
      stdio: ["ignore", out, out],
      env: { ...process.env, FORCE_COLOR: "0" },
    });
    child.on("error", (error) => {
      fs.writeSync(out, `\n${error.message}\n`);
    });
    child.on("close", (code, signal) => {
      fs.closeSync(out);
      child = null;
      resolve({
        ok: code === 0,
        code: code ?? (signal ? 128 : 1),
        seconds: (Date.now() - started) / 1000,
        log,
      });
    });
  });
}

function tail(file, lines = 60) {
  const text = fs.readFileSync(file, "utf8").trimEnd().split("\n");
  return text.slice(-lines).join("\n");
}

const pnpm = (script) => ({ cmd: "pnpm", args: ["run", "--silent", script] });

// DG-428: build the private content engine bundle when it is missing or stale (a fresh
// worktree has none); tests that reach the hosted services load it.
const ENGINE_STEP = {
  key: "engine",
  label: "content engine bundle",
  cmd: process.execPath,
  args: ["scripts/ensure-managed-engine.mjs"],
};

function fastSteps(plan) {
  const steps = [];
  // Always on, whatever changed: no file outside pack/ names an organization.
  steps.push({
    key: "words",
    label: "organization words",
    cmd: process.execPath,
    args: ["scripts/check-organization-words.mjs"],
  });
  // Always on too: a fork (pack/<id>/fork.json) differs from upstream only in pack/ and the
  // paths it owns; without a declaration it passes as "not a fork" (scripts/fork-check.mjs).
  steps.push({
    key: "fork",
    label: "fork difference",
    cmd: process.execPath,
    args: ["scripts/fork-check.mjs"],
  });
  if (plan.format.length)
    steps.push({
      key: "format",
      label: `format (${plan.format.length} files)`,
      cmd: bin("prettier"),
      args: [
        "--check",
        "--cache",
        "--ignore-unknown",
        "--no-error-on-unmatched-pattern",
        ...plan.format,
      ],
    });
  if (plan.lint.length)
    steps.push({
      key: "lint",
      label: `lint (${plan.lint.length} files)`,
      cmd: bin("eslint"),
      args: [
        "--cache",
        "--cache-location",
        path.join(cache, "eslint/"),
        "--no-warn-ignored",
        ...plan.lint,
      ],
    });
  if (plan.typecheck)
    steps.push({
      key: "typecheck",
      label: "typecheck",
      cmd: bin("tsc"),
      args: [
        "--noEmit",
        "--incremental",
        "--tsBuildInfoFile",
        path.join(cache, "tsbuildinfo"),
      ],
    });
  if (plan.uiAudit)
    steps.push({
      key: "audit-ui",
      label: "UI audit",
      cmd: process.execPath,
      args: ["scripts/audit-ui.mjs"],
    });
  if (plan.okfTests)
    steps.push({
      key: "planning",
      label: "planning:check",
      ...pnpm("planning:check"),
    });
  else if (plan.planning)
    steps.push({
      key: "planning",
      label: "planning bundle",
      cmd: "python3",
      args: [".claude/okf/okf.py", "validate"],
    });
  if (plan.hooks)
    steps.push({ key: "hooks", label: "hooks:test", ...pnpm("hooks:test") });
  if (plan.cleanupTests)
    steps.push({
      key: "cleanup",
      label: "cleanup:test",
      ...pnpm("cleanup:test"),
    });
  if (plan.claudeLint)
    steps.push({ key: "claude", label: "lint:claude", ...pnpm("lint:claude") });
  // DG-428: tests reaching the hosted services load the private content engine bundle; build it
  // first when it is missing or stale (a fresh worktree has none).
  if (plan.unit.mode !== "none") steps.push(ENGINE_STEP);
  if (plan.unit.mode !== "none")
    steps.push({
      key: plan.unit.mode === "full" ? "unit-full" : "unit",
      label:
        plan.unit.mode === "full"
          ? `unit tests (all ${plan.unit.total}: ${plan.unit.reason})`
          : `unit tests (${plan.unit.files.length} of ${plan.unit.total})`,
      heavy: plan.unit.mode === "full",
      slot: plan.unit.mode !== "full",
      cmd: process.execPath,
      args: [
        "--import",
        "./scripts/register-css-test-loader.mjs",
        "--test",
        `--test-concurrency=${testConcurrency({
          cores: availableParallelism(),
          slots: unitSlots.length,
          heavy: plan.unit.mode === "full",
          override: process.env.ATLAS_GATE_TEST_CONCURRENCY,
        })}`,
        ...plan.unit.files,
      ],
    });
  return steps;
}

/** What makes this a proof run (scripts/heavy-lock.mjs), or null for a focused one. */
function proofRunName(steps) {
  if (mode === "full") return "`pnpm gate --full`";
  if (mode === "after") return "`pnpm gate --after-full`";
  if (dbAll) return "`pnpm gate --db all`";
  if (mode === "db") {
    // A broad run by its planned time, not its suite count (DG-597).
    return dbProofRunName(steps[0].args.at(-1).split(","), {
      workers: workerCount([], process.env),
    });
  }
  if (mode === "walk" && walkShardsAsked(passthrough) > 1)
    return "`pnpm gate --walk -- --shards`, a parallel walk,";
  if (mode === "walk" && !passthrough.some((arg) => /^--only(=|$)/.test(arg)))
    return "`pnpm gate --walk` without --only";
  return null;
}

const minutes = (since) => Math.round((Date.now() - since) / 60000);

/** `pnpm gate --status`: what holds the machine-wide lock and which heavy runs wait for it. */
function status() {
  const holders = liveHolders(heavySlotFiles(lockFile, HEAVY_SLOTS));
  console.log(
    holders.length
      ? `gate: ${holders.length} of ${HEAVY_SLOTS} heavy slots in use:\n  ` +
          holders
            .map(
              (holder) =>
                `\`${holder.label}\` (${holder.proof ? "proof run, " : ""}pid ${holder.pid}, ` +
                `${minutes(holder.started)} min, ${holder.cwd})`,
            )
            .join("\n  ")
      : `gate: none of the ${HEAVY_SLOTS} heavy slots is in use.`,
  );
  const queue = lockQueue(lockFile);
  console.log(
    queue.length
      ? `gate: ${queue.length} waiting for the lock, served in this order:\n  ` +
          queue
            .map(
              (waiter, at) =>
                `${at + 1}. \`${waiter.label}\` (${waiter.proof ? "proof run, " : ""}` +
                `pid ${waiter.pid}, waiting ${minutes(waiter.started)} min, ${waiter.cwd})`,
            )
            .join("\n  ")
      : "gate: nobody waits in the lock's queue.",
  );
  const runs = execFileSync("ps", ["-axo", "pid=,etime=,command="], {
    encoding: "utf8",
    // A busy machine lists more than Node's 1 MiB default.
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter(
      (line) =>
        /^\s*\d+\s+\S+\s+(\S*\/)?node\s.*(scripts\/gate\.mjs|test-managed-db\.mjs|managed-e2e-browser\.mjs|heavy-run\.mjs)/.test(
          line,
        ) && !line.includes("--status"),
    )
    .map((line) => line.trim().replace(/^(\d+)\s+(\S+)\s+/, "pid $1, $2: "));
  console.log(
    runs.length
      ? `gate: ${runs.length} heavy runs started on this machine:\n  ${runs.join("\n  ")}`
      : "gate: no heavy run is started on this machine.",
  );
  return 0;
}

const FULL = [
  "words:check",
  "fork:check",
  "format:check",
  "lint:claude",
  "planning:check",
  "hooks:test",
  "check",
];

async function main() {
  if (flag("--status")) return status();
  if (mode === "after" && !/^[^-]/.test(option("--after-full") ?? "")) {
    console.error("gate: --after-full needs the commit the full run was on.");
    return 2;
  }
  const base = baseRef();
  const after = mode === "after" ? fullRun(base) : null;
  if (after?.refusal) {
    console.error(`gate: ${after.refusal}`);
    return 2;
  }
  const { changed, deleted } = changes(base);
  const files = git(
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
  )
    .split("\0")
    .filter((file) => file && fs.existsSync(path.join(root, file)));
  const graph = buildGraph(files, (file) =>
    fs.readFileSync(path.join(root, file), "utf8"),
  );
  const plan = planGate({
    graph,
    changed,
    deleted,
    // Only the change-aware unit run selects pack checks (the pack loader needs dependencies).
    packId: mode === "fast" || after ? await activePackId({ root }) : undefined,
  });
  if (after) {
    if (plan.unit.mode === "full") {
      console.error(
        `gate: the change since ${base} needs the whole unit suite (${plan.unit.reason}). ` +
          "Run `pnpm gate --full` instead.",
      );
      return 2;
    }
    plan.unit.files = [
      ...new Set([...plan.unit.files, ...after.failedFiles]),
    ].sort();
    if (plan.unit.files.length) plan.unit.mode = "some";
    // `check` ends with the build and the UI audit; a run that failed before has neither.
    plan.uiAudit = true;
  }
  const head = `${changed.length + deleted.length} changed files against ${base.slice(0, 8)}`;

  let steps;
  let stampKind = null;
  if (mode === "full") {
    steps = FULL.map((script) => ({
      key: script.replace(":", "-"),
      label: script,
      heavy: true,
      ...pnpm(script),
    }));
    // DG-428: `check` runs the whole unit suite, which loads the content engine bundle.
    steps.splice(steps.length - 1, 0, ENGINE_STEP);
    stampKind = "full";
  } else if (mode === "db") {
    const suites = dbAll
      ? []
      : plan.db.map((file) => path.basename(file, ".test.mjs"));
    if (!dbAll && plan.dbReached)
      console.log(
        `gate: the change reaches ${plan.dbReached} DB suites, more than half; running the ` +
          `${suites.length} it touches directly. The full DB run on merged main covers the rest.`,
      );
    if (!dbAll && !suites.length) {
      console.log(
        plan.dbReached
          ? `gate: ${head}; no DB suite is touched directly.`
          : `gate: ${head}; no DB integration suite reaches them.`,
      );
      return 0;
    }
    steps = [
      {
        key: "db",
        label: dbAll ? "DB suites (all)" : `DB suites (${suites.join(", ")})`,
        heavy: true,
        cmd: process.execPath,
        args: [
          "scripts/test-managed-db.mjs",
          "--keep-going",
          ...(dbAll ? [] : ["--suite", suites.join(",")]),
        ],
      },
    ];
    if (dbAll) stampKind = "db";
  } else if (mode === "walk") {
    steps = [
      {
        key: "walk",
        label: "hosted browser walk",
        heavy: true,
        cmd: process.execPath,
        args: ["scripts/tests/managed-e2e-browser.mjs", ...passthrough],
      },
    ];
    stampKind = passthrough.length ? null : "walk";
  } else {
    steps = fastSteps(plan);
    if (after) {
      steps.push({
        key: "build",
        label: "production build",
        heavy: true,
        ...pnpm("build"),
      });
      stampKind = "after-full";
    }
  }

  if (flag("--plan") || flag("--dry-run")) {
    console.log(`gate --plan (${mode}): ${head}`);
    if (after)
      console.log(
        `  the full run there: ${after.result}` +
          (after.failedFiles.length
            ? `, ${after.pass} of ${after.tests} tests passed; failed in ${after.failedFiles.join(", ")}`
            : ""),
      );
    for (const step of steps) console.log(`  ${step.label}`);
    if ((mode === "fast" || after) && plan.unit.mode === "some")
      for (const file of plan.unit.files) console.log(`    ${file}`);
    if (plan.uncovered.length)
      console.log(`  no test reaches: ${plan.uncovered.join(", ")}`);
    if (plan.db.length)
      console.log(
        `  DB suites reached (pnpm gate --db): ${plan.db
          .map((file) => path.basename(file, ".test.mjs"))
          .join(", ")}`,
      );
    return 0;
  }

  const proofName = proofRunName(steps);
  const refusal = proofRefusal(proofName);
  if (refusal) {
    console.error(`gate: ${refusal}`);
    return 2;
  }
  const tree = treeHash(root);
  const proof = (kind) => readJson(stampFile(kind, tree), null);
  const already = (after && proof("full")) || proof(stampKind ?? "full");
  if (already && !flag("--force") && (stampKind || mode === "fast")) {
    console.log(
      `gate: already green: \`pnpm gate ${already.command}\` passed on this exact tree ` +
        `${already.finished} in ${already.cwd} (--force runs it again).`,
    );
    return 0;
  }
  if (!steps.length) {
    console.log(`gate: ${head}; nothing to check.`);
    return 0;
  }
  const failKind =
    mode === "fast" || passthrough.length
      ? null
      : `${mode}${dbAll ? "-all" : ""}`;
  const lastFailure = failKind && readJson(failedFile(failKind, tree), null);
  const repeatKind =
    mode === "full"
      ? "full"
      : dbAll
        ? "db-all"
        : mode === "walk" &&
            // A selection, a start step or one slice is not the whole walk.
            !passthrough.some((arg) => /^--(only|from|shard)(=|$)/.test(arg))
          ? "walk"
          : null;
  const ledgerPath = ledgerFile(stateDir);
  const repeatRefusal = () =>
    repeatKind && process.env.CI !== "true"
      ? proofRepeatRefusal(repeatKind, {
          ledger: readLedger(ledgerPath),
          changedSince,
        })
      : null;
  if (lastFailure && !flag("--force")) {
    console.log(
      `gate: \`pnpm gate ${lastFailure.command}\` already failed on this exact tree ` +
        `${lastFailure.finished} (${lastFailure.step}; log ${lastFailure.log}). The same files ` +
        "give the same result: fix first. Only if the machine caused it (load then " +
        `${lastFailure.load} on ${lastFailure.cores} cores, or a stuck Docker) run it again with --force.`,
    );
    return 1;
  }
  // After the failed-tree memory: it names the more exact reason.
  const refusedRepeat = repeatRefusal();
  if (refusedRepeat) {
    console.error(`gate: ${refusedRepeat}`);
    return 2;
  }

  const durations = readJson(durationsFile, {});
  const expected = steps.reduce(
    (sum, step) => sum + (durations[step.key] ?? 0),
    0,
  );
  console.log(
    `gate (${mode}): ${head}; ${steps.length} steps` +
      (expected ? `, usually about ${Math.ceil(expected / 60)} min` : "") +
      ".",
  );
  for (const entry of expiringSoon(readRegister(root), today()))
    console.log(
      `gate: the retry register's entry ${entryName(entry)} ` +
        `${entry.expires < today() ? "expired" : "expires"} on ${entry.expires} ` +
        `(owner ${entry.owner}); an expired entry is not retried and fails its own unit test.`,
    );

  let release = null;
  if (
    steps.some((step) => step.heavy) &&
    process.env.ATLAS_HEAVY_LOCK_HELD !== "1"
  )
    release = await acquireSlot(heavySlotFiles(lockFile, HEAVY_SLOTS), {
      label: `pnpm gate ${own.join(" ")}`.trim(),
      shareWhen: () => heavyRoom(),
      // A proof run goes behind every focused run and starts only at night (DG-597).
      proof: Boolean(proofName),
      mayStart: () => !proofName || proofMayStart(),
      onHold: () =>
        console.log(
          `gate: first in line, but a proof run starts only from ${PROOF_WINDOW.from}:00 ` +
            `to 0${PROOF_WINDOW.to}:00; waiting for the night window.`,
        ),
      onWait: (holder, { position }) =>
        console.log(
          `gate: waiting for \`${holder.label}\` (pid ${holder.pid}, ` +
            `${minutes(holder.started)} min, ${holder.cwd}) to finish; ` +
            `number ${position} in the queue (\`pnpm gate --status\` shows it).`,
        ),
    });
  // Another session's whole run of this kind may have finished while this one waited.
  const refusedLate = release && repeatRefusal();
  if (refusedLate) {
    release();
    console.error(`gate: ${refusedLate}`);
    return 2;
  }
  // Its own steps (`pnpm check` runs `pnpm test`) must not wait for the lock it holds.
  if (release) {
    process.env.ATLAS_HEAVY_LOCK_HELD = "1";
    keepAwake();
  }

  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const knownFlakes = [];
  let failed = 0;
  // Whether the run reached its last (whole-suite) step: only then is it a whole run on record.
  let reachedEnd = false;
  let notStarted = false;
  try {
    for (const step of steps) {
      if (interrupted) break;
      const free = step.slot
        ? await acquireSlot(unitSlots, {
            label: `pnpm gate ${own.join(" ")}`.trim(),
            onWait: (holder) =>
              console.log(
                `gate: ${unitSlots.length} test runs already going; waiting for a slot ` +
                  `(\`${holder.label}\`, pid ${holder.pid}, ${holder.cwd}).`,
              ),
          })
        : null;
      let result;
      if (step === steps.at(-1)) reachedEnd = true;
      try {
        result = await run(step);
      } finally {
        free?.();
      }
      durations[step.key] = Math.round(result.seconds);
      console.log(
        `  ${result.ok ? "ok  " : "FAIL"}  ${step.label}  ${result.seconds.toFixed(1)}s`,
      );
      if (!result.ok) {
        const flakes = await retryListed(step, result);
        if (flakes) {
          knownFlakes.push(...flakes);
          continue;
        }
      }
      if (!result.ok) {
        failed++;
        console.log(`\n${tail(result.log)}\n\n  full log: ${result.log}\n`);
        if (step.key === "walk" && result.code === WALK_DID_NOT_START) {
          notStarted = true;
          console.log(
            "gate: the walk never started (machine overloaded or app start-up, see above); " +
              "no check failed, so change nothing and run it again when the machine is quieter.",
          );
        } else if (failKind && !interrupted) {
          fs.mkdirSync(path.join(stateDir, "failed"), { recursive: true });
          fs.writeFileSync(
            failedFile(failKind, tree),
            JSON.stringify({
              command: own.join(" "),
              step: step.label,
              log: result.log,
              finished: new Date().toISOString(),
              load: loadavg()[0].toFixed(0),
              cores: availableParallelism(),
              cwd: root,
            }),
          );
        }
        // A walk that ran names its failed steps; they can run again alone.
        const rerun =
          step.key === "walk" &&
          !notStarted &&
          walkRerun(fs.readFileSync(result.log, "utf8"), passthrough);
        if (rerun)
          console.log(
            `gate: the walk's failed steps: ${rerun.steps.join(", ")}. Run only them with:\n` +
              `  ${rerun.command}`,
          );
        // A DB run that went on past its failures names them; they can run again alone (DG-597).
        const suites =
          step.key === "db" &&
          stepFailures({
            key: "db",
            log: fs.readFileSync(result.log, "utf8"),
            cwd: root,
          });
        if (suites)
          console.log(
            `gate: the failed DB suites: ${suites.ids.join(", ")}. Run only them with:\n` +
              `  node scripts/test-managed-db.mjs --keep-going --suite ${suites.ids.join(",")}`,
          );
        if (mode !== "fast" && !after) break;
      }
    }
  } finally {
    release?.();
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(durationsFile, JSON.stringify(durations, null, 2));
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  if (interrupted) return 130;
  if (repeatKind && reachedEnd && !notStarted)
    recordProofRun(ledgerPath, repeatKind, {
      head: git("rev-parse", "HEAD"),
      tree,
      started: startedAt,
      finished: new Date().toISOString(),
      result: failed ? "red" : "green",
      cwd: root,
    });
  if (failed) {
    console.log(`gate: ${failed} step(s) failed after ${seconds}s.`);
    return notStarted ? WALK_DID_NOT_START : 1;
  }
  if (failKind) fs.rmSync(failedFile(failKind, tree), { force: true });
  if (stampKind) {
    fs.mkdirSync(path.join(stateDir, "stamps"), { recursive: true });
    fs.writeFileSync(
      stampFile(stampKind, tree),
      JSON.stringify({
        command: own.join(" "),
        tree,
        node: process.version,
        cwd: root,
        head: git("rev-parse", "HEAD"),
        finished: new Date().toISOString(),
        seconds,
        ...(knownFlakes.length && {
          knownFlakes: knownFlakes.map(({ kind, id, owner }) => ({
            kind,
            id,
            owner,
          })),
        }),
        ...(after && {
          after,
          changed: [...changed, ...deleted].sort(),
          steps: steps.map((step) => step.label),
          unitFiles: plan.unit.files,
        }),
      }),
    );
  }
  const notes = [];
  if (mode === "fast") {
    if (plan.uncovered.length)
      notes.push(`no test reaches ${plan.uncovered.join(", ")}`);
    if (plan.db.length)
      notes.push(
        `${plan.db.length} DB suite(s) reach this change (pnpm gate --db)`,
      );
    notes.push(
      "not run here: build, full suites, walk (the test supervisor runs them once on merged main; send READY)",
    );
  }
  console.log(
    `gate: ${mode === "fast" ? "affected checks passed" : "green"} in ${seconds}s` +
      (stampKind ? "; stamped this tree." : ".") +
      (notes.length ? `\n  ${notes.join("\n  ")}` : ""),
  );
  return 0;
}

process.exitCode = await main();
