// The whole unit suite never takes the whole machine (2026-12-07: `pnpm gate --full` ignored
// its limit, and every open session was lost).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  descendants,
  freeMemoryPercent,
  killTree,
  watchMemory,
} from "../memory-guard.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/** Six test files, each 400 ms long, through the real script; returns the most that overlapped. */
function mostAtOnce(t, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-run-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, "log");
  const files = Array.from({ length: 6 }, (_, index) => {
    const file = path.join(dir, `${index}.test.mjs`);
    fs.writeFileSync(
      file,
      `import fs from "node:fs";
fs.appendFileSync(${JSON.stringify(log)}, "+");
await new Promise((done) => setTimeout(done, 400));
fs.appendFileSync(${JSON.stringify(log)}, "-");
`,
    );
    return file;
  });
  const result = spawnSync(
    process.execPath,
    [
      path.join(root, "scripts/heavy-run.mjs"),
      "limit test",
      "--",
      process.execPath,
      "--test",
      ...files,
    ],
    {
      cwd: root,
      encoding: "utf8",
      // The parent run already holds the lock; NODE_TEST_CONTEXT would turn the inner runner off.
      env: {
        ...process.env,
        CI: "",
        NODE_TEST_CONTEXT: undefined,
        ATLAS_HEAVY_LOCK_HELD: "1",
        ...env,
      },
    },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  let now = 0;
  let most = 0;
  for (const mark of fs.readFileSync(log, "utf8")) {
    now += mark === "+" ? 1 : -1;
    most = Math.max(most, now);
  }
  return most;
}

test("the whole suite honours ATLAS_GATE_TEST_CONCURRENCY", (t) => {
  assert.equal(mostAtOnce(t, { ATLAS_GATE_TEST_CONCURRENCY: "1" }), 1);
});

test("without a setting the whole suite uses at most a quarter of the cores", (t) => {
  const limit = Math.max(1, Math.floor(os.availableParallelism() / 4));
  assert.ok(mostAtOnce(t, { ATLAS_GATE_TEST_CONCURRENCY: "" }) <= limit);
});

test("a run is ended after two low memory readings in a row, not after one", async () => {
  const readings = [50, 10, 50, 12, 11, 9];
  let seen = 0;
  const keep = setInterval(() => {}, 1000);
  const free = await new Promise((resolve) =>
    watchMemory(resolve, { read: () => readings[seen++], min: 20, everyMs: 1 }),
  );
  clearInterval(keep);
  assert.equal(free, 11);
  assert.equal(seen, 5);
});

test("free memory is unknown where macOS cannot be asked", () => {
  assert.equal(freeMemoryPercent({ platform: "linux" }), null);
  const exec = () => "71\n";
  assert.equal(freeMemoryPercent({ platform: "darwin", exec }), 71);
});

test("ending a run ends every process below it and nothing beside it", async () => {
  const rows = [
    [2, 1],
    [3, 2],
    [4, 3],
    [5, 1],
  ];
  assert.deepEqual(descendants(2, rows), [3, 4]);

  const idle = "setInterval(() => {}, 1000)";
  const parent = spawn(
    process.execPath,
    [
      "-e",
      `const c = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(idle)}]);
console.log(c.pid); ${idle}`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const grandchild = Number(
    String(await new Promise((done) => parent.stdout.once("data", done))),
  );
  const closed = new Promise((done) => parent.once("exit", done));
  killTree(parent.pid);
  await closed;
  for (let tries = 0; tries < 100; tries++) {
    try {
      process.kill(grandchild, 0);
    } catch {
      return;
    }
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.fail("the grandchild outlived the run");
});
