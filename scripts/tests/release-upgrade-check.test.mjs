import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  ADMIN_ROLE_SQL,
  MAX_STEP_TIMEOUT_MS,
  MIGRATE_SCRIPT,
  PROBE_SCRIPT,
  dockerRunner,
  enforced,
  exitCodeOf,
  runnerTimeout,
  isImageRef,
  judge,
  judgeRollback,
  main,
  parseArgs,
  runSecrets,
  runUpgradeCheck,
} from "../release/upgrade-check.mjs";

const script = fileURLToPath(
  new URL("../release/upgrade-check.mjs", import.meta.url),
);
const RUN = "test-run";
const PG = "atlas-upgrade-check-test-run-pg";
const OPS = "atlas-upgrade-check-test-run-ops";
const PREV = "atlas-upgrade-check-test-run-previous";
const VOL = "atlas-upgrade-check-test-run-pgdata";
const PREV_OPS = "atlas-upgrade-check-test-run-previous-ops";
const PREVIOUS_OPS = "registry.invalid/atlas-ops:1.2.4";
const LABEL = "atlas.upgrade-check=test-run";
const NEW_OPS = "registry.invalid/atlas-ops:1.3.0";
const PREVIOUS = "registry.invalid/atlas:1.2.4";
const CONFLICT_TEXT = `docker: Error response from daemon: Conflict. The container name "/atlas-upgrade-check-test-run-previous" is already in use by container "0123abcd". You have to remove (or rename) that container to be able to reuse that name.`;

/** Deterministic, distinct secrets: each call fills its buffer with a new byte. */
function fixedSecrets() {
  let next = 0xa1;
  let ids = 0;
  return runSecrets({
    bytes: (n) => Buffer.alloc(n, next++),
    uuid: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
  });
}

const probeOk = {
  live: 200,
  ready: 200,
  version: {
    status: 200,
    body: {
      mode: "managed",
      release: { version: "1.2.4", build: "b", commit: "c" },
    },
  },
  supportedSchema: 104,
  probes: { store: true, policy: true, identity: true },
};
// Today's real image in an isolated run, previous release on an older schema.
const probeNewerSchema = {
  ...probeOk,
  ready: 503,
  supportedSchema: 101,
  probes: { store: false, policy: true, identity: false },
};

/** A fake runner that records each call and answers by step. */
function fakeRunner({ probe = probeOk, fail = {}, hang, onCall } = {}) {
  const calls = [];
  const runner = (args, options) => {
    calls.push({ args, ...options });
    const step = stepOf(args);
    onCall?.(step, args);
    if (hang === step) return new Promise(() => {});
    if (fail[step]) return Promise.resolve(fail[step]);
    const ok = (stdout = "") =>
      Promise.resolve({ code: 0, stdout, stderr: "" });
    switch (step.startsWith("inspect ") ? "inspect-container" : step) {
      case "label-volume":
        return ok(`${RUN}\n`);
      case "inspect-volume":
        return Promise.resolve({
          code: 1,
          stdout: "[]",
          stderr: `Error response from daemon: get ${args.at(-1)}: no such volume`,
        });
      case "inspect-container":
        return Promise.resolve({
          code: 1,
          stdout: "[]",
          stderr: `Error: No such container: ${args.at(-1)}`,
        });
      case "roles":
        return ok(JSON.stringify({ dbRoles: "complete", phase: "roles" }));
      case "migrate":
        return ok(JSON.stringify({ version: 104, applied: 104 }));
      case "grants":
      case "previous-grants":
        return ok(JSON.stringify({ dbRoles: "complete", phase: "grants" }));
      case "previous-migrate":
        return ok(JSON.stringify({ version: 104, applied: 0, newer: 1 }));
      case "probe":
        return ok(`starting\n${JSON.stringify(probe)}`);
      default:
        return ok("id");
    }
  };
  return { runner, calls };
}
function stepOf(args) {
  if (args[0] === "exec" && args.includes(PREV_OPS))
    return `previous-${baseStepOf(args)}`;
  return baseStepOf(args);
}
function baseStepOf(args) {
  if (args[0] === "volume" && args.includes("--format")) return "label-volume";
  if (args[1] === "inspect")
    return args[0] === "volume" ? "inspect-volume" : `inspect ${args.at(-1)}`;
  if (args[0] === "volume")
    return args[1] === "create" ? "volume" : "remove-volume";
  if (args[0] === "rm") return `remove ${args.at(-1)}`;
  if (args[0] === "run") return args[args.indexOf("--name") + 1];
  if (args.includes("pg_isready")) return "database-ready";
  if (args.includes("psql")) return "admin-role";
  if (args.includes("--phase=roles")) return "roles";
  if (args.includes("--phase=grants")) return "grants";
  if (args.includes(MIGRATE_SCRIPT)) return "migrate";
  if (args.includes(PROBE_SCRIPT)) return "probe";
  return "unknown";
}

async function check(overrides = {}) {
  const secrets = overrides.secrets ?? fixedSecrets();
  const lines = { out: [], log: [] };
  const exits = [];
  const signals = overrides.signals ?? new EventEmitter();
  const fake = overrides.fake ?? fakeRunner();
  const result = await runUpgradeCheck({
    newOps: NEW_OPS,
    previous: PREVIOUS,
    version: "1.3.0",
    run: RUN,
    secrets,
    sleep: async () => {},
    signals,
    exit: (code) => exits.push(code),
    out: (line) => lines.out.push(line),
    log: (line) => lines.log.push(line),
    runner: fake.runner,
    ...overrides.options,
  });
  await new Promise((resolve) => setImmediate(resolve));
  return { ...result, calls: fake.calls, lines, exits, secrets, signals };
}

