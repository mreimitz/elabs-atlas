// DG-246: the browser walk's step selection (`--only`, `--from`, declared needs) and the gate's
// rerun command for the steps a walk's log names as failed.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import test from "node:test";
import {
  rerunArgs,
  walkRerun,
  WALK_FAILED_STEPS,
  walkShardsAsked,
} from "../gate-plan.mjs";
import {
  parseShard,
  selectSteps,
  shardLimit,
  shardsForLoad,
  shardSteps,
  sliceLoad,
  waitForShardRoom,
  WALK_LOAD_CEILING,
  walkLoadCeiling,
  walkProofRun,
} from "./helpers/walk-steps.mjs";

const steps = [
  { name: "beaWalk" },
  { name: "keysWalk" },
  { name: "parityWalk", needs: ["keysWalk"] },
  { name: "explorerWalk" },
  { name: "laterWalk", needs: ["parityWalk"] },
];
const names = (selection) => selection.steps.map((step) => step.name);

test("no selection runs every step in order", () => {
  const selection = selectSteps(steps);
  assert.deepEqual(
    names(selection),
    steps.map((step) => step.name),
  );
  assert.deepEqual(selection.added, []);
});

test("--only runs the named steps in walk order, whatever order they were given in", () => {
  assert.deepEqual(
    names(selectSteps(steps, { only: ["explorerWalk", "beaWalk"] })),
    ["beaWalk", "explorerWalk"],
  );
});

test("a selected step's needs run first, transitively, and are reported", () => {
  const selection = selectSteps(steps, { only: ["laterWalk"] });
  assert.deepEqual(names(selection), ["keysWalk", "parityWalk", "laterWalk"]);
  assert.deepEqual(selection.added, [
    { step: "parityWalk", for: "laterWalk" },
    { step: "keysWalk", for: "parityWalk" },
  ]);
});

test("--from runs that step and every later one, with needs from before it", () => {
  assert.deepEqual(names(selectSteps(steps, { from: "parityWalk" })), [
    "keysWalk",
    "parityWalk",
    "explorerWalk",
    "laterWalk",
  ]);
});

test("an unknown step is refused with the list of steps", () => {
  assert.throws(
    () => selectSteps(steps, { only: ["explorer"] }),
    /Unknown walk step explorer\. The steps, in order:\n {2}beaWalk\n/,
  );
  assert.throws(
    () => selectSteps(steps, { from: "nope" }),
    /Unknown walk step nope/,
  );
  assert.throws(
    () => selectSteps(steps, { only: ["beaWalk"], from: "keysWalk" }),
    /cannot be combined/,
  );
});

test("a need that is no earlier step is a mistake in the walk", () => {
  assert.throws(
    () => selectSteps([{ name: "a", needs: ["b"] }, { name: "b" }]),
    /a needs b, which is no earlier step/,
  );
});

test("the rerun arguments replace --only and --from and keep the rest", () => {
  assert.deepEqual(
    rerunArgs(
      ["--origin", "http://localhost:6181", "--only", "x", "--from=y"],
      ["a", "b"],
    ),
    ["--origin", "http://localhost:6181", "--only", "a,b"],
  );
  assert.deepEqual(rerunArgs(["--only=x"], ["a"]), ["--only", "a"]);
  // DG-597: a failed step reruns on its own, not in the slice it ran in.
  assert.deepEqual(
    rerunArgs(["--shard", "2/3", "--shards=3", "--shard=1/2"], ["a"]),
    ["--shards=3", "--only", "a"],
  );
});

const timed = (list) => list.map(([name, needs]) => ({ name, needs }));
const slices = (list, count, seconds) =>
  Array.from({ length: count }, (_, at) =>
    names(shardSteps(list, { index: at + 1, count }, seconds)),
  );

