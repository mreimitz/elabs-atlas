#!/usr/bin/env node
/**
 * The upgrade check of contract A5.2 and acceptance criterion 8 (DG-391): the
 * previous minor release keeps running against a database that the new
 * release migrated ("roll back the app, never the database").
 *
 *   node scripts/release/upgrade-check.mjs --new-ops <ops image> --previous <runtime image> --version <new x.y.z> [--previous-ops <ops image>]
 *
 * Steps, all local and offline (`--pull never`, nothing pushed or published):
 *   1. A throwaway postgres:16 with `--network none` and its own labelled
 *      volume. Every other container joins its network namespace
 *      (`--network container:<database>`), so the migrator, the roles CLI and
 *      the previous runtime reach it over loopback (the only place plain TCP
 *      is accepted) and nothing has a route anywhere else. No port is
 *      published; no Docker network is needed.
 *   2. The roles bootstrapped as scripts/smoke-ops-image.mjs does: an
 *      administrator that imitates Azure's (CREATEROLE CREATEDB, not a
 *      superuser), then `db-roles-managed.mjs --phase=roles`.
 *   3. The NEW release's ops image migrates as atlas_migrator and applies the
 *      grants phase.
 *   3a. Only with `--previous-ops` (DG-496): the PREVIOUS release's ops
 *      image then runs its own migrate job and grants phase against that
 *      database, as a rollback through the release workflow does. Its
 *      migrator must apply nothing and report the database's schema
 *      (`previous-migrate`), and its grants phase must complete
 *      (`previous-grants`); a refusal is a check failure, gated by version
 *      like the others. A previous release older than DG-496 refuses any
 *      newer schema; the release task still passes the flag whenever the
 *      previous ops tag exists (DG-497), so against such a release the check
 *      fails, which is reported below 1.0.0 and blocks from 1.0.0.
 *   4. The PREVIOUS release's runtime image starts against that database and
 *      is probed from inside the namespace: `/health/live`, `/health/ready`
 *      and `GET /api/version`, plus the previous release's own dependency
 *      probes (store, policy, identity) through its composition module, as
 *      its image smoke does.
 *   5. One JSON report on stdout.
 *
 * Readiness: `/health/ready` is 200 only when identity, policy and store all
 * report ready. In this isolated run the identity probe can never succeed
 * (it needs the Entra provider over the network), so `previous-ready` also
 * passes when the endpoint answers 503 and the previous release's own probes
 * say store and policy ready and only identity not. A previous release
 * that contains DG-457 keeps its store ready on a newer schema when every
 * newer migration carries the rollback mark `add-only`
 * (server/managed/schema-version.mjs, `schemaServable`); an older one, or a
 * newer migration that is unmarked or marked `no-rollback`, makes the
 * previous release's store not ready: the report names both numbers.
 *
 * Enforcement (owner decision 2026-11-21): the upgrade guarantee applies from
 * 1.0.0. Below it a failed check is a warning (exit 0, the failure named on
 * stderr); from 1.0.0 (including its release candidates) it blocks (exit 1).
 *
 * Exit codes: 0 pass or a pre-1.0 warning; 1 a blocking failure, a failed
 * step or a cleanup that left something behind; 2 wrong usage; 130
 * interrupted (SIGINT or SIGTERM), after cleanup.
 *
 * Secrets: every password and key is random, reaches docker only through its
 * environment (`--env NAME`, the value in the docker CLI's own environment),
 * never through argv, and is redacted from anything this script prints.
 * Cleanup removes exactly the containers and volume this run created, on
 * every path; every docker call has a watchdog of at most 120 s.
 */
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export const USAGE =
  "Usage: node scripts/release/upgrade-check.mjs --new-ops <ops image> --previous <runtime image> --version <new x.y.z> [--previous-ops <ops image>]";
export const MAX_STEP_TIMEOUT_MS = 120_000;
export const REMOVE_TIMEOUT_MS = 60_000;
export const POSTGRES_IMAGE = "postgres:16";
export const READY_ATTEMPTS = 120;
export const READY_INTERVAL_MS = 500;
const EXIT_INTERRUPTED = 130;

