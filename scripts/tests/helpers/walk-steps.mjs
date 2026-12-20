import { availableParallelism, loadavg } from "node:os";

/**
 * DG-246: which steps of the hosted browser walk (`managed-e2e-browser.mjs`) a run takes. A
 * step is `{ name, needs?, run }`; `needs` names earlier steps whose data it uses. `--only`
 * runs the named steps, `--from` every step from the named one on; either way a selected
 * step's needs run first (transitively), and the steps keep the walk's order.
 */
export function selectSteps(steps, { only = [], from = null } = {}) {
  const byName = new Map(steps.map((step, index) => [step.name, index]));
  for (const [index, step] of steps.entries())
    for (const need of step.needs ?? [])
      if (!(byName.get(need) < index))
        throw new Error(`${step.name} needs ${need}, which is no earlier step`);
  if (only.length && from)
    throw new Error("--only and --from cannot be combined.");
  const unknown = [...only, ...(from ? [from] : [])].filter(
    (name) => !byName.has(name),
  );
  if (unknown.length)
    throw new Error(
      `Unknown walk step ${unknown.join(", ")}. The steps, in order:\n  ${steps
        .map((step) => step.name)
        .join("\n  ")}`,
    );
  const chosen = new Set(
    only.length
      ? only
      : steps.slice(from ? byName.get(from) : 0).map((step) => step.name),
  );
  const added = [];
  const visit = (name) => {
    for (const need of steps[byName.get(name)].needs ?? [])
      if (!chosen.has(need)) {
        chosen.add(need);
        added.push({ step: need, for: name });
        visit(need);
      }
  };
  for (const name of [...chosen]) visit(name);
  return { steps: steps.filter((step) => chosen.has(step.name)), added };
}

/** DG-597: the most parallel walks one run starts (`--shards`). */
export const MAX_SHARDS = 8;

/**
 * DG-597: the one-minute load a sharded walk keeps under. Each slice is a whole walk (a dev
 * server, a database, a browser), about three of load on this machine, so no more slices start
 * than fit below it; at least one always runs.
 *
 * The ceiling is the machine's core count, the load at which every session holds its runs
 * (`ATLAS_WALK_LOAD_CEILING` overrides it). It was a fixed 12, the load below which a session may
 * start a big run; but the walk holds the test lock before it counts, so the load it reads is
 * other sessions' idle work, not tests, and 12 left no room for a third slice above a load of 3
 * (2026-12-18: 1 of 3 at 6.7; 2026-12-20: 2 of 3 at 3 to 6). With 16 cores, 3 slices fit below 7.
 */
export function walkLoadCeiling({
  env = process.env,
  cores = availableParallelism(),
} = {}) {
  return Number(env.ATLAS_WALK_LOAD_CEILING) || cores;
}
export const WALK_LOAD_CEILING = walkLoadCeiling();
export function shardsForLoad(
  requested,
  load = loadavg()[0],
  ceiling = WALK_LOAD_CEILING,
) {
  return Math.max(1, Math.min(requested, Math.floor((ceiling - load) / 3)));
}

/** DG-597: how long a sharded walk waits for room for every slice before it starts with fewer. */
export const SHARD_WAIT_MS = 20 * 60_000;

/**
 * DG-597 (supervisor decision 2026-12-20, r1): a sharded walk waits up to `waitMs` for a load at
 * which every requested slice fits below the ceiling, then starts with as many as fit then. It
 * returns the count and how the wait went, for the run's report.
 *
 * When the requested slices could not fit even at load 0 (a small machine: 4 cores leave room
 * for one slice), no wait can make room, so it starts at once with what fits now and says why
 * in one line, instead of waiting the whole `waitMs` first (reviewer nit, 2026-12-20).
 */
export async function waitForShardRoom(
  requested,
  {
    load = () => loadavg()[0],
    ceiling = WALK_LOAD_CEILING,
    waitMs = SHARD_WAIT_MS,
    pollMs = 15_000,
    now = Date.now,
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    log = () => {},
  } = {},
) {
  const started = now();
  const most = shardsForLoad(requested, 0, ceiling);
  const neverFits = most < requested;
  let said = -Infinity;
  for (;;) {
    const at = load();
    const fit = shardsForLoad(requested, at, ceiling);
    const waited = now() - started;
    if (neverFits)
      log(
        `${requested} slices never fit below the ceiling ${ceiling} (at most ${most} at load 0, ` +
          `each slice about 3): starting at once with the ${fit} that fit at load ${at.toFixed(1)}.`,
      );
    if (neverFits || fit >= requested || waited >= waitMs)
      return {
        requested,
        started: fit,
        allFit: fit >= requested,
        waitedSeconds: Math.round(waited / 1000),
        loadAtStart: Math.round(at * 100) / 100,
        ceiling,
      };
    if (waited - said >= 60_000) {
      log(
        `Waiting for room for ${requested} slices: ${fit} fit at load ${at.toFixed(1)} ` +
          `(ceiling ${ceiling}); waited ${Math.round(waited / 60_000)} of ` +
          `${Math.round(waitMs / 60_000)} min.`,
      );
      said = waited;
    }
    await sleep(Math.min(pollMs, waitMs - waited));
  }
}