test("DG-597: --shard takes i/n with n up to 8", () => {
  assert.deepEqual(parseShard("2/3"), { index: 2, count: 3 });
  assert.deepEqual(parseShard("1/1"), { index: 1, count: 1 });
  for (const text of ["0/2", "3/2", "1/9", "x", "1/", "/2", "1/2/3"])
    assert.throws(() => parseShard(text), /--shard takes i\/n/, text);
});

test("DG-597: the slices cover every step once, in walk order, balanced by recorded time", () => {
  const list = timed([["a"], ["b"], ["c"], ["d"], ["e"]]);
  const seconds = { a: 10, b: 10, c: 10, d: 10, e: 40 };
  assert.deepEqual(slices(list, 2, seconds), [["a", "b", "c", "d"], ["e"]]);
  assert.deepEqual(slices(list, 3, { a: 30, b: 10, c: 10, d: 10, e: 30 }), [
    ["a"],
    ["b", "c", "d"],
    ["e"],
  ]);
  assert.equal(shardSteps(list, { index: 1, count: 2 }, seconds).longest, 40);
  assert.deepEqual(slices(list, 1, seconds), [["a", "b", "c", "d", "e"]]);
});

test("DG-597: a step and the step it needs run in one slice, even when that is less balanced", () => {
  const list = timed([["a"], ["keys"], ["parity", ["keys"]], ["d"]]);
  const seconds = { a: 10, keys: 10, parity: 10, d: 10 };
  const cut = slices(list, 2, seconds);
  assert.deepEqual(cut.flat(), ["a", "keys", "parity", "d"]);
  assert.ok(
    cut.some((slice) => slice.includes("keys") && slice.includes("parity")),
    JSON.stringify(cut),
  );
  // Only two places to cut are left, so four slices are refused, not made unsafe.
  assert.equal(shardLimit(list, 4), 3);
  assert.equal(shardLimit(list, 2), 2);
  assert.throws(
    () => shardSteps(list, { index: 1, count: 4 }, seconds),
    /4 selected steps cut into at most 3 slices, not 4/,
  );
});

test("DG-597: a step without a recorded time counts as the median of those with one", () => {
  const list = timed([["a"], ["b"], ["new"], ["c"]]);
  // Median of 10, 10, 50 is 10: [a, b] 20 | [new, c] 60 would be worse than [a, b, new] 30 | [c] 50.
  assert.deepEqual(slices(list, 2, { a: 10, b: 10, c: 50 }), [
    ["a", "b", "new"],
    ["c"],
  ]);
});

test("DG-597: a parallel walk is a proof run; one slice of it is a focused run", () => {
  assert.equal(walkShardsAsked(["--shards", "3", "--only", "a"]), 3);
  assert.equal(walkShardsAsked(["--only", "a", "--shards=2"]), 2);
  assert.equal(walkShardsAsked(["--shard", "1/2", "--only", "a"]), 1);
  assert.equal(walkShardsAsked([]), 1);
  assert.match(
    walkProofRun({ only: ["a"], shards: 2 }),
    /parallel browser walk \(--shards 2\)/,
  );
  assert.equal(walkProofRun({ only: ["a"], shards: 1 }), null);
  assert.equal(walkProofRun({ only: ["a"] }), null);
  assert.equal(walkProofRun({ only: ["a"], shards: undefined }), null);
  assert.equal(walkProofRun({}), "The whole browser walk");
  assert.match(walkProofRun({ from: "keysWalk" }), /from keysWalk on/);
});

test("DG-597: a parallel walk starts no more slices than fit below the load ceiling", () => {
  // Each slice is about three of load; the ceiling is 12; at least one slice always runs.
  assert.equal(shardsForLoad(3, 0, 12), 3);
  assert.equal(shardsForLoad(8, 0, 12), 4);
  assert.equal(shardsForLoad(3, 4, 12), 2);
  assert.equal(shardsForLoad(3, 9, 12), 1);
  assert.equal(shardsForLoad(8, 20, 12), 1);
  assert.equal(shardsForLoad(1, 0, 12), 1);
});

