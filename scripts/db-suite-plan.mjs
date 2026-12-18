// How scripts/test-managed-db.mjs splits the selected DB suites over parallel workers (DG-597).
// Each worker has its own disposable PostgreSQL container, so suites on different workers share
// nothing. Every suite builds its own database except the three that use the container's shared
// one in turn (the store suite migrates it, the identity suite reads what it left, the seals
// suite migrates it again); those stay together, in their order, on one worker.
//
// The split is the longest-first rule: units (a chain or a single suite) are taken by their
// recorded duration, longest first, each onto the worker with the least work so far. A worker then
// runs its suites in the full run's order (scripts/db-suites.mjs), so no suite meets an order it
// never met before. Durations come from scripts/db-suite-durations.json (a recorded serial run);
// a suite missing there counts as the median.
import { readFileSync } from "node:fs";
import { loadavg } from "node:os";
import path from "node:path";
import { inRunOrder } from "./db-suites.mjs";

/**
 * The PostgreSQL image every DB suite runs on: 16.16, the same major and minor version as the
 * hosted database, pinned by its multi-platform index digest so each machine pulls its own
 * native build (arm64 on Apple silicon, amd64 on CI) instead of an emulated one (DG-597).
 */
export const POSTGRES_TEST_INDEX_DIGEST =
  "sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811";
export const POSTGRES_TEST_IMAGE = `postgres@${POSTGRES_TEST_INDEX_DIGEST}`;

/** Docker's platform for this machine: `linux/arm64` on Apple silicon, `linux/amd64` on x64. */
export function nativePlatform(arch = process.arch) {
  return `linux/${arch === "x64" ? "amd64" : arch}`;
}

/** The workers a run uses when neither `--workers` nor `ATLAS_DB_WORKERS` says otherwise. */
export const DEFAULT_DB_WORKERS = 4;

/** Suites that share the container's own database and run in this order on one worker. */
export const DB_SUITE_CHAINS = [
  [
    "scripts/integration/managed-store.test.mjs",
    "scripts/integration/managed-identity.test.mjs",
    "scripts/integration/managed-seals.test.mjs",
  ],
];

/** The suite's name: its file name without `.test.mjs`. */
export const suiteName = (suite) => path.basename(suite, ".test.mjs");

/** The recorded seconds per suite name, from scripts/db-suite-durations.json. */
export function recordedDurations(
  file = new URL("./db-suite-durations.json", import.meta.url),
) {
  try {
    return JSON.parse(readFileSync(file, "utf8")).seconds ?? {};
  } catch {
    return {};
  }
}

/** The worker count: `--workers N`, else `ATLAS_DB_WORKERS`, else the default; at least 1. */
export function workerCount(argv = process.argv, env = process.env) {
  const at = argv.indexOf("--workers");
  const value = Number(at === -1 ? env.ATLAS_DB_WORKERS : argv[at + 1]);
  return Number.isInteger(value) && value >= 1 ? value : DEFAULT_DB_WORKERS;
}

/** The one-minute load a parallel run keeps under: no more workers start than fit below it. */
export const DB_LOAD_CEILING = Number(process.env.ATLAS_DB_LOAD_CEILING) || 12;

/**
 * The workers a run starts: `requested`, but no more than fit under the load ceiling, counting
 * about 2 of load per worker (its PostgreSQL and its suite). A run holds one heavy-lock slot
 * whatever its worker count, so its workers count against the load, not against the slots. At
 * least 1, so a busy machine still runs the suites, one at a time.
 */
export function workersForLoad(
  requested,
  load = loadavg()[0],
  ceiling = DB_LOAD_CEILING,
) {
  return Math.max(1, Math.min(requested, Math.floor((ceiling - load) / 2)));
}

/**
 * The longest a focused `pnpm gate --db` run may take by its plan: its busiest worker's recorded
 * seconds on the workers it asks for. Above it the run is a proof run (scripts/gate.mjs). It
 * replaced a cap of eight suites (DG-597), which refused a migration change's 28 cheap suites
 * and left the builder to pick suites by hand.
 */
