import assert from "node:assert/strict";
import test from "node:test";
import {
  DB_FOCUSED_SECONDS,
  DB_SUITE_CHAINS,
  dbProofRunName,
  DEFAULT_DB_WORKERS,
  plannedSeconds,
  planWorkers,
  recordedDurations,
  runGrowingWorkers,
  suiteName,
  testImage,
  workerCount,
  workersForLoad,
  nativePlatform,
  POSTGRES_TEST_IMAGE,
} from "../db-suite-plan.mjs";
import { DB_SUITES } from "../db-suites.mjs";

// DG-597: the DB suites split over parallel workers, each with its own PostgreSQL container.
const at = (name) => `scripts/integration/${name}.test.mjs`;
const [STORE, IDENTITY, SEALS] = DB_SUITE_CHAINS[0];

test("the longest suites go first, each onto the worker with the least work", () => {
  const durations = { a: 10, b: 9, c: 6, d: 5, e: 4, f: 1 };
  const plan = planWorkers(["a", "b", "c", "d", "e", "f"].map(at), {
    workers: 2,
    durations,
  });
  // a(10) w0, b(9) w1, c(6) w1=15, d(5) w0=15, e(4) w0=19 (a tie takes the first), f(1) w1=16.
  assert.deepEqual(
    plan.map((worker) => worker.suites.map(suiteName)),
    [
      ["a", "d", "e"],
      ["b", "c", "f"],
    ],
  );
  assert.deepEqual(
    plan.map((worker) => worker.seconds),
    [19, 16],
  );
});

test("the store, identity and seals suites stay together, in their order, on one worker", () => {
  const selected = [STORE, IDENTITY, SEALS, at("managed-read-differential")];
  for (const workers of [1, 2, 4]) {
    const plan = planWorkers(selected, {
      workers,
      durations: { "managed-read-differential": 1, "managed-store": 0.1 },
    });
    const holder = plan.find((worker) => worker.suites.includes(STORE));
    assert.deepEqual(
      holder.suites.filter((suite) => DB_SUITE_CHAINS[0].includes(suite)),
      [STORE, IDENTITY, SEALS],
    );
  }
});

test("a worker runs its suites in the full run's order, whatever their durations", () => {
  const plan = planWorkers(DB_SUITES, { workers: 4 });
  for (const worker of plan)
    assert.deepEqual(
      worker.suites,
      [...worker.suites].sort(
        (a, b) => DB_SUITES.indexOf(a) - DB_SUITES.indexOf(b),
      ),
    );
});

test("every selected suite runs exactly once, and no more workers than suites", () => {
  const plan = planWorkers(DB_SUITES, { workers: 4 });
  assert.equal(plan.length, 4);
  assert.deepEqual(
    plan.flatMap((worker) => worker.suites).sort(),
    [...DB_SUITES].sort(),
  );
  assert.equal(planWorkers([at("managed-backup")], { workers: 4 }).length, 1);
});

test("a suite with no recorded duration counts as the median", () => {
  const plan = planWorkers([at("x"), at("y"), at("z")], {
    workers: 2,
    durations: { x: 1, y: 3, w: 2 },
  });
  // z counts 2 (the median): y(3) w0, z(2) w1, x(1) w1.
  assert.deepEqual(
    plan.map((worker) => worker.suites.map(suiteName).sort()),
    [["y"], ["x", "z"]],
  );
});

test("the recorded durations are read from the checked-in file", () => {
  // A new or renamed suite needs no entry: it counts as the median until a run records it.
  const recorded = recordedDurations();
  assert.ok(Object.keys(recorded).length > 0);
  for (const seconds of Object.values(recorded))
    assert.ok(Number.isFinite(seconds) && seconds >= 0);
});

test("the worker count comes from --workers, else ATLAS_DB_WORKERS, else the default", () => {
  assert.equal(workerCount(["node", "x", "--workers", "2"], {}), 2);
  assert.equal(workerCount(["node", "x"], { ATLAS_DB_WORKERS: "3" }), 3);
  assert.equal(workerCount(["node", "x"], {}), DEFAULT_DB_WORKERS);
  assert.equal(workerCount(["node", "x", "--workers", "0"], {}), 4);
});

