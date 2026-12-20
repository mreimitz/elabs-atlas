import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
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
  EPHEMERAL_DB_IMAGE,
  NATIVE_DB_PLATFORM,
  ensureDatabase,
  ephemeralImage,
  failureMessage,
  loadDatabaseSecrets,
  parseDevArgs,
  requireDevTarget,
  requireLoopback,
  resetDevManaged,
} from "../dev-managed.mjs";
import { nativePlatform, POSTGRES_TEST_IMAGE } from "../db-suite-plan.mjs";
// A namespace import, so this file still loads where DG-389's export is missing.
import * as devManaged from "../dev-managed.mjs";
// The expected defaults are the active pack's local settings, so the test holds in a fork too.
import { localSettings } from "../../server/local-settings.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "../../server/managed/schema-version.mjs";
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
  images = ["postgres:16", EPHEMERAL_DB_IMAGE],
  // Images here only in another architecture's build (an emulated one on this machine).
  emulated = [],
  failures = {},
  // What `docker exec ... psql` answers inside the running container: the other
  // Atlas servers connected to it and its schema version.
  database = { servers: 0, schema: SUPPORTED_SCHEMA_VERSION },
} = {}) {
  const calls = [];
  const state = {
    containers: new Map(containers.map((c) => [c.name, { ...c }])),
    volumes: new Map(volumes.map((v) => [v.name, { ...v }])),
    images: new Set(images),
    emulated: new Set(emulated),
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
      state.images.add(args.at(-1));
      state.emulated.delete(args.at(-1));
      return "";
    }
    if (sub === "inspect") {
      const found =
        command === "image"
          ? state.images.has(name) && {
              Id: "sha256:postgres",
              Architecture: state.emulated.has(name)
                ? "s390x"
                : NATIVE_DB_PLATFORM.slice("linux/".length),
            }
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
    if (command === "exec") {
      const sql = args.at(-1);
      if (/pg_stat_activity/.test(sql)) return `${database.servers}\n`;
      if (/schema_migrations/.test(sql)) return `${database.schema}\n`;
      throw new Error(`unexpected query ${sql}`);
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

test("DG-584: a throwaway database takes ATLAS_EPHEMERAL_DB_IMAGE, a persistent one never", async () => {
  // DG-597 milestone 2: by default the pinned 16.16 index, the DB suites' own image.
  assert.equal(ephemeralImage(undefined), EPHEMERAL_DB_IMAGE);
  assert.equal(ephemeralImage(""), EPHEMERAL_DB_IMAGE);
  assert.equal(ephemeralImage("postgres:16.16"), "postgres:16.16");
  const digest = `postgres@sha256:${"e".repeat(64)}`;
  assert.equal(ephemeralImage(digest), digest);
  for (const bad of [
    "postgres:17",
    "mysql:8",
    "postgres:16;rm",
    "evil/postgres:16",
    "postgres@sha256:short",
  ])
    assert.throws(() => ephemeralImage(bad), /postgres:16 tag/, bad);
  const imageOf = async (options) => {
    const fake = fakeDocker();
    await ensureDatabase({
      options: { ephemeral: false, dbPort: 54329, ...options },
      secrets,
      log: () => {},
      lifecycle: createLifecycle(),
      target,
      run: fake.run,
      env: { ATLAS_EPHEMERAL_DB_IMAGE: "postgres:16.16" },
    }).catch(() => {});
    return fake.argsOf("run")?.at(-1) ?? fake.argsOf("pull")?.at(-1);
  };
  assert.equal(await imageOf({ ephemeral: true, dbPort: 0 }), "postgres:16.16");
  assert.notEqual(await imageOf({}), "postgres:16.16");
});

test("DG-597 milestone 2: a throwaway database runs the pinned image in this machine's own build; the persistent one stays on postgres:16", async () => {
  const ensureWith = async (fake, options, env = {}) => {
    await ensureDatabase({
      options: { ephemeral: false, dbPort: 54329, ...options },
      secrets,
      log: () => {},
      lifecycle: createLifecycle(),
      target,
      run: fake.run,
      env,
    }).catch(() => {});
    return fake;
  };
  // One image for every throwaway PostgreSQL: the same digest and platform as the DB suites.
  assert.equal(EPHEMERAL_DB_IMAGE, POSTGRES_TEST_IMAGE);
  assert.equal(NATIVE_DB_PLATFORM, nativePlatform());
  const throwaway = { ephemeral: true, dbPort: 0 };
  // Here in the native build: run as it is, with the native platform, nothing pulled.
  const native = await ensureWith(fakeDocker(), throwaway);
  const run = native.argsOf("run");
  assert.equal(run.at(-1), EPHEMERAL_DB_IMAGE);
  assert.ok(hasPair(run, "--platform", NATIVE_DB_PLATFORM));
  assert.equal(native.argsOf("pull"), undefined);
  // Missing, or here only in an emulated build: pulled for the native platform first.
  for (const fake of [
    fakeDocker({ images: ["postgres:16"] }),
    fakeDocker({ emulated: [EPHEMERAL_DB_IMAGE] }),
  ]) {
    await ensureWith(fake, throwaway);
    assert.deepEqual(fake.argsOf("pull"), [
      "pull",
      "--platform",
      NATIVE_DB_PLATFORM,
      EPHEMERAL_DB_IMAGE,
    ]);
    assert.equal(fake.argsOf("run").at(-1), EPHEMERAL_DB_IMAGE);
  }
  // ATLAS_EPHEMERAL_DB_IMAGE still wins, run as Docker has it.
  const override = await ensureWith(
    fakeDocker({ images: ["postgres:16.16"] }),
    throwaway,
    { ATLAS_EPHEMERAL_DB_IMAGE: "postgres:16.16" },
  );
  assert.equal(override.argsOf("run").at(-1), "postgres:16.16");
  assert.ok(!override.argsOf("run").includes("--platform"));
  // The owner's persistent database is never moved: postgres:16, no platform, no new pull.
  const persistent = await ensureWith(fakeDocker(), {});
  assert.equal(persistent.argsOf("run").at(-1), "postgres:16");
  assert.ok(!persistent.argsOf("run").includes("--platform"));
  assert.ok(!persistent.argsOf("run").includes(EPHEMERAL_DB_IMAGE));
  assert.equal(persistent.argsOf("pull"), undefined);
  assert.equal(DEV_DEFAULTS.image, "postgres:16");
});

test("DG-602: ATLAS_EPHEMERAL_DB_PROFILE=1 starts a throwaway database with statement statistics, a persistent one never", async () => {
  const runArgsOf = async (options, env) => {
    const fake = fakeDocker();
    await ensureDatabase({
      options: { ephemeral: false, dbPort: 54329, ...options },
      secrets,
      log: () => {},
      lifecycle: createLifecycle(),
      target,
      run: fake.run,
      env,
    }).catch(() => {});
    return fake.argsOf("run") ?? [];
  };
  const profiled = await runArgsOf(
    { ephemeral: true, dbPort: 0 },
    { ATLAS_EPHEMERAL_DB_PROFILE: "1" },
  );
  const image = profiled.indexOf(EPHEMERAL_DB_IMAGE);
  assert.ok(image > 0, "the image is named");
  assert.ok(
    hasPair(
      profiled.slice(image),
      "-c",
      "shared_preload_libraries=pg_stat_statements",
    ),
    "the module is preloaded after the image",
  );
  assert.ok(hasPair(profiled, "-c", "pg_stat_statements.track_planning=on"));
  const plain = await runArgsOf({ ephemeral: true, dbPort: 0 }, {});
  assert.equal(
    plain.at(-1),
    EPHEMERAL_DB_IMAGE,
    "without the variable the image ends the command",
  );
  assert.ok(!plain.includes("-c"));
  const persistent = await runArgsOf({}, { ATLAS_EPHEMERAL_DB_PROFILE: "1" });
  assert.ok(
    !persistent.includes("shared_preload_libraries=pg_stat_statements"),
  );
});

test("command line: defaults, ports, flags and refusals", () => {
  assert.deepEqual(parseDevArgs([]), {
    port: LOCAL.devPort,
    dbPort: LOCAL.devDatabasePort,
    seed: true,
    reset: false,
    yes: false,
    ephemeral: false,
    identity: "development",
    json: false,
    verbose: false,
    help: false,
    render: "auto",
    convert: "auto",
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

test("DG-397: --identity better-auth only with --ephemeral, and no other kind", () => {
  for (const argv of [
    ["--identity", "better-auth", "--ephemeral"],
    ["--ephemeral", "--identity=better-auth", "--port", "0", "--json"],
  ]) {
    const options = parseDevArgs(argv);
    assert.equal(options.identity, "better-auth", argv.join(" "));
    assert.equal(options.ephemeral, true, argv.join(" "));
  }
  // Without --ephemeral it would create an owner account with a made-up password in the
  // shared development database: refused, in plain words, before anything starts.
  for (const argv of [
    ["--identity", "better-auth"],
    ["--identity", "better-auth", "--port", "0", "--json"],
    ["--identity", "better-auth", "--reset", "--yes"],
    ["--identity", "better-auth", "--external-database"],
  ])
    assert.throws(
      () => parseDevArgs(argv),
      (error) =>
        error instanceof DevUsageError &&
        error.message.startsWith(
          "--identity better-auth works only with --ephemeral",
        ),
      argv.join(" "),
    );
  for (const argv of [
    ["--identity", "--ephemeral"],
    ["--identity", "entra", "--ephemeral"],
    ["--identity", "development", "--ephemeral"],
    ["--identity"],
    ["--identity", "better-auth", "--identity", "better-auth", "--ephemeral"],
  ])
    assert.throws(() => parseDevArgs(argv), DevUsageError, argv.join(" "));
});

// DG-509: email and password for the owner alone is a setting of personal sign-in.
test("DG-509: --owner-only-password only beside --identity better-auth", () => {
  const options = parseDevArgs([
    "--ephemeral",
    "--identity",
    "better-auth",
    "--owner-only-password",
    "--json",
  ]);
  assert.equal(options.ownerOnlyPassword, true);
  assert.equal(parseDevArgs([]).ownerOnlyPassword, undefined);
  for (const argv of [
    ["--owner-only-password"],
    ["--ephemeral", "--owner-only-password"],
    ["--ephemeral", "--setup-walk", "--owner-only-password"],
  ])
    assert.throws(() => parseDevArgs(argv), DevUsageError, argv.join(" "));
});

test("DG-401: --setup-walk only with --ephemeral, without example content or another identity", () => {
  const options = parseDevArgs(["--ephemeral", "--setup-walk", "--json"]);
  assert.equal(options.setupWalk, true);
  assert.equal(options.ephemeral, true);
  // Setup is open only on an empty database.
  assert.equal(options.seed, false);
  assert.equal(parseDevArgs([]).setupWalk, undefined);
  // Its first administrator would stay in the shared development database: refused.
  for (const argv of [
    ["--setup-walk"],
    ["--setup-walk", "--port", "0", "--json"],
    ["--setup-walk", "--external-database"],
  ])
    assert.throws(
      () => parseDevArgs(argv),
      (error) =>
        error instanceof DevUsageError &&
        error.message.startsWith("--setup-walk works only with --ephemeral"),
      argv.join(" "),
    );
  for (const argv of [
    ["--ephemeral", "--setup-walk", "--identity", "better-auth"],
    ["--ephemeral", "--setup-walk=1"],
    ["--ephemeral", "--setup-walk", "--setup-walk"],
  ])
    assert.throws(() => parseDevArgs(argv), DevUsageError, argv.join(" "));
});

test("DG-597: --audit-settle-ms only with --ephemeral, a whole number of milliseconds", () => {
  const options = parseDevArgs([
    "--ephemeral",
    "--audit-settle-ms",
    "3000",
    "--json",
  ]);
  assert.equal(options.auditSettleMs, 3000);
  assert.equal(
    parseDevArgs(["--ephemeral", "--audit-settle-ms=0"]).auditSettleMs,
    0,
  );
  // Without the flag the deployment's five minutes stay.
  assert.equal(parseDevArgs([]).auditSettleMs, undefined);
  assert.equal(parseDevArgs(["--ephemeral"]).auditSettleMs, undefined);
  // The shared development database keeps the deployment's settle time.
  for (const argv of [
    ["--audit-settle-ms", "3000"],
    ["--audit-settle-ms", "3000", "--external-database"],
  ])
    assert.throws(
      () => parseDevArgs(argv),
      (error) =>
        error instanceof DevUsageError &&
        error.message.startsWith(
          "--audit-settle-ms works only with --ephemeral",
        ),
      argv.join(" "),
    );
  for (const argv of [
    ["--ephemeral", "--audit-settle-ms"],
    ["--ephemeral", "--audit-settle-ms", "-1"],
    ["--ephemeral", "--audit-settle-ms", "1.5"],
    ["--ephemeral", "--audit-settle-ms", "12345678"],
    ["--ephemeral", "--audit-settle-ms", "soon"],
  ])
    assert.throws(() => parseDevArgs(argv), DevUsageError, argv.join(" "));
});

test("DG-597: ATLAS_VITE_CACHE_DIR gives a walk slice its own Vite cache beside the default one", () => {
  assert.equal(devManaged.viteCacheDir({}), DEV_DEFAULTS.viteCacheDir);
  assert.equal(
    devManaged.viteCacheDir({
      ATLAS_VITE_CACHE_DIR: ".vite-atlas-managed-shard-2",
    }),
    join(dirname(DEV_DEFAULTS.viteCacheDir), ".vite-atlas-managed-shard-2"),
  );
  for (const name of [
    "../.vite-atlas-managed",
    ".vite-atlas-managed/../../src",
    ".vite",
    "/tmp/.vite-atlas-managed",
    ".vite-atlas-managed..x",
  ])
    assert.throws(
      () => devManaged.viteCacheDir({ ATLAS_VITE_CACHE_DIR: name }),
      DevUsageError,
      name,
    );
});

test("DG-390: --external-database is a plain flag that excludes --reset, --ephemeral and --db-port", () => {
  assert.equal(parseDevArgs(["--external-database"]).externalDatabase, true);
  const full = parseDevArgs([
    "--external-database",
    "--port",
    "0",
    "--no-seed",
    "--json",
  ]);
  assert.equal(full.externalDatabase, true);
  assert.equal(full.port, 0);
  assert.equal(full.seed, false);
  assert.equal(parseDevArgs([]).externalDatabase, undefined);
  for (const argv of [
    ["--external-database", "--reset", "--yes"],
    ["--external-database", "--ephemeral"],
    ["--ephemeral", "--external-database"],
    ["--external-database", "--db-port", "55432"],
    ["--external-database", "--db-port=55432"],
    ["--external-database=postgresql://u:p@h/d"],
    ["--external-database", "--external-database"],
  ])
    assert.throws(() => parseDevArgs(argv), DevUsageError, argv.join(" "));
});

test("DG-390: ATLAS_DATABASE_URL must be one the store accepts without TLS, and no message repeats it", () => {
  for (const ok of [
    "postgresql://atlas:s3cretPassw0rd@127.0.0.1:5432/atlas",
    "postgres://u:p@localhost/db",
    "postgresql://u:p@[::1]:5433/db",
  ])
    assert.equal(
      devManaged.externalDatabaseUrl({ ATLAS_DATABASE_URL: ok }),
      ok,
    );
  for (const [bad, rule] of [
    [undefined, /needs the environment variable ATLAS_DATABASE_URL/],
    ["", /needs the environment variable/],
    ["   ", /needs the environment variable/],
    [
      "mysql://u:s3cretPassw0rd@127.0.0.1/d",
      /postgresql:\/\/ or postgres:\/\//,
    ],
    ["http://u:s3cretPassw0rd@127.0.0.1/d", /postgresql:\/\/ or postgres:\/\//],
    ["s3cretPassw0rd", /postgresql:\/\/ or postgres:\/\//],
    ["POSTGRESQL://u:s3cretPassw0rd@127.0.0.1/d", /lower case/],
    ["Postgres://u:s3cretPassw0rd@127.0.0.1/d", /lower case/],
    ["postgresql://", /needs a host|must be a URL/],
    [
      "postgresql://atlas:s3cretPassw0rd@db.internal:5432/atlas",
      /loopback host/,
    ],
    ["postgresql://atlas:s3cretPassw0rd@10.0.0.5/atlas", /loopback host/],
    [
      "postgresql://atlas:s3cretPassw0rd@127.0.0.1/atlas?sslmode=disable",
      /query string/,
    ],
    ["postgresql://:s3cretPassw0rd@127.0.0.1/atlas", /needs a user name/],
    ["postgresql://127.0.0.1/atlas", /needs a user name/],
    ["postgresql://atlas:s3cretPassw0rd@127.0.0.1", /needs a database name/],
    ["postgresql://atlas:s3cretPassw0rd@127.0.0.1/", /needs a database name/],
  ])
    assert.throws(
      () => devManaged.externalDatabaseUrl({ ATLAS_DATABASE_URL: bad }),
      (error) => {
        assert.ok(error instanceof DevError, String(bad));
        assert.match(error.message, rule, String(bad));
        assert.doesNotMatch(
          error.message,
          /s3cretPassw0rd|db\.internal|10\.0\.0\.5/,
        );
        return true;
      },
      String(bad),
    );
});

/**
 * Runs `body` with a docker on PATH that only records that it was run, and with
 * TMPDIR in a fresh directory, so a path that escapes its fake runner cannot reach
 * real Docker and the per-run directories can be counted.
 */
async function withSentinelDocker(body) {
  const base = await mkdtemp(join(tmpdir(), "dg390-d2-"));
  const bin = join(base, "bin");
  const tmp = join(base, "tmp");
  const marker = join(base, "docker-was-run");
  await mkdir(bin);
  await mkdir(tmp);
  await writeFile(
    join(bin, "docker"),
    `#!/bin/sh\ntouch "${marker}"\nexit 1\n`,
    { mode: 0o755 },
  );
  const saved = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };
  process.env.PATH = bin;
  process.env.TMPDIR = tmp;
  try {
    await body({ base, tmp, marker });
  } finally {
    process.env.PATH = saved.PATH;
    if (saved.TMPDIR === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved.TMPDIR;
    await rm(base, { recursive: true, force: true });
  }
}
const spyRunner = () => {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    throw new DevError("a Docker runner was called");
  };
  return { calls, run };
};
const quietOutput = () => {
  const seen = [];
  return {
    seen,
    output: {
      json: false,
      log: (line) => seen.push(String(line)),
      event: (name, data) => seen.push(name + JSON.stringify(data ?? {})),
      write: (line) => seen.push(String(line)),
      logger: {},
    },
  };
};

test(
  "DG-390: a test run is refused the persistent development target before any Docker runner",
  { timeout: 30000 },
  async () => {
    // First, so that a tree without the guard fails here and goes no further.
    assert.equal(typeof devManaged.refusePersistentTargetUnderTest, "function");
    await withSentinelDocker(async ({ marker }) => {
      const { calls, run } = spyRunner();
      const { output } = quietOutput();
      const options = parseDevArgs(["--port", "0", "--no-seed"]);
      const refused = /refusing to touch the shared dev database/;
      const persistent = [
        DEV_DEFAULTS,
        { ...target, container: "elabs-dev-postgres" },
        { ...target, volume: "elabs-dev-pgdata" },
        { ...target, stateDir: DEV_DEFAULTS.stateDir },
      ];
      for (const t of persistent) {
        await assert.rejects(
          devManaged.startDevManaged(options, output, createLifecycle(), {
            target: t,
            run,
          }),
          refused,
        );
        await assert.rejects(
          ensureDatabase({
            options,
            secrets,
            log: () => {},
            lifecycle: createLifecycle(),
            target: t,
            run,
          }),
          refused,
        );
        await assert.rejects(
          loadDatabaseSecrets({
            ephemeral: false,
            stateDir: t.stateDir,
            target: t,
            run,
          }),
          refused,
        );
        for (const yes of [true, false])
          await assert.rejects(
            resetDevManaged({ yes }, output, { target: t, run }),
            refused,
          );
      }
      // The default target itself, with the runner defaults left in place.
      await assert.rejects(
        devManaged.startDevManaged(options, output, createLifecycle()),
        refused,
      );
      assert.deepEqual(calls, []);
      await assert.rejects(stat(marker), { code: "ENOENT" });
      // A throwaway target, and the throwaway modes, pass the guard.
      devManaged.refusePersistentTargetUnderTest(target);
      // Outside tests and review runs (the real pnpm dev path) the guard lets it through.
      devManaged.refusePersistentTargetUnderTest(DEV_DEFAULTS, {});
      devManaged.refusePersistentTargetUnderTest(DEV_DEFAULTS, {
        PATH: "/usr/bin",
      });
      for (const marker of [
        "NODE_TEST_CONTEXT",
        "ATLAS_TEST",
        "ATLAS_REVIEW_RUN",
      ])
        assert.throws(
          () =>
            devManaged.refusePersistentTargetUnderTest(DEV_DEFAULTS, {
              [marker]: "1",
            }),
          refused,
          marker,
        );
    });
  },
);

test(
  "DG-390: external mode runs no Docker command, never prints the URL and leaves nothing behind; other modes use the runner",
  { timeout: 30000 },
  async () => {
    assert.equal(typeof devManaged.externalDatabaseUrl, "function");
    await withSentinelDocker(async ({ base, tmp, marker }) => {
      const throwaway = {
        container: `dg390-d2-test-${process.pid}`,
        volume: `dg390-d2-test-${process.pid}-data`,
        stateDir: join(base, "state"),
      };
      assert.match(throwaway.container, /^dg390-d2-test-/);
      const url = "postgresql://atlas:s3cretPassw0rd@127.0.0.1:1/atlas";
      const { calls, run } = spyRunner();
      const { output, seen } = quietOutput();
      const external = parseDevArgs([
        "--external-database",
        "--port",
        "0",
        "--no-seed",
      ]);

      // Refused URLs end before anything starts.
      for (const env of [
        {},
        { ATLAS_DATABASE_URL: "postgresql://u:p@db.internal/d" },
      ])
        await assert.rejects(
          devManaged.startDevManaged(external, output, createLifecycle(), {
            target: throwaway,
            run,
            env,
          }),
          /ATLAS_DATABASE_URL/,
        );
      // A URL nothing listens on: startup reaches the database wait, then Ctrl+C ends it.
      const lifecycle = createLifecycle();
      const started = devManaged.startDevManaged(external, output, lifecycle, {
        target: throwaway,
        run,
        env: { ATLAS_DATABASE_URL: url },
      });
      setTimeout(() => lifecycle.interrupt(), 600);
      await assert.rejects(started, (error) => {
        assert.match(error.message, /Stopped before startup completed/);
        assert.doesNotMatch(error.message, /s3cretPassw0rd/);
        return true;
      });
      assert.deepEqual(calls, []);
      await assert.rejects(stat(marker), { code: "ENOENT" });
      assert.doesNotMatch(seen.join("\n"), /s3cretPassw0rd|127\.0\.0\.1:1/);
      assert.ok(seen.some((line) => line.startsWith("dev-managed-database")));
      // The per-run directory is gone and the target's state directory was never made.
      assert.deepEqual(await readdir(tmp), []);
      await assert.rejects(stat(throwaway.stateDir), { code: "ENOENT" });

      // The same seam is live for the Docker modes: they do call the runner.
      await assert.rejects(
        devManaged.startDevManaged(
          parseDevArgs(["--port", "0", "--no-seed"]),
          output,
          createLifecycle(),
          { target: throwaway, run },
        ),
        /a Docker runner was called/,
      );
      assert.equal(calls.length, 1);
      await assert.rejects(stat(marker), { code: "ENOENT" });
    });
  },
);

test(
  "DG-390: under a test marker an external URL on the development port or database is refused before anything starts",
  { timeout: 30000 },
  async () => {
    assert.equal(
      typeof devManaged.refusePersistentExternalUnderTest,
      "function",
    );
    await withSentinelDocker(async ({ base, marker }) => {
      const throwaway = {
        container: `dg390-d2-test-${process.pid}`,
        volume: `dg390-d2-test-${process.pid}-data`,
        stateDir: join(base, "state"),
      };
      const { calls, run } = spyRunner();
      const { output } = quietOutput();
      const external = parseDevArgs([
        "--external-database",
        "--port",
        "0",
        "--no-seed",
      ]);
      for (const url of [
        `postgresql://atlas:s3cretPassw0rd@127.0.0.1:${DEV_DEFAULTS.dbPort}/other`,
        `postgresql://atlas:s3cretPassw0rd@localhost:${DEV_DEFAULTS.dbPort}/other`,
        `postgresql://atlas:s3cretPassw0rd@127.0.0.1:1/${DEV_DEFAULTS.database}`,
        `postgresql://atlas:s3cretPassw0rd@127.0.0.1:1/${DEV_DEFAULTS.database.replace("_", "%5F")}`,
      ]) {
        assert.throws(
          () =>
            devManaged.refusePersistentExternalUnderTest(url, {
              ATLAS_TEST: "1",
            }),
          /refusing to touch the shared dev database/,
        );
        // An already interrupted lifecycle: a regressed guard ends at the
        // lifecycle check before any socket opens, and the assertion fails.
        const interrupted = createLifecycle();
        interrupted.interrupt();
        await assert.rejects(
          devManaged.startDevManaged(external, output, interrupted, {
            target: throwaway,
            run,
            env: { ATLAS_DATABASE_URL: url },
          }),
          (error) => {
            assert.match(
              error.message,
              /refusing to touch the shared dev database/,
            );
            assert.doesNotMatch(error.message, /s3cretPassw0rd/);
            return true;
          },
        );
      }
      // Invalid percent-encoding in the database name is compared raw, not thrown on.
      devManaged.refusePersistentExternalUnderTest(
        "postgresql://atlas:pw@127.0.0.1:1/%zz",
        { ATLAS_TEST: "1" },
      );
      assert.deepEqual(calls, []);
      await assert.rejects(stat(marker), { code: "ENOENT" });
    });
  },
);

test(
  "DG-390: under a test marker hex ids, symlinked state directories and an inspected persistent container are refused with no Docker command after the inspect",
  { timeout: 30000 },
  async () => {
    assert.equal(
      typeof devManaged.refuseInspectedPersistentUnderTest,
      "function",
    );
    await withSentinelDocker(async ({ base, marker }) => {
      const refused = /refusing to touch the shared dev database/;
      const { calls, run } = spyRunner();
      const { output } = quietOutput();
      const options = parseDevArgs([]);
      const ensureWith = (t, runner) =>
        ensureDatabase({
          options,
          secrets,
          log: () => {},
          lifecycle: createLifecycle(),
          target: t,
          run: runner,
        });
      // A bare hex value can be an ID prefix of the real container or volume.
      for (const t of [
        { ...target, container: "0123456789ab" },
        { ...target, volume: "0123456789abcdef0123456789abcdef" },
      ]) {
        assert.throws(
          () => devManaged.refusePersistentTargetUnderTest(t),
          refused,
        );
        await assert.rejects(ensureWith(t, run), refused);
        await assert.rejects(
          resetDevManaged({ yes: true }, output, { target: t, run }),
          refused,
        );
      }
      // A symlinked parent of the owner's secrets directory is seen through.
      const link = join(base, "home-link");
      await symlink(dirname(DEV_DEFAULTS.stateDir), link);
      const linked = {
        ...target,
        stateDir: join(link, basename(DEV_DEFAULTS.stateDir)),
      };
      assert.throws(
        () => devManaged.refusePersistentTargetUnderTest(linked),
        refused,
      );
      await assert.rejects(
        loadDatabaseSecrets({
          ephemeral: false,
          stateDir: linked.stateDir,
          target: linked,
          run,
        }),
        refused,
      );
      assert.deepEqual(calls, []);
      // A throwaway name that resolves to the owner's container or volume once inspected.
      for (const inspected of [
        { Name: "/elabs-dev-postgres", Config: { Labels: MANAGED } },
        {
          Name: "/alias",
          Mounts: [{ Name: "elabs-dev-pgdata" }],
          Config: { Labels: MANAGED },
        },
      ]) {
        const seen = [];
        const stub = async (args) => {
          seen.push(args);
          if (args[0] === "version") return "28.0.0";
          if (args[0] === "container" && args[1] === "inspect")
            return JSON.stringify([inspected]);
          throw new DevError("a Docker command followed the inspect");
        };
        await assert.rejects(ensureWith(target, stub), refused);
        await assert.rejects(
          resetDevManaged({ yes: true }, output, { target, run: stub }),
          (error) => {
            assert.match(error.message, refused);
            return true;
          },
        );
        assert.ok(
          seen.every(
            (args) =>
              ["version", "container", "volume"].includes(args[0]) &&
              (args[0] === "version" || args[1] === "inspect"),
          ),
        );
      }
      await assert.rejects(stat(marker), { code: "ENOENT" });
    });
  },
);

test(
  "DG-390: an external database that answers with an SQLSTATE error fails at once with only the code",
  { timeout: 30000 },
  async () => {
    assert.equal(typeof devManaged.waitForDatabase, "function");
    const fake = createNetServer((socket) => {
      socket.once("data", () => {
        const fields = Buffer.from(
          'SERROR\0VERROR\0C3D000\0Mdatabase "nodb" does not exist\0\0',
        );
        const header = Buffer.alloc(5);
        header.write("E");
        header.writeInt32BE(fields.length + 4, 1);
        socket.end(Buffer.concat([header, fields]));
      });
      socket.on("error", () => {});
    });
    await new Promise((done) => fake.listen(0, "127.0.0.1", done));
    try {
      const url = `postgresql://atlas:s3cretPassw0rd@127.0.0.1:${fake.address().port}/nodb`;
      const started = Date.now();
      await assert.rejects(
        devManaged.waitForDatabase(url, undefined, 3000, undefined, true),
        (error) => {
          assert.ok(error instanceof DevError);
          assert.match(error.message, /\(SQLSTATE 3D000\)/);
          assert.doesNotMatch(
            error.message,
            /s3cretPassw0rd|nodb|127\.0\.0\.1/,
          );
          return true;
        },
      );
      assert.ok(
        Date.now() - started < 5000,
        "failed at once, not after retries",
      );
    } finally {
      await new Promise((done) => fake.close(done));
    }
  },
);

test(
  "DG-390: external mode removes ATLAS_DATABASE_URL from the process environment once read",
  { timeout: 30000 },
  async () => {
    const saved = process.env.ATLAS_DATABASE_URL;
    try {
      await withSentinelDocker(async ({ base, marker }) => {
        const throwaway = {
          container: `dg390-d2-test-${process.pid}`,
          volume: `dg390-d2-test-${process.pid}-data`,
          stateDir: join(base, "state"),
        };
        const { calls, run } = spyRunner();
        const { output } = quietOutput();
        process.env.ATLAS_DATABASE_URL =
          "postgresql://atlas:s3cretPassw0rd@127.0.0.1:1/atlas";
        const lifecycle = createLifecycle();
        const started = devManaged.startDevManaged(
          parseDevArgs(["--external-database", "--port", "0", "--no-seed"]),
          output,
          lifecycle,
          { target: throwaway, run },
        );
        setTimeout(() => lifecycle.interrupt(), 600);
        await assert.rejects(started, /Stopped before startup completed/);
        assert.equal(process.env.ATLAS_DATABASE_URL, undefined);
        assert.deepEqual(calls, []);
        await assert.rejects(stat(marker), { code: "ENOENT" });
      });
    } finally {
      if (saved === undefined) delete process.env.ATLAS_DATABASE_URL;
      else process.env.ATLAS_DATABASE_URL = saved;
    }
  },
);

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
  // A running container is first asked whether another Atlas server uses it.
  const asked = [
    "container inspect",
    `exec ${target.container}`,
    "container inspect",
  ];
  assert.deepEqual(fake.commands(), asked);
  // --db-port 0 accepts whatever loopback port the container has.
  fake.calls.length = 0;
  assert.equal((await ensure(fake, { dbPort: 0 })).port, 54329);
  assert.deepEqual(fake.commands(), asked);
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

test("a database another Atlas server is connected to is neither recreated nor migrated to another schema", async () => {
  const another = { HostIp: "127.0.0.1", HostPort: "55329" };
  // Incident 2026-11-30: --db-port recreated the shared container under a
  // running server, and the new run migrated it past that server's schema.
  const anywhere = { HostIp: "0.0.0.0", HostPort: "55329" };
  for (const [bindings, dbPort, database, refusal] of [
    [
      [another],
      55493,
      { servers: 3, schema: SUPPORTED_SCHEMA_VERSION },
      /connected to the development database atlas-dev-test-db, so it is not recreated for 127\.0\.0\.1:55493\. Stop that server first, or run with --ephemeral/,
    ],
    [
      [anywhere],
      0,
      { servers: 1, schema: SUPPORTED_SCHEMA_VERSION },
      /so it is not recreated for 127\.0\.0\.1:a free port/,
    ],
    [
      [another],
      55329,
      { servers: 3, schema: SUPPORTED_SCHEMA_VERSION - 2 },
      new RegExp(
        `at schema ${SUPPORTED_SCHEMA_VERSION - 2} and this checkout expects ${SUPPORTED_SCHEMA_VERSION}; migrating it would leave that server not ready`,
      ),
    ],
  ]) {
    const fake = fakeDocker({
      containers: [existing({ bindings })],
      volumes: [ownVolume],
      database,
    });
    const label = JSON.stringify({ bindings, dbPort, database });
    await assert.rejects(
      ensure(fake, { dbPort }),
      (error) => error instanceof DevError && refusal.test(error.message),
      label,
    );
    assert.ok(
      !fake.calls.some(([command]) => ["rm", "run", "start"].includes(command)),
      label,
    );
    assert.equal(fake.state.containers.get(target.container).id, "c-existing");
  }
  // No other server, or one on the same schema at the same port: reused as before.
  for (const database of [
    { servers: 0, schema: SUPPORTED_SCHEMA_VERSION - 2 },
    { servers: 2, schema: SUPPORTED_SCHEMA_VERSION },
  ]) {
    const fake = fakeDocker({
      containers: [existing({ bindings: [another] })],
      volumes: [ownVolume],
      database,
    });
    const result = await ensure(fake, { dbPort: 55329 });
    assert.equal(result.container, target.container, JSON.stringify(database));
    assert.equal(fake.state.containers.get(target.container).id, "c-existing");
  }
  // A stopped container has no server connected: nothing is asked inside it.
  const stopped = fakeDocker({
    containers: [existing({ running: false, bindings: [another] })],
    volumes: [ownVolume],
    database: { servers: 3, schema: 1 },
  });
  await ensure(stopped, { dbPort: 55493 });
  assert.ok(!stopped.calls.some(([command]) => command === "exec"));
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
  const { configure, ...proxy } = options.proxy[PROXY_PATTERN];
  assert.deepEqual(proxy, {
    target: "http://127.0.0.1:40001",
    changeOrigin: false,
    xfwd: false,
    ws: false,
  });
  // Drops a request the browser dropped (the test below).
  assert.equal(typeof configure, "function");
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

test("a request the browser drops before the API server answers is dropped at the API server too", async (t) => {
  // Vite's proxy ends the API server's response when the browser goes away only once that
  // response has started. A change stream (`GET /api/v1/events`) the page drops sooner, a load
  // or reload right after the page opened it, stayed open at the API server until its 30-minute
  // lifetime and held one of the person's eight streams (2026-11-30 walk: 429 from step ~115 on).
  const { createServer } = await import("vite");
  const base = await mkdtemp(join(tmpdir(), "atlas-dev-vite-drop-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  let arrived;
  const arrival = new Promise((resolve) => (arrived = resolve));
  let closed;
  const closing = new Promise((resolve) => (closed = resolve));
  const api = createHttpServer((req, res) => {
    res.on("close", () => closed(res.writableEnded ? "ended" : "dropped"));
    arrived(res);
  });
  await new Promise((done) => api.listen(0, "127.0.0.1", done));
  t.after(() => {
    api.closeAllConnections();
    return new Promise((done) => api.close(done));
  });
  const vite = await createDevViteServer(createServer, {
    root: base,
    configFile: false,
    envFile: false,
    cacheDir: join(base, "vite-cache"),
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "silent",
    server: devViteServerOptions({ port: 0, apiPort: api.address().port }),
  });
  t.after(() => vite.close());
  await vite.listen();
  const origin = `http://localhost:${vite.httpServer.address().port}`;

  const browser = new AbortController();
  const request = fetch(`${origin}/api/v1/events`, {
    signal: browser.signal,
    headers: { Accept: "text/event-stream" },
  }).catch(() => null);
  const upstream = await arrival;
  // The browser goes away while the API server is still preparing the stream.
  browser.abort();
  await request;
  await new Promise((resolve) => setTimeout(resolve, 200));
  // Then the API server opens the stream, as the event hub does after its head read.
  upstream.writeHead(200, { "Content-Type": "text/event-stream" });
  upstream.write(": open\n\n");
  const outcome = await Promise.race([
    closing,
    new Promise((resolve) => setTimeout(() => resolve("still open"), 3000)),
  ]);
  assert.equal(outcome, "dropped");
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
  // DG-113 (owner decision 2026-10-10): one runtime. `pnpm dev` starts hosted Atlas; no
  // script starts the file-based local mode any more (owner decision 2026-11-24).
  assert.equal(manifest.scripts.dev, "node scripts/dev-managed.mjs");
  assert.equal(manifest.scripts["dev:local"], undefined);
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
  // serves to anyone who reaches its port.
  assert.equal(DEV_DEFAULTS.stateDir, join(homedir(), LOCAL.devStateDir));
  assert.ok(!`${DEV_DEFAULTS.stateDir}/`.startsWith(fileURLToPath(root)));
  // The Vite config is not the harness's, and DG-113 removed local mode's workspace middleware
  // (`/api/workspace/*`) from it.
  const viteConfig = readFileSync(new URL("vite.config.ts", root), "utf8");
  assert.doesNotMatch(viteConfig, /atlasWorkspace|workspace-plugin/);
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