const env = (...names) => names.flatMap((name) => ["--env", name]);
const hardened = [
  "--read-only",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
];
const ROLES_ENV = [
  "ATLAS_DB_ADMIN_URL",
  "ATLAS_DB_ADMIN_TLS",
  "ATLAS_DB_NAME",
  "ATLAS_DB_MIGRATOR_PASSWORD",
  "ATLAS_DB_RUNTIME_PASSWORD",
  "ATLAS_DB_BACKUP_PASSWORD",
];
const RUNTIME_ENV = [
  "ATLAS_DATABASE_URL",
  "ATLAS_DATABASE_TLS",
  "ATLAS_PUBLIC_ORIGIN",
  "ATLAS_ENTRA_TENANT_ID",
  "ATLAS_ENTRA_CLIENT_ID",
  "ATLAS_ENTRA_CLIENT_SECRET",
  "ATLAS_CURSOR_KEYS",
  "ATLAS_API_KEY_PEPPER",
  "ATLAS_ENTRA_MEMBERSHIP_MODE",
  "ATLAS_ENTRA_READINESS_OBJECT_ID",
  "ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS",
  "ATLAS_SESSION_ABSOLUTE_MS",
  "ATLAS_SESSION_IDLE_MS",
  "ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS",
  "ATLAS_LOGIN_ATTEMPT_TTL_MS",
  "ATLAS_IDENTITY_NETWORK_TIMEOUT_MS",
  "ATLAS_GRAPH_MAX_PAGES",
  "ATLAS_GRAPH_MAX_RESULTS",
  "ATLAS_GRAPH_MAX_RESPONSE_BYTES",
];
const SETUP = [
  ["volume", "inspect", VOL],
  ["volume", "create", "--label", LABEL, VOL],
  [
    "volume",
    "inspect",
    "--format",
    '{{index .Labels "atlas.upgrade-check"}}',
    VOL,
  ],
  ["container", "inspect", PG],
  [
    "run",
    "--detach",
    "--pull",
    "never",
    "--name",
    PG,
    "--label",
    LABEL,
    "--network",
    "none",
    "--volume",
    `${VOL}:/var/lib/postgresql/data`,
    ...env("POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB"),
    "postgres:16",
  ],
  [
    "exec",
    PG,
    "pg_isready",
    "-h",
    "127.0.0.1",
    "-U",
    "atlas_bootstrap",
    "-d",
    "postgres",
  ],
  [
    "exec",
    "--interactive",
    ...env("ATLAS_UPGRADE_ADMIN_PASSWORD"),
    PG,
    "psql",
    "-X",
    "-q",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "atlas_bootstrap",
    "-d",
    "postgres",
  ],
  ["container", "inspect", OPS],
  [
    "run",
    "--detach",
    "--pull",
    "never",
    "--name",
    OPS,
    "--label",
    LABEL,
    ...hardened,
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,mode=1777,size=64m",
    "--network",
    `container:${PG}`,
    NEW_OPS,
    "node",
    "-e",
    "setInterval(() => {}, 1 << 30)",
  ],
  [
    "exec",
    ...env(...ROLES_ENV),
    OPS,
    "node",
    "scripts/db-roles-managed.mjs",
    "--phase=roles",
  ],
  [
    "exec",
    ...env("ATLAS_UPGRADE_MIGRATION_URL"),
    OPS,
    "node",
    "--input-type=module",
    "-e",
    MIGRATE_SCRIPT,
  ],
  [
    "exec",
    ...env("ATLAS_DB_ADMIN_URL", "ATLAS_DB_ADMIN_TLS", "ATLAS_DB_NAME"),
    OPS,
    "node",
    "scripts/db-roles-managed.mjs",
    "--phase=grants",
  ],
  ["container", "inspect", PREV],
  [
    "run",
    "--detach",
    "--pull",
    "never",
    "--name",
    PREV,
    "--label",
    LABEL,
    ...hardened,
    "--network",
    `container:${PG}`,
    ...env(...RUNTIME_ENV),
    PREVIOUS,
  ],
  ["exec", PREV, "node", "--input-type=module", "-e", PROBE_SCRIPT],
];
const CLEANUP_ALL = [
  ["rm", "--force", "--volumes", PREV],
  ["rm", "--force", "--volumes", OPS],
  ["rm", "--force", "--volumes", PG],
  ["volume", "rm", "--force", VOL],
];

test("the step plan runs each docker step with its exact argv, then removes what it created", async () => {
  const { exitCode, report, calls, lines } = await check();
  assert.equal(exitCode, 0);
  assert.equal(report.status, "pass");
  assert.equal(report.databaseSchema, 104);
  assert.deepEqual(
    calls.map((c) => c.args),
    [...SETUP, ...CLEANUP_ALL],
  );
  assert.deepEqual(
    report.checks.map((c) => [c.name, c.pass]),
    [
      ["previous-live", true],
      ["previous-version", true],
      ["previous-ready", true],
    ],
  );
  assert.deepEqual(JSON.parse(lines.out.at(-1)).status, "pass");
  assert.equal(
    calls.find((c) => stepOf(c.args) === "admin-role").input,
    ADMIN_ROLE_SQL,
  );
});

