import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BEFORE_IMAGE,
  imagePreflight,
  parseTimingArgs,
  runTiming,
  SELF_STARTING_SUITES,
  summarizeTiming,
  timingMarkdown,
  timingPreflight,
  timingRuns,
  timingSample,
  TIMING_LONG_LIMIT_SECONDS,
  waitForLoad,
} from "../db-image-timing.mjs";
import {
  DB_SUITE_CHAINS,
  POSTGRES_TEST_IMAGE,
  recordedDurations,
  suiteName,
} from "../db-suite-plan.mjs";
import { DB_SUITES } from "../db-suites.mjs";

// DG-597 milestone 2: the night job that times the DB suites on the emulated and the native
// PostgreSQL build. Everything here runs on injected inputs; nothing starts Docker.

test("arguments: two rounds and five migrations by default; bad values refused", () => {
  const options = parseTimingArgs([]);
  assert.equal(options.rounds, 2);
  assert.equal(options.migrations, 5);
  assert.equal(options.loadWaitMs, 15 * 60_000);
  assert.equal(options.json, undefined);
  assert.equal(options.before, "postgres:16");
  assert.equal(options.after, POSTGRES_TEST_IMAGE);
  const set = parseTimingArgs([
    "--rounds",
    "3",
    "--json",
    "/tmp/x.json",
    "--migrations",
    "2",
    "--load-wait-minutes",
    "5",
  ]);
  assert.deepEqual(
    [set.rounds, set.json, set.migrations, set.loadWaitMs],
    [3, "/tmp/x.json", 2, 5 * 60_000],
  );
  for (const bad of [
    ["--rounds", "0"],
    ["--rounds", "6"],
    ["--rounds", "two"],
    ["--migrations", "1.5"],
    ["--json"],
    ["--json", "--rounds"],
  ])
    assert.throws(() => parseTimingArgs(bad), /--/, bad.join(" "));
});

test("runs alternate before and after, each round its before run first", () => {
  assert.deepEqual(
    timingRuns(2).map((run) => [run.round, run.side, run.image]),
    [
      [1, "before", BEFORE_IMAGE],
      [1, "after", POSTGRES_TEST_IMAGE],
      [2, "before", BEFORE_IMAGE],
      [2, "after", POSTGRES_TEST_IMAGE],
    ],
  );
});

test("the sample: 4 long suites, 4 near the median, 4 migrations, never the shared-database chain", () => {
  const durations = recordedDurations();
  const sample = timingSample(DB_SUITES, durations);
  assert.equal(sample.length, 12);
  assert.equal(new Set(sample).size, 12);
  const chain = DB_SUITE_CHAINS.flat().map(suiteName);
  assert.ok(sample.every((name) => !chain.includes(name)));
  assert.equal(sample.filter((name) => name.endsWith("-migration")).length, 4);
  assert.ok(
    sample.every((name) => durations[name] < TIMING_LONG_LIMIT_SECONDS),
  );
  // In the full run's order.
  const order = DB_SUITES.map(suiteName);
  assert.deepEqual(
    sample,
    [...sample].sort((a, b) => order.indexOf(a) - order.indexOf(b)),
  );

  // On made-up durations: which suites are picked.
  const at = (name) => `scripts/integration/${name}.test.mjs`;
  const made = {
    huge: 400,
    l1: 140,
    l2: 120,
    l3: 100,
    l4: 90,
    l5: 80,
    ...Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`m${i}`, 10 + i]),
    ),
    "a-migration": 9,
    "b-migration": 8,
    "c-migration": 7,
    "d-migration": 6,
    "e-migration": 1,
    [suiteName(DB_SUITE_CHAINS[0][0])]: 500,
  };
  const picked = timingSample(Object.keys(made).map(at), made);
  assert.deepEqual(
    new Set(picked),
    new Set([
      "l1",
      "l2",
      "l3",
      "l4",
      // The rest after the long ones, longest first: huge, l5, m8 … m0. Its middle entry is m5
      // (15 s); the nearest to it are m5, then m4 and m6, then m3 (a tie goes by name).
      "m5",
      "m4",
      "m6",
      "m3",
      "a-migration",
      "b-migration",
      "c-migration",
      "d-migration",
    ]),
  );
  assert.throws(
    () => timingSample(["l1", "a-migration"].map(at), made),
    /needs 12 suites, found/,
  );

  // A suite that starts its own PostgreSQL is never picked, even as the longest under the limit.
  const own = "managed-workflow-read-models";
  assert.ok(SELF_STARTING_SUITES.includes(own));
  assert.deepEqual(
    new Set(
      timingSample([...Object.keys(made), own].map(at), {
        ...made,
        [own]: 145,
      }),
    ),
    new Set(picked),
  );
  assert.ok(sample.every((name) => !SELF_STARTING_SUITES.includes(name)));
});

