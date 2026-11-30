/**
 * Interrupting the end-to-end browser proof leaves nothing behind (review of 2026-10-04).
 * scripts/tests/managed-e2e-browser.mjs starts `pnpm dev:managed` with a throwaway PostgreSQL
 * container, and a headless Chromium, each in a process group of its own, so a signal reaches
 * only the script itself. Whatever stops it, it must close the browser, stop the hosted mode,
 * remove the container and its volume, record the interruption in report.json and exit with
 * 128 plus the signal number.
 *
 *   node scripts/tests/managed-e2e-interrupt.mjs [--evidence <dir>] [--only <case,...>]
 *
 * It runs the proof in a process group of its own, as a terminal runs it, and interrupts it:
 * 1. SIGTERM to the script alone (a process manager) while the hosted mode starts, as soon as
 *    its throwaway container exists;
 * 2. SIGHUP to the script alone (a closed terminal) at the same point;
 * 3. Ctrl+C to the script's process group while the walk runs in the browser (after Bea has
 *    signed in), and a second one 2 ms later, as pnpm forwards it. With the gap that short, a
 *    script that exits on the second signal has not yet stopped the hosted mode.
 * The checks read the process table and Docker rather than the script's own account: every
 * process group the script started is gone, no container named after a process of the
 * hosted mode remains, and the container's volumes are gone. Processes, containers and volumes
 * a failed case left behind are removed before this script ends. Each run's output, report.json
 * and screenshots go to `--evidence` (default `.local/evidence/managed-e2e-interrupt`, ignored by
 * Git). Needs Docker and Playwright's Chromium; not part of `pnpm test`; about half a minute.
 * `--only` runs some of the cases by name. Exit code 0 only when every check passed.
 */
import { execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** Resolves to null after `ms` without keeping this script alive once everything else ended. */
const deadline = (ms) =>
  new Promise((done) => setTimeout(() => done(null), ms).unref());
const root = fileURLToPath(new URL("../../", import.meta.url));
const proof = join(root, "scripts/tests/managed-e2e-browser.mjs");
const USAGE =
  "Usage: node scripts/tests/managed-e2e-interrupt.mjs [--evidence <dir>] [--only <case,...>]";

function parseArgs(argv) {
  const options = { evidence: null, only: null };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s, 2);
    const value = () => {
      const next = inline ?? argv[++i];
      if (!next) throw new Error(`${flag} needs a value.\n${USAGE}`);
      return next;
    };
    if (flag === "--evidence") options.evidence = value();
    else if (flag === "--only") options.only = value().split(",");
    else if (flag === "--help" || flag === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else throw new Error(`Unknown option ${argv[i]}.\n${USAGE}`);
  }
  return {
    evidence: resolve(
      root,
      options.evidence ?? ".local/evidence/managed-e2e-interrupt",
    ),
    only: options.only,
  };
}

const { evidence, only } = parseArgs(process.argv.slice(2));

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}

/** Every process with its parent, process group and full command line. */
async function processes() {
  const { stdout } = await exec(
    "ps",
    ["-A", "-ww", "-o", "pid=,ppid=,pgid=,command="],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, ppid, pgid, command]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      command,
    }));
}

function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

/** Throwaway containers named after one of `pids` (`atlas-dev-check-<pid>-<hex>`). */
async function containersOf(pids) {
  const { stdout } = await exec(
    "docker",
    [
      "ps",
      "--all",
      "--filter",
      "label=atlas.dev=ephemeral",
      "--format",
      "{{.Names}}",
    ],
    { timeout: 60000 },
  );
  return stdout
    .split("\n")
    .filter((name) =>
      pids.has(Number(/^atlas-dev-check-(\d+)-/.exec(name)?.[1])),
    );
}

async function volumesOf(container) {
  try {
    const { stdout } = await exec(
      "docker",
      ["container", "inspect", "--format", "{{json .Mounts}}", container],
      { timeout: 60000 },
    );
    return (JSON.parse(stdout) ?? [])
      .filter((mount) => mount.Type === "volume")
      .map((mount) => mount.Name);
  } catch {
    return [];
  }
}

async function volumeGone(name) {
  try {
    await exec("docker", ["volume", "inspect", name], { timeout: 60000 });
    return false;
  } catch {
    return true;
  }
}

/**
 * Sends `signal` unless the target is gone already: ESRCH, or EPERM, which macOS answers for
 * a process group whose only member has exited but is not yet reaped.
 */