test("the database waits for pg_isready, bounded", async () => {
  let refusals = 3;
  const fake = fakeRunner({
    onCall: () => {},
  });
  const runner = (args, options) =>
    stepOf(args) === "database-ready" && refusals-- > 0
      ? (fake.calls.push({ args, ...options }),
        Promise.resolve({ code: 2, stdout: "", stderr: "" }))
      : fake.runner(args, options);
  const { exitCode, calls } = await check({
    fake: { runner, calls: fake.calls },
  });
  assert.equal(exitCode, 0);
  assert.equal(
    calls.filter((c) => stepOf(c.args) === "database-ready").length,
    4,
  );

  const never = fakeRunner({
    fail: { "database-ready": { code: 2, stdout: "", stderr: "" } },
  });
  const stuck = await check({ fake: never });
  assert.equal(stuck.exitCode, 1);
  assert.equal(stuck.report.status, "error");
  assert.equal(
    stuck.calls.filter((c) => stepOf(c.args) === "database-ready").length,
    120,
  );
});

test("the database has no network and no container publishes a port", async () => {
  const { calls } = await check();
  const runs = calls.filter((c) => c.args[0] === "run");
  assert.equal(runs.length, 3);
  for (const { args } of runs) {
    assert.equal(
      args.filter((a) => a === "--network").length,
      1,
      args.join(" "),
    );
    assert.deepEqual(
      args.slice(args.indexOf("--pull"), args.indexOf("--pull") + 2),
      ["--pull", "never"],
    );
    for (const arg of args)
      assert.doesNotMatch(
        arg,
        /^(-p|-P|--publish|--publish-all|--expose)(=|$)/,
        arg,
      );
  }
  const network = (args) => args[args.indexOf("--network") + 1];
  assert.equal(network(runs[0].args), "none");
  assert.equal(network(runs[1].args), `container:${PG}`);
  assert.equal(network(runs[2].args), `container:${PG}`);
  for (const { args } of calls)
    assert.ok(
      !args.some((a) => /^(--network|--net)=/.test(a) || a === "host"),
      args.join(" "),
    );
});

test("no secret appears in any argv or output; secrets travel only in the docker CLI's environment", async () => {
  const secrets = fixedSecrets();
  assert.equal(new Set(secrets.values).size, 8);
  // stderr that echoes a secret (psql quoting the statement) is redacted.
  const fake = fakeRunner({
    fail: {
      grants: {
        code: 1,
        stdout: "",
        stderr: `ERROR near ${secrets.values[1]}`,
      },
    },
  });
  const failed = await check({ secrets, fake });
  const ok = await check({ secrets });
  for (const run of [failed, ok]) {
    for (const { args } of run.calls) {
      for (const arg of args) {
        for (const secret of run.secrets.values)
          assert.ok(
            !arg.includes(secret),
            `secret in argv: ${args.slice(0, 3).join(" ")}`,
          );
      }
      assert.ok(!args.some((a) => /^--env=/.test(a)), args.join(" "));
      args.forEach((arg, i) => {
        if (arg === "--env")
          assert.match(
            args[i + 1],
            /^[A-Z][A-Z0-9_]*$/,
            "env passed by name only",
          );
      });
    }
    for (const line of [...run.lines.out, ...run.lines.log])
      for (const secret of run.secrets.values)
        assert.ok(!line.includes(secret), line);
  }
  assert.match(failed.lines.log.join("\n"), /\[redacted\]/);
  // Each named variable reaches the docker CLI with its value.
  for (const { args, env: given = {} } of ok.calls)
    args.forEach((arg, i) => {
      if (arg === "--env")
        assert.equal(typeof given[args[i + 1]], "string", args[i + 1]);
    });
  const byStep = Object.fromEntries(ok.calls.map((c) => [stepOf(c.args), c]));
  const [bootstrap, admin, migrator, runtime] = secrets.values;
  assert.equal(byStep[PG].env.POSTGRES_PASSWORD, bootstrap);
  assert.equal(byStep["admin-role"].env.ATLAS_UPGRADE_ADMIN_PASSWORD, admin);
  assert.ok(byStep.migrate.env.ATLAS_UPGRADE_MIGRATION_URL.includes(migrator));
  assert.ok(byStep[PREV].env.ATLAS_DATABASE_URL.includes(runtime));
  assert.ok(
    !ADMIN_ROLE_SQL.includes(admin) && !MIGRATE_SCRIPT.includes(migrator),
  );
});

test("a failed step exits 1 and removes exactly what was created, at any version", async () => {
  for (const version of ["0.4.0", "1.3.0"]) {
    const fake = fakeRunner({
      fail: { migrate: { code: 1, stdout: "", stderr: "boom" } },
    });
    const { exitCode, report, calls, lines } = await check({
      fake,
      options: { version },
    });
    assert.equal(exitCode, 1, version);
    assert.equal(report.status, "error");
    assert.match(lines.log.join("\n"), /step migrate exited 1: boom/);
    assert.deepEqual(
      calls.map((c) => c.args),
      [
        ...SETUP.slice(0, 11),
        ["rm", "--force", "--volumes", OPS],
        ["rm", "--force", "--volumes", PG],
        ["volume", "rm", "--force", VOL],
      ],
    );
  }
});