const BOOTSTRAP_USER = "atlas_bootstrap";
const ADMIN_USER = "atlas_upgrade_admin";
const DATABASE = "atlas";
const OPS_ROLES = ["node", "scripts/db-roles-managed.mjs"];
const IDLE = ["node", "-e", "setInterval(() => {}, 1 << 30)"];
const HARDENED = [
  "--read-only",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
];
const OPS_TMP = ["--tmpfs", "/tmp:rw,nosuid,nodev,mode=1777,size=64m"];
const VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const IMAGE_PATTERN = /^[a-z0-9][A-Za-z0-9._/:@-]{0,254}$/;
const RUN_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The admin role, created through psql's stdin; the password comes from the environment. */
export const ADMIN_ROLE_SQL = [
  "\\getenv admin_password ATLAS_UPGRADE_ADMIN_PASSWORD",
  `CREATE ROLE ${ADMIN_USER} LOGIN CREATEROLE CREATEDB NOSUPERUSER NOREPLICATION NOBYPASSRLS PASSWORD :'admin_password';`,
  "",
].join("\n");

/** Runs inside the new ops image: the migration runner as a function (loopback, no TLS). */
export const MIGRATE_SCRIPT =
  "import { migrateManaged } from '/app/scripts/migrate-managed.mjs'; console.log(JSON.stringify(await migrateManaged({ connectionString: process.env.ATLAS_UPGRADE_MIGRATION_URL, ssl: false })));";

/**
 * Runs inside the previous runtime image. Always prints one JSON line; a
 * request that fails reports status null. The dependency probes use the
 * previous release's own composition, as its image smoke does; a layout that
 * lacks them reports null.
 */
export const PROBE_SCRIPT = `
const base = 'http://127.0.0.1:' + (process.env.PORT ?? '8080');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function request(path) {
  try {
    const response = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    let body = null;
    try { body = await response.json(); } catch {}
    return { status: response.status, body };
  } catch { return { status: null, body: null }; }
}
async function until(path, ms) {
  const end = Date.now() + ms;
  let last;
  do { last = await request(path); if (last.status === 200) return last; await pause(500); } while (Date.now() < end);
  return last;
}
const live = await until('/health/live', 30000);
const ready = await until('/health/ready', 15000);
const version = await request('/api/version');
let supportedSchema = null;
try { supportedSchema = (await import('/app/server/managed/schema-version.mjs')).SUPPORTED_SCHEMA_VERSION ?? null; } catch {}
let probes = null;
try {
  const { loadManagedConfig } = await import('/app/server/managed/config.mjs');
  const { composeManagedServices } = await import('/app/server/managed/composition.mjs');
  const composed = composeManagedServices({ services: loadManagedConfig().services, readinessCacheMs: 0, logger: () => {} });
  try {
    const health = async (name) => { try { return (await composed.dependencies[name]?.health?.()) === true; } catch { return false; } };
    probes = { store: await health('store'), policy: await health('policy'), identity: await health('identity') };
  } finally { await composed.close?.(); }
} catch {}
const release = version.body && typeof version.body === 'object' ? { mode: version.body.mode ?? null, release: version.body.release ?? null } : null;
console.log(JSON.stringify({ live: live.status, ready: ready.status, version: { status: version.status, body: release }, supportedSchema, probes }));
`;

function usageError(message) {
  const error = new Error(message);
  error.usage = true;
  return error;
}

/**
 * Parses the CLI arguments. Returns `{ help: true }` or the options; throws
 * an error with `usage: true` on wrong usage.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const flags = {
    "--new-ops": "newOps",
    "--previous": "previous",
    "--version": "version",
    "--previous-ops": "previousOps",
  };
  const optional = new Set(["previousOps"]);
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h"))
    return { help: true };
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const key = flags[flag];
    if (!key) throw usageError(`Unknown argument: ${String(flag)}`);
    if (key in options) throw usageError(`${flag} was given twice.`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("-"))
      throw usageError(`${flag} needs a value.`);
    options[key] = value;
  }
  for (const [flag, key] of Object.entries(flags))
    if (!(key in options) && !optional.has(key))
      throw usageError(`${flag} is required.`);
  for (const [flag, key] of Object.entries(flags))
    if (key in options && key !== "version" && !isImageRef(options[key]))
      throw usageError(`${flag} is not an image reference.`);
  if (!VERSION_PATTERN.test(options.version))
    throw usageError("--version must be a semantic version x.y.z.");
  return options;
}

/** An image reference docker cannot read as an option: a string, never starting with "-". */
export function isImageRef(value) {
  return typeof value === "string" && IMAGE_PATTERN.test(value);
}

