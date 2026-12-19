// Start-up time of unit test files (DG-597): how much of a test file's run is starting it (a Vite
// server, a jsdom window, the modules it loads at the top) and how much is its tests.
//
//   node scripts/test-startup-timing.mjs [--per-class 20] [--out <file>] [--until HH:MM]
//
// It takes the same number of files from each class (`testClass`: Vite and jsdom, Vite only,
// jsdom only, plain), spread evenly over the sorted list, and runs each file twice, the way the
// gate does (`node --test`, one file at a time):
// - with a test-name pattern that matches no test: the file's top level still runs (its server,
//   window and loads), no test does; that wall time is its start-up;
// - as it is; its wall time minus the start-up is its tests.
// Each run starts only while the one-minute load average is below 12 (ATLAS_TIMING_LOAD changes
// the limit), and the load at each start is recorded. With --until, no run starts after that
// local time (the night proof starts at 22:00); the result then covers the files measured so
// far. Nothing else runs it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/** The start-up class of a test file, from what its text loads. */
export function testClass(text) {
  const vite = /vite-server\.mjs|from\s+["']vite["']/.test(text);
  const jsdom = /\bjsdom\b|JSDOM|-dom\.mjs["']/.test(text);
  if (vite && jsdom) return "vite+jsdom";
  if (vite) return "vite";
  if (jsdom) return "jsdom";
  return "plain";
}

/** `count` items spread evenly over `list`. */
export function spread(list, count) {
  if (list.length <= count) return [...list];
  const step = list.length / count;
  return Array.from({ length: count }, (_, i) => list[Math.floor(i * step)]);
}

const NO_TEST = "^DG-597 start-up only, matches no test$";

/** Whether local time `now` is at or after "HH:MM" today. */
export function pastTime(until, now = new Date()) {
  if (!until) return false;
  const [hours, minutes] = until.split(":").map(Number);
  return now.getHours() * 60 + now.getMinutes() >= hours * 60 + minutes;
}

class TooLate extends Error {}

function timed(file, pattern, limit, until) {
  while (os.loadavg()[0] >= limit) {
    if (pastTime(until)) throw new TooLate(until);
    process.stderr.write(
      `timing: load ${os.loadavg()[0].toFixed(1)} >= ${limit}, waiting 30 s\n`,
    );
    spawnSync("sleep", ["30"]);
  }
  if (pastTime(until)) throw new TooLate(until);
  const load = os.loadavg()[0];
  const args = [
    "--import",
    "./scripts/register-css-test-loader.mjs",
    "--test",
    "--test-concurrency=1",
    ...(pattern ? [`--test-name-pattern=${pattern}`] : []),
    file,
  ];
  const started = process.hrtime.bigint();
  const run = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    timeout: 600_000,
  });
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  return {
    seconds: Math.round(seconds * 1000) / 1000,
    exit: run.status,
    load: Math.round(load * 10) / 10,
  };
}

const mean = (values) =>
  values.length
    ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) /
      1000
    : null;

function main() {
  const at = (name) => process.argv[process.argv.indexOf(name) + 1];
  const perClass = process.argv.includes("--per-class")
    ? Number(at("--per-class"))
    : 20;
  const out = process.argv.includes("--out") ? at("--out") : null;
  const limit = Number(process.env.ATLAS_TIMING_LOAD ?? 12);
  const until = process.argv.includes("--until") ? at("--until") : null;
  let stopped = null;
  const tests = fs
    .readdirSync(path.join(root, "scripts/tests"))
    .filter((name) => name.endsWith(".test.mjs"))
    .sort()
    .map((name) => `scripts/tests/${name}`);
  const byClass = new Map();
  for (const file of tests) {
    const kind = testClass(fs.readFileSync(path.join(root, file), "utf8"));
    if (!byClass.has(kind)) byClass.set(kind, []);
    byClass.get(kind).push(file);
  }
  // Class by class in turn, so a run stopped by --until still has every class.
  const samples = [...byClass]
    .sort()
    .map(([kind, list]) => spread(list, perClass).map((file) => [kind, file]));
  const order = [];
  for (let i = 0; i < perClass; i++)
    for (const sample of samples) if (sample[i]) order.push(sample[i]);
  const files = [];
  try {
    for (const [kind, file] of order) {
      const startup = timed(file, NO_TEST, limit, until);
      const full = timed(file, null, limit, until);
      files.push({
        file,
        class: kind,
        startupSeconds: startup.seconds,
        fullSeconds: full.seconds,
        exit: full.exit,
        load: [startup.load, full.load],
      });
      process.stderr.write(
        `timing: ${kind} ${file} start-up ${startup.seconds} s, whole ${full.seconds} s (exit ${full.exit})\n`,
      );
    }
  } catch (error) {
    if (!(error instanceof TooLate)) throw error;
    stopped = `stopped at ${until}, ${files.length} of ${order.length} files measured`;
    process.stderr.write(`timing: ${stopped}\n`);
  }
  const classes = {};
  for (const [kind, list] of byClass) {
    const sample = files.filter((entry) => entry.class === kind);
    classes[kind] = {
      files: list.length,
      sampled: sample.length,
      meanStartupSeconds: mean(sample.map((entry) => entry.startupSeconds)),
      meanSeconds: mean(sample.map((entry) => entry.fullSeconds)),
    };
  }
  const result = {
    measuredAt: new Date().toISOString(),
    commit: spawnSync("git", ["rev-parse", "--short=10", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).stdout.trim(),
    cores: os.availableParallelism(),
    loadLimit: limit,
    stopped,
    classes,
    files,
  };
  if (out) fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(classes, null, 2));
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