// A run of runGrowingWorkers on a fake clock: each suite takes its fake `seconds` (default 100),
// the load is `loadAt(seconds since the start)`, the 30-second check is a fake interval, and the
// test moves time from one event to the next. `failStart` lists the worker indexes whose container
// does not start. Every run's worker count must only grow.
async function simulate(
  units,
  {
    outcomes = {},
    loadAt = () => 0,
    failStart = [],
    startSeconds = {},
    ...options
  } = {},
) {
  let now = 0;
  const sleeping = [];
  const intervals = [];
  const log = [];
  const runOne = async (suite, worker) => {
    const name = suiteName(suite);
    log.push({ start: name, worker, at: now / 1000 });
    const { seconds = 100, ...result } = outcomes[name] ?? {};
    await new Promise((resolve) =>
      sleeping.push({ at: now + seconds * 1000, resolve }),
    );
    log.push({ end: name, worker, at: now / 1000 });
    if (result.throws) throw new Error(result.throws);
    return { status: 0, interrupted: false, ...result };
  };
  let outcome = null;
  runGrowingWorkers(units, runOne, {
    requested: 4,
    ceiling: 12,
    now: () => now,
    readLoad: () => loadAt(now / 1000),
    startWorker: async (index) => {
      if (startSeconds[index])
        await new Promise((resolve) =>
          sleeping.push({ at: now + startSeconds[index] * 1000, resolve }),
        );
      if (failStart.includes(index))
        throw new Error(`worker ${index + 1} did not start`);
    },
    every: (ms, tick) => {
      const timer = { ms, next: now + ms, tick, on: true };
      intervals.push(timer);
      return () => {
        timer.on = false;
      };
    },
    ...options,
  }).then(
    (result) => (outcome = { result }),
    (error) => (outcome = { error }),
  );
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  for (let step = 0; step < 10_000 && !outcome; step += 1) {
    await settle();
    if (outcome) break;
    const live = intervals.filter((timer) => timer.on);
    const next = Math.min(
      ...sleeping.map((sleeper) => sleeper.at),
      ...live.map((timer) => timer.next),
    );
    assert.ok(Number.isFinite(next), "the run waits on nothing");
    now = next;
    for (const sleeper of sleeping.filter((entry) => entry.at === now)) {
      sleeping.splice(sleeping.indexOf(sleeper), 1);
      sleeper.resolve();
    }
    await settle();
    for (const timer of live.filter((entry) => entry.next === now)) {
      timer.next += timer.ms;
      if (timer.on) timer.tick();
    }
  }
  assert.ok(outcome, "the run ended");
  const timeline = outcome.result?.timeline ?? [];
  timeline.reduce((before, entry) => {
    assert.ok(entry.active >= before, "the worker count never shrinks");
    return entry.active;
  }, 0);
  return {
    ...outcome,
    log,
    steps: timeline.map((entry) => [entry.atSeconds, entry.active]),
    started: (name) => log.find((entry) => entry.start === name),
  };
}

const units = (...entries) =>
  entries.map((names) => ({
    suites: [names].flat().map(at),
    seconds: 100,
  }));

test("a run that starts with one worker under load grows to four as the load drops, a minute apart", async () => {
  const run = await simulate(units("a", "b", "c", "d", "e", "f", "g", "h"), {
    loadAt: (seconds) => (seconds < 90 ? 11 : 2),
  });
  assert.deepEqual(run.steps, [
    [0, 1],
    [90, 2],
    [150, 3],
    [210, 4],
  ]);
  assert.equal(run.result.maxWorkers, 4);
  assert.equal(run.result.failedStarts, 0);
  assert.deepEqual(run.result.failed, []);
  // Every suite ran once; a new worker takes the next suite from the one queue.
  assert.equal(run.log.filter((entry) => entry.start).length, 8);
  assert.deepEqual(
    [run.started("b"), run.started("d"), run.started("g")].map((entry) => [
      entry.worker,
      entry.at,
    ]),
    [
      [1, 90],
      [2, 150],
      [3, 210],
    ],
  );
});