test("a hung docker step trips the watchdog, exits 1 and still cleans up", async () => {
  const fake = fakeRunner({ hang: "admin-role" });
  const { exitCode, report, calls } = await check({
    fake,
    options: { stepTimeoutMs: 20 },
  });
  assert.equal(exitCode, 1);
  assert.match(
    report.failures[0],
    /^Watchdog: "docker exec --interactive" gave no completion within 0.02s$/,
  );
  assert.deepEqual(calls.map((c) => c.args).slice(7), [
    ["rm", "--force", "--volumes", PG],
    ["volume", "rm", "--force", VOL],
  ]);
});

test("every docker call carries a watchdog of at most 120 s", async () => {
  const { calls } = await check();
  for (const call of calls)
    assert.ok(call.timeoutMs > 0 && call.timeoutMs <= 120_000, call.args[0]);
  assert.equal(MAX_STEP_TIMEOUT_MS, 120_000);
  await assert.rejects(
    check({ options: { stepTimeoutMs: 120_001 } }),
    /at most 120000 ms/,
  );
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  test(`${signal} during a step cleans up, stops further steps and exits 130`, async () => {
    const signals = new EventEmitter();
    const fake = fakeRunner({
      onCall: (step) => step === "migrate" && signals.emit(signal),
    });
    const { exitCode, report, calls, exits } = await check({ fake, signals });
    assert.equal(exitCode, 130);
    assert.equal(report.status, "interrupted");
    assert.deepEqual(exits, [130]);
    assert.deepEqual(
      calls.map((c) => c.args),
      [
        ...SETUP.slice(0, 11),
        ["rm", "--force", "--volumes", OPS],
        ["rm", "--force", "--volumes", PG],
        ["volume", "rm", "--force", VOL],
      ],
    );
    assert.equal(
      signals.listenerCount("SIGINT") + signals.listenerCount("SIGTERM"),
      0,
    );
  });
}

test("the run removes its signal handlers when it ends", async () => {
  const { signals } = await check();
  assert.equal(
    signals.listenerCount("SIGINT") + signals.listenerCount("SIGTERM"),
    0,
  );
});

test("a cleanup that leaves something behind turns a pass into exit 1; a resource never created is not left behind", async () => {
  const fake = fakeRunner({
    fail: { [`remove ${OPS}`]: { code: 1, stdout: "", stderr: "daemon busy" } },
  });
  const { exitCode, report, lines } = await check({ fake });
  assert.equal(exitCode, 1);
  assert.deepEqual(report.leftBehind, [OPS]);
  assert.match(
    lines.log.join("\n"),
    new RegExp(`left behind .*${LABEL}.*${OPS}`),
  );

  const gone = fakeRunner({
    fail: {
      [OPS]: { code: 125, stdout: "", stderr: "Unable to find image" },
      [`remove ${OPS}`]: {
        code: 1,
        stdout: "",
        stderr: `Error response from daemon: No such container: ${OPS}`,
      },
    },
  });
  const failed = await check({ fake: gone });
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.report.leftBehind, undefined);
});

test("a volume name that already exists is refused and never removed", async () => {
  const fake = fakeRunner({
    fail: {
      "inspect-volume": { code: 0, stdout: `[{"Name":"${VOL}"}]`, stderr: "" },
    },
  });
  const { exitCode, report, calls } = await check({ fake });
  assert.equal(exitCode, 1);
  assert.equal(report.status, "error");
  assert.deepEqual(report.failures, [
    `refusing to create volume ${VOL}: it already exists and was not created by this run`,
  ]);
  assert.equal(report.leftBehind, undefined);
  assert.deepEqual(
    calls.map((c) => c.args),
    [["volume", "inspect", VOL]],
  );
});

test("an inspect that cannot tell whether a name exists refuses without owning it", async () => {
  const fake = fakeRunner({
    fail: {
      "inspect-volume": {
        code: 1,
        stdout: "",
        stderr: "Cannot connect to the Docker daemon",
      },
    },
  });
  const { exitCode, report, calls } = await check({ fake });
  assert.equal(exitCode, 1);
  assert.match(report.failures[0], /could not tell whether volume/);
  assert.deepEqual(
    calls.map((c) => c.args),
    [["volume", "inspect", VOL]],
  );
});

test("a container name that already exists is refused and the foreign container never removed", async () => {
  const fake = fakeRunner({
    fail: {
      [`inspect ${OPS}`]: {
        code: 0,
        stdout: `[{"Name":"/${OPS}"}]`,
        stderr: "",
      },
    },
  });
  const { exitCode, report, calls } = await check({ fake });
  assert.equal(exitCode, 1);
  assert.deepEqual(report.failures, [
    `refusing to create container ${OPS}: it already exists and was not created by this run`,
  ]);
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      ...SETUP.slice(0, 8),
      ["rm", "--force", "--volumes", PG],
      ["volume", "rm", "--force", VOL],
    ],
  );
});

