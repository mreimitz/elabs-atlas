// Replays the gate's test selection over recent commits (DG-597): what `pnpm gate` would pick for
// each commit's change, with today's graph (scripts/gate-plan.mjs `buildGraph`) and, when
// gate-plan exports one, the candidate graph (`buildImportGraph`). Every commit's change is
// planned against this checkout's tree, so the graphs and any trace describe the same files.
//
//   node scripts/gate-selection-replay.mjs [--commits 20] [--ref main] [--json <file>]
//     [--traces <dir>] [--run-traces <dir>] [--timing <file>]
//
// For each commit it prints the unit and DB tests picked by each graph, every test today's
// graph picks that the candidate drops (with the chain of files that made today's pick it), and
// every test only the candidate picks.
//
// --traces <dir>      judge each drop by what that test really touched (scripts/test-trace.mjs
//                     writes the traces): "clean" when it loads, reads, lists and spawns none of
//                     the commit's changed files, else the files it touched.
// --run-traces <dir>  first run every dropped unit test without a trace in <dir>, one at a time,
//                     each only while the load average is below 12 (ATLAS_REPLAY_LOAD changes
//                     the limit), then judge as --traces does.
// --timing <file>     estimate each selection's run time from scripts/test-startup-timing.mjs
//                     output: per-class mean seconds times the files picked in that class.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as gatePlan from "./gate-plan.mjs";
import { activePackId } from "./pack-checks.mjs";
import { testClass } from "./test-startup-timing.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });

/** The changed and deleted files of one commit, against its first parent. */
export function commitChange(entries) {
  const changed = [];
  const deleted = [];
  for (let i = 0; i < entries.length; i += 2)
    (entries[i] === "D" ? deleted : changed).push(entries[i + 1]);
  return { changed, deleted };
}

/**
 * Today's reason for picking `test`: the chain from a changed file to it, following the graph's
 * edges (a file it names, or a folder it names) the way `dependentsOf` does.
 */
export function chainTo(graph, changed, test) {
  const reverse = new Map();
  const prefixed = [];
  for (const [file, own] of graph.deps) {
    for (const target of own.files) {
      if (!reverse.has(target)) reverse.set(target, []);
      reverse.get(target).push(file);
    }
    for (const prefix of own.prefixes) prefixed.push([prefix, file]);
  }
  const parent = new Map(changed.map((file) => [file, null]));
  const queue = [...changed];
  const isTestFile = (file) =>
    gatePlan.UNIT_TEST.test(file) || gatePlan.DB_TEST.test(file);
  while (queue.length) {
    const next = queue.shift();
    if (next === test) break;
    if (isTestFile(next) && !changed.includes(next)) continue;
    const users = (reverse.get(next) ?? []).map((user) => [user, ""]);
    for (const [prefix, file] of prefixed)
      if (next.startsWith(prefix)) users.push([file, prefix]);
    for (const [user, prefix] of users)
      if (!parent.has(user)) {
        parent.set(user, { from: next, prefix });
        queue.push(user);
      }
  }
  if (!parent.has(test)) return null;
  const chain = [];
  for (let at = test; at; at = parent.get(at)?.from) {
    const step = parent.get(at);
    chain.unshift(step?.prefix ? `${at} (names ${step.prefix})` : at);
  }
  return chain;
}

/** Whether a trace touched any of `files`: those it loaded, read, listed or ran. */
export function traceTouches(trace, files) {
  const direct = new Set([...trace.loads, ...trace.reads, ...trace.spawns]);
  const lists = trace.lists.map((dir) => dir.replace(/\/?$/, "/"));
  return files.filter(
    (file) =>
      direct.has(file) ||
      lists.some(
        (dir) => file.startsWith(dir) && !file.slice(dir.length).includes("/"),
      ),
  );
}

/** Every trace in `dir`, merged per entry (a test and the children it started). */
export function readTraces(dir) {
  const byEntry = new Map();
  if (!fs.existsSync(dir)) return byEntry;
  // A child's trace names its own entry; the run directory per test groups them.
  for (const group of fs.readdirSync(dir)) {
    const folder = path.join(dir, group);
    if (!fs.statSync(folder).isDirectory()) continue;
    const merged = { loads: [], reads: [], lists: [], probes: [], spawns: [] };
    let entry = null;
    for (const name of fs.readdirSync(folder)) {
      if (!name.endsWith(".json")) continue;
      const one = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
      for (const key of Object.keys(merged))
        merged[key].push(...(one[key] ?? []));
      if (one.entry && /\.test\.mjs$/.test(one.entry) && !entry)
        entry = one.entry;
    }
    const meta = path.join(folder, "run.json");
    if (fs.existsSync(meta)) {
      const run = JSON.parse(fs.readFileSync(meta, "utf8"));
      entry = run.test;
      merged.exit = run.exit;
    }
    if (entry) byEntry.set(entry, merged);
  }
  return byEntry;
}

const slug = (file) => file.replace(/[^\w.-]+/g, "_");

/** Run one unit test file under the trace, its traces in `<dir>/<slug>/`. */
function traceOne(dir, test, loadLimit) {
  while (os.loadavg()[0] >= loadLimit) {
    process.stderr.write(
      `replay: load ${os.loadavg()[0].toFixed(1)} >= ${loadLimit}, waiting 30 s before ${test}\n`,
    );
    spawnSync("sleep", ["30"]);
  }
  const folder = path.join(dir, slug(test));
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const started = Date.now();
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      "./scripts/register-css-test-loader.mjs",
      "--import",
      "./scripts/test-trace.mjs",
      test,
    ],
    {
      cwd: root,
      env: { ...process.env, ATLAS_TEST_TRACE: folder },
      encoding: "utf8",
      maxBuffer: 1 << 28,
      timeout: 600_000,
    },
  );
  fs.writeFileSync(
    path.join(folder, "run.json"),
    `${JSON.stringify({ test, exit: run.status, seconds: (Date.now() - started) / 1000 })}\n`,
  );
  return run.status;
}