test("a run under a load that stays high keeps its one worker", async () => {
  const run = await simulate(units("a", "b", "c", "d", "e", "f"), {
    loadAt: () => 11,
  });
  assert.deepEqual(run.steps, [[0, 1]]);
  assert.equal(run.result.maxWorkers, 1);
  assert.ok(run.log.every((entry) => entry.worker === 0));
  assert.equal(run.log.filter((entry) => entry.start).length, 6);
});

test("a run grows only as far as the start's own rule allows, never on load + 2 under the ceiling", async () => {
  // Started at load 9 with one worker; at 10 the start's rule still says one, though 10 + 2 is
  // under the ceiling of 12. Only at 7.5 does it allow a second, and never a third.
  const run = await simulate(units("a", "b", "c", "d", "e", "f", "g", "h"), {
    loadAt: (seconds) => (seconds < 1 ? 9 : seconds < 300 ? 10 : 7.5),
  });
  assert.deepEqual(run.steps, [
    [0, 1],
    [300, 2],
  ]);
  assert.equal(run.result.maxWorkers, 2);
  for (const entry of run.result.timeline)
    assert.ok(
      entry.active <= workersForLoad(4, entry.load, 12),
      JSON.stringify(entry),
    );
  assert.equal(run.log.filter((entry) => entry.start).length, 8);
});

test("a late worker that is ready only after the queue has emptied is not counted", async () => {
  // Worker 2 starts at 60 s and is ready at 110 s; worker 1 took the last suite at 100 s.
  const run = await simulate(units("a", "b"), {
    loadAt: (seconds) => (seconds < 1 ? 11 : 2),
    startSeconds: { 1: 50 },
  });
  assert.deepEqual(run.steps, [[0, 1]]);
  assert.equal(run.result.maxWorkers, 1);
  assert.ok(run.log.every((entry) => entry.worker === 0));
  assert.equal(run.log.filter((entry) => entry.start).length, 2);
});

test("the store, identity and seals chain runs whole on one worker while the run grows around it", async () => {
  const run = await simulate(
    [
      { suites: [at("a")], seconds: 70 },
      { suites: [STORE, IDENTITY, SEALS], seconds: 90 },
      ...units("b", "c", "d", "e", "f", "g", "h"),
    ],
    {
      loadAt: (seconds) => (seconds < 1 ? 11 : 2),
      outcomes: {
        a: { seconds: 70 },
        [suiteName(STORE)]: { seconds: 30 },
        [suiteName(IDENTITY)]: { seconds: 30 },
        [suiteName(SEALS)]: { seconds: 30 },
      },
    },
  );
  // Workers start at 60 (it takes the chain), 120 (during the chain) and 180 (after it).
  assert.deepEqual(run.steps, [
    [0, 1],
    [60, 2],
    [120, 3],
    [180, 4],
  ]);
  const chain = [STORE, IDENTITY, SEALS].map(suiteName);
  const onChainWorker = run.log.filter(
    (entry) => entry.worker === run.started(chain[0]).worker,
  );
  const first = onChainWorker.findIndex((entry) => entry.start === chain[0]);
  assert.deepEqual(
    onChainWorker
      .slice(first, first + 6)
      .map((entry) => entry.start ?? entry.end),
    [chain[0], chain[0], chain[1], chain[1], chain[2], chain[2]],
  );
  assert.equal(run.started(chain[0]).at, 60);
  assert.equal(run.log.find((entry) => entry.end === chain[2]).at, 150);
});

test("a rising load never stops a running worker", async () => {
  const run = await simulate(units("a", "b", "c", "d", "e", "f"), {
    requested: 2,
    loadAt: (seconds) => (seconds < 1 ? 2 : 14),
  });
  assert.deepEqual(run.steps, [[0, 2]]);
  // Both workers keep taking suites until the queue is empty.
  assert.deepEqual(
    run.log.filter((entry) => entry.start).map((entry) => entry.worker),
    [0, 1, 0, 1, 0, 1],
  );
});

