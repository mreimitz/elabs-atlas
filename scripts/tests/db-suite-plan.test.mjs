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
  runWorkers,
  suiteName,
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

// A stand-in for one suite run: resolves after `ms` with the given outcome, recording the moment
// it started and ended so the tests can see what ran at once.
function fakeRuns(outcomes) {
  const log = [];
  let running = 0;
  let most = 0;
  const runOne = async (suite, worker) => {
    running++;
    most = Math.max(most, running);
    log.push(`start ${suiteName(suite)} ${worker}`);
    const { ms = 5, ...result } = outcomes[suiteName(suite)] ?? {};
    await new Promise((resolve) => setTimeout(resolve, ms));
    running--;
    log.push(`end ${suiteName(suite)}`);
    if (result.throws) throw new Error(result.throws);
    return { status: 0, interrupted: false, ...result };
  };
  return { log, runOne, most: () => most };
}

test("the workers run at once, each its own suites in order", async () => {
  const plan = [
    { suites: [at("a"), at("b")] },
    { suites: [at("c")] },
    { suites: [at("d")] },
  ];
  const runs = fakeRuns({ a: { ms: 30 }, c: { ms: 30 }, d: { ms: 30 } });
  assert.deepEqual(await runWorkers(plan, runs.runOne), {
    failed: [],
    stopped: "",
  });
  assert.equal(runs.most(), 3);
  assert.ok(runs.log.indexOf("end a") < runs.log.indexOf("start b 0"));
});

test("after a failure no worker starts another suite, unless keep-going", async () => {
  const plan = [{ suites: [at("a"), at("b")] }, { suites: [at("c"), at("d")] }];
  const outcomes = { a: { ms: 5, status: 1 }, c: { ms: 30 } };
  const stopping = fakeRuns(outcomes);
  assert.deepEqual(await runWorkers(plan, stopping.runOne), {
    failed: [at("a")],
    stopped: "",
  });
  // c was already running and finishes; b and d never start.
  assert.ok(stopping.log.includes("end c"));
  assert.ok(!stopping.log.some((line) => /^start [bd]/.test(line)));
  const going = fakeRuns({ ...outcomes, d: { status: 1 } });
  assert.deepEqual(await runWorkers(plan, going.runOne, { keepGoing: true }), {
    failed: [at("a"), at("d")],
    stopped: "",
  });
  assert.ok(going.log.includes("start b 0") && going.log.includes("start d 1"));
});

test("an interruption stops every worker, even with keep-going", async () => {
  const plan = [{ suites: [at("a"), at("b")] }, { suites: [at("c"), at("d")] }];
  const runs = fakeRuns({
    a: { interrupted: true, status: 130 },
    c: { ms: 30 },
  });
  assert.deepEqual(await runWorkers(plan, runs.runOne, { keepGoing: true }), {
    failed: [],
    stopped: at("a"),
  });
  assert.ok(!runs.log.some((line) => /^start [bd]/.test(line)));
});

test("an error in one worker stops the others and is thrown once they have stopped", async () => {
  const plan = [{ suites: [at("a"), at("b")] }, { suites: [at("c"), at("d")] }];
  const runs = fakeRuns({ a: { throws: "docker gone" }, c: { ms: 30 } });
  await assert.rejects(runWorkers(plan, runs.runOne), /docker gone/);
  assert.ok(runs.log.includes("end c"));
  assert.ok(!runs.log.some((line) => /^start [bd]/.test(line)));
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