test("every DB suite that runs a PostgreSQL container of its own is left out of the sample by name", () => {
  // A suite, or a helper it imports from its own folder, with `docker([ "run", …` or
  // `"docker", [ "run", …`. The shared-database chain is left out of the sample anyway.
  const root = new URL("../../", import.meta.url);
  const startsOne = /(docker\(\[|"docker",\s*\[)\s*"run",/;
  const read = (path) => {
    try {
      return readFileSync(new URL(path, root), "utf8");
    } catch {
      return "";
    }
  };
  const chain = new Set(DB_SUITE_CHAINS.flat());
  const starts = DB_SUITES.filter((suite) => {
    const text = read(suite);
    const helpers = [...text.matchAll(/from "\.\/([^"]+\.mjs)"/g)].map(
      ([, path]) => read(`scripts/integration/${path}`),
    );
    return [text, ...helpers].some((source) => startsOne.test(source));
  });
  assert.ok(
    starts.some((suite) => chain.has(suite)),
    "the scan finds the seals suite, which starts its own clusters",
  );
  assert.deepEqual(
    starts
      .filter((suite) => !chain.has(suite))
      .map(suiteName)
      .sort(),
    [...SELF_STARTING_SUITES].sort(),
  );
});

test("preflight: both images must be here, the old one amd64, the new one native, nothing pulled", () => {
  const registry = `postgres@sha256:${"a".repeat(64)}`;
  const images = {
    [BEFORE_IMAGE]: { Architecture: "amd64", RepoDigests: [registry] },
    [POSTGRES_TEST_IMAGE]: {
      Architecture: "arm64",
      RepoDigests: [POSTGRES_TEST_IMAGE],
    },
  };
  const inspect = (found) => (ref) => found[ref] ?? null;
  assert.deepEqual(
    imagePreflight(inspect(images), { platform: "linux/arm64" }),
    [],
  );
  const refused = (found, platform = "linux/arm64") =>
    imagePreflight(inspect(found), { platform }).join("\n");
  assert.match(
    refused({ ...images, [BEFORE_IMAGE]: undefined }),
    /postgres:16 is not on this machine; the timing never pulls it/,
  );
  assert.match(
    refused({ ...images, [BEFORE_IMAGE]: { Architecture: "arm64" } }),
    /the comparison needs its amd64 build/,
  );
  for (const RepoDigests of [
    undefined,
    [],
    ["atlas/local-postgres:16"],
    // A digest the runner's full pattern refuses, though its prefix looks right.
    ["postgres@sha256:abc"],
    [`postgres@sha256:${"A".repeat(64)}`],
  ])
    assert.match(
      refused({
        ...images,
        [BEFORE_IMAGE]: { Architecture: "amd64", RepoDigests },
      }),
      /postgres:16 is here without a postgres@sha256: registry digest/,
    );
  assert.match(
    refused({ ...images, [POSTGRES_TEST_IMAGE]: undefined }),
    /postgres@sha256:[0-9a-f]{64} is not on this machine/,
  );
  assert.match(
    refused({
      ...images,
      [POSTGRES_TEST_IMAGE]: { Architecture: "amd64", RepoDigests: [] },
    }),
    /the comparison needs linux\/arm64/,
  );
  assert.match(
    refused({
      ...images,
      [POSTGRES_TEST_IMAGE]: { Architecture: "arm64", RepoDigests: [] },
    }),
    /without its pinned digest/,
  );
  assert.match(
    refused(
      {
        ...images,
        [POSTGRES_TEST_IMAGE]: {
          Architecture: "amd64",
          RepoDigests: [POSTGRES_TEST_IMAGE],
        },
      },
      "linux/amd64",
    ),
    /nothing to compare/,
  );
});

test("a refusal before any run exits 2, never 1 (the code of a failed run)", () => {
  const registry = `postgres@sha256:${"a".repeat(64)}`;
  const images = {
    [BEFORE_IMAGE]: { Architecture: "amd64", RepoDigests: [registry] },
    [POSTGRES_TEST_IMAGE]: {
      Architecture: "arm64",
      RepoDigests: [POSTGRES_TEST_IMAGE],
    },
  };
  const asked = [];
  const check = (argv, found = images, extra = {}) =>
    timingPreflight(argv, {
      inspect: (ref) => {
        asked.push(ref);
        return found[ref] ?? null;
      },
      platform: "linux/arm64",
      ...extra,
    });
  const ok = check(["--rounds", "2"]);
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.options.rounds, 2);
  assert.equal(ok.sample.length, 12);

  const kinds = {
    "a bad argument": () => check(["--rounds", "0"]),
    "a bad --json": () => check(["--json"]),
    "the old image missing": () =>
      check([], { ...images, [BEFORE_IMAGE]: undefined }),
    "the old image in the wrong build": () =>
      check([], { ...images, [BEFORE_IMAGE]: { Architecture: "arm64" } }),
    "the old image without a registry digest": () =>
      check([], {
        ...images,
        [BEFORE_IMAGE]: { Architecture: "amd64", RepoDigests: [] },
      }),
    "the pinned image missing": () =>
      check([], { ...images, [POSTGRES_TEST_IMAGE]: undefined }),
    "the pinned image in the wrong build": () =>
      check([], {
        ...images,
        [POSTGRES_TEST_IMAGE]: {
          Architecture: "amd64",
          RepoDigests: [POSTGRES_TEST_IMAGE],
        },
      }),
    "an amd64 machine": () => check([], images, { platform: "linux/amd64" }),
    "a sample short of 12 suites": () =>
      check([], images, { suites: DB_SUITES.slice(0, 3) }),
  };
  for (const [kind, refuse] of Object.entries(kinds)) {
    const result = refuse();
    assert.equal(result.exitCode, 2, kind);
    assert.ok(result.refusals.length > 0, kind);
    assert.equal(result.options, undefined, kind);
  }
  // A bad argument refuses before Docker is asked about any image.
  asked.length = 0;
  check(["--load-wait-minutes", "x"]);
  assert.deepEqual(asked, []);
});

test("the script itself exits 2 on a bad argument, before any lock or Docker call", () => {
  const script = fileURLToPath(
    new URL("../db-image-timing.mjs", import.meta.url),
  );
  const result = spawnSync(process.execPath, [script, "--rounds", "9"], {
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, PATH: "" },
  });
  assert.equal(result.status, 2, result.stderr);
  assert.match(
    result.stderr,
    /DB image timing: --rounds takes a whole number from 1 to 5/,
  );
});