function send(target, signal) {
  try {
    process.kill(target, signal);
  } catch (error) {
    if (error.code !== "ESRCH" && error.code !== "EPERM") throw error;
  }
}

/** Calls `probe` every 250 ms until it returns something truthy; null after `ms`. */
async function until(probe, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > end) return null;
    await sleep(250);
  }
}

/**
 * What the proof has started so far: the process groups of its own children (the hosted
 * mode's and Chromium's), every process in them, and the throwaway containers they created.
 */
async function started(proofPid) {
  const all = await processes();
  const leaders = all.filter(
    (entry) => entry.ppid === proofPid && entry.pgid === entry.pid,
  );
  const groups = new Set(leaders.map((entry) => entry.pid));
  const members = all.filter((entry) => groups.has(entry.pgid));
  const pids = new Set(members.map((entry) => entry.pid));
  const harness = leaders.find((leader) =>
    members.some(
      (entry) =>
        entry.pgid === leader.pid && /dev-managed\.mjs/.test(entry.command),
    ),
  );
  return {
    groups,
    pids,
    harness: harness?.pid ?? null,
    browser: leaders.some((leader) => leader !== harness),
    containers: await containersOf(pids),
  };
}

const READY_LINE = "hosted mode started with fresh example content";
const WALK_LINE = "PASS Bea: signed in to the managed Home";

const CASES = [
  {
    name: "sigterm-while-starting",
    what: "SIGTERM to the proof alone while the hosted mode starts",
    signal: "SIGTERM",
    toGroup: false,
    repeat: false,
    phase: "startup",
  },
  {
    name: "sighup-while-starting",
    what: "SIGHUP to the proof alone while the hosted mode starts",
    signal: "SIGHUP",
    toGroup: false,
    repeat: false,
    phase: "startup",
  },
  {
    name: "ctrl-c-twice-during-the-walk",
    what: "Ctrl+C twice to the proof's process group during the walk",
    signal: "SIGINT",
    toGroup: true,
    repeat: true,
    phase: "walk",
  },
];

/** The proof run in progress, so an interruption of this script can stop it too. */
let current = null;
let stopping = false;