test("a container name taken between the check and the create is let go, never removed", async () => {
  const fake = fakeRunner({
    fail: {
      [PREV]: {
        code: 125,
        stdout: "",
        stderr: CONFLICT_TEXT,
      },
    },
  });
  const { exitCode, report, calls } = await check({ fake });
  assert.equal(exitCode, 1);
  assert.deepEqual(report.failures, [
    `refusing to use container ${PREV}: the name was taken by something this run did not create`,
  ]);
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      ...SETUP.slice(0, 14),
      ["rm", "--force", "--volumes", OPS],
      ["rm", "--force", "--volumes", PG],
      ["volume", "rm", "--force", VOL],
    ],
  );
});

const PREV_CONFLICT = {
  code: 125,
  stdout: "",
  stderr: CONFLICT_TEXT,
};

test("an interrupt during a create that docker refuses as a name conflict never removes the foreign container", async () => {
  const signals = new EventEmitter();
  const fake = fakeRunner({
    fail: { [PREV]: PREV_CONFLICT },
    onCall: (step) => step === PREV && signals.emit("SIGINT"),
  });
  const { exitCode, report, calls, exits } = await check({ fake, signals });
  assert.equal(exitCode, 130);
  assert.equal(report.status, "interrupted");
  assert.deepEqual(exits, [130]);
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      ...SETUP.slice(0, 14),
      ["rm", "--force", "--volumes", OPS],
      ["rm", "--force", "--volumes", PG],
      ["volume", "rm", "--force", VOL],
    ],
  );
});

test("a create failure that is not docker's name conflict keeps the name owned and removes it", async () => {
  for (const failure of [
    {
      code: 125,
      stdout: "",
      stderr:
        "docker: Error response from daemon: failed to create task: mkdir /run/x: file already exists.",
    },
    { code: 1, stdout: "", stderr: CONFLICT_TEXT },
  ]) {
    const fake = fakeRunner({ fail: { [PREV]: failure } });
    const { exitCode, report, calls } = await check({ fake });
    assert.equal(exitCode, 1);
    assert.match(report.failures[0], /^step previous exited (125|1): /);
    assert.deepEqual(
      calls.map((c) => c.args),
      [...SETUP.slice(0, 14), ...CLEANUP_ALL],
    );
  }
});

test("a volume that does not carry this run's label after create is refused and never removed", async () => {
  for (const label of [
    { code: 0, stdout: "other-run\n", stderr: "" },
    { code: 0, stdout: "\n", stderr: "" },
    { code: 1, stdout: "", stderr: "Error response from daemon: boom" },
    // A failed inspect cannot vouch for the label, whatever it printed.
    { code: 1, stdout: `${RUN}\n`, stderr: "Error response from daemon: boom" },
  ]) {
    const fake = fakeRunner({ fail: { "label-volume": label } });
    const { exitCode, report, calls } = await check({ fake });
    assert.equal(exitCode, 1);
    assert.deepEqual(report.failures, [
      `refusing to use volume ${VOL}: it does not carry this run's label ${LABEL}`,
    ]);
    assert.equal(report.leftBehind, undefined);
    assert.deepEqual(
      calls.map((c) => c.args),
      SETUP.slice(0, 3),
    );
  }
});

test("below 1.0.0 a failed upgrade check warns and exits 0, naming the failure", async () => {
  for (const version of ["0.9.3", "0.0.0-edge.0123456789ab"]) {
    const fake = fakeRunner({ probe: probeNewerSchema });
    const { exitCode, report, lines } = await check({
      fake,
      options: { version },
    });
    assert.equal(exitCode, 0, version);
    assert.equal(report.status, "warning");
    assert.equal(report.enforced, false);
    assert.deepEqual(report.failures, [
      "previous-ready: /health/ready answered 503 (store false, policy true, identity false); previous release is written for schema 101, the new release migrated the database to 104",
    ]);
    assert.match(
      lines.log.join("\n"),
      /warning \(.* is below 1\.0\.0, so this does not block\): previous-ready/,
    );
  }
});

test("from 1.0.0 a failed upgrade check blocks with exit 1", async () => {
  for (const version of ["1.0.0", "1.0.0-rc.1", "2.4.1"]) {
    const fake = fakeRunner({ probe: probeNewerSchema });
    const { exitCode, report, lines } = await check({
      fake,
      options: { version },
    });
    assert.equal(exitCode, 1, version);
    assert.equal(report.status, "fail");
    assert.equal(report.enforced, true);
    assert.match(
      lines.log.join("\n"),
      /failed \(.*enforced from 1\.0\.0\): previous-ready/,
    );
  }
});

test("a previous release that stops before the probe is a check failure, gated by version", async () => {
  const dead = {
    probe: { code: 1, stdout: "", stderr: "container is not running" },
  };
  const below = await check({
    fake: fakeRunner({ fail: dead }),
    options: { version: "0.5.0" },
  });
  assert.equal(below.exitCode, 0);
  assert.equal(below.report.status, "warning");
  assert.match(below.report.failures[0], /^previous-probe: /);
  const from = await check({
    fake: fakeRunner({ fail: dead }),
    options: { version: "1.0.0" },
  });
  assert.equal(from.exitCode, 1);
  assert.equal(from.report.status, "fail");
});