test("DG-597: the slice ceiling is the machine's core count, so other sessions' idle load leaves room for 3 slices", () => {
  // The two nights a fixed ceiling of 12 cut short: 2026-12-18 started 1 of 3 at load 6.7,
  // 2026-12-20 started 2 of 3 at a load from 3 to 6. With 16 cores both start all 3.
  const ceiling = walkLoadCeiling({ env: {}, cores: 16 });
  assert.equal(ceiling, 16);
  assert.equal(shardsForLoad(3, 6.7, ceiling), 3);
  assert.equal(shardsForLoad(3, 5.9, ceiling), 3);
  assert.equal(shardsForLoad(3, 3, ceiling), 3);
  // The machine still bounds it: a busy machine gets fewer, a small one (a 4-core CI runner) one.
  assert.equal(shardsForLoad(3, 9, ceiling), 2);
  assert.equal(shardsForLoad(3, 12, ceiling), 1);
  const small = walkLoadCeiling({ env: {}, cores: 4 });
  assert.equal(shardsForLoad(3, 0, small), 1);
  // The setting still overrides it.
  assert.equal(
    walkLoadCeiling({ env: { ATLAS_WALK_LOAD_CEILING: "12" }, cores: 16 }),
    12,
  );
  // The walk's own ceiling is this machine's core count unless the setting names one.
  if (!Number(process.env.ATLAS_WALK_LOAD_CEILING))
    assert.equal(WALK_LOAD_CEILING, availableParallelism());
});

test("the gate reads the last failed-steps line of a walk's log", () => {
  const log = [
    "FAIL something",
    `${WALK_FAILED_STEPS} old`,
    `${WALK_FAILED_STEPS} explorerWalk, historyWalk`,
    "0/3 checks passed",
  ].join("\n");
  assert.deepEqual(walkRerun(log, ["--origin", "http://localhost:6181"]), {
    steps: ["explorerWalk", "historyWalk"],
    command:
      "pnpm gate --walk -- --origin http://localhost:6181 --only explorerWalk,historyWalk",
  });
  assert.equal(walkRerun("FAIL hosted mode started\n", []), null);
});

/** A fake clock and load for the shard wait: each sleep advances the clock and reads the next load. */
function machine(loads) {
  let clock = 0;
  let at = 0;
  const sleeps = [];
  return {
    now: () => clock,
    load: () => loads[Math.min(at, loads.length - 1)],
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
      at += 1;
    },
    sleeps,
  };
}

test("DG-597 r1: a sharded walk waits for room for every slice before it starts", async () => {
  // Load 9 leaves room for one slice of three; at 2.5 all three fit (each about 3, ceiling 12).
  const fake = machine([9, 9, 6, 2.5]);
  const lines = [];
  const plan = await waitForShardRoom(3, {
    ...fake,
    ceiling: 12,
    pollMs: 15_000,
    waitMs: 20 * 60_000,
    log: (line) => lines.push(line),
  });
  assert.deepEqual(plan, {
    requested: 3,
    started: 3,
    allFit: true,
    waitedSeconds: 45,
    loadAtStart: 2.5,
    ceiling: 12,
  });
  assert.deepEqual(fake.sleeps, [15_000, 15_000, 15_000]);
  assert.equal(lines.length, 1, "one waiting line per minute");
  assert.match(lines[0], /room for 3 slices: 1 fit at load 9\.0/);
});

test("DG-597 r1: after 20 minutes without room it starts with what fits and says so", async () => {
  const fake = machine([7.5]);
  const plan = await waitForShardRoom(3, {
    ...fake,
    ceiling: 12,
    pollMs: 15_000,
    waitMs: 20 * 60_000,
  });
  assert.equal(plan.started, 1);
  assert.equal(plan.allFit, false);
  assert.equal(plan.waitedSeconds, 1200);
  assert.equal(fake.sleeps.length, 80);
  assert.ok(fake.sleeps.every((ms) => ms === 15_000));
});

