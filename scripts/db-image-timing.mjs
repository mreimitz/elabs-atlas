// DG-597 milestone 2: how much faster the DB suites run on the native PostgreSQL build than on the
// emulated one. A night job (the supervisor queues it after the DB proof):
//
//   node scripts/db-image-timing.mjs --rounds 2 --json <file>
//
// Each round runs one sample of suites twice, first on the before image (the local postgres:16
// tag, an amd64 build emulated on Apple silicon) and then on the after image (the pinned 16.16
// index, POSTGRES_TEST_IMAGE, in this machine's own build), so the rounds alternate
// before/after/before/after. Every run goes through scripts/test-managed-db.mjs --measure-image on
// one worker, which never pulls and marks its evidence measurement:true; it also times
// `--migrations` migrations of a fresh database. Nothing is pulled here either: both images must
// already be on this machine, or the job refuses before any run.
//
// Before each run the one-minute load must drop below `TIMING_LOAD_LIMIT`, within
// `--load-wait-minutes`. When the wait runs out, that run is skipped and so is its round: a
// skipped round is never counted, and a job with no measured round exits 2. A failed suite exits 1.
// A refusal before any run (a bad argument, an image missing or in the wrong build, an amd64
// machine, a sample short of 12 suites) also exits 2, like the proof scripts' refusals: 1 always
// means a run failed.
// The JSON file holds every run; the Markdown summary on stdout compares the measured rounds.
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { fileURLToPath } from "node:url";
import {
  DB_SUITE_CHAINS,
  nativePlatform,
  POSTGRES_REGISTRY_DIGEST,
  POSTGRES_TEST_IMAGE,
  recordedDurations,
  suiteName,
} from "./db-suite-plan.mjs";
import { DB_SUITES } from "./db-suites.mjs";

/** The emulated side of the comparison: the tag every throwaway database used until DG-597. */
export const BEFORE_IMAGE = "postgres:16";
/** A run starts only below this one-minute load, so the machine's other work does not skew it. */
export const TIMING_LOAD_LIMIT = 8;
/** The long suites of the sample are the longest under this many recorded seconds each. */
export const TIMING_LONG_LIMIT_SECONDS = 150;

/** The exit code of a refusal before the lock and any run; 1 is kept for a failed run. */
export const REFUSAL_EXIT = 2;

/**
 * Suites that start PostgreSQL containers of their own (`docker run`, with no `--platform` and
 * no `--pull never`): their time would mix in an image the comparison does not choose, so the
 * sample never takes them. The store, identity and seals chain is left out on its own account.
 */
export const SELF_STARTING_SUITES = ["managed-workflow-read-models"];

/** `--rounds <n>` (2), `--json <file>`, `--migrations <n>` (5), `--load-wait-minutes <n>` (15). */
export function parseTimingArgs(argv) {
  const valueOf = (flag) => {
    const at = argv.indexOf(flag);
    return at === -1 ? undefined : argv[at + 1];
  };
  const count = (flag, fallback, most) => {
    const text = valueOf(flag);
    if (text === undefined) return fallback;
    const value = Number(text);
    if (!Number.isInteger(value) || value < 1 || value > most)
      throw new Error(`${flag} takes a whole number from 1 to ${most}`);
    return value;
  };
  const json = valueOf("--json");
  if (argv.includes("--json") && (!json || json.startsWith("--")))
    throw new Error("--json names the file the runs are written to");
  return {
    rounds: count("--rounds", 2, 5),
    migrations: count("--migrations", 5, 20),
    loadWaitMs: count("--load-wait-minutes", 15, 120) * 60_000,
    json,
    before: BEFORE_IMAGE,
    after: POSTGRES_TEST_IMAGE,
  };
}

/**
 * The 12 suites each run times, by recorded duration: the 4 longest under
 * TIMING_LONG_LIMIT_SECONDS, the 4 nearest the median and the 4 longest migration suites. The
 * store, identity and seals chain is left out (it shares one database in an order of its own),
 * and so is every suite in SELF_STARTING_SUITES. Names, in the full run's order.
 */