test("after a failure no worker starts another suite and none is added, unless keep-going", async () => {
  const outcomes = { a: { seconds: 30, status: 1 }, d: { status: 1 } };
  const loadAt = (seconds) => (seconds < 1 ? 7 : 2);
  const stopping = await simulate(units("a", "b", "c", "d", "e"), {
    outcomes,
    loadAt,
  });
  assert.deepEqual(stopping.result.failed, [at("a")]);
  assert.equal(stopping.result.stopped, "");
  assert.deepEqual(stopping.steps, [[0, 2]]);
  // b was already running and finishes; c, d and e never start.
  assert.ok(stopping.log.some((entry) => entry.end === "b"));
  assert.deepEqual(
    stopping.log.filter((entry) => entry.start).map((entry) => entry.start),
    ["a", "b"],
  );
  const going = await simulate(units("a", "b", "c", "d", "e", "f", "g"), {
    outcomes,
    loadAt,
    keepGoing: true,
  });
  assert.deepEqual(going.result.failed, [at("a"), at("d")]);
  assert.deepEqual(going.steps, [
    [0, 2],
    [60, 3],
    [120, 4],
  ]);
  assert.equal(going.log.filter((entry) => entry.start).length, 7);
});

test("an interruption stops every worker and the growth, even with keep-going", async () => {
  const run = await simulate(units("a", "b", "c", "d"), {
    outcomes: { a: { seconds: 30, interrupted: true, status: 130 } },
    loadAt: (seconds) => (seconds < 1 ? 7 : 2),
    keepGoing: true,
  });
  assert.equal(run.result.stopped, at("a"));
  assert.deepEqual(run.result.failed, []);
  assert.deepEqual(run.steps, [[0, 2]]);
  assert.deepEqual(
    run.log.filter((entry) => entry.start).map((entry) => entry.start),
    ["a", "b"],
  );
});

test("a late worker that does not start is recorded and ends the growth; the run goes on", async () => {
  const run = await simulate(units("a", "b", "c", "d", "e", "f"), {
    loadAt: (seconds) => (seconds < 1 ? 11 : 2),
    failStart: [1],
  });
  assert.deepEqual(run.result.failed, []);
  assert.equal(run.result.failedStarts, 1);
  assert.equal(run.result.maxWorkers, 1);
  assert.deepEqual(run.result.timeline.slice(1), [
    {
      atSeconds: 60,
      active: 1,
      requested: 4,
      load: 2,
      failedStart: 2,
      error: "worker 2 did not start",
    },
  ]);
  assert.ok(run.log.every((entry) => entry.worker === 0));
  assert.equal(run.log.filter((entry) => entry.start).length, 6);
});

test("a first worker that does not start fails the run before any suite", async () => {
  const run = await simulate(units("a", "b"), { failStart: [0] });
  assert.match(run.error.message, /worker 1 did not start/);
  assert.deepEqual(run.log, []);
});

test("the 30-second check adds a worker while every running suite is still long", async () => {
  const run = await simulate(units("a", "b", "c"), {
    outcomes: { a: { seconds: 600 } },
    loadAt: (seconds) => (seconds < 1 ? 11 : 2),
  });
  // No suite ends before 600 s; the timer alone starts workers at 60 and 120.
  assert.deepEqual(run.steps, [
    [0, 1],
    [60, 2],
    [120, 3],
  ]);
  assert.equal(run.started("b").at, 60);
  assert.equal(run.log.find((entry) => entry.end === "a").at, 600);
});

test("no more workers start than there are units", async () => {
  const run = await simulate(units("a", "b"), { loadAt: () => 0 });
  assert.deepEqual(run.steps, [[0, 2]]);
});

test("an error in one worker stops the others and is thrown once they have stopped", async () => {
  const run = await simulate(units("a", "b", "c", "d"), {
    requested: 2,
    outcomes: { a: { seconds: 10, throws: "docker gone" } },
  });
  assert.match(run.error.message, /docker gone/);
  assert.ok(run.log.some((entry) => entry.end === "b"));
  assert.deepEqual(
    run.log.filter((entry) => entry.start).map((entry) => entry.start),
    ["a", "b"],
  );
});