/**
 * DG-597 (supervisor decision 2026-12-20, r2, passive): the one-minute load just before a slice
 * starts and `afterMs` later, so a night run measures what one slice adds. `start()` runs between
 * the two readings; the result holds the readings and what `start()` returned.
 */
export async function sliceLoad(
  start,
  {
    load = () => loadavg()[0],
    afterMs = 60_000,
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {},
) {
  const round = (value) => Math.round(value * 100) / 100;
  const before = round(load());
  const started = start();
  const after = sleep(afterMs).then(() => round(load()));
  return { before, after, started };
}

/**
 * DG-597: the proof run a walk with these options is, named for the refusal, or null for a
 * focused run. The whole walk and `--from` a step on are proof runs; so is a parallel one
 * (`--shards` above 1), because each slice starts a server, a database and a browser and needs
 * the machine to itself, not one shared lock slot. One slice (`--shard i/n`) is one walk.
 */
export function walkProofRun({ only = [], from = null, shards = 1 } = {}) {
  if ((shards ?? 1) > 1) return `A parallel browser walk (--shards ${shards})`;
  if (only.length) return null;
  return from ? `The browser walk from ${from} on` : "The whole browser walk";
}

/** `--shard i/n`: the i-th of n slices (1-based), n from 1 to MAX_SHARDS. */
export function parseShard(text) {
  const match = /^(\d+)\/(\d+)$/.exec(String(text).trim());
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (!match || count < 1 || count > MAX_SHARDS || index < 1 || index > count)
    throw new Error(
      `--shard takes i/n with 1 <= i <= n <= ${MAX_SHARDS}, not ${text}.`,
    );
  return { index, count };
}

/**
 * Where a slice of the selected steps may start: the first step, and every later step that does
 * not stand after a need and at or before the step needing it.
 */
function sliceStarts(steps) {
  const position = new Map(steps.map((step, at) => [step.name, at]));
  const cut = steps.map((_, at) => at > 0);
  for (const [at, step] of steps.entries())
    for (const need of step.needs ?? []) {
      const from = position.get(need);
      if (from === undefined)
        throw new Error(`${step.name} needs ${need}, which is not selected`);
      for (let p = from + 1; p <= at; p++) cut[p] = false;
    }
  return [...steps.keys()].filter((p) => p === 0 || cut[p]);
}

/** DG-597: how many slices the selected steps can be cut into, at most `wanted`. */
export function shardLimit(steps, wanted) {
  return Math.min(wanted, sliceStarts(steps).length);
}

/**
 * DG-597: cuts the selected steps (walk order, needs already added) into `count` contiguous
 * slices and returns slice `index` (1-based). Each slice keeps the walk's order, so a step still
 * finds what every earlier step of its slice left behind, and a slice starts like `--from`. No
 * cut falls between a step and a step it needs, so both run in one slice. The slices are
 * balanced by recorded seconds (`seconds[name]`; a step without a record counts as the median of
 * those with one): the cut that makes the longest slice shortest.
 */
export function shardSteps(steps, { index, count }, seconds = {}) {
  const known = steps
    .map((step) => seconds[step.name])
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1;
  const cost = steps.map((step) =>
    Number.isFinite(seconds[step.name]) && seconds[step.name] >= 0
      ? seconds[step.name]
      : median,
  );
  const starts = sliceStarts(steps);
  if (starts.length < count)
    throw new Error(
      `${steps.length} selected steps cut into at most ${starts.length} slices, not ${count}.`,
    );
  const prefix = [0];
  for (const value of cost) prefix.push(prefix.at(-1) + value);
  const sum = (from, to) => prefix[to] - prefix[from];
  const m = steps.length;
  // best[s][j]: the shortest longest slice cutting steps 0..j-1 into s slices; from[s][j] its
  // last slice's start. A slice ends where the next may start, or at m.
  const ends = [...starts.slice(1), m];
  const best = Array.from({ length: count + 1 }, () => new Map());
  const from = Array.from({ length: count + 1 }, () => new Map());
  best[0].set(0, 0);
  for (let s = 1; s <= count; s++)
    for (const end of ends)
      for (const start of starts) {
        if (start >= end || !best[s - 1].has(start)) continue;
        const value = Math.max(best[s - 1].get(start), sum(start, end));
        if (!best[s].has(end) || value < best[s].get(end)) {
          best[s].set(end, value);
          from[s].set(end, start);
        }
      }
  const bounds = [m];
  for (let s = count; s > 0; s--) bounds.unshift(from[s].get(bounds[0]));
  const slice = steps.slice(bounds[index - 1], bounds[index]);
  return {
    steps: slice,
    seconds: sum(bounds[index - 1], bounds[index]),
    longest: best[count].get(m),
  };
}