export function timingSample(
  suites = DB_SUITES,
  durations = recordedDurations(),
) {
  const chain = new Set(DB_SUITE_CHAINS.flat());
  const known = suites
    .filter((suite) => !chain.has(suite))
    .map(suiteName)
    .filter((name) => !SELF_STARTING_SUITES.includes(name))
    .filter((name) => Number.isFinite(durations[name]));
  const longestFirst = (names) =>
    [...names].sort(
      (a, b) => durations[b] - durations[a] || a.localeCompare(b),
    );
  const migration = longestFirst(
    known.filter((name) => name.endsWith("-migration")),
  ).slice(0, 4);
  const others = longestFirst(
    known.filter((name) => !name.endsWith("-migration")),
  );
  const long = others
    .filter((name) => durations[name] < TIMING_LONG_LIMIT_SECONDS)
    .slice(0, 4);
  const rest = others.filter((name) => !long.includes(name));
  const median = durations[rest[Math.floor(rest.length / 2)]];
  const middle = [...rest]
    .sort(
      (a, b) =>
        Math.abs(durations[a] - median) - Math.abs(durations[b] - median) ||
        a.localeCompare(b),
    )
    .slice(0, 4);
  const picked = new Set([...long, ...middle, ...migration]);
  if (picked.size !== 12)
    throw new Error(`The timing sample needs 12 suites, found ${picked.size}`);
  return suites.map(suiteName).filter((name) => picked.has(name));
}

/**
 * Refusals before any run, from `inspect(ref)` (`docker image inspect` output, or null): the
 * before image must be here in its amd64 build with a registry digest (a local build has none,
 * and the DB runner starts only a full `postgres@sha256:` digest), the after image in this machine's
 * own build under the pinned digest. Nothing is ever pulled.
 * The digest check is the runner's own pattern, so a digest the runner would refuse is refused here.
 */
export function imagePreflight(
  inspect,
  {
    before = BEFORE_IMAGE,
    after = POSTGRES_TEST_IMAGE,
    platform = nativePlatform(),
  } = {},
) {
  const refusals = [];
  const old = inspect(before);
  if (!old)
    refusals.push(
      `${before} is not on this machine; the timing never pulls it`,
    );
  else if (old.Architecture !== "amd64")
    refusals.push(
      `${before} is the ${old.Architecture} build here; the comparison needs its amd64 build`,
    );
  else if (
    !old.RepoDigests?.some((digest) => POSTGRES_REGISTRY_DIGEST.test(digest))
  )
    refusals.push(
      `${before} is here without a postgres@sha256: registry digest (a local build?); the DB runner could not start it`,
    );
  const pinned = inspect(after);
  if (!pinned)
    refusals.push(`${after} is not on this machine; the timing never pulls it`);
  else if (`linux/${pinned.Architecture}` !== platform)
    refusals.push(
      `${after} is the ${pinned.Architecture} build here; the comparison needs ${platform}`,
    );
  else if (!pinned.RepoDigests?.includes(after))
    refusals.push(`${after} is here without its pinned digest`);
  if (platform === "linux/amd64")
    refusals.push(
      "this machine runs amd64 natively, so both builds are the same: nothing to compare",
    );
  return refusals;
}

/**
 * Everything checked before the lock and any run: the arguments, both images and the sample.
 * Returns `{ exitCode: 0, options, sample }`, or `{ exitCode: REFUSAL_EXIT, refusals }`. A bad
 * argument refuses before Docker is asked anything.
 */
export function timingPreflight(
  argv,
  { inspect, platform, suites, durations } = {},
) {
  let options;
  try {
    options = parseTimingArgs(argv);
  } catch (error) {
    return { exitCode: REFUSAL_EXIT, refusals: [error.message] };
  }
  const refusals = imagePreflight(inspect, { ...options, platform });
  let sample;
  try {
    sample = timingSample(suites, durations);
  } catch (error) {
    refusals.push(error.message);
  }
  return refusals.length
    ? { exitCode: REFUSAL_EXIT, refusals }
    : { exitCode: 0, options, sample };
}

/** Runs in order: each round is its before run, then its after run. */
export function timingRuns(
  rounds,
  { before = BEFORE_IMAGE, after = POSTGRES_TEST_IMAGE } = {},
) {
  return Array.from({ length: rounds }, (_, i) => [
    { round: i + 1, side: "before", image: before },
    { round: i + 1, side: "after", image: after },
  ]).flat();
}

