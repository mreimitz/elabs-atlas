// The machine-wide heavy-run lock serves its waiters first come, first served. Before the queue,
// every waiter polled and whoever saw the lock free first won: with five to eight waiters one
// walk waited 2 h 11 min while later arrivals went first (2026-11-30). These tests start real
// waiting processes against a lock in a temporary folder, never the machine's own lock.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  acquireLock,
  acquireSlot,
  heavySlotFiles,
  lockQueue,
} from "../gate-plan.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const gatePlan = pathToFileURL(path.join(root, "scripts/gate-plan.mjs")).href;

// One waiter: takes the lock, writes its label to the log, holds the lock a moment, releases.
const WAITER = `
import fs from "node:fs";
import { acquireLock } from ${JSON.stringify(gatePlan)};
const [lock, label, pollMs, holdMs, log, proof, dayFile] = process.argv.slice(2);
const release = await acquireLock(lock, {
  label,
  pollMs: Number(pollMs),
  proof: proof === "1",
  // While \`dayFile\` exists it is "day": a proof waiter first in line does not start.
  mayStart: () => proof !== "1" || !dayFile || !fs.existsSync(dayFile),
  onHold: () => console.log("held"),
  onWait: () => console.log("waiting"),
});
fs.appendFileSync(log, label + "\\n");
await new Promise((resolve) => setTimeout(resolve, Number(holdMs)));
release();
`;

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-heavy-queue-"));
  fs.writeFileSync(path.join(dir, "waiter.mjs"), WAITER);
  return dir;
}

/**
 * Starts a waiter and resolves once it waits in line (its ticket is taken by then), or at
 * once with `queued: false`.
 */
async function waiter(
  dir,
  lock,
  label,
  {
    pollMs = 300,
    holdMs = 100,
    queued = true,
    proof = false,
    dayFile = "",
    until = "waiting",
  } = {},
) {
  const log = path.join(dir, "order.log");
  const child = spawn(
    process.execPath,
    [
      path.join(dir, "waiter.mjs"),
      lock,
      label,
      pollMs,
      holdMs,
      log,
      proof ? "1" : "0",
      dayFile,
    ],
    { cwd: dir, stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = new Promise((resolve) => child.on("close", resolve));
  if (!queued) return { child, exited };
  await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes(until)) resolve();
    });
    child.on("close", (code) =>
      reject(new Error(`${label} exited (${code}) before waiting`)),
    );
  });
  return { child, exited };
}

const order = (dir) =>
  fs
    .readFileSync(path.join(dir, "order.log"), "utf8")
    .split("\n")
    .filter(Boolean);