export const DB_FOCUSED_SECONDS = 600;

/** The recorded seconds of the busiest worker when `suites` run on `workers` workers. */
export function plannedSeconds(suites, options = {}) {
  return planWorkers(suites, options).reduce(
    (most, worker) => Math.max(most, worker.seconds),
    0,
  );
}

/**
 * Why an affected `pnpm gate --db` run of these suites (names) is a proof run, or null when it
 * plans to finish within DB_FOCUSED_SECONDS.
 */
export function dbProofRunName(names, options = {}) {
  const workers = options.workers ?? DEFAULT_DB_WORKERS;
  const seconds = plannedSeconds(
    names.map((name) => `scripts/integration/${name}.test.mjs`),
    { ...options, workers },
  );
  return seconds > DB_FOCUSED_SECONDS
    ? `\`pnpm gate --db\` with ${names.length} suites, planned at ${Math.ceil(seconds / 60)} ` +
        `min on ${workers} workers (more than ${DB_FOCUSED_SECONDS / 60})`
    : null;
}

/**
 * Splits `suites` (paths) over at most `workers` workers. Returns one entry per used worker:
 * `{ suites, seconds }`, its suites in the full run's order and their recorded total.
 */
export function planWorkers(
  suites,
  { workers = DEFAULT_DB_WORKERS, durations = recordedDurations() } = {},
) {
  const known = Object.values(durations)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1;
  const seconds = (suite) => {
    const value = durations[suiteName(suite)];
    return Number.isFinite(value) ? value : median;
  };
  const selected = new Set(suites);
  const chained = new Set();
  const units = [];
  for (const chain of DB_SUITE_CHAINS) {
    const members = chain.filter((suite) => selected.has(suite));
    if (members.length < 2) continue;
    for (const suite of members) chained.add(suite);
    units.push(members);
  }
  for (const suite of suites) if (!chained.has(suite)) units.push([suite]);
  const cost = (unit) => unit.reduce((sum, suite) => sum + seconds(suite), 0);
  units.sort(
    (a, b) => cost(b) - cost(a) || suites.indexOf(a[0]) - suites.indexOf(b[0]),
  );
  const plan = Array.from(
    { length: Math.max(1, Math.min(workers, units.length)) },
    () => ({ suites: [], seconds: 0 }),
  );
  for (const unit of units) {
    const lightest = plan.reduce((best, worker) =>
      worker.seconds < best.seconds ? worker : best,
    );
    lightest.suites.push(...unit);
    lightest.seconds += cost(unit);
  }
  for (const worker of plan) {
    worker.suites = inRunOrder(worker.suites);
    worker.seconds = Math.round(worker.seconds * 10) / 10;
  }
  return plan.filter((worker) => worker.suites.length);
}

/**
 * Runs each worker's suites through `runOne(suite, workerIndex)` (which resolves
 * `{ status, interrupted }`), the workers at once. After a failure no worker starts another suite
 * unless `keepGoing`; after an interruption none does. Returns the failed suites in the full run's
 * order and the suite that was interrupted, if any. An error thrown by `runOne` stops every worker
 * from starting another suite and is thrown once all have stopped.
 */
export async function runWorkers(plan, runOne, { keepGoing = false } = {}) {
  const failed = [];
  let stopped = "";
  let halt = false;
  const outcomes = await Promise.allSettled(
    plan.map(async (worker, index) => {
      try {
        for (const suite of worker.suites) {
          if (halt) return;
          const result = await runOne(suite, index);
          if (result.interrupted) {
            stopped ||= suite;
            halt = true;
            return;
          }
          if (result.status === 0) continue;
          failed.push(suite);
          if (!keepGoing) halt = true;
        }
      } catch (error) {
        halt = true;
        throw error;
      }
    }),
  );
  const broken = outcomes.find((outcome) => outcome.status === "rejected");
  if (broken) throw broken.reason;
  return { failed: inRunOrder(failed), stopped };
}