test("readiness refused only for the unreachable identity provider passes; any other refusal fails", () => {
  const identityOnly = {
    ...probeOk,
    ready: 503,
    probes: { store: true, policy: true, identity: false },
  };
  const passed = judge(identityOnly, 104);
  assert.deepEqual(passed.failures, []);
  assert.match(
    passed.checks[2].detail,
    /identity provider is unreachable in this isolated run/,
  );
  assert.deepEqual(judge(probeOk, 104).failures, []);
  for (const probe of [
    {
      ...identityOnly,
      probes: { store: false, policy: true, identity: false },
    },
    {
      ...identityOnly,
      probes: { store: true, policy: false, identity: false },
    },
    { ...identityOnly, probes: null },
    { ...identityOnly, ready: null },
    { ...probeOk, live: 500 },
    { ...probeOk, version: { status: 401, body: null } },
    { ...probeOk, version: { status: 200, body: { mode: "local" } } },
  ])
    assert.equal(judge(probe, 104).failures.length, 1, JSON.stringify(probe));
  assert.deepEqual(
    judge(null, 104).failures.map((f) => f.name),
    ["previous-probe"],
  );
});

test("the guarantee is enforced from major version 1", () => {
  assert.equal(enforced("0.99.99"), false);
  assert.equal(enforced("0.0.0-edge.0123456789ab"), false);
  assert.equal(enforced("1.0.0"), true);
  assert.equal(enforced("1.0.0-rc.2"), true);
  assert.equal(enforced("10.2.3"), true);
});

test("wrong usage exits 2 and never calls docker", async () => {
  const cases = [
    [],
    ["--new-ops", NEW_OPS, "--previous", PREVIOUS],
    ["--new-ops", NEW_OPS, "--previous", PREVIOUS, "--version", "1.0"],
    ["--new-ops", NEW_OPS, "--previous", PREVIOUS, "--version", "v1.0.0"],
    [
      "--new-ops",
      NEW_OPS,
      "--previous",
      PREVIOUS,
      "--version",
      "1.0.0",
      "--extra",
      "x",
    ],
    [
      "--new-ops",
      NEW_OPS,
      "--new-ops",
      NEW_OPS,
      "--previous",
      PREVIOUS,
      "--version",
      "1.0.0",
    ],
    ["--new-ops", "--previous", PREVIOUS, "--version", "1.0.0"],
    ["--new-ops", "Bad Ref!", "--previous", PREVIOUS, "--version", "1.0.0"],
    ["--new-ops", NEW_OPS, "--previous", "-v", "--version", "1.0.0"],
    ["--new-ops", NEW_OPS, "--previous", PREVIOUS, "--version"],
    ["positional"],
  ];
  for (const argv of cases) {
    const fake = fakeRunner();
    const log = [];
    const code = await main(argv, {
      runner: fake.runner,
      log: (l) => log.push(l),
    });
    assert.equal(code, 2, argv.join(" "));
    assert.equal(fake.calls.length, 0, argv.join(" "));
    assert.match(
      log.join("\n"),
      /Usage: node scripts\/release\/upgrade-check\.mjs/,
    );
  }
  assert.deepEqual(parseArgs(["--help"]), { help: true });
  assert.deepEqual(
    parseArgs([
      "--version",
      "1.2.0",
      "--previous",
      PREVIOUS,
      "--new-ops",
      NEW_OPS,
    ]),
    { version: "1.2.0", previous: PREVIOUS, newOps: NEW_OPS },
  );
});

test("a programmatic run refuses a missing or option-like image or version before any docker call", async () => {
  for (const options of [
    { newOps: undefined },
    { previous: undefined },
    { previous: "--privileged" },
    { version: undefined },
    { version: "1.0" },
  ]) {
    const fake = fakeRunner();
    await assert.rejects(
      check({ fake, options }),
      /image references|semantic version/,
    );
    assert.equal(fake.calls.length, 0, JSON.stringify(options));
  }
  assert.equal(isImageRef(undefined), false);
  assert.equal(isImageRef(PREVIOUS), true);
});