test("waiters get the lock in the order they arrived, even one that polls faster", async () => {
  const dir = scratch();
  try {
    const lock = path.join(dir, "heavy.lock");
    const release = await acquireLock(lock, { label: "holder" });
    const a = await waiter(dir, lock, "A");
    const b = await waiter(dir, lock, "B");
    const c = await waiter(dir, lock, "C", { pollMs: 5 });
    release();
    assert.deepEqual(
      await Promise.all([a.exited, b.exited, c.exited]),
      [0, 0, 0],
    );
    assert.deepEqual(order(dir), ["A", "B", "C"]);
    assert.deepEqual(fs.readdirSync(`${lock}.queue`), []);
    assert.equal(fs.existsSync(lock), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("DG-597: every focused run is served before a proof run that arrived earlier", async () => {
  const dir = scratch();
  try {
    const lock = path.join(dir, "heavy.lock");
    const release = await acquireLock(lock, { label: "holder" });
    const proof1 = await waiter(dir, lock, "proof 1", { proof: true });
    const a = await waiter(dir, lock, "A");
    const proof2 = await waiter(dir, lock, "proof 2", {
      proof: true,
      pollMs: 5,
    });
    const b = await waiter(dir, lock, "B");
    assert.deepEqual(
      lockQueue(lock).map((entry) => entry.label),
      ["A", "B", "proof 1", "proof 2"],
    );
    release();
    assert.deepEqual(
      await Promise.all([a.exited, b.exited, proof1.exited, proof2.exited]),
      [0, 0, 0, 0],
    );
    assert.deepEqual(order(dir), ["A", "B", "proof 1", "proof 2"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("DG-597: a proof run first in line waits for the night while the lock is free; a focused run still starts", async () => {
  const dir = scratch();
  try {
    const lock = path.join(dir, "heavy.lock");
    const dayFile = path.join(dir, "day");
    fs.writeFileSync(dayFile, "");
    const proof = await waiter(dir, lock, "proof", {
      proof: true,
      dayFile,
      pollMs: 20,
      until: "held",
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(
      fs.existsSync(lock),
      false,
      "a proof run took the lock in the day",
    );
    const focused = await waiter(dir, lock, "focused", { queued: false });
    assert.equal(await focused.exited, 0);
    assert.deepEqual(order(dir), ["focused"]);
    fs.rmSync(dayFile);
    assert.equal(await proof.exited, 0);
    assert.deepEqual(order(dir), ["focused", "proof"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a waiter that died in the middle of the line is skipped", async () => {
  const dir = scratch();
  try {
    const lock = path.join(dir, "heavy.lock");
    const queue = `${lock}.queue`;
    const release = await acquireLock(lock, { label: "holder" });
    const a = await waiter(dir, lock, "A");
    const b = await waiter(dir, lock, "B");
    const c = await waiter(dir, lock, "C", { pollMs: 5 });
    // Killed outright, B cannot remove its ticket: the others must step over it.
    b.child.kill("SIGKILL");
    await b.exited;
    assert.equal(fs.readdirSync(queue).length, 3);
    release();
    assert.deepEqual(await Promise.all([a.exited, c.exited]), [0, 0]);
    assert.deepEqual(order(dir), ["A", "C"]);
    assert.deepEqual(fs.readdirSync(queue), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a lock left by a dead holder is taken over, and the line behind it keeps its order", async () => {
  const dir = scratch();
  try {
    const lock = path.join(dir, "heavy.lock");
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    fs.writeFileSync(
      lock,
      JSON.stringify({ pid: dead, label: "crashed", started: 0 }),
    );
    // A lone waiter recovers it at once.
    const alone = await acquireLock(lock, { label: "alone" });
    assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).label, "alone");
    alone();

    // A holder that crashes while others wait: the first in line recovers the lock.
    const holder = await waiter(dir, lock, "holder", {
      holdMs: 60_000,
      queued: false,
    });
    // Up to 30 s: on a loaded machine a new process alone can need more than two seconds.
    for (let tries = 0; !fs.existsSync(path.join(dir, "order.log")); tries++) {
      assert.ok(tries < 1_500, "the holder never took the lock");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const a = await waiter(dir, lock, "A");
    const b = await waiter(dir, lock, "B", { pollMs: 5 });
    holder.child.kill("SIGKILL");
    await holder.exited;
    assert.deepEqual(await Promise.all([a.exited, b.exited]), [0, 0]);
    assert.deepEqual(order(dir), ["holder", "A", "B"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("`pnpm gate --status` lists the line in order, with how long each has waited", async () => {
  const dir = scratch();
  const repo = path.join(dir, "repo");
  const waiters = [];
  try {
    fs.mkdirSync(path.join(repo, "scripts"), { recursive: true });
    for (const file of [
      "scripts/gate.mjs",
      "scripts/gate-plan.mjs",
      "scripts/heavy-lock.mjs",
      "scripts/pack-checks.mjs",
      "scripts/db-suite-plan.mjs",
      "scripts/db-suites.mjs",
      "scripts/db-suite-durations.json",
      "scripts/test-retry-register.mjs",
      "scripts/proof-ledger.mjs",
    ])
      fs.copyFileSync(path.join(root, file), path.join(repo, file));
    execFileSync("git", ["init", "--quiet"], { cwd: repo });
    const lock = path.join(repo, ".git/atlas-gate/heavy.lock");
    const release = await acquireLock(lock, { label: "pnpm gate --db" });
    waiters.push(
      await waiter(dir, lock, "pnpm gate --db all", { proof: true }),
    );
    waiters.push(await waiter(dir, lock, "pnpm gate --walk -- --only a"));
    waiters.push(await waiter(dir, lock, "pnpm test"));
    const output = execFileSync(
      process.execPath,
      ["scripts/gate.mjs", "--status"],
      { cwd: repo, encoding: "utf8" },
    );
    assert.match(
      output,
      /1 of 3 heavy slots in use:\n {2}`pnpm gate --db` \(pid \d+, 0 min, /,
    );
    assert.match(
      output,
      /3 waiting for the lock, served in this order:\n {2}1\. `pnpm gate --walk -- --only a` \(pid \d+, waiting 0 min, [^)]+\)\n {2}2\. `pnpm test` \(pid \d+, waiting 0 min, [^)]+\)\n {2}3\. `pnpm gate --db all` \(proof run, pid \d+, waiting 0 min/,
    );
    release();
    await Promise.all(waiters.map(({ exited }) => exited));
  } finally {
    for (const { child } of waiters) child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Owner, 2026-12-18: six sessions queued behind one heavy run at a time. The pool lets focused
// runs share the machine while it has room; a proof run still has it to itself.
const settled = (promise, ms = 600) =>
  Promise.race([
    promise.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), ms)),
  ]);

function pool() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-heavy-pool-"));
  return { dir, files: heavySlotFiles(path.join(dir, "heavy.lock"), 3) };
}

test("focused heavy runs share the pool while the machine has room", async () => {
  const { dir, files } = pool();
  try {
    assert.deepEqual(
      files.map((file) => path.basename(file)),
      ["heavy.lock", "heavy.lock.2", "heavy.lock.3"],
    );
    const first = await acquireSlot(files, { label: "a", pollMs: 50 });
    const second = acquireSlot(files, { label: "b", pollMs: 50 });
    assert.equal(await settled(second), true);
    assert.equal(fs.existsSync(files[0]) && fs.existsSync(files[1]), true);
    (await second)();
    first();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a focused run waits for a free machine when the load leaves no room", async () => {
  const { dir, files } = pool();
  try {
    const first = await acquireSlot(files, { label: "a", pollMs: 50 });
    const second = acquireSlot(files, {
      label: "b",
      pollMs: 50,
      shareWhen: () => false,
    });
    assert.equal(await settled(second), false);
    first();
    assert.equal(await settled(second), true);
    (await second)();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a proof run waits until no slot is held, and nothing joins it", async () => {
  const { dir, files } = pool();
  try {
    const focused = await acquireSlot(files, { label: "a", pollMs: 50 });
    const proof = acquireSlot(files, { label: "p", pollMs: 50, proof: true });
    assert.equal(await settled(proof), false);
    focused();
    assert.equal(await settled(proof), true);
    const later = acquireSlot(files, { label: "b", pollMs: 50 });
    assert.equal(await settled(later), false);
    (await proof)();
    assert.equal(await settled(later), true);
    (await later)();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