async function interruptCase(spec) {
  const dir = join(evidence, spec.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  console.log(`\n== ${spec.what}`);
  const lines = [];
  const child = spawn(process.execPath, [proof, "--evidence", dir], {
    cwd: root,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  current = child;
  let exit = null;
  const exited = new Promise((done) =>
    child.once("exit", (code, signal) => done({ code, signal })),
  ).then((result) => (exit = result));
  for (const stream of [child.stdout, child.stderr])
    createInterface({ input: stream }).on("line", (line) => lines.push(line));
  const said = (text) => lines.some((line) => line.includes(text));
  let before = null;
  const volumes = [];
  try {
    // The moment to interrupt: the throwaway container exists, or Bea has signed in.
    const moment = await until(async () => {
      if (exit || stopping) return { gaveUp: true };
      if (spec.phase === "walk" && !said(WALK_LINE)) return null;
      const now = await started(child.pid);
      return now.containers.length > 0 ? now : null;
    }, 300000);
    if (!moment || moment.gaveUp) {
      check(
        `${spec.name}: the proof reached the moment to interrupt`,
        false,
        exit
          ? `it exited first: ${JSON.stringify(exit)}`
          : stopping
            ? "this script was interrupted"
            : "not within 300 s",
      );
      return;
    }
    before = moment;
    const inWalk = said(READY_LINE);
    check(
      `${spec.name}: interrupted ${spec.phase === "walk" ? "during the walk" : "while the hosted mode was starting"}`,
      before.harness !== null &&
        (spec.phase === "walk" ? inWalk && before.browser : !inWalk),
      `${before.groups.size} process groups, containers ${before.containers.join(", ")}`,
    );
    for (const container of before.containers)
      volumes.push(...(await volumesOf(container)));
    const target = spec.toGroup ? -child.pid : child.pid;
    send(target, spec.signal);
    if (spec.repeat) {
      // pnpm passes a terminal's Ctrl+C on within a millisecond or so; a longer gap could let
      // a script that exits on the repeat start its cleanup first and hide the leak.
      await sleep(2);
      send(target, spec.signal);
    }
    const result = await Promise.race([exited, deadline(180000)]);
    const expected = 128 + constants.signals[spec.signal];
    check(
      `${spec.name}: the proof exits with ${expected}`,
      result?.code === expected,
      JSON.stringify(result ?? "still running after 180 s"),
    );
    // The proof's own group, the hosted mode's and Chromium's.
    const groups = [child.pid, ...before.groups];
    check(
      `${spec.name}: every process group it started is gone`,
      await until(() => groups.every((group) => !groupAlive(group)), 15000),
      groups.filter(groupAlive).join(", ") || `${groups.length} groups`,
    );
    const left = await containersOf(before.pids);
    check(
      `${spec.name}: no throwaway container of the hosted mode is left`,
      left.length === 0,
      left.join(", ") || before.containers.join(", "),
    );
    const kept = [];
    for (const volume of volumes)
      if (!(await volumeGone(volume))) kept.push(volume);
    check(
      `${spec.name}: the container's volumes are gone`,
      volumes.length > 0 && kept.length === 0,
      kept.join(", ") || `${volumes.length} removed`,
    );
    let report = null;
    try {
      report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
    } catch {
      // Checked below.
    }
    check(
      `${spec.name}: report.json records the interruption and the clean stop`,
      report?.interrupted === spec.signal &&
        report.passed === false &&
        report.checks?.some(
          (item) =>
            item.name ===
              "hosted mode stopped cleanly and removed its throwaway database" &&
            item.ok,
        ),
      report
        ? JSON.stringify({
            interrupted: report.interrupted ?? null,
            passed: report.passed,
          })
        : "missing",
    );
  } finally {
    writeFileSync(join(dir, "output.log"), `${lines.join("\n")}\n`);
    if (checks.some((item) => !item.ok && item.name.startsWith(spec.name)))
      console.log(
        `--- last lines of the proof:\n${lines.slice(-25).join("\n")}`,
      );
    await removeLeftovers(child, before, volumes);
    current = null;
  }
}

/** Whatever a case left: the proof, its process groups, containers and volumes. */
async function removeLeftovers(child, before, volumes) {
  // A proof still running has children of its own; a finished one has none left to find.
  const now = await started(child.pid).catch(() => null);
  const groups = [
    ...new Set([child.pid, ...(before?.groups ?? []), ...(now?.groups ?? [])]),
  ].filter(groupAlive);
  const pids = new Set([...(before?.pids ?? []), ...(now?.pids ?? [])]);
  // Ctrl+C first, so the proof and the hosted mode can remove what they created.
  for (const group of groups)
    try {
      process.kill(-group, "SIGINT");
    } catch {
      // Already gone.
    }
  if (groups.length)
    await until(() => groups.every((group) => !groupAlive(group)), 60000);
  for (const group of groups.filter(groupAlive))
    try {
      console.log(`Killing the leftover process group ${group}`);
      process.kill(-group, "SIGKILL");
    } catch {
      // Already gone.
    }
  for (const container of await containersOf(pids).catch(() => [])) {
    console.log(`Removing the leftover container ${container}`);
    await exec("docker", ["rm", "--force", "--volumes", container], {
      timeout: 60000,
    }).catch(() => {});
  }
  for (const volume of volumes)
    if (!(await volumeGone(volume))) {
      console.log(`Removing the leftover volume ${volume}`);
      await exec("docker", ["volume", "rm", "--force", volume], {
        timeout: 60000,
      }).catch(() => {});
    }
}

// Ctrl+C on this script stops the proof run in progress like a terminal would; the case then
// removes whatever is left and no further case starts.
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.error(
      `${signal}: stopping the current proof run and cleaning up...`,
    );
    if (current)
      try {
        process.kill(-current.pid, "SIGINT");
      } catch {
        // Already gone.
      }
  });

const unknown = (only ?? []).filter(
  (name) => !CASES.some((spec) => spec.name === name),
);
if (unknown.length)
  throw new Error(
    `Unknown case ${unknown.join(", ")}; the cases are ${CASES.map((spec) => spec.name).join(", ")}.`,
  );
mkdirSync(evidence, { recursive: true });
for (const spec of CASES) {
  if (stopping) break;
  if (only && !only.includes(spec.name)) continue;
  try {
    await interruptCase(spec);
  } catch (error) {
    check(`${spec.name}: ran to completion`, false, error?.message ?? error);
  }
}
const failed = checks.filter((item) => !item.ok);
const passed = checks.length > 0 && failed.length === 0 && !stopping;
writeFileSync(
  join(evidence, "report.json"),
  `${JSON.stringify({ passed, checks }, null, 2)}\n`,
);
console.log(
  `\n${checks.length - failed.length}/${checks.length} checks passed; outputs and report.json in ${evidence}`,
);
process.exitCode = passed ? 0 : 1;