/** True when the upgrade guarantee blocks: major version 1 or later (owner decision 2026-11-21). */
export function enforced(version) {
  const match = VERSION_PATTERN.exec(version);
  if (!match) throw new Error(`Not a semantic version: ${version}`);
  return Number(match[1]) >= 1;
}

/** Names and label of one run; every resource the run creates carries the label. */
export function planNames(run) {
  if (!RUN_PATTERN.test(run)) throw new Error(`Invalid run id: ${run}`);
  const prefix = `atlas-upgrade-check-${run}`;
  return {
    label: `atlas.upgrade-check=${run}`,
    database: `${prefix}-pg`,
    ops: `${prefix}-ops`,
    previous: `${prefix}-previous`,
    previousOps: `${prefix}-previous-ops`,
    volume: `${prefix}-pgdata`,
  };
}

const envFlags = (names) => names.flatMap((name) => ["--env", name]);
const url = (user, password, database) =>
  `postgresql://${user}:${password}@127.0.0.1:5432/${database}`;

/**
 * The random values of one run, and the child environment of each docker
 * step that needs them. `bytes(n)` returns n random bytes.
 */
export function runSecrets({ bytes = randomBytes, uuid = randomUUID } = {}) {
  const hex = () => bytes(24).toString("hex");
  const key = () => bytes(32).toString("base64url");
  const values = {
    bootstrap: hex(),
    admin: hex(),
    migrator: hex(),
    runtime: hex(),
    backup: hex(),
    clientSecret: hex(),
    cursorKey: key(),
    apiKeyPepper: key(),
  };
  const adminUrl = url(ADMIN_USER, values.admin, "postgres");
  const env = {
    database: {
      POSTGRES_USER: BOOTSTRAP_USER,
      POSTGRES_PASSWORD: values.bootstrap,
      POSTGRES_DB: "postgres",
    },
    adminRole: { ATLAS_UPGRADE_ADMIN_PASSWORD: values.admin },
    roles: {
      ATLAS_DB_ADMIN_URL: adminUrl,
      ATLAS_DB_ADMIN_TLS: "disable",
      ATLAS_DB_NAME: DATABASE,
      ATLAS_DB_MIGRATOR_PASSWORD: values.migrator,
      ATLAS_DB_RUNTIME_PASSWORD: values.runtime,
      ATLAS_DB_BACKUP_PASSWORD: values.backup,
    },
    migrate: {
      ATLAS_UPGRADE_MIGRATION_URL: url(
        "atlas_migrator",
        values.migrator,
        DATABASE,
      ),
    },
    grants: {
      ATLAS_DB_ADMIN_URL: adminUrl,
      ATLAS_DB_ADMIN_TLS: "disable",
      ATLAS_DB_NAME: DATABASE,
    },
    // The configuration scripts/smoke-managed-image.mjs gives the runtime.
    previous: {
      ATLAS_DATABASE_URL: url("atlas_runtime", values.runtime, DATABASE),
      ATLAS_DATABASE_TLS: "disable",
      ATLAS_PUBLIC_ORIGIN: "https://atlas.upgrade-check.invalid",
      ATLAS_ENTRA_TENANT_ID: uuid(),
      ATLAS_ENTRA_CLIENT_ID: uuid(),
      ATLAS_ENTRA_CLIENT_SECRET: values.clientSecret,
      ATLAS_CURSOR_KEYS: `upgrade:${values.cursorKey}`,
      ATLAS_API_KEY_PEPPER: values.apiKeyPepper,
      ATLAS_ENTRA_MEMBERSHIP_MODE: "direct",
      ATLAS_ENTRA_READINESS_OBJECT_ID: uuid(),
      ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS: uuid(),
      ATLAS_SESSION_ABSOLUTE_MS: "28800000",
      ATLAS_SESSION_IDLE_MS: "3600000",
      ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS: "300000",
      ATLAS_LOGIN_ATTEMPT_TTL_MS: "600000",
      ATLAS_IDENTITY_NETWORK_TIMEOUT_MS: "2000",
      ATLAS_GRAPH_MAX_PAGES: "10",
      ATLAS_GRAPH_MAX_RESULTS: "1000",
      ATLAS_GRAPH_MAX_RESPONSE_BYTES: "1048576",
    },
  };
  return { values: Object.values(values), env };
}

