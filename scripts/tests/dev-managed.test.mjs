import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEV_DEFAULTS,
  DevError,
  DevUsageError,
  PROXY_PATTERN,
  VITE_FS_DENY,
  createDevViteServer,
  createInterruptPolicy,
  createLifecycle,
  devViteServerOptions,
  ensureDatabase,
  failureMessage,
  loadDatabaseSecrets,
  parseDevArgs,
  requireDevTarget,
  requireLoopback,
  resetDevManaged,
} from "../dev-managed.mjs";
// A namespace import, so this file still loads where DG-389's export is missing.
import * as devManaged from "../dev-managed.mjs";
// The expected defaults are the active pack's local settings, so the test holds in a fork too.
import { localSettings } from "../../server/local-settings.mjs";
const LOCAL = localSettings();

// The pnpm dev:managed harness (scripts/dev-managed.mjs). The database steps run
// against a fake Docker here; Docker, PostgreSQL, the managed server, Vite and the
// restart path are exercised end to end by scripts/dev-managed-check.mjs.

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const MANAGED = Object.freeze({ "atlas.dev": "managed" });
const target = Object.freeze({
  container: "atlas-dev-test-db",
  volume: "atlas-dev-test-data",
  stateDir: join(tmpdir(), "atlas-dev-test-state"),
});
const secrets = Object.freeze({ databasePassword: "a".repeat(48) });
const loopback = (port) => [{ HostIp: "127.0.0.1", HostPort: String(port) }];
// The persistent container as an earlier start left it.
const existing = (overrides = {}) => ({
  name: target.container,
  id: "c-existing",
  labels: MANAGED,
  running: true,
  bindings: loopback(54329),
  ...overrides,
});
const ownVolume = { name: target.volume, labels: MANAGED };

/**
 * A fake Docker for the database steps: containers, volumes and images in memory,
 * answering like the harness's `docker` runner (inspect JSON; null for a missing
 * object when failure is allowed, else DevError) and recording every command.
 */
function fakeDocker({
  containers = [],
  volumes = [],
  images = ["postgres:16"],
  failures = {},
} = {}) {
  const calls = [];
  const state = {
    containers: new Map(containers.map((c) => [c.name, { ...c }])),
    volumes: new Map(volumes.map((v) => [v.name, { ...v }])),
    images: new Set(images),
  };
  let nextPort = 49200;
  let nextId = 1;
  const missing = (options, what) => {
    if (options.allowFailure) return null;
    throw new DevError(`docker ${what} failed: Error: No such object`);
  };
  const labelsOf = (args) =>
    Object.fromEntries(
      args
        .flatMap((arg, i) => (args[i - 1] === "--label" ? [arg] : []))
        .map((label) => label.split("=")),
    );
  const view = (c) => ({
    Id: c.id,
    Config: { Labels: c.labels },
    State: { Running: c.running },
    HostConfig: { PortBindings: { "5432/tcp": c.bindings } },
    NetworkSettings: {
      Ports: c.running
        ? {
            "5432/tcp":
              c.live ??
              c.bindings.map((b) => ({
                HostIp: b.HostIp,
                HostPort: b.HostPort || String(c.livePort),
              })),
          }
        : {},
    },
  });
  async function run(args, options = {}) {
    calls.push([...args]);
    const [command, sub, name] = args;
    if (failures[command]) throw failures[command];
    if (command === "version") return "28.0.0";
    if (command === "pull") {
      state.images.add(sub);
      return "";
    }
    if (sub === "inspect") {
      const found =
        command === "image"
          ? state.images.has(name) && { Id: "sha256:postgres" }
          : command === "container"
            ? state.containers.has(name) && view(state.containers.get(name))
            : command === "volume" &&
              state.volumes.has(name) && {
                Name: name,
                Labels: state.volumes.get(name).labels,
              };
      return found ? JSON.stringify([found]) : missing(options, command);
    }
    if (command === "volume" && sub === "create") {
      state.volumes.set(args.at(-1), {
        name: args.at(-1),
        labels: labelsOf(args),
      });
      return args.at(-1);
    }
    if (command === "volume" && sub === "rm") {
      state.volumes.delete(name);
      return name;
    }
    if (command === "run") {
      const flag = (f) => args[args.indexOf(f) + 1];
      const [HostIp, HostPort] = flag("--publish").split(":");
      const created = {
        name: flag("--name"),
        id: `c${nextId++}`,
        labels: labelsOf(args),
        running: true,
        bindings: [{ HostIp, HostPort }],
        livePort: nextPort++,
        volume: args.includes("--volume") ? flag("--volume") : null,
      };
      state.containers.set(created.name, created);
      return created.id;
    }
    if (command === "start") {
      state.containers.get(sub).running = true;
      return sub;
    }
    if (command === "rm") {
      state.containers.delete(args.at(-1));
      return args.at(-1);
    }
    throw new Error(`unexpected docker ${args.join(" ")}`);
  }
  return {
    run,
    calls,
    state,
    commands: () => calls.map((args) => args.slice(0, 2).join(" ")),
    argsOf: (command) => calls.find((args) => args[0] === command),
  };
}

