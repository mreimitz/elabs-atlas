import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { before } from "node:test";
import { fileURLToPath } from "node:url";
import { nativePlatform, POSTGRES_TEST_IMAGE } from "../db-suite-plan.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const NATIVE_ARCH = nativePlatform().slice("linux/".length);

// The DB runner (scripts/test-managed-db.mjs) against a fake `docker` first on PATH: a stuck
// Docker ends the run quickly with a message instead of hanging, containers left by dead runs
// are removed before a new one starts, and parallel workers each start and remove their own.
const FAKE_DOCKER = `#!/usr/bin/env node
const fs = require("node:fs");
const [command, ...rest] = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_DOCKER_LOG, [command, ...rest].join(" ") + "\\n");
if (process.env.FAKE_DOCKER_MODE === "stuck") setTimeout(() => {}, 60_000);
else if (command === "image" && !process.env.FAKE_DOCKER_NO_IMAGE) console.log(JSON.stringify({ Id: "sha256:fake", Architecture: process.env.FAKE_DOCKER_ARCH || "${NATIVE_ARCH}", RepoDigests: ["${POSTGRES_TEST_IMAGE}"] }));
else if (command === "pull") {}
else if (command === "run") {}
else if (command === "inspect" && rest.includes("--format")) console.log(JSON.stringify({ "5432/tcp": [{ HostIp: "0.0.0.0", HostPort: "1" }] }));
else if (command === "ps") console.log(JSON.parse(process.env.FAKE_DOCKER_FOUND).map((c) => c.Id).join("\\n"));
else if (command === "inspect") console.log(process.env.FAKE_DOCKER_FOUND);
else if (command === "rm") {}
else process.exit(1);
`;

function runRunner(env, args = []) {
  const dir = mkdtempSync(path.join(tmpdir(), "atlas-fake-docker-"));
  writeFileSync(path.join(dir, "docker"), FAKE_DOCKER);
  chmodSync(path.join(dir, "docker"), 0o755);
  const log = path.join(dir, "calls.log");
  writeFileSync(log, "");
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      ["scripts/test-managed-db.mjs", ...args],
      {
        cwd: root,
        env: {
          ...process.env,
          PATH: `${dir}${path.delimiter}${process.env.PATH}`,
          FAKE_DOCKER_LOG: log,
          // Do not queue behind a real heavy run on this machine.
          ATLAS_HEAVY_LOCK_HELD: "1",
          ...env,
        },
      },
    );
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
  const run = await runRunner({
    FAKE_DOCKER_FOUND: JSON.stringify(found),
    FAKE_DOCKER_NO_IMAGE: "1",
  });
  const removed = run.calls
    .filter((call) => call.startsWith("rm "))
    .map((call) => call.split(" ").at(-1));
  assert.deepEqual(removed, ["dead-run", "old-unlabelled"]);
  assert.match(run.output, /"container":"atlas-storage-test-dead-run"/);
  // The fake has no image, so the run stops there without starting a container.
  assert.equal(run.code, 1);
  assert.ok(!run.calls.some((call) => call.startsWith("run ")));
});

// The worker counts the run printed (DG-597): one {"dbWorkers":{…}} line each time the growing
// scheduler starts workers, the first before any container.
const workerChanges = (output) =>
  output
    .split("\n")
    .filter((line) => line.startsWith('{"dbWorkers":{'))
    .map((line) => JSON.parse(line).dbWorkers)
    .map(({ atSeconds, active, requested }) => ({
      atSeconds,
      active,
      requested,
    }));

test("each worker starts its own container, and the run removes exactly those", async () => {
  // A ceiling no machine load reaches, so all three workers start.
  const run = await runRunner(
    { FAKE_DOCKER_FOUND: "[]", ATLAS_DB_LOAD_CEILING: "1000" },
    ["--suite", "managed-backup,managed-tags,managed-locks", "--workers", "3"],
  );
  const started = run.calls
    .filter((call) => call.startsWith("run "))
    .map((call) => call.split(" "));
  assert.equal(started.length, 3, run.output);
  assert.deepEqual(workerChanges(run.output), [
    { atSeconds: 0, active: 3, requested: 3 },
  ]);
  const names = started.map((args) => args[args.indexOf("--name") + 1]);
  for (const name of names)
    assert.match(name, /^atlas-storage-test-[0-9a-f]{8}-[0-9a-f-]{27}$/);
  assert.equal(new Set(names).size, 3);
  const labels = started.map((args) =>
    args.filter((_, at) => args[at - 1] === "--label"),
  );
  assert.deepEqual(
    labels.map((own) =>
      own.find((label) => label.startsWith("atlas.test.worker=")),
    ),
    ["atlas.test.worker=1", "atlas.test.worker=2", "atlas.test.worker=3"],
  );
  const owners = labels.map((own) =>
    own.find((label) => /^atlas\.test\.pid=\d+$/.test(label)),
  );
  assert.ok(owners[0]);
  assert.ok(owners.every((owner) => owner === owners[0]));
  // The fake publishes on every interface, which the runner refuses: it stops before any
  // suite runs and removes its own three containers, and nothing else.
  assert.match(run.output, /Loopback binding required/);
  assert.equal(run.code, 1);
  const removed = run.calls
    .filter((call) => call.startsWith("rm "))
    .map((call) => call.split(" ").at(-1));
  assert.deepEqual(removed.sort(), [...names].sort());
});

