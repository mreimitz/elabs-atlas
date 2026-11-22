import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { before } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

// The DB runner (scripts/test-managed-db.mjs) against a fake `docker` first on PATH: a stuck
// Docker ends the run quickly with a message instead of hanging, and containers left by dead
// runs are removed before a new one starts.
const FAKE_DOCKER = `#!/usr/bin/env node
const fs = require("node:fs");
const [command, ...rest] = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_DOCKER_LOG, [command, ...rest].join(" ") + "\\n");
if (process.env.FAKE_DOCKER_MODE === "stuck") setTimeout(() => {}, 60_000);
else if (command === "ps") console.log(JSON.parse(process.env.FAKE_DOCKER_FOUND).map((c) => c.Id).join("\\n"));
else if (command === "inspect") console.log(process.env.FAKE_DOCKER_FOUND);
else if (command === "rm") {}
else process.exit(1);
`;

function runRunner(env) {
  const dir = mkdtempSync(path.join(tmpdir(), "atlas-fake-docker-"));
  writeFileSync(path.join(dir, "docker"), FAKE_DOCKER);
  chmodSync(path.join(dir, "docker"), 0o755);
  const log = path.join(dir, "calls.log");
  writeFileSync(log, "");
  return new Promise((done) => {
    const child = spawn(process.execPath, ["scripts/test-managed-db.mjs"], {
      cwd: root,
      env: {
        ...process.env,
        PATH: `${dir}${path.delimiter}${process.env.PATH}`,
        FAKE_DOCKER_LOG: log,
        // Do not queue behind a real heavy run on this machine.
        ATLAS_HEAVY_LOCK_HELD: "1",
        ...env,
      },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const started = Date.now();
    const stop = setTimeout(() => child.kill("SIGKILL"), 15_000);
    child.on("close", (code) => {
      clearTimeout(stop);
      const calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
      done({ code, output, calls, ms: Date.now() - started });
    });
  });
}

// DG-428: the runner builds the content engine bundle before Docker when it is missing or
// stale. Build it once here, so the runs below (bounded at 15 s) only check it.
before(
  () => {
    const engine = spawnSync(
      process.execPath,
      ["scripts/ensure-managed-engine.mjs"],
      { cwd: root, encoding: "utf8", timeout: 280_000 },
    );
    assert.equal(engine.status, 0, engine.stderr);
  },
  { timeout: 300_000 },
);

test("the runner checks the content engine bundle before it starts Docker", async () => {
  const run = await runRunner({
    FAKE_DOCKER_MODE: "stuck",
    ATLAS_DB_DOCKER_TIMEOUT_MS: "500",
  });
  const engine = run.output.indexOf("content engine bundle: current");
  assert.ok(engine >= 0, run.output);
  assert.ok(engine < run.output.indexOf("Docker did not answer"), run.output);
});

test("a Docker that does not answer ends the run with a message", async () => {
  const run = await runRunner({
    FAKE_DOCKER_MODE: "stuck",
    ATLAS_DB_DOCKER_TIMEOUT_MS: "500",
  });
  assert.equal(run.code, 1);
  assert.ok(run.ms < 10_000, `took ${run.ms} ms`);
  assert.match(
    run.output,
    /Docker did not answer `docker ps` within 0\.5 s; Docker Desktop is probably stuck/,
  );
});

test("containers of dead runs are removed; live and recent ones stay", async () => {
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  const hour = 60 * 60 * 1000;
  const created = (ago) => new Date(Date.now() - ago).toISOString();
  const found = [
    ["dead-run", { "atlas.test.pid": String(gone) }, created(hour)],
    ["live-run", { "atlas.test.pid": String(process.pid) }, created(9 * hour)],
    ["old-unlabelled", {}, created(7 * hour)],
    ["recent-unlabelled", {}, created(hour)],
  ].map(([Id, labels, Created]) => ({
    Id,
    Name: `/atlas-storage-test-${Id}`,
    Created,
    Config: { Labels: { "atlas.test": "storage", ...labels } },
  }));
  const run = await runRunner({ FAKE_DOCKER_FOUND: JSON.stringify(found) });
  const removed = run.calls
    .filter((call) => call.startsWith("rm "))
    .map((call) => call.split(" ").at(-1));
  assert.deepEqual(removed, ["dead-run", "old-unlabelled"]);
  assert.match(run.output, /"container":"atlas-storage-test-dead-run"/);
  // The fake has no image, so the run stops there without starting a container.
  assert.equal(run.code, 1);
  assert.ok(!run.calls.some((call) => call.startsWith("run ")));
});