const ensure = (fake, options, logs = []) =>
  ensureDatabase({
    options: { ephemeral: false, dbPort: 54329, ...options },
    secrets,
    log: (message) => logs.push(message),
    lifecycle: createLifecycle(),
    target,
    run: fake.run,
  });
const hasPair = (args, flag, value) =>
  args.some((arg, i) => arg === flag && args[i + 1] === value);

test("command line: defaults, ports, flags and refusals", () => {
  assert.deepEqual(parseDevArgs([]), {
    port: LOCAL.devPort,
    dbPort: LOCAL.devDatabasePort,
    seed: true,
    reset: false,
    yes: false,
    ephemeral: false,
    json: false,
    verbose: false,
    help: false,
  });
  assert.equal(parseDevArgs(["--port", "5190"]).port, 5190);
  assert.equal(parseDevArgs(["--port=0"]).port, 0);
  assert.equal(parseDevArgs(["--db-port", "55432"]).dbPort, 55432);
  assert.equal(parseDevArgs(["--no-seed"]).seed, false);
  assert.deepEqual(
    [parseDevArgs(["--reset", "--yes"])].map(({ reset, yes }) => ({
      reset,
      yes,
    })),
    [{ reset: true, yes: true }],
  );
  for (const argv of [
    ["--port"],
    ["--port", "65536"],
    ["--port", "-1"],
    ["--port", "51 81"],
    ["--db-port", "x"],
    ["--host", "0.0.0.0"],
    ["--yes"],
    ["--reset", "--ephemeral"],
    ["--port", "1", "--port", "2"],
    ["--no-seed=1"],
    ["serve"],
  ])
    assert.throws(() => parseDevArgs(argv), DevUsageError, argv.join(" "));
});

test("database target: Docker names that cannot be flags, secrets outside the repository", () => {
  assert.deepEqual(
    { ...requireDevTarget(DEV_DEFAULTS) },
    {
      container: LOCAL.devContainer,
      volume: LOCAL.devVolume,
      stateDir: join(homedir(), LOCAL.devStateDir),
    },
  );
  assert.deepEqual({ ...requireDevTarget(target) }, target);
  for (const bad of [
    { ...target, container: "--privileged" },
    { ...target, container: "-x" },
    { ...target, container: undefined },
    { ...target, volume: "data volume" },
    { ...target, volume: "" },
    { ...target, stateDir: "relative/state" },
    { ...target, stateDir: undefined },
    { ...target, stateDir: repoRoot },
    { ...target, stateDir: join(repoRoot, ".atlas-dev") },
    null,
  ])
    assert.throws(() => requireDevTarget(bad), DevError, JSON.stringify(bad));
});