test("a loaded machine starts fewer workers than asked, down to one", async () => {
  // A ceiling below any load: room for no worker, so the run starts exactly one.
  const run = await runRunner(
    { FAKE_DOCKER_FOUND: "[]", ATLAS_DB_LOAD_CEILING: "0.001" },
    ["--suite", "managed-backup,managed-tags,managed-locks", "--workers", "3"],
  );
  assert.match(run.output, /DB suites: 1 of 3 workers, the one-minute load is/);
  const started = run.calls.filter((call) => call.startsWith("run "));
  assert.equal(started.length, 1, run.output);
  assert.deepEqual(workerChanges(run.output), [
    { atSeconds: 0, active: 1, requested: 3 },
  ]);
});

test("suites run on the pinned PostgreSQL 16.16 image, in this machine's native build", async () => {
  const run = await runRunner(
    { FAKE_DOCKER_FOUND: "[]", ATLAS_DB_LOAD_CEILING: "0.001" },
    ["--suite", "managed-tags"],
  );
  const started = run.calls
    .filter((call) => call.startsWith("run "))
    .map((call) => call.split(" "));
  assert.equal(started.length, 1, run.output);
  assert.equal(started[0].at(-1), POSTGRES_TEST_IMAGE);
  assert.equal(
    started[0][started[0].indexOf("--platform") + 1],
    nativePlatform(),
  );
  // The native build is already here: nothing is pulled.
  assert.ok(!run.calls.some((call) => call.startsWith("pull ")));
});

test("an emulated build of the image is replaced by a pull of the native one", async () => {
  const run = await runRunner(
    { FAKE_DOCKER_FOUND: "[]", FAKE_DOCKER_ARCH: "s390x" },
    ["--suite", "managed-tags"],
  );
  assert.ok(
    run.calls.includes(
      `pull --quiet --platform ${nativePlatform()} ${POSTGRES_TEST_IMAGE}`,
    ),
    run.calls.join("\n"),
  );
  // The fake still answers s390x after the pull, so the run stops before any container.
  assert.equal(run.code, 1);
  assert.match(
    run.output,
    /PostgreSQL image postgres@sha256:[0-9a-f]{64} for linux\/\w+ required/,
  );
  assert.ok(!run.calls.some((call) => call.startsWith("run ")));
});

// DG-597 milestone 2: the night timing runs the suites on a named local image as it is.
test("a measurement runs a local image as it is, emulated or not, and never pulls", async () => {
  const run = await runRunner(
    {
      FAKE_DOCKER_FOUND: "[]",
      FAKE_DOCKER_ARCH: "amd64",
      ATLAS_DB_LOAD_CEILING: "0.001",
    },
    ["--suite", "managed-tags", "--measure-image", "postgres:16"],
  );
  assert.ok(
    run.calls.includes("image inspect postgres:16 --format {{json .}}"),
    run.calls.join("\n"),
  );
  assert.ok(!run.calls.some((call) => call.startsWith("pull ")));
  const started = run.calls
    .filter((call) => call.startsWith("run "))
    .map((call) => call.split(" "));
  assert.equal(started.length, 1, run.output);
  assert.equal(started[0][started[0].indexOf("--platform") + 1], "linux/amd64");
  assert.equal(started[0][started[0].indexOf("--pull") + 1], "never");
  assert.equal(started[0].at(-1), POSTGRES_TEST_IMAGE);
});

test("a measurement refuses a missing image instead of pulling it", async () => {
  const run = await runRunner(
    { FAKE_DOCKER_FOUND: "[]", FAKE_DOCKER_NO_IMAGE: "1" },
    ["--suite", "managed-tags", "--measure-image", "postgres:16"],
  );
  assert.equal(run.code, 1);
  assert.match(
    run.output,
    /postgres:16 is not on this machine; a measurement never pulls/,
  );
  assert.ok(!run.calls.some((call) => call.startsWith("pull ")));
  assert.ok(!run.calls.some((call) => call.startsWith("run ")));
});

test("a measured time is never recorded, and migration timing needs a measurement", async () => {
  for (const args of [
    ["--measure-image", "postgres:16", "--write-durations"],
    ["--measure-migrations", "3"],
    ["--measure-image", "--write-durations"],
  ]) {
    const run = await runRunner({ FAKE_DOCKER_FOUND: "[]" }, [
      "--suite",
      "managed-tags",
      ...args,
    ]);
    assert.equal(run.code, 1, args.join(" "));
    assert.match(
      run.output,
      /refuses --write-durations|needs --measure-image|names a local postgres image/,
    );
    assert.deepEqual(run.calls, [], args.join(" "));
  }
});