test("the worker count shrinks with the load, about 2 of load per worker, never below 1", () => {
  assert.equal(workersForLoad(4, 2, 12), 4);
  assert.equal(workersForLoad(4, 5, 12), 3);
  assert.equal(workersForLoad(4, 7.5, 12), 2);
  assert.equal(workersForLoad(4, 9, 12), 1);
  assert.equal(workersForLoad(4, 14, 12), 1);
  assert.equal(workersForLoad(2, 0, 12), 2);
});

test("the test image is postgres 16.16's index digest; the platform is the machine's own", () => {
  assert.match(POSTGRES_TEST_IMAGE, /^postgres@sha256:[0-9a-f]{64}$/);
  assert.equal(nativePlatform("arm64"), "linux/arm64");
  assert.equal(nativePlatform("x64"), "linux/amd64");
});

test("DG-597 M2: a run takes the pinned image in the machine's own build; a measurement takes a local image as it is", () => {
  const native = {
    Id: "sha256:native",
    Architecture: "arm64",
    RepoDigests: [POSTGRES_TEST_IMAGE],
  };
  const run = testImage(native, { platform: "linux/arm64" });
  assert.equal(run.digest, POSTGRES_TEST_IMAGE);
  assert.equal(run.runPlatform, "linux/arm64");
  assert.deepEqual(run.evidence, {
    imageDigest: POSTGRES_TEST_IMAGE,
    imageId: "sha256:native",
    platform: "linux/arm64",
    architecture: "arm64",
    emulated: false,
  });
  // A normal run refuses an emulated build or a missing image (the runner pulls first).
  assert.throws(
    () =>
      testImage(
        { ...native, Architecture: "amd64" },
        { platform: "linux/arm64" },
      ),
    /for linux\/arm64 required/,
  );
  assert.throws(() => testImage(null), /required/);
  assert.throws(
    () =>
      testImage({ ...native, RepoDigests: [] }, { platform: "linux/arm64" }),
    /digest required/,
  );

  // A measurement runs the emulated tag as it is, under its own index digest.
  const tagged = `postgres@sha256:${"c".repeat(64)}`;
  const emulated = testImage(
    { Id: "sha256:amd", Architecture: "amd64", RepoDigests: [tagged] },
    { ref: "postgres:16", platform: "linux/arm64", measure: true },
  );
  assert.equal(emulated.digest, tagged);
  assert.equal(emulated.runPlatform, "linux/amd64");
  assert.equal(emulated.evidence.emulated, true);
  assert.equal(emulated.evidence.measurement, true);
  assert.equal(emulated.evidence.imageRef, "postgres:16");
  assert.throws(
    () => testImage(null, { ref: "postgres:16", measure: true }),
    /not on this machine; a measurement never pulls/,
  );
  assert.throws(
    () =>
      testImage(
        { Id: "sha256:x", Architecture: "amd64", RepoDigests: [] },
        { ref: "postgres:16", measure: true },
      ),
    /digest required/,
  );
});

test("a focused DB run is capped by its planned time, not by its suite count", () => {
  // Twenty 25-second suites on 4 workers plan at 125 s: focused, though more than eight.
  const many = Array.from({ length: 20 }, (_, i) => `s${i}`);
  const durations = Object.fromEntries(many.map((name) => [name, 25]));
  assert.equal(plannedSeconds(many.map(at), { workers: 4, durations }), 125);
  assert.equal(dbProofRunName(many, { workers: 4, durations }), null);
  // One worker: 500 s, still under the cap.
  assert.equal(dbProofRunName(many, { workers: 1, durations }), null);
  // Two suites longer than the cap together on one worker: a proof run, named with its plan.
  const long = { x: DB_FOCUSED_SECONDS, y: 60 };
  assert.match(
    dbProofRunName(["x", "y"], { workers: 1, durations: long }),
    /^`pnpm gate --db` with 2 suites, planned at 11 min on 1 workers \(more than 10\)$/,
  );
  // The same two on two workers fit.
  assert.equal(
    dbProofRunName(["x", "y"], { workers: 2, durations: long }),
    null,
  );
});