test("first start: a labelled volume and a container published on 127.0.0.1 only", async () => {
  const fake = fakeDocker();
  assert.deepEqual(await ensure(fake, {}), {
    container: target.container,
    volume: target.volume,
    port: 54329,
  });
  assert.deepEqual(fake.commands(), [
    "container inspect",
    "volume inspect",
    "volume create",
    "image inspect",
    "run --detach",
    "container inspect",
  ]);
  assert.deepEqual(fake.state.volumes.get(target.volume).labels, MANAGED);
  const run = fake.argsOf("run");
  assert.ok(hasPair(run, "--name", target.container));
  assert.ok(hasPair(run, "--label", "atlas.dev=managed"));
  assert.ok(hasPair(run, "--publish", "127.0.0.1:54329:5432"));
  assert.ok(
    hasPair(run, "--volume", `${target.volume}:/var/lib/postgresql/data`),
  );
  // --db-port 0: a free loopback port.
  const free = fakeDocker();
  const result = await ensure(free, { dbPort: 0 });
  assert.ok(hasPair(free.argsOf("run"), "--publish", "127.0.0.1::5432"));
  assert.equal(result.port, 49200);
  // A missing image is downloaded first.
  const logs = [];
  const bare = fakeDocker({ images: [] });
  await ensure(bare, {}, logs);
  assert.deepEqual(bare.commands().slice(3, 5), [
    "image inspect",
    "pull postgres:16",
  ]);
  assert.match(logs.join("\n"), /Downloading the postgres:16 image/);
});

test("restart: a running database is reused, a stopped one started, both as they are", async () => {
  const fake = fakeDocker({ containers: [existing()], volumes: [ownVolume] });
  const reused = await ensure(fake, {});
  assert.equal(reused.port, 54329);
  assert.deepEqual(fake.commands(), ["container inspect", "container inspect"]);
  // --db-port 0 accepts whatever loopback port the container has.
  fake.calls.length = 0;
  assert.equal((await ensure(fake, { dbPort: 0 })).port, 54329);
  assert.deepEqual(fake.commands(), ["container inspect", "container inspect"]);
  // After a reboot the container exists but is stopped.
  fake.state.containers.get(target.container).running = false;
  fake.calls.length = 0;
  assert.equal((await ensure(fake, {})).port, 54329);
  assert.deepEqual(fake.commands(), [
    "container inspect",
    `start ${target.container}`,
    "container inspect",
  ]);
  assert.equal(fake.state.containers.get(target.container).id, "c-existing");
  assert.ok(
    !fake.calls.some(([command]) => ["run", "rm", "volume"].includes(command)),
  );
});

test("restart: another port or a non-loopback binding recreates the container and keeps the volume", async () => {
  for (const [bindings, dbPort, publish] of [
    [loopback(54329), 55432, "127.0.0.1:55432:5432"],
    [[{ HostIp: "0.0.0.0", HostPort: "54329" }], 54329, "127.0.0.1:54329:5432"],
    [[{ HostIp: "0.0.0.0", HostPort: "54329" }], 0, "127.0.0.1::5432"],
    [[...loopback(54329), ...loopback(54330)], 54329, "127.0.0.1:54329:5432"],
  ]) {
    const fake = fakeDocker({
      containers: [existing({ bindings })],
      volumes: [ownVolume],
    });
    const logs = [];
    await ensure(fake, { dbPort }, logs);
    const label = JSON.stringify({ bindings, dbPort });
    // Removed without --volumes; the data volume is neither removed nor recreated.
    assert.deepEqual(
      fake.calls.filter(([command]) => command === "rm"),
      [["rm", "--force", target.container]],
      label,
    );
    assert.deepEqual(
      fake.calls.filter(
        ([command, sub]) => command === "volume" && sub !== "inspect",
      ),
      [],
      label,
    );
    assert.deepEqual(fake.state.volumes.get(target.volume), ownVolume, label);
    const run = fake.argsOf("run");
    assert.ok(hasPair(run, "--publish", publish), label);
    assert.ok(
      hasPair(run, "--volume", `${target.volume}:/var/lib/postgresql/data`),
      label,
    );
    assert.notEqual(
      fake.state.containers.get(target.container).id,
      "c-existing",
    );
    assert.match(
      logs.join("\n"),
      /the data volume atlas-dev-test-data is kept/,
      label,
    );
  }
});