/**
 * The docker steps of one run, in order, each `{ name, args, env?, input? }`.
 * `env` names the variables passed by name; their values travel only in the
 * docker CLI's environment.
 */
export function stepPlan({ names, newOps, previous, previousOps, env }) {
  const isolated = ["--network", `container:${names.database}`];
  const opsContainer = (name, image) => ({
    name,
    args: [
      "run",
      "--detach",
      "--pull",
      "never",
      "--name",
      names[name],
      "--label",
      names.label,
      ...HARDENED,
      ...OPS_TMP,
      ...isolated,
      image,
      ...IDLE,
    ],
  });
  const migrate = (name, container) => ({
    name,
    args: [
      "exec",
      ...envFlags(Object.keys(env.migrate)),
      container,
      "node",
      "--input-type=module",
      "-e",
      MIGRATE_SCRIPT,
    ],
    env: env.migrate,
  });
  const grants = (name, container) => ({
    name,
    args: [
      "exec",
      ...envFlags(Object.keys(env.grants)),
      container,
      ...OPS_ROLES,
      "--phase=grants",
    ],
    env: env.grants,
  });
  // DG-496: the previous release's own jobs, as a workflow rollback runs them.
  const rollback = previousOps
    ? {
        previousOps: opsContainer("previousOps", previousOps),
        previousMigrate: migrate("previous-migrate", names.previousOps),
        previousGrants: grants("previous-grants", names.previousOps),
      }
    : {};
  return {
    volume: {
      name: "volume",
      args: ["volume", "create", "--label", names.label, names.volume],
    },
    database: {
      name: "database",
      args: [
        "run",
        "--detach",
        "--pull",
        "never",
        "--name",
        names.database,
        "--label",
        names.label,
        "--network",
        "none",
        "--volume",
        `${names.volume}:/var/lib/postgresql/data`,
        ...envFlags(Object.keys(env.database)),
        POSTGRES_IMAGE,
      ],
      env: env.database,
    },
    databaseReady: {
      name: "database-ready",
      args: [
        "exec",
        names.database,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        BOOTSTRAP_USER,
        "-d",
        "postgres",
      ],
    },
    adminRole: {
      name: "admin-role",
      args: [
        "exec",
        "--interactive",
        ...envFlags(Object.keys(env.adminRole)),
        names.database,
        "psql",
        "-X",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        BOOTSTRAP_USER,
        "-d",
        "postgres",
      ],
      env: env.adminRole,
      input: ADMIN_ROLE_SQL,
    },
    ops: opsContainer("ops", newOps),
    roles: {
      name: "roles",
      args: [
        "exec",
        ...envFlags(Object.keys(env.roles)),
        names.ops,
        ...OPS_ROLES,
        "--phase=roles",
      ],
      env: env.roles,
    },
    migrate: migrate("migrate", names.ops),
    grants: grants("grants", names.ops),
    ...rollback,
    previous: {
      name: "previous",
      args: [
        "run",
        "--detach",
        "--pull",
        "never",
        "--name",
        names.previous,
        "--label",
        names.label,
        ...HARDENED,
        ...isolated,
        ...envFlags(Object.keys(env.previous)),
        previous,
      ],
      env: env.previous,
    },
    probe: {
      name: "probe",
      args: [
        "exec",
        names.previous,
        "node",
        "--input-type=module",
        "-e",
        PROBE_SCRIPT,
      ],
    },
  };
}

/** The cleanup commands for what a run created, containers newest first, then volumes. */
export function cleanupPlan(owned) {
  return [
    ...[...owned.containers].reverse().map((container) => ({
      name: `remove ${container}`,
      args: ["rm", "--force", "--volumes", container],
    })),
    ...owned.volumes.map((volume) => ({
      name: `remove ${volume}`,
      args: ["volume", "rm", "--force", volume],
    })),
  ];
}

