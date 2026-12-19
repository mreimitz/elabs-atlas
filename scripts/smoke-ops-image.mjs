import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout } from "node:timers/promises";
import {
  BACKUP_ONLY_MODULES,
  DEVELOPMENT_ONLY_MODULES,
  OPS_DEPENDENCIES,
  OPS_SCRIPTS,
  opsImportAllowed,
  runtimeImportGraph,
} from "./build-managed.mjs";
import { testImageTags } from "../server/local-settings.mjs";

/**
 * Local smoke of the atlas-ops image (the Dockerfile's `ops` target, built by
 * `pnpm image:ops`). Runs only local containers on a throwaway internal Docker
 * network with no published port and no host bind mount, never pushes,
 * deploys or contacts a tenant, Azure or GitHub, and removes exactly the
 * containers and network it created on every path, including failure and
 * interrupt. Every docker step has a watchdog.
 *
 *   node scripts/smoke-ops-image.mjs [image tag, default `pnpm image:ops`'s: <imagePrefix>-ops-test]
 *
 * It checks the image (non-root user, contents allowlist, git and OpenSSH
 * client), each operator CLI's refusal without configuration, and then,
 * against a throwaway PostgreSQL 16 with an administrator that imitates
 * Azure's (CREATEROLE CREATEDB, not a superuser): the roles phase, the
 * migrations as atlas_migrator, the grants phase with every grant file, a
 * backup export as atlas_backup into a directory inside the container that
 * records a `directory` run, the nightly job's refusal of a file:// remote
 * from the environment, and its git sync with the image's own git against a
 * bare repository inside the container (through the test-only option, as the
 * PostgreSQL backup suite does).
 */
const exec = promisify(execFile);
const tag = process.argv[2] ?? testImageTags().ops;
const run = `${process.pid}-${randomBytes(4).toString("hex")}`;
const name = `${testImageTags().ops}-${run}`;
const label = `atlas.smoke=${run}`;
const repoRoot = fileURLToPath(new URL("../", import.meta.url));
// Expectations derive from the sources the image is staged from: the ops
// import closure (exactly what stageManagedOps copies) and the migrations.
const stagedClosure = await runtimeImportGraph(repoRoot, OPS_SCRIPTS, {
  artifacts: [".managed/content-engine.mjs"],
});
for (const file of stagedClosure.files)
  if (!opsImportAllowed(file)) throw new Error("Not allowed in ops: " + file);
const migrationFiles = readdirSync(`${repoRoot}server/managed/migrations`)
  .filter((f) => /^\d{3}-[a-z0-9-]+\.sql$/.test(f))
  .sort();
const schemaVersion = Number(migrationFiles.at(-1).slice(0, 3));
if (schemaVersion !== migrationFiles.length)
  throw new Error("Migrations must be numbered contiguously from 001");
const owned = { containers: [], networks: [] };

// Per-step watchdog: no docker command may block the smoke forever. A hung
// daemon call fails with a clear message and the cleanup path still runs.
const STEP_TIMEOUT_MS = 120_000;
const REMOVE_TIMEOUT_MS = 60_000;
function stepTimeout(args) {
  return args[0] === "rm" || (args[0] === "network" && args[1] === "rm")
    ? REMOVE_TIMEOUT_MS
    : STEP_TIMEOUT_MS;
}
const watchdog = (args, timeout, error) =>
  new Error(
    `Watchdog: "docker ${args.slice(0, 2).join(" ")}" gave no completion within ${timeout / 1000}s (Docker Desktop may be wedged); failing the smoke and running bounded cleanup`,
    { cause: error },
  );
/** A docker command that must succeed; returns its trimmed stdout. */
async function docker(...args) {
  const timeout = stepTimeout(args);
  try {
    const { stdout } = await exec("docker", args, {
      maxBuffer: 8_000_000,
      timeout,
      killSignal: "SIGKILL",
    });
    return stdout.trim();
  } catch (error) {
    if (error.killed) throw watchdog(args, timeout, error);
    throw error;
  }
}
/** A docker command whose exit status is the result (a CLI refusal). */
async function dockerResult(...args) {
  const timeout = stepTimeout(args);
  try {
    const { stdout, stderr } = await exec("docker", args, {
      maxBuffer: 8_000_000,
      timeout,
      killSignal: "SIGKILL",
    });
    return { code: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    if (error.killed) throw watchdog(args, timeout, error);
    if (typeof error.code !== "number") throw error;
    return {
      code: error.code,
      stdout: String(error.stdout ?? "").trim(),
      stderr: String(error.stderr ?? "").trim(),
    };
  }
}
async function cleanup() {
  const failures = [];
  for (const container of owned.containers.splice(0).reverse())
    await docker("rm", "--force", "--volumes", container).catch((error) => {
      failures.push(container);
      console.error(String(error.message).split("\n")[0]);
    });
  for (const network of owned.networks.splice(0))
    await docker("network", "rm", network).catch(() => failures.push(network));
  if (failures.length) {
    console.error(
      `Smoke cleanup left behind (remove manually, label ${label}): ${failures.join(", ")}`,
    );
    process.exitCode = 1;
  }
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void cleanup().finally(() => process.exit(130));
  });