test("a container or volume the harness did not label is refused and never touched", async () => {
  for (const labels of [
    {},
    { "atlas.dev": "ephemeral" },
    { other: "managed" },
  ]) {
    const fake = fakeDocker({
      containers: [existing({ labels })],
      volumes: [ownVolume],
    });
    await assert.rejects(
      ensure(fake, {}),
      (error) =>
        error instanceof DevError &&
        /container named atlas-dev-test-db exists but was not created by pnpm dev:managed/.test(
          error.message,
        ),
      JSON.stringify(labels),
    );
    assert.deepEqual(fake.commands(), ["container inspect"]);
  }
  for (const labels of [{}, { "atlas.dev": "ephemeral" }]) {
    const fake = fakeDocker({ volumes: [{ name: target.volume, labels }] });
    await assert.rejects(
      ensure(fake, {}),
      /volume named atlas-dev-test-data exists but was not created by pnpm dev:managed/,
    );
    assert.deepEqual(fake.commands(), ["container inspect", "volume inspect"]);
  }
});

test("the live database port must be one 127.0.0.1 binding; a taken port names --db-port", async () => {
  for (const live of [
    [{ HostIp: "0.0.0.0", HostPort: "54329" }],
    [...loopback(54329), { HostIp: "::1", HostPort: "54329" }],
    [],
  ]) {
    const fake = fakeDocker({
      containers: [existing({ live })],
      volumes: [ownVolume],
    });
    await assert.rejects(
      ensure(fake, {}),
      /must publish PostgreSQL on 127\.0\.0\.1 only/,
      JSON.stringify(live),
    );
  }
  const taken = new DevError(
    "docker run failed: Error response from daemon: Bind for 127.0.0.1:54329 failed: port is already allocated",
  );
  await assert.rejects(
    ensure(fakeDocker({ failures: { run: taken } }), {}),
    /Port 54329 on 127\.0\.0\.1 is already in use.*--db-port/,
  );
  const stopped = fakeDocker({
    containers: [existing({ running: false })],
    volumes: [ownVolume],
    failures: { start: taken },
  });
  await assert.rejects(
    ensure(stopped, {}),
    /Port 54329 on 127\.0\.0\.1 is already in use/,
  );
});

test("throwaway database: a random loopback port, no volume, removed by the cleanup", async () => {
  const fake = fakeDocker({ containers: [existing()], volumes: [ownVolume] });
  const lifecycle = createLifecycle();
  const result = await ensureDatabase({
    options: { ephemeral: true, dbPort: 54329 },
    secrets,
    log: () => {},
    lifecycle,
    target,
    run: fake.run,
  });
  assert.match(
    result.container,
    new RegExp(`^atlas-dev-check-${process.pid}-[0-9a-f]{8}$`),
  );
  assert.equal(result.volume, null);
  const run = fake.argsOf("run");
  assert.ok(hasPair(run, "--label", "atlas.dev=ephemeral"));
  assert.ok(hasPair(run, "--publish", "127.0.0.1::5432"));
  assert.ok(!run.includes("--volume"));
  // The persistent database is never looked at.
  assert.ok(!fake.calls.some((args) => args.includes(target.container)));
  await lifecycle.stop();
  assert.deepEqual(fake.calls.at(-1), [
    "rm",
    "--force",
    "--volumes",
    result.container,
  ]);
  assert.deepEqual([...fake.state.containers.keys()], [target.container]);
});