/** The last non-empty output line as JSON, or null. */
export function lastJson(text) {
  const line = String(text ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1);
  if (!line) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** Replaces every secret value in a text. */
export function redact(text, secrets) {
  let out = String(text ?? "");
  for (const secret of secrets)
    if (secret) out = out.split(secret).join("[redacted]");
  return out;
}

/**
 * Judges the previous release's probe against the migrated schema version.
 * Returns the named checks and the failures among them.
 */
export function judge(probe, databaseSchema) {
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass, detail });
  if (!probe || typeof probe !== "object") {
    add(
      "previous-probe",
      false,
      "the previous release gave no probe result (it may have stopped)",
    );
    return { checks, failures: checks.filter((c) => !c.pass) };
  }
  add(
    "previous-live",
    probe.live === 200,
    `/health/live answered ${probe.live ?? "nothing"}`,
  );
  const body = probe.version?.body;
  add(
    "previous-version",
    probe.version?.status === 200 && body?.mode === "managed",
    `/api/version answered ${probe.version?.status ?? "nothing"}${body?.release ? `, release ${JSON.stringify(body.release)}` : ""}`,
  );
  const probes = probe.probes;
  const schema =
    Number.isInteger(probe.supportedSchema) && Number.isInteger(databaseSchema)
      ? probe.supportedSchema === databaseSchema
        ? `previous release supports schema ${probe.supportedSchema}, database at ${databaseSchema}`
        : `previous release is written for schema ${probe.supportedSchema}, the new release migrated the database to ${databaseSchema}`
      : `database at schema ${databaseSchema ?? "unknown"}, previous release's supported schema unknown`;
  const identityOnly =
    probe.ready === 503 &&
    probes?.store === true &&
    probes?.policy === true &&
    probes?.identity === false;
  const probeText = probes
    ? `store ${probes.store}, policy ${probes.policy}, identity ${probes.identity}`
    : "dependency probes unavailable";
  add(
    "previous-ready",
    probe.ready === 200 || identityOnly,
    probe.ready === 200
      ? `/health/ready answered 200; ${schema}`
      : identityOnly
        ? `/health/ready answered 503 only because the identity provider is unreachable in this isolated run (store and policy ready); ${schema}`
        : `/health/ready answered ${probe.ready ?? "nothing"} (${probeText}); ${schema}`,
  );
  return { checks, failures: checks.filter((c) => !c.pass) };
}

/**
 * DG-496: judges the previous release's own migrate job and grants phase on
 * the database the new release migrated. Each result is `{ code, stdout,
 * detail }` (`detail`: the redacted end of its output), or null for a step
 * that did not run. Returns the named checks and the failures among them.
 */
export function judgeRollback(migrated, granted, databaseSchema) {
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass, detail });
  const report = migrated?.code === 0 ? lastJson(migrated.stdout) : null;
  // `newer` is present only when the database is past the release's files.
  const applied =
    report && report.version === databaseSchema && report.applied === 0;
  add(
    "previous-migrate",
    Boolean(applied),
    !migrated
      ? "the previous release's migrate job did not run"
      : migrated.code !== 0
        ? `the previous release's migrate job exited ${migrated.code}${migrated.detail ? `: ${migrated.detail}` : ""}`
        : `the previous release's migrate job reported ${JSON.stringify(report)}; database at ${databaseSchema}`,
  );
  const grants = granted?.code === 0 ? lastJson(granted.stdout) : null;
  add(
    "previous-grants",
    grants?.dbRoles === "complete",
    !granted
      ? "the previous release's grants phase did not run (its migrate job failed)"
      : granted.code !== 0
        ? `the previous release's grants phase exited ${granted.code}${granted.detail ? `: ${granted.detail}` : ""}`
        : `the previous release's grants phase reported ${JSON.stringify(grants)}`,
  );
  return { checks, failures: checks.filter((c) => !c.pass) };
}

class Interrupted extends Error {}

/** Docker's refusal of `run --name` for a name another container holds. */
export function containerNameConflict(result) {
  return (
    result?.code === 125 &&
    /Conflict\. The container name "[^"]+" is already in use/.test(
      String(result.stderr),
    )
  );
}