function option(name) {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
}

async function main() {
  const count = Number(option("--commits") ?? 20);
  const ref = option("--ref") ?? "main";
  const files = git("ls-files", "--cached", "-z")
    .split("\0")
    .filter((file) => file && fs.existsSync(path.join(root, file)));
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const packId = await activePackId({ root });
  const graphs = { today: gatePlan.buildGraph(files, read) };
  if (gatePlan.buildImportGraph)
    graphs.candidate = gatePlan.buildImportGraph(files, read);
  const timing = option("--timing")
    ? JSON.parse(fs.readFileSync(option("--timing"), "utf8"))
    : null;
  const estimate = (picked) => {
    if (!timing) return null;
    let seconds = 0;
    for (const file of picked)
      seconds += timing.classes[testClass(read(file))]?.meanSeconds ?? 0;
    return Math.round(seconds);
  };
  const commits = git(
    "log",
    "--first-parent",
    `-n${count}`,
    "--format=%H %s",
    ref,
  )
    .trim()
    .split("\n")
    .map((line) => ({ sha: line.slice(0, 40), subject: line.slice(41) }));
  const rows = [];
  for (const commit of commits) {
    const entries = git(
      "diff",
      "--name-status",
      "--no-renames",
      "-z",
      `${commit.sha}^`,
      commit.sha,
    )
      .split("\0")
      .filter(Boolean);
    const change = commitChange(entries);
    // Planned against this tree: a file gone since then is no longer anyone's dependency.
    const gone = change.changed.filter((file) => !graphs.today.files.has(file));
    const changed = change.changed.filter((file) =>
      graphs.today.files.has(file),
    );
    const row = {
      sha: commit.sha.slice(0, 10),
      subject: commit.subject,
      changed: changed.length,
      gone,
      plans: {},
    };
    for (const [name, graph] of Object.entries(graphs)) {
      const plan = gatePlan.planGate({
        graph,
        changed,
        deleted: change.deleted,
        packId,
      });
      row.plans[name] = {
        mode: plan.unit.mode,
        reason: plan.unit.reason,
        unit: plan.unit.files,
        db: plan.db,
        seconds: estimate(plan.unit.files),
      };
    }
    if (graphs.candidate) {
      const today = row.plans.today;
      const candidate = row.plans.candidate;
      const pickedNow = new Set([...candidate.unit, ...candidate.db]);
      const pickedToday = new Set([...today.unit, ...today.db]);
      row.dropped = [...pickedToday]
        .filter((test) => !pickedNow.has(test))
        .map((test) => ({ test, chain: chainTo(graphs.today, changed, test) }));
      row.added = [...pickedNow].filter((test) => !pickedToday.has(test));
    }
    row.changedFiles = changed;
    rows.push(row);
  }
  const runDir = option("--run-traces");
  const traceDir = runDir ?? option("--traces");
  if (runDir) {
    const wanted = [
      ...new Set(
        rows.flatMap((row) =>
          (row.dropped ?? [])
            .map((drop) => drop.test)
            .filter((test) => gatePlan.UNIT_TEST.test(test)),
        ),
      ),
    ].sort();
    const have = readTraces(runDir);
    const missing = wanted.filter((test) => !have.has(test));
    const limit = Number(process.env.ATLAS_REPLAY_LOAD ?? 12);
    process.stderr.write(
      `replay: ${wanted.length} dropped unit tests, ${missing.length} to trace\n`,
    );
    for (const [index, test] of missing.entries()) {
      const exit = traceOne(runDir, test, limit);
      process.stderr.write(
        `replay: traced ${index + 1}/${missing.length} ${test} (exit ${exit})\n`,
      );
    }
  }
  if (traceDir) {
    const traces = readTraces(traceDir);
    for (const row of rows)
      for (const drop of row.dropped ?? []) {
        const trace = traces.get(drop.test);
        if (!trace) drop.verdict = "no trace";
        else {
          const touched = traceTouches(trace, row.changedFiles);
          drop.verdict = touched.length
            ? `touches ${touched.join(", ")}`
            : "clean";
          if (trace.exit) drop.verdict += ` (test exit ${trace.exit})`;
        }
      }
  }
  if (option("--json"))
    fs.writeFileSync(option("--json"), `${JSON.stringify(rows, null, 2)}\n`);
  print(rows, Boolean(graphs.candidate));
}

function print(rows, compare) {
  const cell = (plan) =>
    `${plan.mode === "full" ? `full (${plan.reason})` : plan.unit.length} unit, ${plan.db.length} DB` +
    (plan.seconds == null ? "" : `, ~${plan.seconds} s`);
  console.log(
    compare
      ? "| commit | changed | today | candidate | dropped | added |\n|---|---|---|---|---|---|"
      : "| commit | changed | today |\n|---|---|---|",
  );
  for (const row of rows)
    console.log(
      compare
        ? `| ${row.sha} | ${row.changed} | ${cell(row.plans.today)} | ${cell(row.plans.candidate)} | ${row.dropped.length} | ${row.added.length} |`
        : `| ${row.sha} | ${row.changed} | ${cell(row.plans.today)} |`,
    );
  if (!compare) return;
  for (const row of rows)
    for (const drop of row.dropped) {
      console.log(`\n${row.sha} drops ${drop.test}: ${drop.verdict ?? ""}`);
      if (drop.chain) console.log(`  today: ${drop.chain.join(" > ")}`);
    }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