test("secrets: created once (0600 in a 0700 directory), reused, refused for a volume without them", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "atlas-dev-secrets-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const stateDir = join(base, "state");
  const file = join(stateDir, "secrets.json");
  const load = (fake, ephemeral = false, dir = stateDir) =>
    loadDatabaseSecrets({
      ephemeral,
      stateDir: dir,
      target: { ...target, stateDir: dir },
      run: fake.run,
    });
  const created = await load(fakeDocker());
  assert.match(created.databasePassword, /^[a-f0-9]{48}$/);
  assert.match(created.cursorKey, /^[A-Za-z0-9_-]{43}$/);
  assert.match(created.apiKeyPepper, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(created.apiKeyPepper, created.cursorKey);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await stat(stateDir)).mode & 0o777, 0o700);
  // Every later start reads the same file, next to the volume it unlocks.
  const withVolume = fakeDocker({ volumes: [ownVolume] });
  assert.deepEqual(await load(withVolume), created);
  assert.deepEqual(withVolume.commands(), ["volume inspect"]);
  // The volume exists but its secrets are gone: refused, and no new file appears.
  await rm(file);
  await assert.rejects(
    load(withVolume),
    /volume exists but .*secrets\.json is missing.*pnpm dev:managed:reset --yes/,
  );
  await assert.rejects(stat(file), { code: "ENOENT" });
  // A volume the harness did not label is refused before anything is written.
  await assert.rejects(
    load(fakeDocker({ volumes: [{ name: target.volume, labels: {} }] })),
    /volume named atlas-dev-test-data exists but was not created by pnpm dev:managed/,
  );
  await assert.rejects(stat(file), { code: "ENOENT" });
  await writeFile(file, '{"version":1}');
  await assert.rejects(
    load(fakeDocker()),
    /not a valid development secrets file/,
  );
  // A throwaway database never inspects the persistent volume.
  const throwaway = fakeDocker({ volumes: [ownVolume] });
  const runDir = join(base, "run");
  assert.notDeepEqual(await load(throwaway, true, runDir), created);
  assert.deepEqual(throwaway.calls, []);
});

test("secrets: a file from before API keys gets a pepper and keeps everything else", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "atlas-dev-secrets-pepper-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const stateDir = join(base, "state");
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const file = join(stateDir, "secrets.json");
  const legacy = {
    version: 1,
    databasePassword: "b".repeat(48),
    cursorKey: "C".repeat(43),
  };
  await writeFile(file, JSON.stringify(legacy), { mode: 0o600 });
  const load = () =>
    loadDatabaseSecrets({
      ephemeral: false,
      stateDir,
      target: { ...target, stateDir },
      run: fakeDocker({ volumes: [ownVolume] }).run,
    });
  const upgraded = await load();
  assert.deepEqual(
    { ...upgraded, apiKeyPepper: undefined },
    { ...legacy, apiKeyPepper: undefined },
  );
  assert.match(upgraded.apiKeyPepper, /^[A-Za-z0-9_-]{43}$/);
  // Written once (0600, no temporary file left), then reused unchanged.
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), upgraded);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(stateDir), ["secrets.json"]);
  assert.deepEqual(await load(), upgraded);
  // A malformed pepper makes the whole file invalid.
  await writeFile(file, JSON.stringify({ ...legacy, apiKeyPepper: "short" }));
  await assert.rejects(load(), /not a valid development secrets file/);
});

test("reset removes only the labelled container and volume, and only with --yes", async () => {
  const lines = [];
  const output = { write: (line) => lines.push(line) };
  const reset = (fake, yes = true) =>
    resetDevManaged({ yes }, output, { target, run: fake.run });
  const idle = fakeDocker({ containers: [existing()], volumes: [ownVolume] });
  assert.equal(await reset(idle, false), false);
  assert.deepEqual(idle.calls, []);
  assert.match(
    lines.at(-1),
    /deletes the Docker container atlas-dev-test-db and the volume atlas-dev-test-data.*--yes/,
  );
  const both = fakeDocker({ containers: [existing()], volumes: [ownVolume] });
  assert.equal(await reset(both), true);
  assert.deepEqual(
    both.calls.filter(([command, sub]) => command === "rm" || sub === "rm"),
    [
      ["rm", "--force", target.container],
      ["volume", "rm", target.volume],
    ],
  );
  assert.equal(both.state.containers.size + both.state.volumes.size, 0);
  const foreign = fakeDocker({
    containers: [existing({ labels: {} })],
    volumes: [ownVolume],
  });
  await assert.rejects(
    reset(foreign),
    /atlas-dev-test-db was not created by pnpm dev:managed; it was left alone/,
  );
  assert.equal(foreign.state.containers.size + foreign.state.volumes.size, 2);
  const foreignVolume = fakeDocker({
    volumes: [{ name: target.volume, labels: {} }],
  });
  await assert.rejects(
    reset(foreignVolume),
    /atlas-dev-test-data was not created by pnpm dev:managed; it was left alone/,
  );
  assert.equal(foreignVolume.state.volumes.size, 1);
  await reset(fakeDocker());
  assert.match(lines.at(-1), /Nothing to delete/);
});