/** Reads the run label of a volume: its value alone on stdout. */
export const volumeLabelArgs = (name) => [
  "volume",
  "inspect",
  "--format",
  '{{index .Labels "atlas.upgrade-check"}}',
  name,
];

/** A child's exit code; a child ended by a signal gets the shell's 128 + signal number. */
export function exitCodeOf(code, signal) {
  if (code !== null && code !== undefined) return code;
  const number = signal ? constants.signals[signal] : undefined;
  return number ? 128 + number : 1;
}

/**
 * The watchdog of one docker call: `timeoutMs` (default and cap 120 s). A
 * value that is not a finite positive number is refused.
 */
export function runnerTimeout(timeoutMs = MAX_STEP_TIMEOUT_MS) {
  if (
    typeof timeoutMs !== "number" ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  )
    throw new Error(
      `A docker timeout must be a finite positive number of ms, not ${String(timeoutMs)}.`,
    );
  return Math.min(timeoutMs, MAX_STEP_TIMEOUT_MS);
}

/**
 * A docker child: argv array, never a shell. Its environment is this
 * process's merged with `env`. Resolves `{ code, stdout, stderr }`; a child
 * still running after `timeoutMs` is killed and the call rejects.
 */
export function dockerRunner(
  args,
  { env = {}, input, timeoutMs = MAX_STEP_TIMEOUT_MS } = {},
) {
  let limit;
  try {
    limit = runnerTimeout(timeoutMs);
  } catch (error) {
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      env: { ...process.env, ...env },
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const cap = 8_000_000;
    child.stdout.on("data", (d) => {
      if (stdout.length < cap) stdout += d;
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < cap) stderr += d;
    });
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, limit);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (killed)
        return reject(
          new Error(
            `Watchdog: "docker ${args.slice(0, 2).join(" ")}" was killed after ${limit / 1000}s`,
          ),
        );
      resolve({ code: exitCodeOf(code, signal), stdout, stderr });
    });
    if (input !== undefined) {
      // A child that exits without reading its input must not crash this process.
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
  });
}

/**
 * Runs the check. Every docker call goes through `runner(args, { env, input,
 * timeoutMs })`. Returns `{ exitCode, report }`.
 */