test("the load wait: below the limit at once, after a drop, or not within the bound", async () => {
  const clock = (loads) => {
    let now = 0;
    const sleeps = [];
    return {
      sleeps,
      options: {
        readLoad: () => loads(now / 1000),
        now: () => now,
        sleep: async (ms) => {
          sleeps.push(ms);
          now += ms;
        },
        stepMs: 30_000,
        waitMs: 120_000,
      },
    };
  };
  const quiet = clock(() => 3);
  assert.deepEqual(await waitForLoad(quiet.options), {
    ok: true,
    load: 3,
    waitedSeconds: 0,
  });
  const dropping = clock((seconds) => (seconds < 60 ? 9 : 7.9));
  assert.deepEqual(await waitForLoad(dropping.options), {
    ok: true,
    load: 7.9,
    waitedSeconds: 60,
  });
  // Exactly 8 is not below the limit.
  const busy = clock(() => 8);
  const expired = await waitForLoad(busy.options);
  assert.deepEqual(expired, { ok: false, load: 8, waitedSeconds: 120 });
  assert.deepEqual(busy.sleeps, [30_000, 30_000, 30_000, 30_000]);
});

const passed = (seconds) => ({
  code: 0,
  suites: {
    a: { status: "passed", seconds },
    b: { status: "passed", seconds },
  },
  migrations: [seconds / 10, seconds / 10],
  seconds: seconds * 2,
  evidence: { platform: "linux/test", measurement: true },
});