test("the proxy forwards exactly /api, /health, /mcp and uploaded catalog images", () => {
  const pattern = new RegExp(PROXY_PATTERN);
  for (const path of [
    "/api",
    "/api/session",
    "/api/v1/folders?limit=5",
    "/api?x=1",
    "/health/ready",
    "/mcp",
    "/mcp?x=1",
    "/icons/custom/product-crm-0123456789ab.svg",
    "/icons/custom/logo.png?v=2",
  ])
    assert.match(path, pattern, path);
  for (const path of [
    "/",
    "/apis",
    "/api-docs",
    "/healthz",
    "/mcpx",
    "/src/main.tsx",
    "/@vite/client",
    "/x/api/session",
    "/icons/aws/lambda.svg",
    "/icons/custom/",
    "/icons/custom/a/b.svg",
    "/icons/customer/logo.svg",
  ])
    assert.doesNotMatch(path, pattern, path);
});

test("cleanups run newest first, also when registered during shutdown", async () => {
  const order = [];
  const lifecycle = createLifecycle();
  lifecycle.add(async () => order.push("database"));
  lifecycle.add(async () => order.push("server"));
  lifecycle.check();
  await lifecycle.stop();
  assert.deepEqual(order, ["server", "database"]);
  assert.throws(() => lifecycle.check(), DevError);
  assert.equal(lifecycle.stopped, true);
  // A resource whose creation was in flight is registered after stop began: it is
  // the newest, so it goes first, and the next stop() waits for it.
  const racing = createLifecycle();
  racing.add(async () => order.push("container"));
  const stopping = racing.stop();
  racing.add(async () => order.push("late server"));
  await stopping;
  await racing.stop();
  assert.deepEqual(order.slice(2), ["late server", "container"]);
  const failing = createLifecycle();
  failing.add(async () => order.push("after failure"));
  failing.add(async () => {
    throw new Error("cleanup failed");
  });
  await assert.rejects(failing.stop(), /cleanup failed/);
  assert.equal(order.at(-1), "after failure");
});

test("Ctrl+C ends startup at its next step, before anything else starts", async () => {
  const lifecycle = createLifecycle();
  const order = [];
  let finishStep;
  const step = new Promise((done) => (finishStep = done));
  // A fake startup: a step that cannot be aborted (seeding), then a checkpoint.
  const startup = (async () => {
    lifecycle.add(async () => order.push("database removed"));
    await step;
    lifecycle.check();
    order.push("server started");
  })().catch(async (error) => {
    await lifecycle.stop();
    throw error;
  });
  lifecycle.interrupt();
  // Waiting steps (image download, database wait, engine build) end at once.
  assert.equal(lifecycle.signal.aborted, true);
  assert.ok(lifecycle.signal.reason instanceof DevError);
  assert.equal(lifecycle.interrupted, true);
  assert.equal(lifecycle.stopped, false);
  assert.throws(() => lifecycle.check(), DevError);
  finishStep();
  await assert.rejects(startup, /Stopped before startup completed/);
  await lifecycle.stop();
  assert.deepEqual(order, ["database removed"]);
  // stop() alone also aborts the waiting steps.
  const plain = createLifecycle();
  await plain.stop();
  assert.equal(plain.signal.aborted, true);
});

test("one Ctrl+C that pnpm delivers twice stops once; a later one forces", () => {
  let now = 1000;
  const policy = createInterruptPolicy({ clock: () => now });
  assert.equal(policy(), "stop");
  now += 3; // the terminal's SIGINT, then pnpm forwarding it
  assert.equal(policy(), "ignore");
  now += 900;
  assert.equal(policy(), "ignore");
  now += 200;
  assert.equal(policy(), "force");
  assert.equal(policy(), "force");
});

