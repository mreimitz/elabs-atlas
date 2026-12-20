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
/** A full registry digest of the official image, the only reference the DB runner starts. */
export const POSTGRES_REGISTRY_DIGEST = /^postgres@sha256:[a-f0-9]{64}$/;

/** Docker's platform for this machine: `linux/arm64` on Apple silicon, `linux/amd64` on x64. */
export function nativePlatform(arch = process.arch) {
  return `linux/${arch === "x64" ? "amd64" : arch}`;
}

/**
 * The image a DB run starts its containers from, read from `docker image inspect` output for
 * `ref`, and the evidence each container prints about it. A normal run takes the pinned index
 * in this machine's own build. A measurement run (`measure`, DG-597 milestone 2) takes a local
 * image as it is, emulated or not, under its own index digest, and says so in the evidence.
 */
export function testImage(
  image,
  {
    ref = POSTGRES_TEST_IMAGE,
    platform = nativePlatform(),
    measure = false,
  } = {},
) {
  if (!image)
    throw new Error(
      measure
        ? `PostgreSQL image ${ref} is not on this machine; a measurement never pulls`
        : `PostgreSQL image ${ref} for ${platform} required`,
    );
  const runPlatform = `linux/${image.Architecture}`;
  if (!measure && runPlatform !== platform)
    throw new Error(`PostgreSQL image ${ref} for ${platform} required`);
  const digest = measure
    ? image.RepoDigests?.find((digest) => POSTGRES_REGISTRY_DIGEST.test(digest))
    : ref;
  if (!digest || !image.RepoDigests?.includes(digest))
    throw new Error("Resolved PostgreSQL image digest required");
  return {
    digest,
    runPlatform,
    evidence: {
      imageDigest: digest,
      imageId: image.Id,
      platform: runPlatform,
      architecture: image.Architecture,
      emulated: runPlatform !== platform,
      ...(measure ? { measurement: true, imageRef: ref } : {}),
    },
  };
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
 * The units of `suites` (paths), longest first by recorded duration: a chain of two or more
 * selected members is one unit, every other suite a unit of its own. Each is
 * `{ suites, seconds }`, a chain's members in their order; a tie keeps the full run's order. A
 * suite missing from `durations` counts as the median.
 */
export function queueUnits(suites, { durations = recordedDurations() } = {}) {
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
  return units
    .map((unit) => ({ suites: unit, seconds: cost(unit) }))
    .sort(
      (a, b) =>
        b.seconds - a.seconds ||
        suites.indexOf(a.suites[0]) - suites.indexOf(b.suites[0]),
    );
}

/**
 * Splits `suites` (paths) over at most `workers` workers. Returns one entry per used worker:
 * `{ suites, seconds }`, its suites in the full run's order and their recorded total. The run
 * itself pulls from one queue (runGrowingWorkers); this plan is what a focused run is capped by.
 */
export function planWorkers(
  suites,
  { workers = DEFAULT_DB_WORKERS, durations = recordedDurations() } = {},
) {
  const units = queueUnits(suites, { durations });
  const plan = Array.from(
    { length: Math.max(1, Math.min(workers, units.length)) },
    () => ({ suites: [], seconds: 0 }),
  );
  for (const unit of units) {
    const lightest = plan.reduce((best, worker) =>
      worker.seconds < best.seconds ? worker : best,
    );
    lightest.suites.push(...unit.suites);
    lightest.seconds += unit.seconds;
  }
  for (const worker of plan) {
    worker.suites = inRunOrder(worker.suites);
    worker.seconds = Math.round(worker.seconds * 10) / 10;
  }
  return plan.filter((worker) => worker.suites.length);
}

/** How often a run below its requested workers re-reads the one-minute load. */
export const DB_GROW_CHECK_MS = 30_000;

/** The least time between two worker starts: the one-minute load has not yet seen the last one. */
export const DB_GROW_SPACING_MS = 60_000;

/**
 * Runs the `units` (queueUnits: longest first, a chain whole) through `runOne(suite, workerIndex)`
 * (which resolves `{ status, interrupted }`) on workers that pull the next unit from one queue
 * when they are free. The run starts the workers that fit under the load ceiling now
 * (workersForLoad, at least 1), each through `startWorker(index)`; a failed first start is thrown.
 * Then, at every suite's end and every `checkMs` while fewer than `requested` run, it re-reads
 * the load and starts one more worker when the start's own rule allows more than run now
 * (workersForLoad above `active`), at least `spacingMs` after the last start. The one-minute load
 * lags behind each start, so a looser rule overshoots (the 2026-12-07 overload). It never stops a
 * running worker. A late start that fails is recorded and ends the growth; the run goes on with
 * the workers it has. A late start that ends after the queue has emptied runs nothing and is not
 * counted.
 *
 * After a failure no worker starts another suite and none is added, unless `keepGoing`; after an
 * interruption none does. An error thrown by `runOne` stops every worker from starting another
 * suite and is thrown once all have stopped. Every change of the worker count is passed to
 * `onChange` and kept in `timeline` as `{ atSeconds, active, load, … }`. Returns
 * `{ failed, stopped, timeline, maxWorkers, failedStarts }`, the failed suites in the full run's
 * order (DG-597).
 */
export async function runGrowingWorkers(
  units,
  runOne,
  {
    requested = DEFAULT_DB_WORKERS,
    readLoad = () => loadavg()[0],
    ceiling = DB_LOAD_CEILING,
    startWorker = async () => {},
    keepGoing = false,
    now = Date.now,
    every = (ms, tick) => {
      const timer = setInterval(tick, ms);
      timer.unref?.();
      return () => clearInterval(timer);
    },
    checkMs = DB_GROW_CHECK_MS,
    spacingMs = DB_GROW_SPACING_MS,
    onChange = () => {},
  } = {},
) {
  const queue = [...units];
  const most = Math.max(1, Math.min(requested, units.length));
  const failed = [];
  const timeline = [];
  const tasks = [];
  const began = now();
  let stopped = "";
  let halt = false;
  let thrown = null;
  let growing = true;
  let starting = false;
  let active = 0;
  let next = 0;
  let lastStart = began;
  let failedStarts = 0;
  const record = (entry) => {
    const stamped = {
      atSeconds: Math.round((now() - began) / 100) / 10,
      ...entry,
    };
    timeline.push(stamped);
    onChange(stamped);
  };
  const lane = async (index) => {
    try {
      while (!halt && queue.length) {
        const unit = queue.shift();
        for (const suite of unit.suites) {
          if (halt) return;
          const result = await runOne(suite, index);
          if (result.interrupted) {
            stopped ||= suite;
            halt = true;
            return;
          }
          if (result.status !== 0) {
            failed.push(suite);
            if (!keepGoing) halt = true;
          }
          grow();
        }
      }
    } catch (error) {
      halt = true;
      thrown ??= error;
    }
  };
  function grow() {
    if (halt || !growing || starting || !queue.length || active >= most) return;
    if (now() - lastStart < spacingMs) return;
    const load = readLoad();
    if (workersForLoad(requested, load, ceiling) <= active) return;
    const index = next;
    next += 1;
    starting = true;
    lastStart = now();
    tasks.push(
      (async () => startWorker(index))().then(
        () => {
          starting = false;
          // Its container is still removed with the run's others.
          if (halt || !queue.length) return;
          active += 1;
          record({ active, requested, load });
          tasks.push(lane(index));
        },
        (error) => {
          starting = false;
          growing = false;
          failedStarts += 1;
          record({
            active,
            requested,
            load,
            failedStart: index + 1,
            error: String(error?.message ?? error),
          });
        },
      ),
    );
  }
  const load = readLoad();
  const first = workersForLoad(most, load, ceiling);
  record({ active: first, requested, load });
  next = first;
  await Promise.all(
    Array.from({ length: first }, (_, index) => startWorker(index)),
  );
  active = first;
  lastStart = now();
  for (let index = 0; index < first; index += 1) tasks.push(lane(index));
  const cancel = every(checkMs, grow);
  try {
    // A lane or a late start may add tasks while the earlier ones are awaited.
    for (let at = 0; at < tasks.length; at += 1) await tasks[at];
  } finally {
    cancel();
  }
  if (thrown) throw thrown;
  return {
    failed: inRunOrder(failed),
    stopped,
    timeline,
    maxWorkers: Math.max(...timeline.map((entry) => entry.active)),
    failedStarts,
  };
}