// Every output the smoke sees is checked against these at the end.
const secrets = [];
const outputs = [];
const record = (result) => {
  outputs.push(result.stdout, result.stderr);
  return result;
};
const envFlags = (env) =>
  Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
/** Runs a command in a running ops container as its own user (node). */
const inOps = (container, env, ...command) =>
  dockerResult("exec", ...envFlags(env), container, ...command).then(record);
const json = (text) => {
  const line = text.split("\n").filter(Boolean).at(-1) ?? "";
  try {
    return JSON.parse(line);
  } catch (error) {
    throw new Error(
      `Expected JSON on the last output line (${error.message}); output was:\n${text.slice(-4000)}`,
    );
  }
};

// Root-owned read-only application, writable private /tmp (the nightly job's
// TMPDIR and the export directory's parent), no capabilities.
const hardened = [
  "--read-only",
  "--tmpfs",
  "/tmp:rw,nosuid,nodev,mode=1777,size=256m",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
];
const idle = ["node", "-e", "setInterval(() => {}, 1 << 30)"];
async function startOps(container, args) {
  owned.containers.push(container);
  await docker(
    "run",
    "--detach",
    "--name",
    container,
    "--label",
    label,
    ...hardened,
    ...args,
    tag,
    ...idle,
  );
}

// Contents allowlist, asserted inside the real image.
const contentsScript = `
import assert from 'node:assert/strict';
import fs from 'node:fs';
const ops = JSON.parse(process.env.SMOKE_OPS_SCRIPTS);
const expectedDirect = JSON.parse(process.env.SMOKE_OPS_DEPENDENCIES);
const sqlFiles = JSON.parse(process.env.SMOKE_SQL_FILES);
const migrations = JSON.parse(process.env.SMOKE_MIGRATIONS);
const serverEntries = JSON.parse(process.env.SMOKE_SERVER_ENTRIES);
const managedFiles = JSON.parse(process.env.SMOKE_MANAGED_FILES);
assert.notEqual(process.getuid(), 0);
const srcFiles = JSON.parse(process.env.SMOKE_SRC_FILES);
assert.deepEqual(fs.readdirSync('/app').sort(), ['.managed', 'infra', 'node_modules', 'schema', 'scripts', 'server', ...(srcFiles.length ? ['src'] : [])].sort());
// DG-321: exactly the shared src/ modules the staged server imports, nothing else under src/.
if (srcFiles.length) assert.deepEqual(fs.readdirSync('/app/src', { recursive: true }).filter((f) => !fs.statSync('/app/src/' + f).isDirectory()).map((f) => 'src/' + f).sort(), srcFiles);
assert.deepEqual(fs.readdirSync('/app/scripts').sort(), ops.map((f) => f.slice('scripts/'.length)).sort());
assert.deepEqual(fs.readdirSync('/app/infra'), ['azure']);
assert.deepEqual(fs.readdirSync('/app/infra/azure'), ['sql']);
assert.deepEqual(fs.readdirSync('/app/infra/azure/sql').sort(), sqlFiles);
assert.deepEqual(fs.readdirSync('/app/server/managed/migrations').sort(), migrations);
assert.deepEqual(fs.readdirSync('/app/.managed'), ['content-engine.mjs']);
assert.deepEqual(fs.readdirSync('/app/schema'), ['managed-api.v1.json']);
assert.deepEqual(fs.readdirSync('/app/server').sort(), serverEntries);
assert.deepEqual(fs.readdirSync('/app/server/managed', { recursive: true }).filter((f) => !fs.statSync('/app/server/managed/' + f).isDirectory()).sort(), managedFiles);
assert.equal(fs.existsSync('/app/dist'), false, 'no frontend build in the ops image');
// The backup export ships here; the development identity provider never does.
for (const file of JSON.parse(process.env.SMOKE_BACKUP_ONLY_MODULES)) assert.ok(fs.existsSync('/app/' + file), file + ' must ship');
for (const file of JSON.parse(process.env.SMOKE_DEVELOPMENT_ONLY_MODULES)) assert.equal(fs.existsSync('/app/' + file), false, file + ' must not ship');
for (const file of fs.readdirSync('/app/server/managed', { recursive: true })) {
  const full = '/app/server/managed/' + file;
  if (fs.statSync(full).isDirectory()) continue;
  assert.match(file, /^(?:[a-z0-9-]+\\/)*[a-z0-9-]+\\.mjs$|^migrations\\/\\d{3}-[a-z0-9-]+\\.sql$|^catalog-curation-baseline\\.json$/, file);
}
for (const file of ['/app', '/app/scripts/backup-nightly.mjs', '/app/infra/azure/sql/30-backup-role.sql', '/app/server/managed/migrations', '/app/node_modules/pg/package.json'])
  assert.equal(fs.statSync(file).uid, 0, file + ' must be root-owned');
for (const file of ['/app/scripts/db-roles-managed.mjs', '/app/infra/azure/sql/20-runtime-grants.sql'])
  assert.throws(() => fs.accessSync(file, fs.constants.W_OK), file + ' must not be writable');
// node_modules: flat, exactly the production closure of the declared packages.
const top = [];
for (const entry of fs.readdirSync('/app/node_modules')) {
  if (entry.startsWith('@')) for (const sub of fs.readdirSync('/app/node_modules/' + entry)) top.push(entry + '/' + sub);
  else top.push(entry);
}
const manifest = (name) => JSON.parse(fs.readFileSync('/app/node_modules/' + name + '/package.json', 'utf8'));
const reached = new Set();
const pending = [...expectedDirect];
while (pending.length) {
  const name = pending.pop();
  if (reached.has(name)) continue;
  const installed = top.includes(name);
  if (!installed) { if (expectedDirect.includes(name)) assert.fail('missing package ' + name); continue; }
  const pkg = manifest(name);
  reached.add(name);
  for (const dep of Object.keys(pkg.dependencies ?? {})) { assert.ok(top.includes(dep), name + ' needs ' + dep); pending.push(dep); }
  for (const dep of Object.keys({ ...pkg.optionalDependencies, ...pkg.peerDependencies })) pending.push(dep);
}
assert.deepEqual(top.filter((n) => !reached.has(n)), [], 'unreachable packages');
const devOnly = /^(?:vite|typescript|typescript-eslint|eslint|prettier|esbuild|rollup|tailwindcss|react|react-dom|monaco-editor|elkjs|lucide-react|@vitejs\\/.*|@tailwindcss\\/.*|@types\\/.*|@eslint\\/.*|@elabs-ai\\/.*|@xyflow\\/.*)$/;
assert.deepEqual(top.filter((n) => devOnly.test(n)), [], 'dev/frontend packages present');
for (const name of top) assert.equal(fs.existsSync('/app/node_modules/' + name + '/node_modules'), false, name);
let files = 0;
function scan(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = dir + '/' + e.name;
    const app = !p.startsWith('/app/node_modules/');
    assert.ok(!/(^|\\/)(\\.git|\\.claude|\\.github|\\.codex|\\.agents|\\.local|\\.env[^/]*|\\.npmrc|planning|workspace|catalog|__fixtures__|__tests__)(\\/|$)/.test(p), p);
    assert.ok(!/(\\.pem|\\.key|id_rsa[^/]*|credentials[^/]*|pnpm-lock\\.yaml|\\.bicep|\\.ya?ml)$/i.test(p), p);
    if (app) {
      const staged = srcFiles.includes(p.slice(5)) || (e.isDirectory() && srcFiles.some((f) => f.startsWith(p.slice(5) + '/')));
      if (!staged) assert.ok(!/(^|\\/)(docs|tests?|src|public|patches|dist|deploy|integration|helpers)(\\/|$)/.test(p.slice(5)), p);
      assert.ok(!/\\.(ts|tsx|test\\.mjs|spec\\.mjs|md|sh)$/.test(p), p);
    }
    if (e.isDirectory()) scan(p);
    else {
      files++;
      if (app && /\\.(m?js|json)$/.test(p)) {
        const text = fs.readFileSync(p, 'utf8');
        assert.ok(!text.includes('title: Lakehouse on AWS'), p);
        assert.ok(!text.includes('ATLAS_DEV_IDENTITY'), p + ' must not carry the development identity');
      }
    }
  }
}
scan('/app');
console.log(JSON.stringify({ files, packages: top.length }));
`;