export async function runUpgradeCheck({
  newOps,
  previous,
  previousOps = null,
  version,
  runner = dockerRunner,
  run = `${process.pid}-${randomBytes(4).toString("hex")}`,
  secrets = runSecrets(),
  sleep = (ms) => delay(ms),
  stepTimeoutMs = MAX_STEP_TIMEOUT_MS,
  signals = process,
  exit = (code) => process.exit(code),
  out = (line) => process.stdout.write(`${line}\n`),
  log = (line) => process.stderr.write(`${line}\n`),
}) {
  if (!(stepTimeoutMs > 0 && stepTimeoutMs <= MAX_STEP_TIMEOUT_MS))
    throw new Error(`Step timeout must be at most ${MAX_STEP_TIMEOUT_MS} ms.`);
  // Programmatic callers get the CLI's input rules, before any docker call.
  if (
    !isImageRef(newOps) ||
    !isImageRef(previous) ||
    (previousOps !== null && !isImageRef(previousOps))
  )
    throw new Error(
      "newOps, previous and previousOps must be image references.",
    );
  if (typeof version !== "string" || !VERSION_PATTERN.test(version))
    throw new Error("version must be a semantic version x.y.z.");
  const names = planNames(run);
  const steps = stepPlan({
    names,
    newOps,
    previous,
    previousOps,
    env: secrets.env,
  });
  const say = (line) => log(redact(line, secrets.values));
  const owned = { containers: [], volumes: [] };
  let inflight = null;
  let interrupted = false;
  let cleaning = null;

  const call = (args, { env, input, timeoutMs = stepTimeoutMs } = {}) => {
    const limit = runnerTimeout(timeoutMs);
    let timer;
    const watchdog = new Promise((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `Watchdog: "docker ${args.slice(0, 2).join(" ")}" gave no completion within ${limit / 1000}s`,
            ),
          ),
        limit,
      );
    });
    const pending = Promise.race([
      Promise.resolve().then(() =>
        runner(args, { env, input, timeoutMs: limit }),
      ),
      watchdog,
    ]).finally(() => clearTimeout(timer));
    return pending;
  };
  // The signal handler waits for `inflight` before it cleans up: one docker
  // call, or a whole ownership decision in create().
  const track = (promise) => {
    inflight = promise;
    return promise;
  };
  const step = async (spec) => {
    if (interrupted) throw new Interrupted();
    const result = await track(
      call(spec.args, { env: spec.env, input: spec.input }),
    );
    if (interrupted) throw new Interrupted();
    return result;
  };
  const stepError = (spec, result) => {
    const detail = redact(
      String(result.stderr || result.stdout)
        .trim()
        .split("\n")
        .slice(-3)
        .join(" | "),
      secrets.values,
    );
    return new Error(
      `step ${spec.name} exited ${result.code}${detail ? `: ${detail}` : ""}`,
    );
  };
  const must = async (spec) => {
    const result = await step(spec);
    if (result.code !== 0) throw stepError(spec, result);
    return result;
  };

  const cleanup = () => {
    cleaning ??= (async () => {
      const left = [];
      for (const command of cleanupPlan(owned)) {
        try {
          const result = await call(command.args, {
            timeoutMs: REMOVE_TIMEOUT_MS,
          });
          // A resource whose creation never happened (a step failed or was
          // interrupted first) is already gone.
          if (
            result.code !== 0 &&
            !/no such (container|volume)/i.test(String(result.stderr))
          )
            left.push(command.args.at(-1));
        } catch {
          left.push(command.args.at(-1));
        }
      }
      if (left.length)
        say(
          `Upgrade check cleanup left behind (remove manually, label ${names.label}): ${left.join(", ")}`,
        );
      return left;
    })();
    return cleaning;
  };
  const onSignal = () => {
    if (interrupted) return;
    interrupted = true;
    say("Upgrade check interrupted; removing what this run created.");
    void (async () => {
      await inflight?.catch(() => {});
      await cleanup();
      exit(EXIT_INTERRUPTED);
    })();
  };
  for (const signal of ["SIGINT", "SIGTERM"]) signals.once(signal, onSignal);

  const report = {
    check: "upgrade",
    run,
    label: names.label,
    newOps,
    previous,
    previousOps,
    version,
    enforced: enforced(version),
    status: "error",
    databaseSchema: null,
    checks: [],
    failures: [],
  };
  // A name this run did not create is never owned, so never removed. Each
  // resource is created only when its exact name is absent. Then the result
  // of the create decides ownership before anything else, an interrupt
  // included: a container name docker reports taken (exit 125, "Conflict.
  // The container name ... is already in use") is let go, and a volume is
  // kept only when it carries this run's label (`docker volume create`
  // succeeds silently on an existing name).
  const create = async (kind, name, spec) => {
    const exists = await step({
      name: `${kind}-inspect`,
      args: [kind, "inspect", name],
    });
    if (exists.code === 0)
      throw new Error(
        `refusing to create ${kind} ${name}: it already exists and was not created by this run`,
      );
    if (!/no such (container|volume|object)/i.test(String(exists.stderr)))
      throw new Error(
        `step ${kind}-inspect could not tell whether ${kind} ${name} exists (exit ${exists.code})`,
      );
    if (interrupted) throw new Interrupted();
    const list = kind === "volume" ? owned.volumes : owned.containers;
    const release = () => list.splice(list.indexOf(name), 1);
    list.push(name);
    const decision = track(
      (async () => {
        const result = await call(spec.args, {
          env: spec.env,
          input: spec.input,
        });
        if (kind === "container" && containerNameConflict(result)) {
          release();
          return {
            refusal: `refusing to use container ${name}: the name was taken by something this run did not create`,
          };
        }
        if (kind === "volume" && result.code === 0) {
          const labelled = await call(volumeLabelArgs(name));
          if (labelled.code !== 0 || labelled.stdout.trim() !== run) {
            release();
            return {
              refusal: `refusing to use volume ${name}: it does not carry this run's label ${names.label}`,
            };
          }
        }
        return { result };
      })(),
    );
    const { refusal, result } = await decision;
    if (refusal) throw new Error(refusal);
    if (interrupted) throw new Interrupted();
    if (result.code !== 0) throw stepError(spec, result);
    return result;
  };
  let exitCode = 1;
  try {
    await create("volume", names.volume, steps.volume);
    await create("container", names.database, steps.database);
    for (let attempt = 1; ; attempt++) {
      const result = await step(steps.databaseReady);
      if (result.code === 0) break;
      if (attempt >= READY_ATTEMPTS)
        throw new Error(
          `step ${steps.databaseReady.name} did not succeed after ${READY_ATTEMPTS} attempts`,
        );
      await sleep(READY_INTERVAL_MS);
    }
    await must(steps.adminRole);
    await create("container", names.ops, steps.ops);
    const roles = lastJson((await must(steps.roles)).stdout);
    if (roles?.dbRoles !== "complete")
      throw new Error("step roles reported no completed roles phase");
    const migrated = lastJson((await must(steps.migrate)).stdout);
    if (!Number.isInteger(migrated?.version))
      throw new Error("step migrate reported no schema version");
    report.databaseSchema = migrated.version;
    const grants = lastJson((await must(steps.grants)).stdout);
    if (grants?.dbRoles !== "complete")
      throw new Error("step grants reported no completed grants phase");
    let rollback = { checks: [], failures: [] };
    if (previousOps) {
      await create("container", names.previousOps, steps.previousOps);
      // A refusal is the finding, not a failed step: it is judged below.
      const tail = (result) => ({
        ...result,
        detail: redact(
          String(result.stderr || result.stdout)
            .trim()
            .split("\n")
            .slice(-3)
            .join(" | "),
          secrets.values,
        ),
      });
      const migratedBack = tail(await step(steps.previousMigrate));
      const grantedBack =
        migratedBack.code === 0 ? tail(await step(steps.previousGrants)) : null;
      rollback = judgeRollback(
        migratedBack,
        grantedBack,
        report.databaseSchema,
      );
    }
    await create("container", names.previous, steps.previous);
    const probed = await step(steps.probe);
    const probeVerdict = judge(
      probed.code === 0 ? lastJson(probed.stdout) : null,
      report.databaseSchema,
    );
    const verdict = {
      checks: [...rollback.checks, ...probeVerdict.checks],
      failures: [...rollback.failures, ...probeVerdict.failures],
    };
    report.checks = verdict.checks;
    report.failures = verdict.failures.map((f) => `${f.name}: ${f.detail}`);
    if (!verdict.failures.length) {
      report.status = "pass";
      exitCode = 0;
    } else if (!report.enforced) {
      report.status = "warning";
      exitCode = 0;
      say(
        `Upgrade check warning (${version} is below 1.0.0, so this does not block): ${report.failures.join("; ")}`,
      );
    } else {
      report.status = "fail";
      exitCode = 1;
      say(
        `Upgrade check failed (${version}, enforced from 1.0.0): ${report.failures.join("; ")}`,
      );
    }
  } catch (error) {
    if (error instanceof Interrupted || interrupted) {
      report.status = "interrupted";
      exitCode = EXIT_INTERRUPTED;
    } else {
      report.status = "error";
      report.failures = [String(error.message)];
      exitCode = 1;
      say(`Upgrade check step failed: ${error.message}`);
    }
  } finally {
    const left = await cleanup();
    for (const signal of ["SIGINT", "SIGTERM"]) signals.off?.(signal, onSignal);
    if (left.length) {
      report.leftBehind = left;
      if (exitCode === 0) exitCode = 1;
    }
  }
  out(redact(JSON.stringify(report), secrets.values));
  return { exitCode, report };
}

/** CLI entry. Returns the exit code; never calls docker on wrong usage. */
export async function main(argv, deps = {}) {
  const log = deps.log ?? ((line) => process.stderr.write(`${line}\n`));
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (!error.usage) throw error;
    log(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    (deps.out ?? ((line) => process.stdout.write(`${line}\n`)))(USAGE);
    return 0;
  }
  const { exitCode } = await runUpgradeCheck({ ...options, ...deps });
  return exitCode;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`Upgrade check failed: ${error.message}\n`);
      process.exit(1);
    },
  );
}