test("a run whose load wait expires is skipped with its round; a skipped round is never counted", async () => {
  // Round 1: both measured. Round 2: the before run's wait expires, so its after run never starts.
  const waits = [
    { ok: true, load: 3, waitedSeconds: 0 },
    { ok: true, load: 4, waitedSeconds: 10 },
    { ok: false, load: 9.5, waitedSeconds: 900 },
  ];
  const ran = [];
  const results = await runTiming(timingRuns(2), {
    wait: async () => waits.shift(),
    runOne: async (run) => {
      ran.push(`${run.round}:${run.side}`);
      return passed(run.side === "before" ? 30 : 10);
    },
  });
  assert.deepEqual(ran, ["1:before", "1:after"]);
  assert.deepEqual(
    results.map((result) => [result.round, result.side, result.status]),
    [
      [1, "before", "measured"],
      [1, "after", "measured"],
      [2, "before", "skipped"],
      [2, "after", "skipped"],
    ],
  );
  assert.match(results[2].reason, /stayed at 9\.5 \(limit 8\) for 900 s/);
  const summary = summarizeTiming(results);
  assert.equal(summary.measuredRounds, 1);
  assert.deepEqual(summary.skippedRounds, [2]);
  assert.deepEqual(summary.suiteSecondsMedian, { before: 60, after: 20 });
  assert.equal(summary.speedup, 3);
  assert.deepEqual(summary.migrationSecondsMedian, { before: 3, after: 1 });
  assert.match(timingMarkdown(summary, results), /skipped rounds: 2/);
});

test("an after run that is skipped leaves its measured before run uncounted", async () => {
  const waits = [
    { ok: true, load: 3, waitedSeconds: 0 },
    { ok: false, load: 12, waitedSeconds: 900 },
  ];
  const results = await runTiming(timingRuns(1), {
    wait: async () => waits.shift(),
    runOne: async () => passed(30),
  });
  assert.equal(results[0].status, "measured");
  assert.equal(results[0].counted, false);
  assert.equal(results[1].status, "skipped");
  const summary = summarizeTiming(results);
  assert.equal(summary.measuredRounds, 0);
  assert.equal(summary.speedup, null);
  assert.match(
    timingMarkdown(summary, results),
    /No round was measured: nothing is compared\./,
  );
});

test("a failed suite or runner exit marks the run failed, never measured", async () => {
  const results = await runTiming(timingRuns(1), {
    wait: async () => ({ ok: true, load: 1, waitedSeconds: 0 }),
    runOne: async (run) =>
      run.side === "before"
        ? { ...passed(30), suites: { a: { status: "failed", seconds: 3 } } }
        : { ...passed(10), code: 1 },
  });
  assert.deepEqual(
    results.map((result) => result.status),
    ["failed", "failed"],
  );
  const summary = summarizeTiming(results);
  assert.equal(summary.failedRuns, 2);
  assert.equal(summary.measuredRounds, 0);
});