test("Vite options: same-origin app without CORS, harness directories denied", async () => {
  const options = devViteServerOptions({ port: 5181, apiPort: 40001 });
  assert.equal(options.host, "localhost");
  assert.equal(options.port, 5181);
  assert.equal(options.strictPort, true);
  assert.equal(options.cors, false);
  assert.deepEqual(options.fs.deny, [...VITE_FS_DENY]);
  assert.deepEqual(Object.keys(options.proxy), [PROXY_PATTERN]);
  assert.deepEqual(options.proxy[PROXY_PATTERN], {
    target: "http://127.0.0.1:40001",
    changeOrigin: false,
    xfwd: false,
    ws: false,
  });
  // The deny list replaces Vite's defaults, so it must keep every one of them.
  const { resolveConfig } = await import("vite");
  const resolved = await resolveConfig(
    { configFile: false, envFile: false, logLevel: "silent" },
    "serve",
  );
  for (const pattern of resolved.server.fs.deny)
    assert.ok(VITE_FS_DENY.includes(pattern), pattern);
});

test("the harness's Vite refuses its secrets, sends no CORS headers and leaves SIGTERM to the harness", async (t) => {
  const { createServer } = await import("vite");
  const base = await mkdtemp(join(tmpdir(), "atlas-dev-vite-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const viteRoot = join(base, "repo");
  const secret = '{"databasePassword":"leaked"}';
  await mkdir(join(viteRoot, ".atlas-dev"), { recursive: true });
  await writeFile(join(viteRoot, ".atlas-dev", "secrets.json"), secret);
  await writeFile(join(viteRoot, "page.txt"), "public");
  // A run directory outside the root, as the harness creates in the temp folder.
  const runDir = join(base, ".atlas-dev-run-test");
  await mkdir(runDir);
  await writeFile(join(runDir, "secrets.json"), secret);
  const forwarded = [];
  const api = createHttpServer((req, res) => {
    forwarded.push({ url: req.url, host: req.headers.host });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"api":true}');
  });
  await new Promise((done) => api.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => api.close(done)));

  const sigterm = process.listeners("SIGTERM");
  const stdinEnd =
    process.env.CI === "true" ? null : process.stdin.listeners("end");
  const vite = await createDevViteServer(createServer, {
    root: viteRoot,
    configFile: false,
    envFile: false,
    cacheDir: join(base, "vite-cache"),
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "silent",
    server: devViteServerOptions({ port: 0, apiPort: api.address().port }),
  });
  t.after(() => vite.close());
  // Vite's own handler would close only Vite and exit before the harness cleans up.
  assert.deepEqual(process.listeners("SIGTERM"), sigterm);
  if (stdinEnd) assert.deepEqual(process.stdin.listeners("end"), stdinEnd);
  await vite.listen();
  const port = vite.httpServer.address().port;
  const origin = `http://localhost:${port}`;
  const get = (path, headers = {}) =>
    fetch(origin + path, { headers, redirect: "manual" });

  for (const [path, statuses] of [
    ["/.atlas-dev/secrets.json", [403]],
    ["/%2Eatlas-dev/secrets.json", [403]],
    // Exists only on a case-insensitive file system (macOS by default); else 404.
    ["/.ATLAS-DEV/secrets.json", [403, 404]],
    [`/@fs${runDir}/secrets.json`, [403]],
  ]) {
    const response = await get(path);
    const text = await response.text();
    assert.ok(statuses.includes(response.status), `${path} ${response.status}`);
    assert.ok(!text.includes("leaked"), path);
  }
  const page = await get("/page.txt", { Origin: "http://localhost:1" });
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "public");
  assert.equal(page.headers.get("access-control-allow-origin"), null);
  const preflight = await fetch(origin + "/page.txt", {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:1",
      "Access-Control-Request-Method": "PUT",
    },
  });
  assert.equal(preflight.headers.get("access-control-allow-origin"), null);
  assert.equal(preflight.headers.get("access-control-allow-methods"), null);

  // The proxy forwards /api unchanged (Host included) and nothing that only looks alike.
  const proxied = await get("/api/session?x=1", { Origin: origin });
  assert.equal(proxied.status, 200);
  assert.deepEqual(await proxied.json(), { api: true });
  await get("/apis");
  assert.deepEqual(forwarded, [
    { url: "/api/session?x=1", host: `localhost:${port}` },
  ]);
});