// The nightly job's git sync, run with the image's own git against a bare
// repository inside the container. The file:// remote is admitted only by the
// test-only option of runNightlyBackup; the environment alone is refused.
const nightlyScript = `
import { runNightlyBackup } from '/app/scripts/backup-nightly.mjs';
console.log(JSON.stringify(await runNightlyBackup({ env: process.env, deps: { allowFileRemote: true } })));
`;

async function postgresImage() {
  const image = JSON.parse(await docker("image", "inspect", "postgres:16"))[0];
  const digest = image.RepoDigests.find((v) =>
    v.startsWith("postgres@sha256:"),
  );
  assert.ok(
    digest,
    "Resolved postgres:16 image digest required (pull it first)",
  );
  return digest;
}

const usage = (result, code, pattern, label_) => {
  assert.equal(result.code, code, `${label_} exit ${result.code}`);
  assert.match(result.stdout + result.stderr, pattern, label_);
};

const checks = [];
let config;
try {
  config = JSON.parse(await docker("image", "inspect", tag))[0];
  assert.equal(config.Config.User, "node", "ops must use an unprivileged user");
  assert.equal(config.Config.WorkingDir, "/app");
  assert.equal(config.Config.Cmd[0], "node");
  assert.ok(
    !config.Config.Env.some((v) => /^ATLAS_/.test(v)),
    "no Atlas setting baked into the image",
  );
  checks.push("image-user-node");

  // Every container runs on one throwaway internal network (no egress, no
  // published port, DNS pointed at nothing).
  const network = `atlas-ops-smoke-${run}`;
  owned.networks.push(network);
  await docker("network", "create", "--internal", "--label", label, network);
  const isolated = ["--network", network, "--dns", "127.0.0.1"];

  // 1. The image's default command explains itself and refuses.
  const defaultRun = `${name}-default`;
  owned.containers.push(defaultRun);
  const defaulted = record(
    await dockerResult(
      "run",
      "--name",
      defaultRun,
      "--label",
      label,
      ...hardened,
      ...isolated,
      tag,
    ),
  );
  usage(defaulted, 2, /atlas-ops runs one operator CLI per job/, "default");
  checks.push("default-command-refuses");

  // 2. Contents, tools and CLI refusals in an idle unconfigured container.
  await startOps(name, isolated);
  const contents = json(
    (
      await inOps(
        name,
        {
          SMOKE_OPS_SCRIPTS: JSON.stringify(OPS_SCRIPTS),
          SMOKE_OPS_DEPENDENCIES: JSON.stringify(OPS_DEPENDENCIES),
          SMOKE_BACKUP_ONLY_MODULES: JSON.stringify(BACKUP_ONLY_MODULES),
          SMOKE_DEVELOPMENT_ONLY_MODULES: JSON.stringify(
            DEVELOPMENT_ONLY_MODULES,
          ),
          SMOKE_SQL_FILES: JSON.stringify(
            readdirSync(`${repoRoot}infra/azure/sql`).sort(),
          ),
          SMOKE_SRC_FILES: JSON.stringify(
            stagedClosure.files.filter((f) => f.startsWith("src/")).sort(),
          ),
          SMOKE_SERVER_ENTRIES: JSON.stringify(
            [
              ...new Set(
                stagedClosure.files
                  .filter((f) => f.startsWith("server/"))
                  .map((f) => f.split("/")[1]),
              ),
            ].sort(),
          ),
          SMOKE_MANAGED_FILES: JSON.stringify(
            [
              ...stagedClosure.files
                .filter((f) => f.startsWith("server/managed/"))
                .map((f) => f.slice("server/managed/".length)),
              ...migrationFiles.map((f) => "migrations/" + f),
            ].sort(),
          ),
          SMOKE_MIGRATIONS: JSON.stringify(
            readdirSync(`${repoRoot}server/managed/migrations`).sort(),
          ),
        },
        "node",
        "--input-type=module",
        "-e",
        contentsScript,
      )
    ).stdout,
  );
  checks.push(
    "nonroot",
    "ops-allowlist",
    "backup-modules-present",
    "development-identity-absent",
    "root-owned-read-only-app",
    "ops-package-closure",
  );
  const gitVersion = (await inOps(name, {}, "git", "--version")).stdout;
  const [major, minor] = gitVersion
    .match(/^git version (\d+)\.(\d+)/)
    .slice(1)
    .map(Number);
  assert.ok(major > 2 || (major === 2 && minor >= 32), gitVersion);
  const ssh = await inOps(name, {}, "ssh", "-V");
  const sshVersion = (ssh.stderr || ssh.stdout).split("\n")[0];
  assert.equal(ssh.code, 0);
  assert.match(sshVersion, /^OpenSSH_\d+\.\d+/);
  // Configuration evaluation only (-G): no connection is made.
  const sshConfig = await inOps(
    name,
    {},
    "ssh",
    "-G",
    "-F",
    "/dev/null",
    "git@github.com",
  );
  assert.equal(sshConfig.code, 0);
  assert.match(sshConfig.stdout, /^hostname github\.com$/m);
  const egress = await inOps(
    name,
    {},
    "node",
    "--input-type=module",
    "-e",
    "import { lookup } from 'node:dns/promises'; try { await lookup('github.com'); process.exit(1); } catch { process.exit(0); }",
  );
  assert.equal(egress.code, 0, "no egress");
  checks.push("git-2.32-or-later", "openssh-client", "no-egress");

  // Each CLI without configuration: a usage error (exit 2) or a fixed
  // refusal (exit 1) with a code, never a secret. The sentinel stands in
  // for a password inside an otherwise unusable setting.
  const sentinel = `Sentinel-${randomBytes(12).toString("hex")}`;
  secrets.push(sentinel);
  const actor = randomUUID();
  const objectId = randomUUID();
  const cliCases = [
    [
      "db-roles usage",
      ["scripts/db-roles-managed.mjs"],
      {},
      2,
      /"dbRoles":"failed","code":"usage"/,
    ],
    [
      "db-roles grants without configuration",
      ["scripts/db-roles-managed.mjs", "--phase=grants"],
      {},
      1,
      /"code":"admin-url-required"/,
    ],
    [
      "db-roles roles without passwords",
      ["scripts/db-roles-managed.mjs", "--phase=roles"],
      {
        ATLAS_DB_ADMIN_URL: `postgresql://atlasadmin:${sentinel}@db.invalid:5432/postgres`,
      },
      1,
      /"code":"password-invalid"/,
    ],
    [
      "migrate without configuration",
      ["scripts/migrate-managed.mjs"],
      {},
      1,
      /^\{"migration":"failed","code":"invalid-store-config"\}$/,
    ],
    [
      "migrate with a query-carrying URL",
      ["scripts/migrate-managed.mjs"],
      {
        ATLAS_MIGRATION_DATABASE_URL: `postgresql://atlas_migrator:${sentinel}@db.invalid/atlas?sslmode=disable`,
      },
      1,
      /^\{"migration":"failed","code":"invalid-store-config"\}$/,
    ],
    [
      "admin usage",
      ["scripts/admin-managed.mjs", "--json"],
      {},
      2,
      /^\{"admin":"failed","code":"usage"\}$/,
    ],
    [
      "admin without configuration",
      [
        "scripts/admin-managed.mjs",
        "--json",
        "--actor",
        actor,
        "--object-id",
        objectId,
        "--grant",
        "--reason",
        "smoke",
        "--ticket",
        "SMOKE-1",
      ],
      {},
      1,
      /^\{"admin":"failed","code":"database-config-required"\}$/,
    ],
    [
      "chart conversion usage",
      ["scripts/convert-charts-managed.mjs", "--all"],
      {},
      2,
      /\{"chartConversion":"failed","code":"usage"\}$/,
    ],
    [
      "chart conversion with an unknown TLS mode",
      ["scripts/convert-charts-managed.mjs", "--apply"],
      {
        ATLAS_CHART_CONVERSION_DATABASE_URL: `postgresql://atlas_runtime:${sentinel}@db.invalid/atlas`,
        ATLAS_CHART_CONVERSION_DATABASE_TLS: "off",
      },
      1,
      /\{"chartConversion":"failed","code":"database-config-required"\}$/,
    ],
    [
      "import usage",
      ["scripts/import-managed.mjs"],
      {},
      2,
      /Usage: node scripts\/import-managed\.mjs/,
    ],
    [
      "export usage",
      ["scripts/export-managed.mjs"],
      {},
      2,
      /Usage: node scripts\/export-managed\.mjs/,
    ],
    [
      "backup usage",
      ["scripts/backup-managed.mjs"],
      {},
      2,
      /"backup":"failed","code":"usage"/,
    ],
    [
      "backup without configuration",
      ["scripts/backup-managed.mjs", "--out", "/tmp/unconfigured"],
      {
        ATLAS_BACKUP_DATABASE_URL: `postgresql://atlas_backup:${sentinel}@db.invalid/atlas?sslmode=disable`,
      },
      1,
      /"code":"database-config-required"/,
    ],
    [
      "nightly usage",
      ["scripts/backup-nightly.mjs", "--now"],
      {},
      2,
      /"backup":"failed","code":"usage"/,
    ],
    [
      "nightly without configuration",
      ["scripts/backup-nightly.mjs"],
      {},
      1,
      /"backup":"failed","code":"git-url-invalid"/,
    ],
    [
      "restore usage",
      ["scripts/restore-managed.mjs"],
      {},
      2,
      /--backup is required/,
    ],
    [
      "restore job usage",
      ["scripts/restore-job.mjs"],
      {},
      2,
      /Usage: node scripts\/restore-job\.mjs/,
    ],
    [
      "restore job without the read-only key",
      [
        "scripts/restore-job.mjs",
        "--commit",
        "a".repeat(40),
        "--actor",
        actor,
        "--all",
      ],
      {
        ATLAS_RESTORE_GIT_URL: "git@github.com:example/atlas-backup.git",
        ATLAS_BACKUP_GIT_SSH_KEY: `-----BEGIN OPENSSH PRIVATE KEY-----\n${sentinel}\n-----END OPENSSH PRIVATE KEY-----\n`,
      },
      1,
      /atlas-backup-git-read-key.*\(git-read-key-required\)/,
    ],
  ];
  // DG-596 M4: the chart formula conversion.
  cliCases.push(
    [
      "convert usage",
      ["scripts/convert-chart-formulas.mjs", "--json"],
      {},
      2,
      /^\{"conversion":"failed","code":"usage"\}$/,
    ],
    [
      "convert without configuration",
      ["scripts/convert-chart-formulas.mjs", "--dry-run", "--json"],
      {},
      1,
      /^\{"conversion":"failed","code":"database-config-required"\}$/,
    ],
    [
      "convert with an unknown TLS mode",
      ["scripts/convert-chart-formulas.mjs", "--dry-run"],
      {
        ATLAS_ADMIN_DATABASE_URL: `postgresql://atlas_runtime:${sentinel}@db.invalid/atlas`,
        ATLAS_ADMIN_DATABASE_TLS: "off",
      },
      1,
      /^ATLAS_ADMIN_DATABASE_TLS must be verify or disable\.$/,
    ],
  );
  for (const [title, command, env, code, pattern] of cliCases)
    usage(await inOps(name, env, "node", ...command), code, pattern, title);
  assert.equal(
    (await inOps(name, {}, "ls", "-A", "/tmp")).stdout,
    "",
    "a refusal writes nothing",
  );
  checks.push("cli-refusals-without-configuration");

  // 3. A throwaway PostgreSQL 16 on the same internal network. The ops
  //    container shares its network namespace, so every connection is
  //    loopback (plain TCP is accepted only there).
  const database = `${name}-pg`;
  const bootstrap = "atlas_bootstrap";
  const bootstrapPassword = randomBytes(24).toString("hex");
  owned.containers.push(database);
  await docker(
    "run",
    "--detach",
    "--name",
    database,
    "--label",
    label,
    ...isolated,
    "--env",
    `POSTGRES_USER=${bootstrap}`,
    "--env",
    `POSTGRES_PASSWORD=${bootstrapPassword}`,
    "--env",
    "POSTGRES_DB=postgres",
    await postgresImage(),
  );
  for (let attempt = 0; ; attempt++) {
    try {
      await docker(
        "exec",
        database,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        bootstrap,
        "-d",
        "postgres",
      );
      break;
    } catch (error) {
      if (attempt === 120) throw error;
      await setTimeout(250);
    }
  }
  const psql = (db, sql) =>
    docker(
      "exec",
      database,
      "psql",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      bootstrap,
      "-d",
      db,
      "-tA",
      "-c",
      sql,
    );
  // Azure's server administrator: CREATEROLE and CREATEDB, not a superuser.
  const admin = "atlas_azure_admin";
  const adminPassword = randomBytes(24).toString("hex");
  const passwords = {
    migrator: randomBytes(24).toString("hex"),
    runtime: randomBytes(24).toString("hex"),
    backup: randomBytes(24).toString("hex"),
  };
  secrets.push(bootstrapPassword, adminPassword, ...Object.values(passwords));
  await psql(
    "postgres",
    `CREATE ROLE ${admin} LOGIN CREATEROLE CREATEDB NOSUPERUSER NOREPLICATION NOBYPASSRLS PASSWORD '${adminPassword}'`,
  );
  const ops = `${name}-db`;
  await startOps(ops, ["--network", `container:${database}`]);
  const url = (user, password, db) =>
    `postgresql://${user}:${password}@127.0.0.1:5432/${db}`;
  const rolesEnv = {
    ATLAS_DB_ADMIN_URL: url(admin, adminPassword, "postgres"),
    ATLAS_DB_ADMIN_TLS: "disable",
    ATLAS_DB_NAME: "atlas",
    ATLAS_DB_MIGRATOR_PASSWORD: passwords.migrator,
    ATLAS_DB_RUNTIME_PASSWORD: passwords.runtime,
    ATLAS_DB_BACKUP_PASSWORD: passwords.backup,
  };
  const dbRoles = async (phase, env = rolesEnv) => {
    const result = await inOps(
      ops,
      env,
      "node",
      "scripts/db-roles-managed.mjs",
      `--phase=${phase}`,
    );
    assert.equal(result.code, 0, `${phase}: ${result.stderr}`);
    const report = json(result.stdout);
    assert.equal(report.dbRoles, "complete");
    assert.equal(report.phase, phase);
    assert.equal(report.administrator, "createrole");
    return report;
  };
  const roles = await dbRoles("roles");
  // The NOLOGIN audit reader (DG-81) is created after the three login roles.
  assert.deepEqual(roles.changes.rolesCreated, [
    "atlas_migrator",
    "atlas_runtime",
    "atlas_backup",
    "atlas_audit_reader",
  ]);
  assert.equal(roles.changes.migratorMembership, true);
  assert.equal(roles.changes.databaseCreated, true);
  checks.push("db-roles-roles-phase-as-createrole-administrator");

  // The migrations as atlas_migrator, through the image's migration runner
  // (its CLI entry point always verifies TLS; this loopback database has
  // none, so the runner's function is called with ssl:false).
  const migration = await inOps(
    ops,
    { SMOKE_MIGRATION_URL: url("atlas_migrator", passwords.migrator, "atlas") },
    "node",
    "--input-type=module",
    "-e",
    "import { migrateManaged } from '/app/scripts/migrate-managed.mjs'; console.log(JSON.stringify(await migrateManaged({ connectionString: process.env.SMOKE_MIGRATION_URL, ssl: false })));",
  );
  assert.equal(migration.code, 0, migration.stderr);
  assert.deepEqual(json(migration.stdout), {
    version: schemaVersion,
    applied: migrationFiles.length,
  });
  checks.push("migrations-as-atlas-migrator-to-latest-schema");

  const grantsEnv = {
    ATLAS_DB_ADMIN_URL: rolesEnv.ATLAS_DB_ADMIN_URL,
    ATLAS_DB_ADMIN_TLS: "disable",
    ATLAS_DB_NAME: "atlas",
  };
  const grants = await dbRoles("grants", grantsEnv);
  assert.equal(grants.schemaVersion, schemaVersion);
  assert.deepEqual(
    grants.files.map((f) => f.name),
    [
      "10-database-and-schema.sql",
      "20-runtime-grants.sql",
      "30-backup-role.sql",
      "40-audit-reader.sql",
    ],
  );
  for (const file of grants.files)
    assert.equal(
      file.sha256,
      createHash("sha256")
        .update(readFileSync(`${repoRoot}infra/azure/sql/${file.name}`))
        .digest("hex"),
      file.name,
    );
  // One table per SELECT grant of the backup role file.
  const backupGrantTables = new Set(
    [
      ...readFileSync(
        `${repoRoot}infra/azure/sql/30-backup-role.sql`,
        "utf8",
      ).matchAll(
        /^GRANT SELECT\b[^;]*? ON public\.([a-z_]+) TO atlas_backup;/gm,
      ),
    ].map((m) => m[1]),
  );
  assert.equal(grants.backupReadableTables, backupGrantTables.size);
  // Both phases again: nothing changes.
  assert.equal((await dbRoles("roles")).changed, false);
  await dbRoles("grants", grantsEnv);
  checks.push(
    "db-roles-grants-phase-10-20-30-40-at-latest-schema",
    "db-roles-idempotent",
  );

  // 3b. DG-596 M4: the chart formula conversion as atlas_runtime (the credential the runbook
  //     names) on the migrated database: the dry run reads every chart (none) and writes
  //     nothing; --apply refuses an actor who is not an Atlas administrator.
  const convertEnv = {
    ATLAS_ADMIN_DATABASE_URL: url("atlas_runtime", passwords.runtime, "atlas"),
    ATLAS_ADMIN_DATABASE_TLS: "disable",
  };
  const converted = await inOps(
    ops,
    convertEnv,
    "node",
    "scripts/convert-chart-formulas.mjs",
    "--dry-run",
    "--json",
  );
  assert.equal(converted.code, 0, converted.stderr);
  // The report is indented JSON (terminalJson), not one line.
  const conversion = JSON.parse(converted.stdout);
  assert.equal(conversion.mode, "dry-run");
  assert.deepEqual(conversion.counts, {
    charts: 0,
    converted: 0,
    wrapped: 0,
    skipped: 0,
    failed: 0,
  });
  usage(
    await inOps(
      ops,
      convertEnv,
      "node",
      "scripts/convert-chart-formulas.mjs",
      "--apply",
      "--actor",
      actor,
      "--json",
    ),
    1,
    /^\{"conversion":"failed","code":"administrator-required"\}$/,
    "convert --apply without an administrator",
  );
  checks.push(
    "convert-chart-formulas-dry-run-as-atlas-runtime",
    "convert-chart-formulas-apply-needs-administrator",
  );

  // 4. The backup export as atlas_backup into a new directory in the
  //    container, recorded as a `directory` run.
  const tenantId = randomUUID();
  const backupEnv = {
    ATLAS_BACKUP_DATABASE_URL: url("atlas_backup", passwords.backup, "atlas"),
    ATLAS_BACKUP_DATABASE_TLS: "disable",
    ATLAS_BACKUP_TENANT_ID: tenantId,
  };
  const exported = await inOps(
    ops,
    backupEnv,
    "node",
    "scripts/backup-managed.mjs",
    "--out",
    "/tmp/smoke-export",
  );
  assert.equal(exported.code, 0, exported.stderr);
  const report = json(exported.stdout);
  assert.equal(report.backup, "complete");
  assert.equal(report.destination, "directory");
  assert.equal(report.gitCommit, null);
  assert.equal(report.documentCount, 0);
  assert.equal(report.tenantId, tenantId);
  assert.equal(report.sourceSchemaVersion, schemaVersion);
  assert.match(report.manifestDigest, /^sha256:[a-f0-9]{64}$/);
  const tree = await inOps(
    ops,
    { SMOKE_DIGEST: report.manifestDigest },
    "node",
    "--input-type=module",
    "-e",
    "import fs from 'node:fs'; import { createHash } from 'node:crypto'; const dir = '/tmp/smoke-export'; const bytes = fs.readFileSync(dir + '/atlas-backup-manifest.json'); const manifest = JSON.parse(bytes); console.log(JSON.stringify({ files: fs.readdirSync(dir, { recursive: true }), dirMode: (fs.statSync(dir).mode & 0o777).toString(8), fileMode: (fs.statSync(dir + '/atlas-backup-manifest.json').mode & 0o777).toString(8), owner: fs.statSync(dir).uid === process.getuid(), digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex') === process.env.SMOKE_DIGEST, format: manifest.format, version: manifest.formatVersion, documents: manifest.documentCount }));",
  );
  assert.deepEqual(json(tree.stdout), {
    // DG-572: every backup carries the review history; an empty tenant still
    // writes its people file.
    files: [
      "atlas-backup-manifest.json",
      "review-history",
      "review-history/people.json",
    ],
    dirMode: "700",
    fileMode: "600",
    owner: true,
    digest: true,
    format: "atlas-backup",
    version: 1,
    documents: 0,
  });
  const runs = () =>
    psql(
      "atlas",
      "SELECT string_agg(destination || ':' || document_count || ':' || coalesce(git_commit, '-'), ',' ORDER BY completed_at) FROM backup_runs",
    );
  assert.equal(await runs(), "directory:0:-");
  checks.push("backup-export-as-atlas-backup", "backup-run-recorded-directory");

  // 5. The nightly job refuses a file:// remote from the environment, before
  //    any work: no temp directory, no push, no run row.
  const remote = "/tmp/smoke-remote.git";
  assert.equal(
    (await inOps(ops, {}, "git", "init", "--quiet", "--bare", remote)).code,
    0,
  );
  const nightlyEnv = { ...backupEnv, ATLAS_BACKUP_GIT_URL: `file://${remote}` };
  const refused = await inOps(
    ops,
    nightlyEnv,
    "node",
    "scripts/backup-nightly.mjs",
  );
  usage(refused, 1, /"backup":"failed","code":"git-url-invalid"/, "nightly");
  assert.deepEqual(
    (await inOps(ops, {}, "ls", "-A", "/tmp")).stdout.split("\n").sort(),
    ["smoke-export", "smoke-remote.git"],
    "the refused run created no temp directory",
  );
  assert.notEqual(
    (
      await inOps(
        ops,
        {},
        "git",
        "--git-dir",
        remote,
        "rev-parse",
        "--verify",
        "--quiet",
        "refs/heads/main",
      )
    ).code,
    0,
    "nothing was pushed",
  );
  assert.equal(await runs(), "directory:0:-");
  checks.push("nightly-refuses-file-remote-from-environment");

  // The git sync with the image's git, through the test-only option: the
  // first run pushes and records the remote head, the second is unchanged.
  const pushed = await inOps(
    ops,
    nightlyEnv,
    "node",
    "--input-type=module",
    "-e",
    nightlyScript,
  );
  assert.equal(pushed.code, 0, pushed.stderr);
  const first = json(pushed.stdout);
  assert.equal(first.backup, "pushed");
  assert.match(first.commit, /^[a-f0-9]{40}$/);
  assert.equal(first.gitCommit, first.commit);
  const head = (
    await inOps(
      ops,
      {},
      "git",
      "--git-dir",
      remote,
      "rev-parse",
      "refs/heads/main",
    )
  ).stdout;
  assert.equal(head, first.commit);
  const again = await inOps(
    ops,
    nightlyEnv,
    "node",
    "--input-type=module",
    "-e",
    nightlyScript,
  );
  assert.equal(again.code, 0, again.stderr);
  const second = json(again.stdout);
  assert.equal(second.backup, "unchanged");
  assert.equal(second.commit, null);
  assert.equal(second.gitCommit, head);
  assert.equal(await runs(), `directory:0:-,git:0:${head},git:0:${head}`);
  assert.deepEqual(
    (await inOps(ops, {}, "ls", "-A", "/tmp")).stdout.split("\n").sort(),
    ["smoke-export", "smoke-remote.git"],
    "the nightly job removed its private temp directory",
  );
  checks.push("nightly-git-sync-with-image-git", "nightly-records-remote-head");

  // No output carried a password, verifier or sentinel.
  for (const text of outputs) {
    for (const secret of secrets)
      assert.ok(!text.includes(secret), "an output contains a secret");
    assert.doesNotMatch(text, /SCRAM-SHA-256\$/);
  }
  checks.push("outputs-sanitized");

  console.log(
    JSON.stringify(
      {
        image: tag,
        imageId: config.Id,
        imageSize: config.Size,
        opsFiles: contents.files,
        opsPackages: contents.packages,
        git: gitVersion,
        ssh: sshVersion,
        migration: json(migration.stdout),
        checks,
      },
      null,
      2,
    ),
  );
} finally {
  await cleanup();
}