/**
 * Waits until `readLoad()` is below `limit`, re-reading every `stepMs`, at most `waitMs`.
 * Resolves `{ ok, load, waitedSeconds }`.
 */
export async function waitForLoad({
  readLoad = () => loadavg()[0],
  limit = TIMING_LOAD_LIMIT,
  waitMs,
  stepMs = 30_000,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const began = now();
  for (;;) {
    const load = readLoad();
    const waited = now() - began;
    if (load < limit)
      return { ok: true, load, waitedSeconds: Math.round(waited / 1000) };
    if (waited >= waitMs)
      return { ok: false, load, waitedSeconds: Math.round(waited / 1000) };
    await sleep(Math.min(stepMs, waitMs - waited));
  }
}

/**
 * Every run of the plan: waits for the load, then `runOne(run)` (resolving `{ code, suites,
 * migrations, seconds, evidence }`). A run whose wait runs out is `skipped` and its round's
 * other run is not started. Resolves the runs in order, each with `status` measured, failed or
 * skipped.
 */
export async function runTiming(plan, { wait, runOne }) {
  const results = [];
  const skippedRounds = new Set();
  for (const run of plan) {
    if (skippedRounds.has(run.round)) {
      results.push({
        ...run,
        status: "skipped",
        reason: "its round was skipped",
      });
      continue;
    }
    const load = await wait();
    if (!load.ok) {
      skippedRounds.add(run.round);
      results.push({
        ...run,
        status: "skipped",
        reason: `the one-minute load stayed at ${load.load.toFixed(1)} (limit ${TIMING_LOAD_LIMIT}) for ${load.waitedSeconds} s`,
        load: load.load,
      });
      continue;
    }
    const outcome = await runOne(run);
    const failed =
      outcome.code !== 0 ||
      Object.values(outcome.suites).some((suite) => suite.status !== "passed");
    results.push({
      ...run,
      status: failed ? "failed" : "measured",
      load: load.load,
      waitedSeconds: load.waitedSeconds,
      ...outcome,
    });
  }
  // A round counts only when both of its runs were measured.
  for (const result of results)
    if (
      result.status === "measured" &&
      results.some(
        (other) => other.round === result.round && other.status !== "measured",
      )
    )
      result.counted = false;
  return results;
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
};

/** The measured rounds compared: medians per side, per suite and for the migrations. */
export function summarizeTiming(results) {
  const counted = results.filter(
    (result) => result.status === "measured" && result.counted !== false,
  );
  const rounds = [...new Set(counted.map((result) => result.round))];
  const side = (name) => counted.filter((result) => result.side === name);
  const suiteSeconds = (runs) =>
    runs.map((run) =>
      Object.values(run.suites).reduce((sum, suite) => sum + suite.seconds, 0),
    );
  const names = [
    ...new Set(counted.flatMap((result) => Object.keys(result.suites))),
  ];
  const perSuite = Object.fromEntries(
    names.map((name) => [
      name,
      {
        before: median(
          side("before")
            .map((run) => run.suites[name]?.seconds)
            .filter(Number.isFinite),
        ),
        after: median(
          side("after")
            .map((run) => run.suites[name]?.seconds)
            .filter(Number.isFinite),
        ),
      },
    ]),
  );
  const totals = {
    before: median(suiteSeconds(side("before"))),
    after: median(suiteSeconds(side("after"))),
  };
  const migrations = {
    before: median(side("before").flatMap((run) => run.migrations)),
    after: median(side("after").flatMap((run) => run.migrations)),
  };
  return {
    measuredRounds: rounds.length,
    skippedRounds: [
      ...new Set(
        results
          .filter((result) => result.status === "skipped")
          .map((result) => result.round),
      ),
    ],
    failedRuns: results.filter((result) => result.status === "failed").length,
    suiteSecondsMedian: totals,
    speedup:
      totals.before && totals.after
        ? Math.round((totals.before / totals.after) * 100) / 100
        : null,
    migrationSecondsMedian: migrations,
    perSuite,
  };
}

/** The summary as Markdown for the findings file. */
export function timingMarkdown(summary, results) {
  const lines = [
    `Measured rounds: ${summary.measuredRounds}; skipped rounds: ${summary.skippedRounds.join(", ") || "none"}; failed runs: ${summary.failedRuns}.`,
    "",
    "| Run | Round | Image | Status | Load | Suites (s) | Migration median (s) |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...results.map(
      (result, i) =>
        `| ${i + 1} | ${result.round} | ${result.side} (${result.evidence?.platform ?? result.image}) | ${result.status}${result.counted === false ? " (round not counted)" : ""} | ${result.load?.toFixed?.(1) ?? "-"} | ${
          result.suites
            ? Object.values(result.suites)
                .reduce((sum, suite) => sum + suite.seconds, 0)
                .toFixed(1)
            : "-"
        } | ${median(result.migrations ?? []) ?? "-"} |`,
    ),
  ];
  if (summary.measuredRounds)
    lines.push(
      "",
      `Median suite time: before ${summary.suiteSecondsMedian.before} s, after ${summary.suiteSecondsMedian.after} s (${summary.speedup}x). Median migration of a fresh database: before ${summary.migrationSecondsMedian.before} s, after ${summary.migrationSecondsMedian.after} s.`,
      "",
      "| Suite | Before (s) | After (s) |",
      "| --- | --- | --- |",
      ...Object.entries(summary.perSuite).map(
        ([name, seconds]) =>
          `| ${name} | ${seconds.before ?? "-"} | ${seconds.after ?? "-"} |`,
      ),
    );
  else lines.push("", "No round was measured: nothing is compared.");
  return lines.join("\n");
}