test("DG-597 r1: with room at once there is no wait", async () => {
  const fake = machine([1]);
  const plan = await waitForShardRoom(2, { ...fake, ceiling: 12 });
  assert.equal(plan.started, 2);
  assert.equal(plan.waitedSeconds, 0);
  assert.deepEqual(fake.sleeps, []);
});

test("DG-597: when the slices can never fit, it starts at once and says why", async () => {
  // 4 cores: the ceiling is 4, room for one slice of three even at load 0, so waiting for
  // three slices could only end at the 20-minute limit.
  const ceiling = walkLoadCeiling({ env: {}, cores: 4 });
  assert.equal(ceiling, 4);
  const fake = machine([0.5]);
  const lines = [];
  const plan = await waitForShardRoom(3, {
    ...fake,
    ceiling,
    pollMs: 15_000,
    waitMs: 20 * 60_000,
    log: (line) => lines.push(line),
  });
  assert.deepEqual(fake.sleeps, [], "no wait");
  assert.equal(plan.started, 1);
  assert.equal(plan.allFit, false);
  assert.equal(plan.waitedSeconds, 0);
  assert.equal(lines.length, 1);
  assert.match(
    lines[0],
    /3 slices never fit below the ceiling 4 \(at most 1 at load 0/,
  );
});

test("DG-597 r2: a slice start records the load before it and a minute after", async () => {
  const order = [];
  let reading = 4.111;
  const slept = [];
  const result = await sliceLoad(
    () => {
      order.push("start");
      reading = 7.4;
      return "child";
    },
    {
      load: () => {
        order.push("load");
        return reading;
      },
      sleep: async (ms) => {
        slept.push(ms);
        reading = 9.876;
      },
    },
  );
  assert.equal(result.started, "child");
  assert.equal(result.before, 4.11);
  assert.equal(await result.after, 9.88);
  assert.deepEqual(slept, [60_000]);
  assert.deepEqual(order, ["load", "start", "load"]);
});

// DG-597: two order facts of the walk's step list, read from its source (the night walk of
// 2026-12-20 is the evidence; a browser proves them only in a whole walk).
const walkSource = readFileSync(
  new URL("./managed-e2e-browser.mjs", import.meta.url),
  "utf8",
);
const stepList = walkSource.slice(walkSource.indexOf("function walkSteps("));
// Where a step is registered: `step(name,`, `admin(name` or `name,` alone in a list, never a
// mention in a comment.
const registered = (name) => {
  const at = stepList.search(
    new RegExp(`^\\s*(?:step\\(|admin\\()?${name}\\b[,)]`, "m"),
  );
  assert.ok(at >= 0, `${name} is a walk step`);
  return at;
};

test("DG-597: inviteWalk runs before the steps that sign Fay in for good", () => {
  // inviteWalk needs Fay never signed in; once she has, no cancellation makes her uninvited.
  for (const later of [
    "homeNewUserStartHereWalk",
    "homeNewUserKeyTicksSetupWalk",
    "homeNewUserHideSetupWalk",
    "homeNewUserFlipsToAuthorWalk",
  ])
    assert.ok(
      registered("inviteWalk") < registered(later),
      `inviteWalk is registered before ${later}`,
    );
});

test("DG-597: every recorded step time names a walk step and is a whole number of seconds", () => {
  const { seconds } = JSON.parse(
    readFileSync(
      new URL("../walk-step-durations.json", import.meta.url),
      "utf8",
    ),
  );
  // A step is a function of the walk or of one of its helpers.
  const helpers = new URL("./helpers/", import.meta.url);
  const sources = [
    walkSource,
    ...readdirSync(helpers)
      .filter((file) => file.endsWith(".mjs"))
      .map((file) => readFileSync(new URL(file, helpers), "utf8")),
  ].join("\n");
  for (const [name, value] of Object.entries(seconds)) {
    assert.ok(
      new RegExp(`function ${name}\\(`).test(sources),
      `${name} is a walk step`,
    );
    assert.ok(Number.isInteger(value) && value >= 0, `${name}: ${value}`);
  }
});