test("the CLI exits 2 on wrong usage before any docker call", () => {
  for (const argv of [[], ["--version", "1.0.0"]]) {
    const result = spawnSync(process.execPath, [script, ...argv], {
      encoding: "utf8",
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Usage:/);
  }
});

test("the default runner spawns docker with an argv array, never a shell", () => {
  const source = readFileSync(script, "utf8");
  assert.match(source, /spawn\("docker", args, \{/);
  assert.doesNotMatch(
    source,
    /shell:\s*true|execSync|execFile|spawnSync|child_process"\)\.exec\b/,
  );
  assert.match(source, /^import \{ spawn \} from "node:child_process";$/m);
});

/**
 * A stub `docker` in a fresh directory placed first on the child's PATH: it
 * shadows the real docker and any other stub. It echoes, reads stdin, exits
 * with a code, kills itself with a signal, or records its pid and sleeps.
 */
function stubDocker() {
  const dir = mkdtempSync(join(tmpdir(), "upgrade-check-runner-"));
  const stub = join(dir, "docker");
  writeFileSync(
    stub,
    `#!${process.execPath}
const [mode, arg] = process.argv.slice(2);
if (mode === "echo") {
  process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), secret: process.env.ATLAS_RUNNER_SECRET ?? null, home: process.env.HOME ?? null }));
  process.stderr.write("to-stderr");
} else if (mode === "stdin") {
  let text = "";
  process.stdin.on("data", (d) => (text += d)).on("end", () => process.stdout.write(text));
} else if (mode === "exit") {
  process.exit(Number(arg));
} else if (mode === "signal") {
  process.kill(process.pid, arg);
  setInterval(() => {}, 1000);
} else if (mode === "sleep") {
  require("node:fs").writeFileSync(${JSON.stringify(join(dir, "pid"))}, String(process.pid));
  setTimeout(() => process.exit(0), Number(arg));
}
`,
  );
  chmodSync(stub, 0o755);
  const PATH = `${dir}:${process.env.PATH}`;
  return {
    dir,
    PATH,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("the default runner merges the secret into the child's environment, never its argv", async () => {
  const stub = stubDocker();
  try {
    const secret = "runner-secret-" + "f".repeat(40);
    const result = await dockerRunner(
      ["echo", "--env", "ATLAS_RUNNER_SECRET"],
      {
        env: { ATLAS_RUNNER_SECRET: secret, PATH: stub.PATH },
        timeoutMs: 10_000,
      },
    );
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "to-stderr");
    const seen = JSON.parse(result.stdout);
    assert.deepEqual(seen.argv, ["echo", "--env", "ATLAS_RUNNER_SECRET"]);
    assert.ok(!seen.argv.some((a) => a.includes(secret)));
    assert.equal(seen.secret, secret);
    // The parent's environment is kept underneath.
    assert.equal(seen.home, process.env.HOME ?? null);
    assert.equal(process.env.ATLAS_RUNNER_SECRET, undefined);
    const piped = await dockerRunner(["stdin"], {
      env: { PATH: stub.PATH },
      input: "CREATE ROLE x;\n",
      timeoutMs: 10_000,
    });
    assert.deepEqual(piped, {
      code: 0,
      stdout: "CREATE ROLE x;\n",
      stderr: "",
    });
  } finally {
    stub.cleanup();
  }
});

test("the default runner kills a child that outlives its timeout and rejects", async () => {
  const stub = stubDocker();
  try {
    const started = Date.now();
    await assert.rejects(
      dockerRunner(["sleep", "60000"], {
        env: { PATH: stub.PATH },
        timeoutMs: 5000,
      }),
      /^Error: Watchdog: "docker sleep 60000" was killed after 5s$/,
    );
    assert.ok(Date.now() - started < 20_000, "killed, not waited out");
    const pid = Number(readFileSync(join(stub.dir, "pid"), "utf8"));
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  } finally {
    stub.cleanup();
  }
});

test("the default runner reports an exit code, and 128 + the signal number for a signalled child", async () => {
  const stub = stubDocker();
  try {
    const run = (args) =>
      dockerRunner(args, { env: { PATH: stub.PATH }, timeoutMs: 10_000 });
    assert.equal((await run(["exit", "3"])).code, 3);
    assert.equal((await run(["exit", "0"])).code, 0);
    assert.equal((await run(["signal", "SIGTERM"])).code, 143);
    assert.equal((await run(["signal", "SIGKILL"])).code, 137);
    assert.equal(exitCodeOf(null, "SIGINT"), 130);
    assert.equal(exitCodeOf(null, null), 1);
    assert.equal(exitCodeOf(0, null), 0);
  } finally {
    stub.cleanup();
  }
  assert.equal(existsSync(stub.dir), false);
});

test("a docker call's timeout defaults to 120 s, is capped there, and must be a finite positive number", async () => {
  assert.equal(runnerTimeout(), 120_000);
  assert.equal(runnerTimeout(5000), 5000);
  assert.equal(runnerTimeout(120_000), 120_000);
  assert.equal(runnerTimeout(600_000), 120_000);
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "5000", null])
    assert.throws(
      () => runnerTimeout(bad),
      /finite positive number/,
      String(bad),
    );
  const stub = stubDocker();
  try {
    // No timeoutMs: the 120 s default applies, so a quick child completes.
    const result = await dockerRunner(["exit", "0"], {
      env: { PATH: stub.PATH },
    });
    assert.equal(result.code, 0);
    for (const bad of [0, Number.NaN, Number.POSITIVE_INFINITY])
      await assert.rejects(
        dockerRunner(["sleep", "1"], {
          env: { PATH: stub.PATH },
          timeoutMs: bad,
        }),
        /finite positive number/,
      );
    assert.equal(
      existsSync(join(stub.dir, "pid")),
      false,
      "refused before spawning",
    );
  } finally {
    stub.cleanup();
  }
});

// DG-496: --previous-ops runs the previous release's own migrate job and
// grants phase on the migrated database, as a workflow rollback does.
const ROLLBACK = [
  ["container", "inspect", PREV_OPS],
  [
    "run",
    "--detach",
    "--pull",
    "never",
    "--name",
    PREV_OPS,
    "--label",
    LABEL,
    ...hardened,
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,mode=1777,size=64m",
    "--network",
    `container:${PG}`,
    PREVIOUS_OPS,
    "node",
    "-e",
    "setInterval(() => {}, 1 << 30)",
  ],
  [
    "exec",
    ...env("ATLAS_UPGRADE_MIGRATION_URL"),
    PREV_OPS,
    "node",
    "--input-type=module",
    "-e",
    MIGRATE_SCRIPT,
  ],
  [
    "exec",
    ...env("ATLAS_DB_ADMIN_URL", "ATLAS_DB_ADMIN_TLS", "ATLAS_DB_NAME"),
    PREV_OPS,
    "node",
    "scripts/db-roles-managed.mjs",
    "--phase=grants",
  ],
];
const beforePrevious = SETUP.findIndex((args) => args.includes(PREV));
const ROLLBACK_SETUP = [
  ...SETUP.slice(0, beforePrevious),
  ...ROLLBACK,
  ...SETUP.slice(beforePrevious),
];
const ROLLBACK_CLEANUP = [
  ["rm", "--force", "--volumes", PREV],
  ["rm", "--force", "--volumes", PREV_OPS],
  ["rm", "--force", "--volumes", OPS],
  ["rm", "--force", "--volumes", PG],
  ["volume", "rm", "--force", VOL],
];

test("with --previous-ops the previous release migrates and grants before its runtime is probed", async () => {
  const { exitCode, report, calls } = await check({
    options: { previousOps: PREVIOUS_OPS },
  });
  assert.equal(exitCode, 0);
  assert.equal(report.status, "pass");
  assert.equal(report.previousOps, PREVIOUS_OPS);
  assert.deepEqual(
    calls.map((c) => c.args),
    [...ROLLBACK_SETUP, ...ROLLBACK_CLEANUP],
  );
  assert.deepEqual(
    report.checks.map((c) => [c.name, c.pass]),
    [
      ["previous-migrate", true],
      ["previous-grants", true],
      ["previous-live", true],
      ["previous-version", true],
      ["previous-ready", true],
    ],
  );
  // Without the flag nothing of the previous ops image runs.
  const plain = await check();
  assert.equal(plain.report.previousOps, null);
  assert.ok(!plain.calls.some((c) => c.args.includes(PREV_OPS)));
});

test("a previous migrator that refuses the newer schema fails the check, gated by version; its grants never run", async () => {
  const refuse = {
    "previous-migrate": {
      code: 1,
      stdout: "",
      stderr: "StoreError: migration-schema-newer",
    },
  };
  for (const [version, exit, status] of [
    ["1.3.0", 1, "fail"],
    ["0.9.0", 0, "warning"],
  ]) {
    const { exitCode, report, calls, lines } = await check({
      fake: fakeRunner({ fail: refuse }),
      options: { previousOps: PREVIOUS_OPS, version },
    });
    assert.equal(exitCode, exit, version);
    assert.equal(report.status, status);
    assert.deepEqual(
      report.checks.map((c) => [c.name, c.pass]),
      [
        ["previous-migrate", false],
        ["previous-grants", false],
        ["previous-live", true],
        ["previous-version", true],
        ["previous-ready", true],
      ],
    );
    assert.match(
      report.failures[0],
      /exited 1: StoreError: migration-schema-newer/,
    );
    assert.match(report.failures[1], /did not run/);
    assert.ok(!calls.some((c) => stepOf(c.args) === "previous-grants"));
    assert.ok(lines.log.some((l) => l.includes("previous-migrate")));
    // The run still probes the previous runtime and removes everything.
    assert.deepEqual(
      calls.slice(-ROLLBACK_CLEANUP.length).map((c) => c.args),
      ROLLBACK_CLEANUP,
    );
  }
});

test("the rollback judge wants nothing applied at the database's schema and a completed grants phase", () => {
  const ok = (value) => ({ code: 0, stdout: `x\n${JSON.stringify(value)}` });
  const grants = ok({ dbRoles: "complete" });
  const names = (verdict) => verdict.checks.map((c) => [c.name, c.pass]);
  // A newer schema (newer: 1) and an equal one (no newer key) both pass.
  for (const migrated of [
    { version: 111, applied: 0, newer: 1 },
    { version: 111, applied: 0 },
  ])
    assert.deepEqual(names(judgeRollback(ok(migrated), grants, 111)), [
      ["previous-migrate", true],
      ["previous-grants", true],
    ]);
  for (const migrated of [
    { version: 111, applied: 1 },
    { version: 110, applied: 0 },
    { applied: 0 },
  ])
    assert.equal(
      judgeRollback(ok(migrated), grants, 111).checks[0].pass,
      false,
      JSON.stringify(migrated),
    );
  assert.equal(
    judgeRollback(
      ok({ version: 111, applied: 0 }),
      ok({ dbRoles: "partial" }),
      111,
    ).failures[0].name,
    "previous-grants",
  );
  const refused = judgeRollback(
    { code: 1, stdout: "", detail: "schema-version-mismatch" },
    null,
    111,
  );
  assert.deepEqual(names(refused), [
    ["previous-migrate", false],
    ["previous-grants", false],
  ]);
  assert.match(refused.checks[0].detail, /exited 1: schema-version-mismatch/);
});

test("--previous-ops is optional, given once, and must be an image reference", () => {
  const base = [
    "--new-ops",
    NEW_OPS,
    "--previous",
    PREVIOUS,
    "--version",
    "1.3.0",
  ];
  assert.equal(parseArgs(base).previousOps, undefined);
  assert.equal(
    parseArgs([...base, "--previous-ops", PREVIOUS_OPS]).previousOps,
    PREVIOUS_OPS,
  );
  for (const bad of [
    [...base, "--previous-ops", PREVIOUS_OPS, "--previous-ops", PREVIOUS_OPS],
    [...base, "--previous-ops", "UPPER CASE"],
    [...base, "--previous-ops"],
  ])
    assert.throws(
      () => parseArgs(bad),
      (error) => error.usage === true,
    );
});