/** One run of the DB runner on `image`, on one worker; its JSON lines parsed. */
function runRunner({ image }, { sample, migrations }) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "scripts/test-managed-db.mjs",
        "--measure-image",
        image,
        "--measure-migrations",
        String(migrations),
        "--workers",
        "1",
        "--keep-going",
        "--suite",
        sample.join(","),
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    let buffer = "";
    const suites = {};
    const timed = [];
    let evidence = null;
    let seconds = null;
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("{")) continue;
        let value;
        try {
          value = JSON.parse(line);
        } catch {
          continue;
        }
        if (value.dbSuite)
          suites[value.dbSuite] = {
            status: value.status,
            seconds: value.seconds,
          };
        if (value.dbMigrationTiming)
          timed.push(value.dbMigrationTiming.seconds);
        if (value.databaseEvidence) evidence ??= value.databaseEvidence;
        if (value.dbRun) seconds = value.dbRun.seconds;
      }
    });
    child.on("close", (code) =>
      resolve({ code, suites, migrations: timed, seconds, evidence }),
    );
  });
}

function inspectImage(ref) {
  const result = spawnSync(
    "docker",
    ["image", "inspect", ref, "--format", "{{json .}}"],
    { encoding: "utf8", timeout: 60_000 },
  );
  return result.status === 0 ? JSON.parse(result.stdout) : null;
}

async function main() {
  const checked = timingPreflight(process.argv.slice(2), {
    inspect: inspectImage,
  });
  if (checked.exitCode) {
    for (const refusal of checked.refusals)
      console.error(`DB image timing: ${refusal}`);
    process.exit(checked.exitCode);
  }
  const { options, sample } = checked;
  const { holdHeavyLock } = await import("./heavy-lock.mjs");
  await holdHeavyLock("DB image timing");
  console.log(JSON.stringify({ dbImageTiming: { ...options, sample } }));
  const results = await runTiming(timingRuns(options.rounds, options), {
    wait: () => waitForLoad({ waitMs: options.loadWaitMs }),
    runOne: (run) => runRunner(run, { sample, migrations: options.migrations }),
  });
  const summary = summarizeTiming(results);
  if (options.json)
    writeFileSync(
      options.json,
      `${JSON.stringify({ recorded: new Date().toISOString(), sample, options, summary, runs: results }, null, 2)}\n`,
    );
  console.log(`\n${timingMarkdown(summary, results)}`);
  process.exitCode = summary.failedRuns ? 1 : summary.measuredRounds ? 0 : 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