test("servers must have bound a loopback address", () => {
  for (const address of ["127.0.0.1", "::1"])
    requireLoopback({ address, family: "IPv4", port: 1 }, "app server");
  for (const address of [
    { address: "0.0.0.0", port: 1 },
    { address: "::", port: 1 },
    { address: "192.168.1.10", port: 1 },
    "/tmp/socket",
    null,
    undefined,
  ])
    assert.throws(
      () => requireLoopback(address, "app server"),
      DevError,
      JSON.stringify(address),
    );
});

test("failure messages never print a database connection string", () => {
  const leaked = failureMessage(
    new Error(
      "connect failed for postgresql://atlas_dev:0123456789abcdef@127.0.0.1:54329/atlas_dev",
    ),
  );
  assert.doesNotMatch(leaked, /0123456789abcdef|atlas_dev:/);
  assert.match(leaked, /postgresql:\/\/\[redacted\]@127\.0\.0\.1/);
  assert.equal(
    failureMessage(new DevError("Docker is not running.")),
    "Docker is not running.",
  );
});

test("package scripts and gitignore wire the harness; pnpm dev is the hosted harness (DG-113)", () => {
  const root = new URL("../../", import.meta.url);
  const manifest = JSON.parse(
    readFileSync(new URL("package.json", root), "utf8"),
  );
  // DG-113 (owner decision 2026-10-10): one runtime. `pnpm dev` starts hosted Atlas; the
  // file-based local mode stays reachable as `pnpm dev:local` until its code is removed.
  assert.equal(manifest.scripts.dev, "node scripts/dev-managed.mjs");
  // Its port is the active pack's local `localModePort` (vite.config.ts; server/local-settings.mjs).
  assert.equal(manifest.scripts["dev:local"], "vite");
  assert.equal(manifest.scripts["dev:managed"], "node scripts/dev-managed.mjs");
  assert.equal(
    manifest.scripts["dev:managed:reset"],
    "node scripts/dev-managed.mjs --reset",
  );
  assert.equal(
    manifest.scripts["dev:managed:check"],
    "node scripts/dev-managed-check.mjs",
  );
  const ignored = readFileSync(new URL(".gitignore", root), "utf8").split("\n");
  assert.ok(ignored.includes(`${LOCAL.devStateDir}/`));
  // The secrets live outside the repository, whose files every Vite dev server
  // (pnpm dev:local included) serves to anyone who reaches its port.
  assert.equal(DEV_DEFAULTS.stateDir, join(homedir(), LOCAL.devStateDir));
  assert.ok(!`${DEV_DEFAULTS.stateDir}/`.startsWith(fileURLToPath(root)));
  // The local Vite config is not the harness's: it keeps the local plugins.
  const viteConfig = readFileSync(new URL("vite.config.ts", root), "utf8");
  assert.match(viteConfig, /atlasWorkspace\(\)/);
  assert.doesNotMatch(viteConfig, /proxy|dev-managed|ATLAS_DEV/);
});

test("DG-389: pnpm dev names its run as an edge release of HEAD unless the environment already does", async () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const now = new Date(Date.UTC(2026, 0, 5, 3, 5, 7));
  const head = async () => commit;
  const env = await devManaged.devReleaseEnvironment({}, { head, now });
  assert.deepEqual(env, {
    ATLAS_VERSION: "0.0.0-edge.0123456789ab",
    ATLAS_BUILD: "1.260105.30507",
    ATLAS_COMMIT: commit,
  });
  // What the environment already names stays; only the missing parts are filled.
  const other = "fedcba9876543210fedcba9876543210fedcba98";
  assert.deepEqual(
    await devManaged.devReleaseEnvironment(
      { ATLAS_VERSION: "1.2.3", ATLAS_BUILD: "", ATLAS_COMMIT: other },
      { head, now },
    ),
    {
      ATLAS_VERSION: "1.2.3",
      ATLAS_BUILD: "1.260105.30507",
      ATLAS_COMMIT: other,
    },
  );
  // No git checkout (or a commit that is not 40 hex): nothing is invented.
  assert.deepEqual(
    await devManaged.devReleaseEnvironment({}, { head: async () => null, now }),
    {},
  );
  assert.deepEqual(
    await devManaged.devReleaseEnvironment(
      { ATLAS_COMMIT: "abc123" },
      { head, now },
    ),
    { ATLAS_COMMIT: "abc123" },
  );
});
