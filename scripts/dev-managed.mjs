import { execFile, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { layeredStarterContent } from "../server/organization-pack-starters.mjs";
import { loadOrganizationPack } from "../server/organization-pack.mjs";
import { localSettings, testImageTags } from "../server/local-settings.mjs";
import { logSafely } from "../server/managed/http.mjs";
import { postgresPoolOptions } from "../server/managed/postgres-options.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "../server/managed/schema-version.mjs";
import { releaseName } from "./release/version.mjs";

/**
 * `pnpm dev` (also `pnpm dev:managed`): the hosted (managed) Atlas on a developer machine, with
 * test sign-in (DG-113: the one runtime). No script starts the retiring file-based local mode,
 * and this harness does not involve it.
 *
 * - PostgreSQL 16 runs in the Docker container `devContainer` with the named volume
 *   `devVolume`, published only on 127.0.0.1:`devDatabasePort` (the active pack's local
 *   settings, server/local-settings.mjs). It is started or
 *   reused, migrated with scripts/migrate-managed.mjs, and keeps running on Ctrl+C.
 * - Development secrets (database password, cursor keyring, API key pepper) live in
 *   `~/<devStateDir>/`, outside the repository: every Vite dev server (this one included)
 *   serves the files below its root to anyone who can reach its port.
 * - The real managed server (server/managed app and composition) listens on a random
 *   127.0.0.1 port with the development identity provider (server/managed/dev-identity.mjs),
 *   passed through the explicit `seams.identityProvider` composition seam. The hosted MCP
 *   operator switch (ATLAS_MCP_ENABLED, off on real deployments) is on, so `/mcp` can be
 *   tried locally with a personal API key.
 * - Vite serves the app's frontend (with hot reload), built like the managed
 *   image (`managedBuildBoundary`, no local workspace/catalog middleware or local MCP), on
 *   http://localhost:<devPort> (local settings), and proxies /api, /health, /mcp and the uploaded catalog images
 *   (/icons/custom/<file>, database content) to the managed server. The
 *   browser origin is therefore the Vite origin, which is the configured public origin.
 * - Seed content is created through the real services (never SQL) and is idempotent.
 * - The render service (DG-226: story PDF, scene thumbnails, the MCP story verb render) runs as
 *   a child process (`node services/render/start.mjs`) on a free 127.0.0.1 port, with a token
 *   generated per run and kept in memory, allowed to open only the app's own origin. The file
 *   import converter (DG-388) runs from the local convert image (`pnpm image:convert`) in a
 *   labelled Docker container published on 127.0.0.1 only. Both stop with the servers; a
 *   missing Chromium or image leaves that feature off and the app starts anyway
 *   (`devServicePlan`, `startDevRenderService`, `startDevConvertService`).
 *
 *   pnpm dev:managed [--port <n>] [--db-port <n>] [--no-seed] [--no-render] [--no-convert] [--verbose]
 *   pnpm dev:managed:reset --yes      # delete the development database volume
 *
 * `--ephemeral` (used by scripts/dev-managed-check.mjs) uses a throwaway container with
 * a random port and an anonymous volume plus a temporary state directory, all removed
 * on exit. `--json` prints machine-readable lifecycle lines.
 *
 * `--external-database` (DG-390, `atlas dev`) uses the PostgreSQL named by the
 * environment variable ATLAS_DATABASE_URL instead of a Docker container, and runs no
 * Docker command. The URL is never taken from the command line and never printed. The
 * other development secrets live in the per-run temporary directory, as with --ephemeral.
 *
 * Ctrl+C stops startup at its next step, or the running servers. pnpm forwards the
 * terminal's Ctrl+C to this process, so one key press can arrive twice; a repeat within
 * a second counts as the same one, and only a later Ctrl+C skips the cleanup.
 */

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));

// The app port, database container, volume and port and secrets directory come from the
// active pack's local settings (server/local-settings.mjs), so two checkouts on one machine
// never share them (owner decisions 2026-11-15).
const LOCAL = localSettings();
export const DEV_DEFAULTS = Object.freeze({
  port: LOCAL.devPort,
  dbPort: LOCAL.devDatabasePort,
  container: LOCAL.devContainer,
  volume: LOCAL.devVolume,
  image: "postgres:16",
  database: "atlas_dev",
  user: "atlas_dev",
  // Never below the repository root, which Vite serves (see VITE_FS_DENY). One per
  // user, like the database container and volume it unlocks.
  stateDir: join(homedir(), LOCAL.devStateDir),
  viteCacheDir: resolve(root, "node_modules/.vite-atlas-managed"),
});
/**
 * DG-597: Vite's dependency cache for this server. A sharded browser walk starts one hosted mode
 * per slice at once, and two dev servers optimizing into one cache folder break each other's
 * pages, so each slice names its own folder in `ATLAS_VITE_CACHE_DIR`: a folder name beside the
 * default one in node_modules, starting with `.vite-atlas-managed`.
 */
export function viteCacheDir(env = process.env) {
  const name = env.ATLAS_VITE_CACHE_DIR;
  if (!name) return DEV_DEFAULTS.viteCacheDir;
  if (!/^\.vite-atlas-managed[\w.-]*$/.test(name) || name.includes(".."))
    throw new DevUsageError(
      `ATLAS_VITE_CACHE_DIR names a folder in node_modules starting with .vite-atlas-managed, not ${name}.`,
    );
  return resolve(root, "node_modules", name);
}
// Prefix of the per-run temporary directory (API placeholder; with --ephemeral also the
// secrets). Matched by VITE_FS_DENY like the state directory.
const RUN_DIR_PREFIX = ".atlas-dev-run-";
/**
 * `server.fs.deny` of the harness's Vite: Vite's own defaults (an array replaces them,
 * so they are repeated) plus every directory of this harness, wherever it lives.
 */
export const VITE_FS_DENY = Object.freeze([
  ".env",
  ".env.*",
  "*.{crt,pem}",
  "**/.git/**",
  "**/.atlas-dev*/**",
  `**/${LOCAL.devStateDir}*/**`,
]);
const LABEL = "atlas.dev";
// /api, /health and /mcp (and nothing that merely starts with those letters), and an uploaded
// catalog image, /icons/custom/<file>, which the managed server serves from the database
// (DG-258: a product's projected icon draws in development too).
export const PROXY_PATTERN =
  "^/(?:(?:api|health|mcp)(?:[/?]|$)|icons/custom/[^/?]+(?:\\?|$))";
const USAGE = `Usage: pnpm dev:managed [--port <n>] [--db-port <n>] [--no-seed] [--no-render] [--no-convert] [--verbose]
       pnpm dev:managed --ephemeral --identity better-auth [--sso oidc|saml] [--owner-only-password] [--port <n>] [--json]
       pnpm dev:managed --ephemeral --setup-walk [--sso oidc|saml] [--port <n>] [--json]
       pnpm dev:managed --ephemeral --audit-settle-ms <n> [--port <n>] [--json]
       node scripts/dev-managed.mjs --external-database [--port <n>] [--no-seed] [--no-render]
       pnpm dev:managed:reset --yes

  --port <n>      Browser port of the app (default ${DEV_DEFAULTS.port}; 0 picks a free port)
  --db-port <n>   127.0.0.1 port of the development PostgreSQL (default ${DEV_DEFAULTS.dbPort})
  --no-seed       Do not create the example folders and diagrams
  --no-render     Do not start the render service (story PDF and thumbnails stay off)
  --no-convert    Do not start the file import converter ("A file" stays off)
  --render, --convert
                  Start that service with --ephemeral too (off there by default)
  --verbose       Log every API request
  --reset --yes   Delete the development database container and volume (all dev data)
  --ephemeral     Throwaway database and state, removed on exit (used by the check)
  --identity better-auth
                  Personal sign-in (email and password, passkey; no Google) instead of
                  the test users; only with --ephemeral. Creates an owner account and no
                  example content; its email and password are only in the --json ready line
  --sso oidc|saml Single sign-on against a stand-in identity provider on 127.0.0.1
                  (scripts/dev-sso-fake.mjs) with test people in and out of the mapped
                  groups; with --identity better-auth or --setup-walk. /person?key=<key>
                  on the provider's address (printed at start) picks who signs in next.
                  With --setup-walk it is the setup wizard's provider to test against,
                  and the wizard accepts its plain-http 127.0.0.1 address
  --owner-only-password
                  With --identity better-auth: email and password for the owner alone
                  (ATLAS_AUTH_EMAIL_PASSWORD=false, DG-509), beside a made-up Google
                  client that never signs anyone in. Also creates one person who is not
                  the owner with a password; both sign-ins are only in the --json ready line
  --setup-walk    The setup wizard on an empty database, its test sign-in answered by a
                  stand-in Microsoft Entra (scripts/dev-entra-fake.mjs); only with
                  --ephemeral. Creates no example content; the setup token is logged
  --audit-settle-ms <n>
                  How long a new audit row waits before the audit export shows it,
                  in ms (deployments: five minutes); only with --ephemeral. The
                  browser walk passes a few seconds so it does not wait (DG-597)
  --external-database
                  Use the PostgreSQL in the environment variable ATLAS_DATABASE_URL
                  (postgresql://...); runs no Docker command, keeps nothing in ~/
  --json          Machine-readable output`;

export class DevUsageError extends Error {
  constructor(message) {
    super(`${message}\n\n${USAGE}`);
    this.name = "DevUsageError";
  }
}
/** A failure with a message that is safe and useful to print as is. */
export class DevError extends Error {
  constructor(message, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = "DevError";
  }
}

const portValue = (value, flag) => {
  if (typeof value !== "string" || !/^\d{1,5}$/.test(value) || +value > 65535)
    throw new DevUsageError(`${flag} needs a port number from 0 to 65535.`);
  return Number(value);
};

/** Parses the command line. Throws DevUsageError for anything unknown. */
export function parseDevArgs(argv) {
  const options = {
    port: DEV_DEFAULTS.port,
    dbPort: DEV_DEFAULTS.dbPort,
    seed: true,
    reset: false,
    yes: false,
    ephemeral: false,
    // "development": the test users' sign-in; "better-auth" (DG-397): personal sign-in.
    identity: "development",
    json: false,
    verbose: false,
    help: false,
    // "auto": on, except with --ephemeral (and, for the converter, --external-database);
    // see devServicePlan.
    render: "auto",
    convert: "auto",
  };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].startsWith("--")
      ? argv[i].split(/=(.*)/s, 2)
      : [argv[i]];
    if (seen.has(flag) && flag !== "--verbose")
      throw new DevUsageError(`${flag} was given twice.`);
    seen.add(flag);
    const value = () => {
      const next = inline ?? argv[++i];
      if (next === undefined) throw new DevUsageError(`${flag} needs a value.`);
      return next;
    };
    const plain = () => {
      if (inline !== undefined)
        throw new DevUsageError(`${flag} takes no value.`);
    };
    switch (flag) {
      case "--port":
        options.port = portValue(value(), flag);
        break;
      case "--db-port":
        options.dbPort = portValue(value(), flag);
        break;
      case "--no-seed":
        plain();
        options.seed = false;
        break;
      case "--reset":
        plain();
        options.reset = true;
        break;
      case "--yes":
        plain();
        options.yes = true;
        break;
      case "--ephemeral":
        plain();
        options.ephemeral = true;
        break;
      case "--identity": {
        const kind = value();
        if (kind !== "better-auth")
          throw new DevUsageError(
            `--identity takes only better-auth (the test users' sign-in is the default).`,
          );
        options.identity = kind;
        break;
      }
      case "--sso": {
        const protocol = value();
        if (protocol !== "oidc" && protocol !== "saml")
          throw new DevUsageError("--sso takes oidc or saml.");
        options.sso = protocol;
        break;
      }
      case "--setup-walk":
        plain();
        options.setupWalk = true;
        break;
      case "--audit-settle-ms": {
        const ms = value();
        if (!/^\d{1,7}$/.test(ms))
          throw new DevUsageError(
            `${flag} needs a whole number of milliseconds (at most 7 digits).`,
          );
        options.auditSettleMs = Number(ms);
        break;
      }
      case "--owner-only-password":
        plain();
        options.ownerOnlyPassword = true;
        break;
      case "--external-database":
        plain();
        options.externalDatabase = true;
        break;
      case "--json":
        plain();
        options.json = true;
        break;
      case "--verbose":
        plain();
        options.verbose = true;
        break;
      case "--render":
      case "--no-render":
      case "--convert":
      case "--no-convert": {
        plain();
        const service = flag.replace(/^--(?:no-)?/, "");
        if (seen.has(`--${service}`) && seen.has(`--no-${service}`))
          throw new DevUsageError(
            `--${service} and --no-${service} cannot be combined.`,
          );
        options[service] = flag.startsWith("--no-") ? "off" : "on";
        break;
      }
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        throw new DevUsageError(`Unknown option ${argv[i]}.`);
    }
  }
  if (options.yes && !options.reset)
    throw new DevUsageError("--yes only confirms --reset.");
  if (options.reset && options.ephemeral)
    throw new DevUsageError("--reset and --ephemeral cannot be combined.");
  // Personal sign-in creates an owner account with a password made up for this run;
  // the shared development database must never keep one.
  if (options.identity === "better-auth" && !options.ephemeral)
    throw new DevUsageError(
      "--identity better-auth works only with --ephemeral: it creates an owner account in a throwaway database.",
    );
  // Single sign-on is configured on the Better Auth engine, or tested by the setup wizard;
  // the test users' sign-in has none.
  if (options.sso && options.identity !== "better-auth" && !options.setupWalk)
    throw new DevUsageError(
      "--sso works only with --identity better-auth or --setup-walk: the test users' sign-in has no single sign-on.",
    );
  // DG-509: a setting of personal sign-in, so only beside it.
  if (options.ownerOnlyPassword && options.identity !== "better-auth")
    throw new DevUsageError(
      "--owner-only-password works only with --identity better-auth.",
    );
  // DG-597: a shorter audit settle time is for throwaway test databases only.
  if (options.auditSettleMs !== undefined && !options.ephemeral)
    throw new DevUsageError(
      "--audit-settle-ms works only with --ephemeral: it is for the browser walk's throwaway database.",
    );
  // The setup walk makes its first administrator through a stand-in provider; the shared
  // development database must never keep one.
  if (options.setupWalk && !options.ephemeral)
    throw new DevUsageError(
      "--setup-walk works only with --ephemeral: it sets Atlas up in a throwaway database.",
    );
  if (options.setupWalk && options.identity !== "development")
    throw new DevUsageError(
      "--setup-walk and --identity cannot be combined: its administrator signs in as a test user.",
    );
  // Setup is open only on an empty database.
  if (options.setupWalk) options.seed = false;
  if (options.externalDatabase) {
    for (const [other, given] of [
      ["--reset", options.reset],
      ["--ephemeral", options.ephemeral],
      ["--db-port", seen.has("--db-port")],
      // The converter is a Docker container, and this mode runs no Docker command.
      ["--convert", options.convert === "on"],
    ])
      if (given)
        throw new DevUsageError(
          `--external-database and ${other} cannot be combined.`,
        );
  }
  return options;
}

const stoppedError = () => new DevError("Stopped before startup completed.");

// Docker object names: a leading letter or digit, so a name is never read as a flag.
const DOCKER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,127}$/;

/**
 * The persistent development database: its container, its volume and the directory
 * of its secrets. `pnpm dev:managed` always uses DEV_DEFAULTS; only
 * scripts/dev-managed-check.mjs passes other (throwaway) names, to test the restart
 * path without touching the developer's database. The secrets directory must be an
 * absolute path outside the repository, which every Vite dev server serves.
 */
export function requireDevTarget(target) {
  const { container, volume, stateDir } = target ?? {};
  if (
    typeof container !== "string" ||
    typeof volume !== "string" ||
    !DOCKER_NAME.test(container) ||
    !DOCKER_NAME.test(volume)
  )
    throw new DevError(
      "Invalid development database container or volume name.",
    );
  if (
    typeof stateDir !== "string" ||
    !isAbsolute(stateDir) ||
    `${resolve(stateDir)}${sep}`.startsWith(root)
  )
    throw new DevError(
      "The development secrets directory must be an absolute path outside the repository.",
    );
  return Object.freeze({ container, volume, stateDir: resolve(stateDir) });
}

// Per-command watchdog: a wedged Docker daemon fails clearly instead of hanging.
// `signal` (Ctrl+C) ends only commands that create nothing that needs cleaning up.
// Every Docker step below takes the runner as `run` (default this function), so the
// unit tests can drive them with a fake Docker.
async function docker(
  args,
  { timeout = 120000, allowFailure = false, signal, env } = {},
) {
  try {
    const { stdout } = await exec("docker", args, {
      timeout,
      killSignal: "SIGKILL",
      maxBuffer: 8_000_000,
      signal,
      // Extra variables for the Docker client only: `--env NAME` hands a value to a
      // container without putting it on the command line.
      ...(env ? { env: { ...process.env, ...env } } : {}),
    });
    return stdout.trim();
  } catch (error) {
    if (signal?.aborted) throw stoppedError();
    if (error.killed)
      throw new DevError(
        `Docker did not answer "docker ${args[0]}" within ${timeout / 1000} s. Check Docker Desktop; this script never restarts it.`,
      );
    if (error.code === "ENOENT")
      throw new DevError(
        "Docker is not installed or not on PATH. Install Docker Desktop and try again.",
      );
    if (allowFailure) return null;
    // Only Docker's own first error line; arguments (which carry the database
    // password) are never echoed.
    const detail = String(error.stderr ?? "")
      .split("\n")
      .find((line) => line.trim());
    throw new DevError(
      `docker ${args[0]} failed${detail ? `: ${detail.trim()}` : "."}`,
    );
  }
}

async function inspect(kind, name, run = docker) {
  const text = await run([kind, "inspect", name], {
    allowFailure: true,
    timeout: 60000,
  });
  if (!text) return null;
  const [value] = JSON.parse(text);
  return value ?? null;
}

async function requireDocker(signal, run = docker) {
  const version = await run(["version", "--format", "{{.Server.Version}}"], {
    allowFailure: true,
    timeout: 30000,
    signal,
  });
  if (!version)
    throw new DevError(
      "Docker is not running. Start Docker Desktop and run the command again.",
    );
  return version;
}

/**
 * Server settings for a throwaway database started with ATLAS_EPHEMERAL_DB_PROFILE=1: the
 * statement statistics module, with planning time tracked, so a bench can say where the
 * database's time goes (DG-602). Never applied to the persistent database.
 */
export function ephemeralProfileArgs(env = process.env) {
  if (env.ATLAS_EPHEMERAL_DB_PROFILE !== "1") return [];
  return [
    "-c",
    "shared_preload_libraries=pg_stat_statements",
    "-c",
    "pg_stat_statements.track=all",
    "-c",
    "pg_stat_statements.track_planning=on",
    "-c",
    "pg_stat_statements.max=5000",
  ];
}

/**
 * DG-597 milestone 2: the image of a throwaway (`--ephemeral`) database by default. PostgreSQL
 * 16.16 by its multi-platform index digest, the image the DB suites run (POSTGRES_TEST_IMAGE in
 * scripts/db-suite-plan.mjs, which a test keeps equal to this one; it is not imported because
 * the builder image carries this file without the test runner's). It runs in this machine's own
 * build: arm64 on Apple silicon, amd64 elsewhere, never emulated.
 */
export const EPHEMERAL_DB_IMAGE =
  "postgres@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811";
export const NATIVE_DB_PLATFORM = `linux/${process.arch === "x64" ? "amd64" : process.arch}`;

/**
 * DG-584: the PostgreSQL image of a throwaway (`--ephemeral`) database. Without
 * ATLAS_EPHEMERAL_DB_IMAGE it is EPHEMERAL_DB_IMAGE in the native build; with it, a PostgreSQL
 * 16 tag such as `postgres:16.16` or a `postgres@sha256:` digest, run as Docker resolves it.
 * A persistent database never takes either: it stays on DEV_DEFAULTS.image.
 */
export function ephemeralImage(value) {
  if (value === undefined || value === "") return EPHEMERAL_DB_IMAGE;
  if (
    !/^postgres:16(\.\d{1,3})?(-[a-z0-9]+)?$/.test(value) &&
    !/^postgres@sha256:[a-f0-9]{64}$/.test(value)
  )
    throw new Error(
      `ATLAS_EPHEMERAL_DB_IMAGE must be a postgres:16 tag (postgres:16 or postgres:16.<n>) or a postgres@sha256 digest, not ${JSON.stringify(value)}`,
    );
  return value;
}

async function ensureImage(image, log, signal, run = docker, platform) {
  const found = await inspect("image", image, run);
  if (found && (!platform || `linux/${found.Architecture}` === platform))
    return;
  log(
    `Downloading the ${image} image${platform ? ` for ${platform}` : ""} (first run only)...`,
  );
  await run(["pull", ...(platform ? ["--platform", platform] : []), image], {
    timeout: 900000,
    signal,
  });
}

/** The live `containerPort` binding of a container; anything but one loopback binding fails. */
async function loopbackPort(name, run = docker, containerPort = 5432) {
  const live = await inspect("container", name, run);
  const ports = live?.NetworkSettings?.Ports?.[`${containerPort}/tcp`];
  if (
    !Array.isArray(ports) ||
    ports.length !== 1 ||
    ports[0].HostIp !== "127.0.0.1" ||
    !/^\d+$/.test(ports[0].HostPort ?? "")
  )
    throw new DevError(
      `Container ${name} must publish ${containerPort === 5432 ? "PostgreSQL" : `port ${containerPort}`} on 127.0.0.1 only.`,
    );
  return Number(ports[0].HostPort);
}

function postgresEnv(secrets) {
  return [
    "--env",
    `POSTGRES_USER=${DEV_DEFAULTS.user}`,
    "--env",
    `POSTGRES_PASSWORD=${secrets.databasePassword}`,
    "--env",
    `POSTGRES_DB=${DEV_DEFAULTS.database}`,
  ];
}

const foreignContainer = (name) =>
  new DevError(
    `A Docker container named ${name} exists but was not created by pnpm dev:managed. Rename or remove it first.`,
  );
const foreignVolume = (name) =>
  new DevError(
    `A Docker volume named ${name} exists but was not created by pnpm dev:managed. Remove or rename it first.`,
  );
const ownedByHarness = (labels) => labels?.[LABEL] === "managed";

/**
 * Starts or reuses the development database. The persistent container is reused when
 * running, started when stopped, and recreated (keeping its volume) when it publishes
 * another port or not on 127.0.0.1 only; containers or volumes with the same names
 * that this script did not label are never touched.
 *
 * The throwaway container's removal is registered before `docker run` starts and
 * waits for it, so a Ctrl+C while it is being created still removes it.
 */
export async function ensureDatabase({
  options,
  secrets,
  log,
  lifecycle,
  target = DEV_DEFAULTS,
  run = docker,
  env = process.env,
}) {
  const image = options.ephemeral
    ? ephemeralImage(env.ATLAS_EPHEMERAL_DB_IMAGE)
    : DEV_DEFAULTS.image;
  if (!options.ephemeral) refusePersistentTargetUnderTest(target);
  if (options.ephemeral) {
    const name = `atlas-dev-check-${process.pid}-${randomBytes(4).toString("hex")}`;
    // The default image runs in this machine's own build; an override runs as Docker has it.
    const platform =
      image === EPHEMERAL_DB_IMAGE ? NATIVE_DB_PLATFORM : undefined;
    await ensureImage(image, log, lifecycle.signal, run, platform);
    lifecycle.check();
    const created = run([
      "run",
      "--detach",
      "--name",
      name,
      "--label",
      `${LABEL}=ephemeral`,
      ...(platform ? ["--platform", platform] : []),
      // Always a random loopback port, so it never meets the persistent database.
      "--publish",
      "127.0.0.1::5432",
      ...postgresEnv(secrets),
      image,
      ...ephemeralProfileArgs(env),
    ]);
    lifecycle.add(async () => {
      await created.catch(() => {});
      if (await inspect("container", name, run))
        await run(["rm", "--force", "--volumes", name], { timeout: 60000 });
    });
    await created;
    return {
      container: name,
      volume: null,
      port: await loopbackPort(name, run),
    };
  }
  const name = target.container;
  const volume = target.volume;
  let container = await inspect("container", name, run);
  refuseInspectedPersistentUnderTest(container);
  if (container) {
    if (!ownedByHarness(container.Config?.Labels)) throw foreignContainer(name);
    const binding = container.HostConfig?.PortBindings?.["5432/tcp"];
    const recreate =
      !Array.isArray(binding) ||
      binding.length !== 1 ||
      binding[0]?.HostIp !== "127.0.0.1" ||
      (options.dbPort !== 0 && Number(binding[0]?.HostPort) !== options.dbPort);
    if (container.State?.Running)
      await refuseSharedDatabaseInUse({
        name,
        recreate,
        dbPort: options.dbPort,
        supported: SUPPORTED_SCHEMA_VERSION,
        run,
      });
    if (recreate) {
      log(
        `Recreating ${name} for 127.0.0.1:${options.dbPort || "a free port"}; the data volume ${volume} is kept.`,
      );
      // Without --volumes: the named data volume stays.
      await run(["rm", "--force", name]);
      container = null;
    }
  }
  if (!container) {
    const existing = await inspect("volume", volume, run);
    if (existing && !ownedByHarness(existing.Labels))
      throw foreignVolume(volume);
    if (!existing)
      await run(["volume", "create", "--label", `${LABEL}=managed`, volume]);
    await ensureImage(image, log, lifecycle.signal, run);
    lifecycle.check();
    await withPortHint(
      run([
        "run",
        "--detach",
        "--name",
        name,
        "--label",
        `${LABEL}=managed`,
        "--publish",
        `127.0.0.1:${options.dbPort || ""}:5432`,
        "--volume",
        `${volume}:/var/lib/postgresql/data`,
        ...postgresEnv(secrets),
        image,
      ]),
      options.dbPort,
    );
  } else if (!container.State?.Running)
    await withPortHint(run(["start", name]), options.dbPort);
  return { container: name, volume, port: await loopbackPort(name, run) };
}

/** One answer from the running development database, read inside its container. */
async function databaseAnswer(name, sql, run) {
  try {
    const answer = await run([
      "exec",
      name,
      "psql",
      "-U",
      DEV_DEFAULTS.user,
      "-d",
      DEV_DEFAULTS.database,
      "-AtXc",
      sql,
    ]);
    return String(answer).trim();
  } catch {
    return null;
  }
}

/**
 * Incident 2026-11-30: a second run with another --db-port recreated the shared
 * development database under a running dev server, and migrated it to that
 * checkout's newer schema, so the running server answered readiness 503 until it
 * was restarted (its store accepts exactly its own schema version). While another
 * Atlas server holds connections to the running container, this run neither
 * recreates it nor lets it be migrated to another schema version. A database that
 * cannot answer (still starting) has no server connected to it.
 */
async function refuseSharedDatabaseInUse({
  name,
  recreate,
  dbPort,
  supported,
  run,
}) {
  const servers = Number(
    await databaseAnswer(
      name,
      "SELECT count(*) FROM pg_stat_activity WHERE application_name='atlas-managed' AND datname=current_database()",
      run,
    ),
  );
  if (!(servers > 0)) return;
  const inUse = `Another Atlas dev server is connected to the development database ${name}`;
  const way =
    "Stop that server first, or run with --ephemeral for a throwaway database.";
  if (recreate)
    throw new DevError(
      `${inUse}, so it is not recreated for 127.0.0.1:${dbPort || "a free port"}. ${way}`,
    );
  const schema = await databaseAnswer(
    name,
    "SELECT max(version) FROM schema_migrations",
    run,
  );
  if (schema !== String(supported))
    throw new DevError(
      `${inUse}. The database is at schema ${schema || "unknown"} and this checkout expects ${supported}; migrating it would leave that server not ready. ${way}`,
    );
}

async function withPortHint(command, port) {
  try {
    return await command;
  } catch (error) {
    if (/port is already allocated|address already in use/i.test(error.message))
      throw new DevError(
        `Port ${port} on 127.0.0.1 is already in use, so the development database cannot start. Stop the other service or pass --db-port <n>.`,
        error,
      );
    throw error;
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function waitForDatabase(
  connectionString,
  signal,
  timeoutMs = 90000,
  refused = "The development database refused the stored password. If ~/.atlas-dev/ was deleted or replaced, run `pnpm dev:managed:reset --yes` to start with an empty database.",
  failFast = false,
) {
  const { default: pg } = await import("pg");
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) throw stoppedError();
    const client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 2000,
    });
    try {
      await client.connect();
      await client.query("SELECT 1");
      return;
    } catch (error) {
      if (error?.code === "28P01" || error?.code === "28000")
        throw new DevError(refused);
      // An external database that answers with any other error will not get better
      // by waiting (a wrong database is 3D000; a pg_hba "no encryption" rejection
      // is 28000, handled above); only its code is shown.
      if (
        failFast &&
        /^[0-9A-Z]{5}$/.test(error?.code ?? "") &&
        error.code !== "57P03"
      )
        throw new DevError(
          `The database in ATLAS_DATABASE_URL refused the connection (SQLSTATE ${error.code}).`,
        );
    } finally {
      await client.end().catch(() => {});
    }
    if (Date.now() > deadline)
      throw new DevError(
        `PostgreSQL did not accept connections within ${timeoutMs / 1000} s.`,
      );
    await sleep(250);
  }
}

// The API key pepper arrived after the first version-1 files were written, so
// it may be absent; loadSecrets then adds one.
const secretsValid = (value) =>
  value?.version === 1 &&
  typeof value.databasePassword === "string" &&
  /^[a-f0-9]{48}$/.test(value.databasePassword) &&
  typeof value.cursorKey === "string" &&
  /^[A-Za-z0-9_-]{43}$/.test(value.cursorKey) &&
  (value.apiKeyPepper === undefined ||
    (typeof value.apiKeyPepper === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(value.apiKeyPepper)));

/**
 * Development secrets in `<stateDir>/secrets.json` (directory 0700, file 0600). A new
 * file next to an existing database volume would not match its password, so that is
 * refused with the reset hint instead of failing later.
 */
async function loadSecrets(stateDir, { volumeExists }) {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const file = join(stateDir, "secrets.json");
  let text = null;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (text !== null) {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      value = null;
    }
    if (!secretsValid(value))
      throw new DevError(
        `${file} is not a valid development secrets file. Delete it and run \`pnpm dev:managed:reset --yes\`.`,
      );
    if (value.apiKeyPepper !== undefined) return value;
    // A file from before API keys: add a pepper and keep everything else, so
    // the database password still matches its volume. Written beside the file
    // and renamed over it, so a crash never leaves a partial secrets file.
    const upgraded = {
      ...value,
      apiKeyPepper: randomBytes(32).toString("base64url"),
    };
    const next = `${file}.${randomUUID()}.tmp`;
    await writeFile(next, JSON.stringify(upgraded, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    try {
      await rename(next, file);
    } catch (error) {
      await rm(next, { force: true });
      throw error;
    }
    return upgraded;
  }
  if (volumeExists)
    throw new DevError(
      `The development database volume exists but ${file} is missing, so its password is unknown. Run \`pnpm dev:managed:reset --yes\` to start with an empty database.`,
    );
  const value = {
    version: 1,
    databasePassword: randomBytes(24).toString("hex"),
    cursorKey: randomBytes(32).toString("base64url"),
    apiKeyPepper: randomBytes(32).toString("base64url"),
  };
  await writeFile(file, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  return value;
}

/**
 * The development secrets for this start. For the persistent database the volume is
 * inspected first: one this script did not label is refused before any file is
 * written, and an existing volume makes a missing secrets file an error (see
 * loadSecrets). A throwaway database always gets new secrets in `stateDir`.
 */
export async function loadDatabaseSecrets({
  ephemeral,
  stateDir,
  target = DEV_DEFAULTS,
  run = docker,
}) {
  let volumeExists = false;
  if (!ephemeral) {
    refusePersistentTargetUnderTest({ ...target, stateDir });
    const volume = await inspect("volume", target.volume, run);
    if (volume && !ownedByHarness(volume.Labels))
      throw foreignVolume(target.volume);
    volumeExists = volume !== null;
  }
  return loadSecrets(stateDir, { volumeExists });
}

/**
 * The database named by ATLAS_DATABASE_URL for --external-database. It is accepted
 * only when the managed store accepts it without TLS (postgresPoolOptions with
 * ssl: false, so exactly the rules migrateManaged and the server apply): a loopback
 * host, a user, a database path and no query string. Messages name the rule, never
 * the value, its password or its host.
 */
export function externalDatabaseUrl(env = process.env) {
  const value =
    typeof env.ATLAS_DATABASE_URL === "string"
      ? env.ATLAS_DATABASE_URL.trim()
      : "";
  if (value === "")
    throw new DevError(
      "--external-database needs the environment variable ATLAS_DATABASE_URL (postgresql://user:password@127.0.0.1:port/database).",
    );
  try {
    postgresPoolOptions({ connectionString: value, ssl: false });
    return value;
  } catch {
    // Fall through to name the rule.
  }
  let url = null;
  try {
    url = new URL(value);
  } catch {
    // Not a URL.
  }
  // The store matches the raw prefix (case-sensitive); URL lower-cases the scheme.
  const rule = !/^postgres(?:ql)?:\/\//.test(value)
    ? "must start with postgresql:// or postgres:// (lower case)"
    : !url
      ? "must be a URL"
      : !url.hostname
        ? "needs a host"
        : !url.username
          ? "needs a user name"
          : url.pathname.length < 2
            ? "needs a database name (a path after the port)"
            : url.searchParams.size
              ? "must not have a query string (no ?sslmode=... or other parameters)"
              : "must name a loopback host (127.0.0.1, localhost or ::1); the development server connects without TLS";
  throw new DevError(`ATLAS_DATABASE_URL ${rule}.`);
}

const PERSISTENT_NAMES = new Set(["elabs-dev-postgres", "elabs-dev-pgdata"]);

/**
 * Tests and review runs (node --test sets NODE_TEST_CONTEXT; ATLAS_TEST and
 * ATLAS_REVIEW_RUN mark others) must never reach Docker against the owner's persistent
 * development database. Every entry that can do so calls this first, before any
 * runner, and it throws for the default target and the owner's names.
 */
const underTest = (env) =>
  Boolean(env.NODE_TEST_CONTEXT || env.ATLAS_TEST || env.ATLAS_REVIEW_RUN);
const refusal = () =>
  new DevError(
    "refusing to touch the shared dev database (elabs-dev-postgres) from a test or review run; use a throwaway target or --ephemeral.",
  );
// The real path of the longest existing ancestor plus the rest, so a symlinked
// parent directory is seen through even when the directory itself does not exist.
const realOrResolved = (path) => {
  let current = resolve(path);
  const rest = [];
  for (;;) {
    try {
      return join(realpathSync(current), ...rest.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(path);
      rest.push(basename(current));
      current = parent;
    }
  }
};
export function refusePersistentTargetUnderTest(target, env = process.env) {
  if (!underTest(env)) return;
  const { container, volume, stateDir } = target ?? {};
  const same =
    container === DEV_DEFAULTS.container ||
    volume === DEV_DEFAULTS.volume ||
    PERSISTENT_NAMES.has(container) ||
    PERSISTENT_NAMES.has(volume) ||
    // A bare hex value can be an ID prefix of the real container or volume.
    (typeof container === "string" && /^[0-9a-f]{12,64}$/.test(container)) ||
    (typeof volume === "string" && /^[0-9a-f]{12,64}$/.test(volume)) ||
    (typeof stateDir === "string" &&
      (resolve(stateDir) === resolve(DEV_DEFAULTS.stateDir) ||
        realOrResolved(stateDir) === realOrResolved(DEV_DEFAULTS.stateDir)));
  if (same) throw refusal();
}

/**
 * Defence in depth for a target that passed the name check: an inspected container
 * that is the owner's one (by its real name or its data volume) is refused.
 */
export function refuseInspectedPersistentUnderTest(
  inspected,
  env = process.env,
) {
  if (!underTest(env) || !inspected) return;
  const name = String(inspected.Name ?? "").replace(/^\//, "");
  if (
    PERSISTENT_NAMES.has(name) ||
    name === DEV_DEFAULTS.container ||
    (inspected.Mounts ?? []).some(
      (mount) =>
        PERSISTENT_NAMES.has(mount?.Name) ||
        mount?.Name === DEV_DEFAULTS.volume,
    )
  )
    throw refusal();
}

/**
 * Under a test or review marker an external database must not be the development
 * database either: its port or database name is the persistent one's.
 */
export function refusePersistentExternalUnderTest(
  connectionString,
  env = process.env,
) {
  if (!underTest(env)) return;
  const url = new URL(connectionString);
  const port = Number(url.port || 5432);
  let database = url.pathname.slice(1);
  try {
    database = decodeURIComponent(database);
  } catch {
    // Not valid percent-encoding: compare the raw segment.
  }
  if (port === DEV_DEFAULTS.dbPort || database === DEV_DEFAULTS.database)
    throw refusal();
}

/**
 * The managed server requires a managed build directory. Vite serves the real
 * frontend, so this one only holds the build marker and a placeholder page for anyone
 * who opens the internal API port directly. It lives in the per-run directory.
 */
async function writeApiPlaceholder(runDir, origin) {
  const dir = join(runDir, "api-dist");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, ".atlas-managed-build.json"),
    JSON.stringify({ version: 1, mode: "managed" }) + "\n",
  );
  await writeFile(
    join(dir, "index.html"),
    `<!doctype html><meta charset="utf-8"><title>Atlas development API</title><p>This is the internal API port of <code>pnpm dev:managed</code>. Open <a href="${origin}/">${origin}</a>.</p>\n`,
  );
  return dir;
}

/**
 * Rebuilds the private content engine (.managed/content-engine.mjs) the services
 * validate with, about a second. It runs in a child process because Vite's build
 * sets NODE_ENV=production in the process that calls it.
 */
async function buildContentEngine(signal) {
  try {
    await exec(process.execPath, ["scripts/build-managed-engine.mjs"], {
      cwd: root,
      env: { ...process.env, NODE_ENV: "production" },
      timeout: 300000,
      killSignal: "SIGKILL",
      maxBuffer: 8_000_000,
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw stoppedError();
    throw new DevError(
      `Building the content engine failed: ${String(error.stderr ?? error.message).split("\n")[0]}`,
      error,
    );
  }
}

/** Both servers must listen on a loopback address only; anything else stops startup. */
export function requireLoopback(address, name) {
  if (
    !address ||
    typeof address !== "object" ||
    !["127.0.0.1", "::1"].includes(address.address)
  )
    throw new DevError(`The ${name} must listen on a loopback address only.`);
}

/** Fails fast, before any database work, when the app port is taken. */
async function requirePortFree(port) {
  await new Promise((done, fail) => {
    const server = createNetServer();
    server.once("error", () =>
      fail(
        new DevError(
          `Port ${port} is in use. Stop the other server or pass --port <n>.`,
        ),
      ),
    );
    server.listen(port, "localhost", () => server.close(() => done()));
  });
}

async function freePort() {
  return new Promise((done, fail) => {
    const server = createNetServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

/**
 * Text lines for people, or JSON lines with --json. Never secrets or tokens, with one
 * exception: with `--identity better-auth` the ready line carries the throwaway owner's
 * email and password (DG-397), as the only way to sign in to that run.
 */
function createOutput({ json, verbose }) {
  const write = (line) => process.stdout.write(line + "\n");
  const event = (name, fields = {}) =>
    json ? write(JSON.stringify({ event: name, ...fields })) : undefined;
  const log = (message) =>
    json
      ? write(JSON.stringify({ event: "dev-managed-log", message }))
      : write(message);
  const logger = (entry) => {
    if (!entry || typeof entry !== "object") return;
    if (json) return write(JSON.stringify(entry));
    if (entry.event === "request-complete") {
      if (verbose || entry.status >= 500)
        write(
          `api  ${entry.method} ${entry.route} ${entry.status} ${entry.durationMs} ms`,
        );
      return;
    }
    if (
      entry.event === "server-started" ||
      entry.event === "managed-services-composed"
    )
      return;
    const { event: name, requestId: _requestId, ...rest } = entry;
    // A `request-failed` cause is a list of objects; show it, not "[object Object]".
    const details = Object.entries(rest)
      .map(
        ([key, value]) =>
          `${key}=${value !== null && typeof value === "object" ? JSON.stringify(value) : value}`,
      )
      .join(" ");
    write(`api  ${name}${details ? ` ${details}` : ""}`);
  };
  return { write, event, log, logger, json };
}

const SEED_FOLDERS = Object.freeze({
  team: "Architecture",
  personal: "Deployment designs",
});
/**
 * The folder services configuration the seed shares through. Its grants name Chris and Dana
 * before either has signed in, so their subject rows are created here, under the development
 * identity's own kind (`identityProvider`, contract D2): the row then matches their first
 * sign-in, which refuses a row recorded under another provider, and schema 104 keeps the key as
 * written. Without it the repository default `entra` would lock both out for good. A provider
 * without a kind would fall back to that default silently, so it is refused here.
 */
export function seedFolderConfig(settings, provider) {
  if (typeof provider?.kind !== "string" || provider.kind === "")
    throw new TypeError(
      "seedFolderConfig: the development identity provider has no kind (provider.kind); the seed would record Chris and Dana under the repository default 'entra' and their first sign-in would refuse them.",
    );
  return {
    ...settings,
    directory: provider.principals(),
    administratorEvidence: provider.administratorEvidence,
    identityProvider: provider.kind,
  };
}
/**
 * The two example diagrams the seed imports, named by their starter key: the first two examples
 * the active organization pack adds, or the first two base examples when it adds none.
 */
export function seedImportFiles(layeredContent) {
  const examples = layeredContent.filter(
    (item) =>
      item.key.startsWith("examples/") && !item.key.slice(9).includes("/"),
  );
  const added = examples.filter((item) => item.origin === "pack");
  return (added.length ? added : examples).slice(0, 2);
}
export const SEED_PUBLISHED_TITLE = "Atlas hosted mode on a developer Mac";
// Catalog-free, so it is valid against the empty managed catalog and publishable.
export const SEED_PUBLISHED_YAML = `diagram: "1"
title: ${SEED_PUBLISHED_TITLE}
description: Seed diagram of pnpm dev:managed, published through a proposal and its author's own approval.
direction: LR
zones:
  - id: mac
    owner: customer
    title: Developer Mac
    children:
      - id: browser
        title: Browser
        subtitle: localhost
      - id: vite
        title: Vite dev server
        subtitle: Frontend with hot reload
      - id: api
        title: Atlas managed API
        subtitle: Development sign-in
      - id: db
        type: datastore
        title: PostgreSQL 16
        subtitle: Docker, loopback only
flows:
  - browser -> vite: { label: App and API requests }
  - vite -> api: { label: Proxied API calls }
  - api -> db: { label: "Folders, revisions and sessions", kind: data }
`;

async function* everyItem(list) {
  let position = null;
  do {
    const page = await list(position);
    yield* page.items;
    position = page.exhausted ? null : page.nextPosition;
  } while (position !== null);
}
async function findItem(list, predicate) {
  for await (const item of everyItem(list)) if (predicate(item)) return item;
  return null;
}

/**
 * Example content through the real services, idempotent by name and import receipts:
 *
 * - Alex (administrator group) bootstraps the team root "Architecture" and shares it
 *   with Bea (contributor) and Chris (reader).
 * - Bea's Personal area gets "Deployment designs", shared with Dana (reader). Two
 *   workspace examples are imported there with the import service, under its
 *   unchanged rules: an example that names catalog parts the empty managed catalog
 *   does not have stays Bea's private draft, and a catalog-free one is imported
 *   shared.
 * - A catalog-free diagram in the same folder is published through a proposal and
 *   Bea's own approval.
 *
 * Test users are signed in through the development identity's own sign-in steps and
 * signed out again afterwards.
 */
export async function seedDevelopmentContent({
  store,
  provider,
  clock = Date.now,
}) {
  const [
    { createFolderServices },
    { createImportServices },
    { createReviewServices },
    { createContentServices },
    { createManagedReadServices },
    { resolveImportPaths, readBoundedFile },
  ] = await Promise.all([
    import("../server/managed/folder-services.mjs"),
    import("../server/managed/import-services.mjs"),
    import("../server/managed/review-services.mjs"),
    import("../server/managed/content-services.mjs"),
    import("../server/managed/read-services.mjs"),
    import("./import-managed.mjs"),
  ]);
  const tenantId = provider.tenantId;
  const person = (key) => provider.users.find((u) => u.key === key);
  const alex = person("alex"),
    bea = person("bea"),
    chris = person("chris"),
    dana = person("dana");
  const settings = { store, clock, tenantId };
  const reads = createManagedReadServices(settings);
  const folders = createFolderServices(seedFolderConfig(settings, provider));
  const imports = createImportServices(settings);
  const review = createReviewServices(settings);
  const content = createContentServices(settings);
  const selection = (u) => ({ type: "user", tenantId, objectId: u.objectId });
  const grant = (u, role) => ({ principal: selection(u), role });
  const requestId = () => `dev-seed-${randomUUID()}`;
  const summary = {};
  const sessions = [];
  try {
    const alexSession = await provider.signIn(alex.objectId);
    sessions.push(alexSession);
    const beaSession = await provider.signIn(bea.objectId);
    sessions.push(beaSession);

    let actor = await alexSession.actor();
    let team = await findItem(
      (position) => reads.shared({ actor, position, limit: 50 }),
      (f) =>
        f.name === SEED_FOLDERS.team &&
        f.parentId === null &&
        f.ownerIds.includes(actor.id),
    );
    summary.team = team ? "existing" : "created";
    if (!team)
      team = (
        await folders.create({
          actor,
          input: {
            parentId: null,
            name: SEED_FOLDERS.team,
            accessMode: "restricted",
            owners: [selection(alex)],
            grants: [
              grant(alex, "folder-owner"),
              grant(bea, "contributor"),
              grant(chris, "reader"),
            ],
          },
          requestId: requestId(),
        })
      ).value;

    actor = await beaSession.actor();
    const personalRoot = (
      await folders.ensurePersonalRoot({ actor, requestId: requestId() })
    ).value;
    let designs = await findItem(
      (position) => reads.personal({ actor, position, limit: 50 }),
      (f) => f.name === SEED_FOLDERS.personal,
    );
    summary.personalFolder = designs ? "existing" : "created";
    if (!designs)
      designs = (
        await folders.create({
          actor,
          input: {
            parentId: personalRoot.id,
            name: SEED_FOLDERS.personal,
            accessMode: "inherited",
            grants: [grant(dana, "reader")],
          },
          requestId: requestId(),
        })
      ).value;

    // Read-only: bounded reads of two example files, each inside its own layer folder (the
    // base workspace/ or the pack's starter folder).
    const items = [];
    for (const example of seedImportFiles(
      layeredStarterContent({ root, pack: loadOrganizationPack({ root }) }),
    )) {
      const layer = example.file.slice(0, -example.key.length);
      const [file] = await resolveImportPaths(layer, [example.key], layer);
      items.push({
        path: file.path,
        bytes: await readBoundedFile(file.absolute, file.display),
      });
    }
    actor = await beaSession.actor();
    const imported = await imports.apply({
      actor,
      folderId: designs.id,
      items,
      requestId: requestId(),
    });
    // A re-run reports `skip-identical` (import receipts make it idempotent).
    summary.imports = imported.items.map((item) => ({
      path: item.sourcePath,
      action: item.action,
      result: item.result,
      disposition: item.disposition ?? null,
    }));

    actor = await beaSession.actor();
    let published = await findItem(
      (position) =>
        reads.scan({
          actor,
          collection: "documents",
          filters: { visibility: "shared", folderId: designs.id },
          position,
          limit: 50,
        }),
      (d) => d.title === SEED_PUBLISHED_TITLE,
    );
    if (!published)
      published = (
        await content.create({
          actor,
          input: {
            folderId: designs.id,
            title: SEED_PUBLISHED_TITLE,
            kind: "diagram",
            yaml: SEED_PUBLISHED_YAML,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: requestId(),
        })
      ).value;
    summary.publication = published.publicationId ? "existing" : "created";
    if (!published.publicationId) {
      const proposal = await review.submit({
        actor,
        input: {
          targetDocumentId: published.id,
          submittedDocumentId: published.id,
          submittedRevisionId: published.headRevisionId,
          expectedPublicationId: null,
          summary: "First publication (development seed).",
        },
        requestId: requestId(),
      });
      const current = await review.proposal({
        actor,
        proposalId: proposal.id,
      });
      await review.approve({
        actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: published.headRevisionId,
          comment: "Approved by its author (development seed).",
        },
        ifMatch: current.etag,
        idempotencyKey: randomUUID(),
        requestId: requestId(),
      });
    }
    return summary;
  } finally {
    for (const session of sessions) await session.signOut().catch(() => {});
  }
}

function developmentSignIn(provider) {
  return {
    name: "atlas-development-sign-in",
    // Runs before Vite's own middleware (and its proxy), like the local plugins do.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        provider.handleRequest(req, res).then((handled) => {
          if (!handled) next();
        }, next);
      });
    },
  };
}

/**
 * A request the browser drops before the API server has answered is dropped at the API server
 * too. Vite ends the API server's response when the browser goes away only once that response
 * has started (its `proxyRes` handler), and http-proxy's own abort listens for an event Node no
 * longer sends for a request whose body was read. So a change stream (`GET /api/v1/events`)
 * dropped by a load or reload right after the page opened it stayed open at the API server
 * until its 30-minute lifetime, holding one of the person's eight streams (a long browser walk
 * reached the limit and its pages got 429, 2026-11-30). Once the answer has started, Vite's
 * handler ends it; before, this one ends the request to the API server.
 */
function dropAbandonedRequests(proxy) {
  proxy.on("proxyReq", (proxyReq, _req, res) => {
    res.once("close", () => {
      if (!res.writableEnded && !proxyReq.res && !proxyReq.destroyed)
        proxyReq.destroy();
    });
  });
}

/**
 * Server options of the harness's Vite. It serves the repository root like a plain Vite
 * server does, so `fs.deny` keeps the harness's own directories out (they also live outside
 * the root), and CORS is off: the app is same-origin through the proxy, and no other
 * localhost page may read what this server returns.
 */
export function devViteServerOptions({ port, apiPort }) {
  return {
    host: "localhost",
    port,
    strictPort: true,
    cors: false,
    fs: { deny: [...VITE_FS_DENY] },
    proxy: {
      [PROXY_PATTERN]: {
        target: `http://127.0.0.1:${apiPort}`,
        // Keep Host, Origin, cookies and redirects exactly as the browser sent them.
        changeOrigin: false,
        xfwd: false,
        ws: false,
        configure: dropAbandonedRequests,
      },
    },
  };
}

/**
 * Creates the Vite dev server without the shutdown handlers Vite installs for itself
 * (SIGTERM and, outside CI, the end of stdin). They close only Vite and then exit the
 * process, before the harness has stopped the API server or removed a throwaway
 * database; the harness's own Ctrl+C/SIGTERM handling stays the only one.
 */
export async function createDevViteServer(createServer, config) {
  const before = new Set(process.listeners("SIGTERM"));
  const vite = await createServer(config);
  for (const listener of process.listeners("SIGTERM")) {
    if (before.has(listener)) continue;
    process.off("SIGTERM", listener);
    // Vite registers the same callback for stdin's end, unless CI is "true".
    if (process.env.CI !== "true") process.stdin.off("end", listener);
  }
  return vite;
}

async function startVite({ provider, port, apiPort, json }) {
  const [{ createServer }, { default: react }, { default: tailwindcss }] =
    await Promise.all([
      import("vite"),
      import("@vitejs/plugin-react"),
      import("@tailwindcss/vite"),
    ]);
  const [
    { managedBuildBoundary },
    { atlasViewer },
    { atlasPack },
    { currentOrganization },
    { withOrganizationMeta },
  ] = await Promise.all([
    import("./build-managed.mjs"),
    import("../server/viewer-plugin.mjs"),
    import("../server/organization-pack-plugin.mjs"),
    import("../server/managed/organization.mjs"),
    import("../server/managed/organization-meta.mjs"),
  ]);
  const vite = await createDevViteServer(createServer, {
    root,
    configFile: false,
    envFile: false,
    // Separate from a plain Vite server's cache: different plugins, and both may run at once.
    cacheDir: viteCacheDir(),
    optimizeDeps: { include: ["@elabs-ai/components-editor/markdown"] },
    plugins: [
      ...(provider ? [developmentSignIn(provider)] : []),
      // The managed image's frontend: no workspace seed, filesystem catalog or dev views.
      managedBuildBoundary(),
      atlasPack(),
      // DG-401 slice C2: the entry page names the organization in effect, as the hosted
      // server's own static serve does (server/managed/app.mjs).
      {
        name: "atlas-organization-meta",
        transformIndexHtml: (html) =>
          withOrganizationMeta(html, currentOrganization()),
      },
      react(),
      tailwindcss(),
      atlasViewer(),
    ],
    server: devViteServerOptions({ port, apiPort }),
    clearScreen: false,
    logLevel: json ? "warn" : "info",
  });
  try {
    await vite.listen();
  } catch (error) {
    await vite.close().catch(() => {});
    if (error?.code === "EADDRINUSE" || /in use/i.test(String(error?.message)))
      throw new DevError(
        `Port ${port} is in use. Stop the other server or pass --port <n>.`,
      );
    throw error;
  }
  return vite;
}

/**
 * DG-399 D6: what the start output says about the stand-in provider. `settings` are the values
 * the setup wizard's single sign-on form takes for `protocol`, without the client secret, which
 * no output carries (it is DEV_SSO_CLIENT's, in scripts/dev-sso-fake.mjs).
 */
export function ssoSummary(fake, protocol) {
  const { clientSecret: _secret, ...settings } = fake.ssoInput(protocol);
  return {
    protocol,
    provider: fake.origin,
    settings,
    switchPerson: `${fake.origin}/person?key=<key>`,
    people: fake.people.map((p) => ({
      key: p.key,
      name: p.name,
      email: p.email,
      groups: [...p.groups],
      role: p.role,
    })),
    current: fake.person.key,
  };
}

function banner({ origin, database, provider, seed, services, sso, output }) {
  const width = provider
    ? Math.max(...provider.users.map((u) => u.displayName.length))
    : 0;
  const lines = [
    "",
    "Atlas hosted mode (development) is running.",
    "",
    `  App        ${origin}`,
    database.external
      ? "  Database   PostgreSQL from ATLAS_DATABASE_URL (not managed by this script)"
      : `  Database   PostgreSQL 16 in Docker container ${database.container} (127.0.0.1:${database.port}${database.volume ? `, volume ${database.volume}` : ""})`,
    ...(services
      ? [`  Render     ${services.render}`, `  Import     ${services.convert}`]
      : []),
    "",
    "  Open the app in Chrome. Safari drops the secure sign-in cookies on",
    "  http://localhost, so it cannot sign in.",
    "",
    ...(provider
      ? [
          "  Test users (choose one on the sign-in page; share with the directory object ID):",
          ...provider.users.map(
            (u) =>
              `    ${u.displayName.padEnd(width)}  ${u.objectId}  ${u.key === "alex" ? "administrator" : "employee"}`,
          ),
        ]
      : [
          // DG-397: never the password here; only the --json ready line carries it.
          "  Personal sign-in (Better Auth): one owner account with a password made up for this",
          "  run. Its email and password are shown only with --json, in the dev-managed-ready line.",
        ]),
    ...(sso
      ? [
          `  Single sign-on (${sso.protocol}) against the test provider ${sso.provider}.`,
          provider
            ? "  Test people for the setup wizard's test sign-in:"
            : "  Test people (the owner above still signs in with a password):",
          ...sso.people.map(
            (p) =>
              `    ${p.key.padEnd(9)} ${p.name.padEnd(13)} ${p.email}  ${p.role}`,
          ),
          `  Signing in as: ${sso.current}. Switch with ${sso.switchPerson}`,
          "",
        ]
      : []),
    "",
  ];
  if (seed)
    lines.push(
      `  Example content: team folder "${SEED_FOLDERS.team}" (Alex owner, Bea contributor, Chris reader);`,
      `  Bea's Personal folder "${SEED_FOLDERS.personal}" shared with Dana (reader), holding two imported`,
      `  workspace examples and the published diagram "${SEED_PUBLISHED_TITLE}".`,
      "",
    );
  lines.push(
    "  Ctrl+C stops the app, the API server and the services above. The database keeps running;",
    "  `pnpm dev:managed:reset --yes` deletes it.",
    "",
  );
  for (const line of lines) output.write(line);
}

/**
 * DG-397: ATLAS_AUTH_SECRET's value for `--identity better-auth`, made up for this run
 * and kept beside the other throwaway secrets in the per-run directory (0600), which the
 * run removes on exit.
 */
async function devAuthSecret(runDir) {
  const secret = randomBytes(32).toString("base64url");
  await writeFile(join(runDir, "auth-secret"), `${secret}\n`, {
    mode: 0o600,
    flag: "wx",
  });
  return secret;
}

/**
 * DG-397: the Better Auth engine of `--identity better-auth` on the throwaway database,
 * built as the adapter builds its own (createBetterAuthIdentity): email invitations admit
 * people, and (DG-399) with `--sso` the owner's break-glass password or passkey sign-in is
 * allowed only after its audit record is written; a completed password reset ends the person's
 * Atlas sessions (DG-398). Handed to the composition as `seams.identityEngine`.
 * DG-400: with `--sso` also the adapter's SCIM seam (createBetterAuthScimSeam), so the
 * identity provider's SCIM requests reach the engine here as on a deployment; `scimLog` is
 * the SCIM log and `credentialRevocations` the composition's revocation registry, which
 * exists only once the server is composed (the caller binds it then, see
 * lateCredentialRevocations). `engineModule` is a test seam (the adapter module by default).
 */
export async function createDevBetterAuthEngine({
  adapter,
  identityInput,
  connectionString,
  store,
  engineModule,
  scimLog = () => {},
  credentialRevocations,
}) {
  const {
    createBetterAuthEngine,
    createBetterAuthScimSeam,
    createEmailInvitationAdmission,
    createBreakGlassAudit,
    createPasswordResetSignOut,
  } =
    engineModule ??
    (await import("../server/managed/identity-port/better-auth.mjs"));
  const config = adapter.validateConfig(identityInput);
  const { tenantId } = config;
  return createBetterAuthEngine({
    config,
    database: { connectionString, ssl: false },
    admission: createEmailInvitationAdmission({ store, tenantId }),
    // As createBetterAuthIdentity: an owner sign-in the local sign-in gate keeps to the
    // owner (DG-399 single sign-on, DG-509 --owner-only-password) is recorded first.
    breakGlass: createBreakGlassAudit({ store, tenantId }),
    signOut: createPasswordResetSignOut({ store, tenantId }),
    ...(config.sso
      ? {
          scim: createBetterAuthScimSeam({
            config,
            store,
            log: scimLog,
            credentialRevocations,
          }),
        }
      : {}),
  });
}

/**
 * DG-400: the composition's credential revocation registry for the development engine's
 * SCIM seam, which is built before the server is composed. `bind(registry)` hands it the
 * composed registry; a SCIM deactivation before that (none can arrive: the server is not
 * listening yet) is refused rather than leaving API keys alive.
 */
export function lateCredentialRevocations() {
  let registry = null;
  return Object.freeze({
    bind(composed) {
      registry = composed;
    },
    revokeAll(tx, input) {
      if (registry === null)
        throw new Error("The credential revocation registry is not bound yet.");
      return registry.revokeAll(tx, input);
    },
  });
}

/** DG-397: the owner account of `--identity better-auth` (its password is per run). */
export const DEV_OWNER = Object.freeze({
  email: "owner@example.test",
  name: "Olive Owner",
});
/**
 * DG-397: the owner account of `--identity better-auth`, through the engine's
 * `createOwnerAccount`, the means the item's tests use until the setup wizard (DG-401).
 * The password is made up for this run and never written anywhere; the caller shows it
 * only in the --json ready line.
 */
async function createDevOwnerAccount(engine) {
  const password = randomBytes(18).toString("base64url");
  await engine.createOwnerAccount({ ...DEV_OWNER, password });
  return { email: DEV_OWNER.email, password };
}

/** DG-509: the person of `--owner-only-password` who is not the owner. */
export const DEV_PASSWORD_PERSON = Object.freeze({
  email: "pat@example.test",
  name: "Pat Person",
});
/**
 * DG-509: a person with a password who is not the owner, for `--owner-only-password`:
 * the engine creates no such user itself (sign-up is off and that setting turns
 * invitation links off), so the rows go straight into the throwaway database, as the DB
 * suite writes them. The password is made up for this run and shown only in the --json
 * ready line.
 */
async function createDevPasswordPerson(connectionString) {
  const [{ hashPassword }, { default: pg }] = await Promise.all([
    import("better-auth/crypto"),
    import("pg"),
  ]);
  const password = randomBytes(18).toString("base64url");
  const id = randomUUID();
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO "auth"."user" ("id", "name", "email", "emailVerified", "updatedAt") VALUES ($1, $2, $3, true, now())`,
      [id, DEV_PASSWORD_PERSON.name, DEV_PASSWORD_PERSON.email],
    );
    await client.query(
      `INSERT INTO "auth"."account" ("id", "userId", "providerId", "accountId", "password", "updatedAt") VALUES ($1, $2, 'credential', $3, $4, now())`,
      [randomUUID(), id, id, await hashPassword(password)],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
  return { email: DEV_PASSWORD_PERSON.email, password };
}

/**
 * Cleanup stack shared by startup and Ctrl+C. Cleanups run in reverse order; one
 * registered after `stop` began (a resource whose creation was still in flight)
 * runs at once. `interrupt` (Ctrl+C) makes the next `check` end startup and aborts
 * `signal`, which long steps that create nothing (image download, waiting for the
 * database, building the content engine) obey at once.
 */
export function createLifecycle() {
  const cleanups = [];
  const controller = new AbortController();
  let stopped = false;
  let chain = Promise.resolve();
  const drain = async () => {
    const failures = [];
    while (cleanups.length)
      await cleanups
        .pop()()
        .catch((error) => failures.push(error));
    if (failures.length) throw failures[0];
  };
  const interrupt = () => {
    if (!controller.signal.aborted) controller.abort(stoppedError());
  };
  return {
    add(cleanup) {
      cleanups.push(cleanup);
      if (stopped) chain = chain.then(drain, drain);
    },
    interrupt,
    check() {
      if (stopped || controller.signal.aborted) throw stoppedError();
    },
    get interrupted() {
      return controller.signal.aborted;
    },
    get signal() {
      return controller.signal;
    },
    get stopped() {
      return stopped;
    },
    /** Resolves once every cleanup registered so far has run. */
    stop() {
      stopped = true;
      interrupt();
      chain = chain.then(drain, drain);
      return chain;
    },
  };
}

/**
 * Decides what a Ctrl+C (or SIGTERM) means. The first one stops; pnpm forwards the
 * terminal's Ctrl+C to its script, so the same key press can arrive twice, and a
 * repeat within `sameWithinMs` is ignored. A later one forces the exit.
 */
export function createInterruptPolicy({
  sameWithinMs = 1000,
  clock = Date.now,
} = {}) {
  let first = null;
  return () => {
    const now = clock();
    if (first === null) {
      first = now;
      return "stop";
    }
    return now - first < sameWithinMs ? "ignore" : "force";
  };
}

/**
 * DG-357: stages the starter content Home's "Add starter content" seeds (`stageStarterContent`)
 * for the pack `env` chooses, into that pack's own folder `<managedDir>/dev-starter-content-<pack
 * id>` (by default below the checkout's `.managed/`). Two dev servers with different packs in one
 * checkout never share it: one folder for all made the later start's pack replace what the
 * earlier server seeds. Run it in the process whose pack it stages, as `pnpm dev` does: the
 * theme values are the pack the process loaded. Returns `{ packId, directory }`.
 */
export async function stageDevStarterContent({
  root,
  env = process.env,
  managedDir = join(root, ".managed"),
}) {
  const packId = loadOrganizationPack({ root, env, log: null }).id;
  const directory = join(managedDir, `dev-starter-content-${packId}`);
  await (
    await import("./build-managed.mjs")
  ).stageStarterContent({ from: root, outDir: directory, env });
  return { packId, directory };
}

/** The checkout's HEAD commit, or null outside a git checkout. */
async function headCommit() {
  try {
    const { stdout } = await exec("git", ["rev-parse", "HEAD"], { cwd: root });
    return stdout.trim();
  } catch {
    return null;
  }
}

/**
 * The convert (DG-388) and render (DG-226) services the composition gets from the environment,
 * as `config.mjs` reads them on a deployment: `ATLAS_CONVERT_SERVICE_URL` and
 * `ATLAS_CONVERT_SERVICE_TOKEN`, `ATLAS_RENDER_SERVICE_URL` and `ATLAS_RENDER_SERVICE_TOKEN`. A
 * service is passed once either of its two is set (the composition then reports a missing half
 * as `invalid`); the hosted walk sets the convert pair to its loopback fake. Values are never
 * printed.
 */
export function devServiceSettings(env = process.env) {
  const pair = (prefix) =>
    env[`${prefix}_URL`] || env[`${prefix}_TOKEN`]
      ? {
          url: env[`${prefix}_URL`] ?? "",
          token: env[`${prefix}_TOKEN`] ?? "",
        }
      : null;
  const convertService = pair("ATLAS_CONVERT_SERVICE");
  const renderService = pair("ATLAS_RENDER_SERVICE");
  return {
    ...(convertService ? { convertService } : {}),
    ...(renderService ? { renderService } : {}),
  };
}

/**
 * DG-401 C2 and DG-399 D6: the composition seams of `--setup-walk`. The setup wizard's test
 * sign-in reaches the stand-in Microsoft Entra (scripts/dev-entra-fake.mjs), never the network.
 * With `--sso` (`ssoFake`, a started scripts/dev-sso-fake.mjs) a request to that stand-in
 * single sign-on provider on 127.0.0.1 goes to it for real, and both the probes and the setup
 * service (through the composition's `createSetupService` factory seam) take its plain-http
 * loopback address (`allowLoopbackIssuer`). This development command is the only caller that
 * passes that option; the managed server's start passes the composition no seams.
 * `createSetupService` is a test seam (the real one by default).
 */
export async function setupWalkSeams({
  ssoFake = null,
  createSetupService,
} = {}) {
  const [{ createSetupProbes }, setupModule, { createFakeEntraFetch }] =
    await Promise.all([
      import("../server/managed/setup-probes.mjs"),
      import("../server/managed/setup.mjs"),
      import("./dev-entra-fake.mjs"),
    ]);
  const entra = createFakeEntraFetch();
  if (!ssoFake) return { setupProbes: createSetupProbes({ fetch: entra }) };
  const provider = `${new URL(ssoFake.origin).origin}/`;
  const fetch = (url, init) =>
    String(url).startsWith(provider)
      ? globalThis.fetch(url, init)
      : entra(url, init);
  const build = createSetupService ?? setupModule.createSetupService;
  return {
    setupProbes: createSetupProbes({ fetch, allowLoopbackIssuer: true }),
    createSetupService: (config) =>
      build({ ...config, allowLoopbackIssuer: true }),
  };
}

/**
 * Which services this start runs itself, as `{ render, convert }`, each `"start"`, `"environment"`
 * (named by the environment, devServiceSettings, so nothing is started) or a reason it stays off:
 * `"flag"` (--no-render, --no-convert), `"ephemeral"` (a throwaway run, such as the check and the
 * hosted walk, starts neither unless --render or --convert asks) or `"external-database"` (that
 * mode runs no Docker command, and the converter is a container).
 */
export function devServicePlan(options, env = process.env) {
  const named = devServiceSettings(env);
  const plan = (service, setting, extraOff) => {
    if (named[setting]) return "environment";
    if (options[service] === "off") return "flag";
    if (options[service] === "on") return "start";
    if (options.ephemeral) return "ephemeral";
    return extraOff ?? "start";
  };
  return {
    render: plan("render", "renderService"),
    convert: plan(
      "convert",
      "convertService",
      options.externalDatabase ? "external-database" : undefined,
    ),
  };
}

/**
 * The `renderService` and `convertService` entries of the composition's `services`: the ones
 * the environment names (devServiceSettings), else the ones this start runs itself
 * (startDevRenderService, startDevConvertService results with status `on`). With
 * ATLAS_TABLE_ERASURE=on, as `config.mjs` reads it on a deployment, also `tableErasure`
 * (DG-615: the hosted walk switches erasure on); otherwise erasure stays off. With
 * ATLAS_TABLE_LIVE=on also `tableLive` with its stream limits (DG-589); otherwise tables poll.
 */
export function devCompositionServices({
  env = process.env,
  rendering = null,
  converting = null,
} = {}) {
  return {
    ...(rendering?.status === "on"
      ? { renderService: rendering.renderService }
      : {}),
    ...(converting?.status === "on"
      ? { convertService: converting.convertService }
      : {}),
    ...devServiceSettings(env),
    ...(env.ATLAS_TABLE_ERASURE === "on" ? { tableErasure: true } : {}),
    ...(env.ATLAS_TABLE_LIVE === "on" ? { tableLive: devTableLive(env) } : {}),
  };
}

/** DG-589: the two stream limits, for the whole server and for one person, when named. */
function devTableLive(env) {
  const limits = {};
  if (env.ATLAS_TABLE_LIVE_STREAMS)
    limits.perProcess = Number(env.ATLAS_TABLE_LIVE_STREAMS);
  if (env.ATLAS_TABLE_LIVE_STREAMS_PER_PERSON)
    limits.perPerson = Number(env.ATLAS_TABLE_LIVE_STREAMS_PER_PERSON);
  return limits;
}

/** A bearer token for one run: 43 visible ASCII characters (both services want 32 to 512). */
export const devServiceToken = () => randomBytes(32).toString("base64url");

/** How long a service start may take before the app starts without it. */
const SERVICE_START_MS = 60_000;

/**
 * Starts the render service as a child process: `node services/render/start.mjs` (the
 * container's entry point, which resolves Chromium through `@playwright/test` in a checkout)
 * on a free 127.0.0.1 port, allowed to open only `origin`, the app's own (DG-226: the
 * service loads `origin + pageUrl`, and the render grant checks that `Host`, which Vite's proxy
 * passes unchanged). Its environment is a short list, never this process's secrets; the
 * token is generated here and kept in memory.
 *
 * Resolves `{ status: "on", renderService: { url, token }, port, close }` once Chromium is up,
 * or `{ status: "off", reason }` (`"missing"`: no render service in this tree; `"chromium"`:
 * the browser did not launch; `"failed"`: the service exited or did not start in time), after
 * stopping the child. `close()` stops it (SIGTERM, then SIGKILL after 5 s).
 */
export async function startDevRenderService({
  origin,
  log = () => {},
  signal,
  script = join(root, "services/render", "start.mjs"),
  start = spawn,
  port: choosePort = freePort,
  token = devServiceToken(),
  timeoutMs = SERVICE_START_MS,
} = {}) {
  if (!existsSync(script)) return { status: "off", reason: "missing" };
  const port = await choosePort();
  const env = {
    ATLAS_RENDER_SERVICE_TOKEN: token,
    ATLAS_RENDER_ALLOWED_ORIGINS: origin,
    ATLAS_HOST: "127.0.0.1",
    PORT: String(port),
  };
  // Chromium's location and the system's basics; nothing else of this process.
  for (const name of ["PATH", "HOME", "TMPDIR", "PLAYWRIGHT_BROWSERS_PATH"])
    if (process.env[name] !== undefined) env[name] = process.env[name];
  const child = start(process.execPath, [script], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let exited = child.exitCode !== null;
  const exit = new Promise((done) => {
    if (exited) return done();
    child.once("exit", () => {
      exited = true;
      done();
    });
    child.once("error", () => {
      exited = true;
      done();
    });
  });
  const close = async () => {
    if (exited) return;
    child.kill("SIGTERM");
    const killer = setTimeout(() => child.kill("SIGKILL"), 5000);
    await exit;
    clearTimeout(killer);
  };
  const state = await new Promise((done) => {
    let buffered = "";
    const timer = setTimeout(() => done("failed"), timeoutMs);
    const finish = (value) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", aborted);
      done(value);
    };
    const aborted = () => finish("failed");
    signal?.addEventListener("abort", aborted, { once: true });
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      buffered += chunk;
      let at;
      while ((at = buffered.indexOf("\n")) >= 0) {
        const line = buffered.slice(0, at);
        buffered = buffered.slice(at + 1);
        let entry = null;
        try {
          entry = JSON.parse(line);
        } catch {
          // Not a log line of the service.
        }
        if (entry?.event === "browser-ready") finish("on");
        else if (entry?.event === "browser-launch-failed") finish("chromium");
        // Jobs and browser events after startup; never a token (the service logs none).
        if (entry?.event && entry.event !== "listening") log(entry);
      }
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk) => {
      for (const line of chunk.split("\n"))
        if (line.trim()) log({ event: "render-service-output", line });
    });
    void exit.then(() => finish("failed"));
  });
  if (state !== "on") {
    await close();
    return { status: "off", reason: state };
  }
  return {
    status: "on",
    renderService: { url: `http://127.0.0.1:${port}`, token },
    port,
    close,
  };
}

/**
 * The Docker container of the file import converter, one per checkout like the database's. A
 * throwaway run (--ephemeral --convert) names its own instead (startDevManaged), so it never
 * replaces the converter of a `pnpm dev` that is running beside it.
 */
export const devConvertContainer = (target = DEV_DEFAULTS) =>
  `${target.container}-convert`;

/**
 * Starts the file import converter from the local convert image (`pnpm image:convert`, the
 * `-convert-test` tag of the active pack's local settings): a container labelled as this
 * harness's, published on a random 127.0.0.1 port only, with a token generated per run and
 * handed to Docker in the client's environment (`--env NAME`), never on its command line. A
 * stale container of an earlier run (same `name`, this harness's label) is replaced; one this
 * harness did not label is left alone. The converter loads its models after it starts, so a
 * file sent in its first minute answers "busy, try again".
 *
 * Resolves `{ status: "on", convertService: { url, token }, port, name, image, close }` or
 * `{ status: "off", reason, name, image }` (`"image"`: not built; `"foreign"`: the name is taken;
 * `"failed"`: Docker refused to run it). `close()` removes the container.
 */
export async function startDevConvertService({
  target = DEV_DEFAULTS,
  image = testImageTags().convert,
  run = docker,
  name = devConvertContainer(target),
  token = devServiceToken(),
} = {}) {
  if (!(await inspect("image", image, run)))
    return { status: "off", reason: "image", name, image };
  const existing = await inspect("container", name, run);
  if (existing) {
    if (existing.Config?.Labels?.[LABEL] !== "convert")
      return { status: "off", reason: "foreign", name, image };
    await run(["rm", "--force", name], { timeout: 60000 });
  }
  const close = async () => {
    if (await inspect("container", name, run))
      await run(["rm", "--force", name], { timeout: 60000 });
  };
  try {
    await run(
      [
        "run",
        "--detach",
        "--name",
        name,
        "--label",
        `${LABEL}=convert`,
        "--publish",
        "127.0.0.1::8091",
        "--env",
        "ATLAS_CONVERT_SERVICE_TOKEN",
        image,
      ],
      { env: { ATLAS_CONVERT_SERVICE_TOKEN: token } },
    );
    const port = await loopbackPort(name, run, 8091);
    return {
      status: "on",
      convertService: { url: `http://127.0.0.1:${port}`, token },
      port,
      name,
      image,
      close,
    };
  } catch {
    await close().catch(() => {});
    return { status: "off", reason: "failed", name, image };
  }
}

/** The banner's line for the render service, from its plan and start result. */
export function renderServiceLine(plan, result) {
  if (plan === "environment")
    return "on, the service named by ATLAS_RENDER_SERVICE_URL";
  if (plan === "flag") return "off (--no-render)";
  if (plan === "ephemeral") return "off (a throwaway run; --render starts it)";
  if (result?.status === "on")
    return `on: story PDF and scene thumbnails (render service on 127.0.0.1:${result.port})`;
  if (result?.reason === "chromium")
    return "off: Chromium did not launch (pnpm exec playwright install chromium)";
  if (result?.reason === "missing")
    return "off: this tree has no render service";
  return "off: the render service did not start";
}

/** The banner's line for the file import converter, from its plan and start result. */
export function convertServiceLine(plan, result) {
  if (plan === "environment")
    return "on, the service named by ATLAS_CONVERT_SERVICE_URL";
  if (plan === "flag") return "off (--no-convert)";
  if (plan === "ephemeral") return "off (a throwaway run; --convert starts it)";
  if (plan === "external-database")
    return "off (--external-database runs no Docker)";
  if (result?.status === "on")
    return `on: "A file" in Create (container ${result.name} on 127.0.0.1:${result.port}; models load in about a minute)`;
  if (result?.reason === "image")
    return `off: the image ${result.image} is not built (pnpm image:convert)`;
  if (result?.reason === "foreign")
    return `off: a container named ${result.name} exists that pnpm dev did not create`;
  return "off: the converter container did not start";
}

/**
 * DG-389: names this run as an `edge` release of the checkout's HEAD
 * (scripts/release/version.mjs), so Settings › About and `GET /api/version` show real
 * values. Sets ATLAS_VERSION, ATLAS_BUILD and ATLAS_COMMIT only where `env` has none
 * (an empty value counts as none); a commit it cannot name leaves them all as they were.
 * @returns {Promise<Record<string, string|undefined>>} `env`, changed in place
 */
export async function devReleaseEnvironment(
  env,
  { head = headCommit, now = new Date() } = {},
) {
  const commit = env.ATLAS_COMMIT || (await head());
  let name;
  try {
    name = releaseName({ channel: "edge", commit, now });
  } catch {
    return env;
  }
  if (!env.ATLAS_VERSION) env.ATLAS_VERSION = name.version;
  if (!env.ATLAS_BUILD) env.ATLAS_BUILD = name.build;
  if (!env.ATLAS_COMMIT) env.ATLAS_COMMIT = name.commit;
  return env;
}

/**
 * Starts database, managed server and Vite. Returns `{ origin, apiPort, database }`;
 * `lifecycle.stop()` closes Vite and the managed server (and, with --ephemeral,
 * removes the throwaway container and state directory). The persistent database
 * keeps running. `target` names the persistent database (see requireDevTarget); the
 * command line always uses DEV_DEFAULTS.
 */
export async function startDevManaged(
  options,
  output = createOutput(options),
  lifecycle = createLifecycle(),
  { target: requested = DEV_DEFAULTS, run = docker, env = process.env } = {},
) {
  const cleanups = { push: (cleanup) => lifecycle.add(cleanup) };
  // The check names throwaway containers after this process (see ensureDatabase).
  output.event("dev-managed-starting", { pid: process.pid });
  try {
    if (process.env.NODE_ENV === "production")
      throw new DevError(
        "pnpm dev:managed never runs with NODE_ENV=production. Unset it and try again.",
      );
    const target = requireDevTarget(requested);
    // DG-390: the caller's PostgreSQL; checked before anything else starts.
    const external = options.externalDatabase ? externalDatabaseUrl(env) : null;
    if (external) {
      refusePersistentExternalUnderTest(external);
      // Not inherited by the content engine build or Vite.
      if (env === process.env) delete process.env.ATLAS_DATABASE_URL;
    } else if (!options.ephemeral) refusePersistentTargetUnderTest(target);
    if (options.port !== 0) await requirePortFree(options.port);
    if (!external) await requireDocker(lifecycle.signal, run);
    lifecycle.check();
    // Per run, removed on exit: the API placeholder and, with --ephemeral, the secrets.
    const runDir = await mkdtemp(join(tmpdir(), RUN_DIR_PREFIX));
    cleanups.push(() => rm(runDir, { recursive: true, force: true }));
    const stateDir = options.ephemeral || external ? runDir : target.stateDir;
    const secrets = external
      ? await loadSecrets(stateDir, { volumeExists: false })
      : await loadDatabaseSecrets({
          ephemeral: options.ephemeral,
          stateDir,
          target,
          run,
        });
    lifecycle.check();
    let database;
    if (external) {
      database = { container: null, port: null, external: true };
      output.event("dev-managed-database", { external: true });
    } else {
      output.log("Starting the development database...");
      database = await ensureDatabase({
        options,
        secrets,
        log: output.log,
        lifecycle,
        target,
        run,
      });
      output.event("dev-managed-database", {
        container: database.container,
        port: database.port,
      });
    }
    lifecycle.check();
    const connectionString =
      external ??
      `postgresql://${DEV_DEFAULTS.user}:${secrets.databasePassword}@127.0.0.1:${database.port}/${DEV_DEFAULTS.database}`;
    await waitForDatabase(
      connectionString,
      lifecycle.signal,
      undefined,
      external
        ? "The database in ATLAS_DATABASE_URL refused the user or password."
        : undefined,
      Boolean(external),
    );
    lifecycle.check();
    const { migrateManaged } = await import("./migrate-managed.mjs");
    let migration;
    try {
      migration = await migrateManaged({ connectionString, ssl: false });
    } catch (error) {
      throw new DevError(
        `Database migration failed (${error?.code ?? "unknown"}).${error?.code === "migration-checksum-drift" ? " The development database was migrated by another checkout or branch; run `pnpm dev:managed:reset --yes` to start over." : ""}`,
        error,
      );
    }
    output.event("dev-managed-migrated", migration);
    lifecycle.check();
    await buildContentEngine(lifecycle.signal);
    lifecycle.check();

    const port = options.port === 0 ? await freePort() : options.port;
    const origin = `http://localhost:${port}`;
    const listenHost = "127.0.0.1";
    // Set only here, for this process: the development provider refuses to load without it.
    process.env.ATLAS_DEV_IDENTITY = "1";
    const {
      createDevelopmentIdentityProvider,
      createDevelopmentBetterAuthAdapter,
    } = await import("../server/managed/dev-identity.mjs");
    // DG-397: `--identity better-auth` (only with --ephemeral) signs in through the real
    // Better Auth adapter instead of the test users.
    let personal =
      options.identity === "better-auth"
        ? await createDevelopmentBetterAuthAdapter({
            listenHost,
            origin,
            secret: await devAuthSecret(runDir),
            // DG-509: email and password for the owner alone need another sign-in
            // method; this Google client is made up and never signs anyone in.
            ...(options.ownerOnlyPassword
              ? {
                  overrides: {
                    google: {
                      clientId: "dev-owner-only-password",
                      clientSecret: "dev-owner-only-password-secret",
                    },
                    emailPassword: false,
                  },
                }
              : {}),
          })
        : null;
    // DG-399 D6: `--sso` starts the stand-in identity provider and gives the engine's identity
    // input its `sso` (the same shape ATLAS_AUTH_SSO_* produces), validated as production does.
    // With --setup-walk it is the setup wizard's provider to test against (setupWalkSeams).
    let ssoFake = null;
    if (options.sso) {
      const { startDevSsoFake } = await import("./dev-sso-fake.mjs");
      ssoFake = await startDevSsoFake();
      cleanups.push(() => ssoFake.close());
    }
    if (personal && ssoFake) {
      const identityInput = Object.freeze({
        ...personal.identityInput,
        sso: ssoFake.ssoInput(options.sso),
      });
      personal.adapter.validateConfig(identityInput);
      personal = { ...personal, identityInput };
    }
    const provider = personal
      ? null
      : createDevelopmentIdentityProvider({
          listenHost,
          origin,
          logger: output.logger,
          // DG-401 C2: the setup wizard records the first administrator
          // under "entra"; only the setup walk's test people sign in so.
          ...(options.setupWalk ? { subjectProvider: "entra" } : {}),
        });
    const [
      { createPostgresStore },
      { composeManagedServices },
      { createStarterContentServices },
    ] = await Promise.all([
      import("../server/managed/postgres.mjs"),
      import("../server/managed/composition.mjs"),
      import("../server/managed/starter-content-services.mjs"),
    ]);
    // DG-109 step 2b and DG-263: Home's "Add starter content" seeds what an image carries
    // as `starter-content/`. A source checkout has none, so the same staging the image
    // build runs (`stageStarterContent`: the starter YAML of `workspace/<group>/` and the
    // Atlas project with its generated releases document) writes it below `.managed/`, in
    // the active pack's own folder (`stageDevStarterContent`).
    const { directory: starterRoot } = await stageDevStarterContent({ root });
    // The render service and the file import converter this start runs itself
    // (devServicePlan); either missing leaves its feature off, as on a deployment without it.
    const plan = devServicePlan(options, env);
    let rendering = null;
    if (plan.render === "start") {
      output.log("Starting the render service...");
      rendering = await startDevRenderService({
        origin,
        signal: lifecycle.signal,
        log: (entry) => {
          if (output.json)
            return output.write(
              JSON.stringify({ ...entry, service: "atlas-render" }),
            );
          if (entry.event === "browser-ready" && !options.verbose) return;
          const {
            event: name,
            time: _time,
            service: _service,
            ...rest
          } = entry;
          const details = Object.entries(rest)
            .map(
              ([key, value]) =>
                `${key}=${value !== null && typeof value === "object" ? JSON.stringify(value) : value}`,
            )
            .join(" ");
          output.write(`render  ${name}${details ? ` ${details}` : ""}`);
        },
      });
      if (rendering.status === "on") cleanups.push(() => rendering.close());
    }
    lifecycle.check();
    let converting = null;
    if (plan.convert === "start") {
      converting = await startDevConvertService({
        target,
        run,
        ...(options.ephemeral
          ? {
              name: `atlas-dev-check-${process.pid}-convert-${randomBytes(4).toString("hex")}`,
            }
          : {}),
      });
      if (converting.status === "on") cleanups.push(() => converting.close());
    }
    lifecycle.check();
    const serviceLines = {
      render: renderServiceLine(plan.render, rendering),
      convert: convertServiceLine(plan.convert, converting),
    };
    output.event("dev-managed-services", {
      render: {
        plan: plan.render,
        status: rendering?.status ?? null,
        reason: rendering?.reason ?? null,
      },
      convert: {
        plan: plan.convert,
        status: converting?.status ?? null,
        reason: converting?.reason ?? null,
      },
    });
    const store = createPostgresStore({ connectionString, ssl: false });
    cleanups.push(() => store.close());
    if (!(await store.ready()))
      throw new DevError(
        "The development database schema is not ready after migration. Run `pnpm dev:managed:reset --yes`.",
      );
    // DG-397: the Better Auth engine on this throwaway database, made here so the owner
    // account can be created through it (as the DB suite does) once the server is composed.
    // DG-400: its SCIM seam revokes through the composition's registry, bound below.
    const revocations = lateCredentialRevocations();
    const engine = personal
      ? await createDevBetterAuthEngine({
          adapter: personal.adapter,
          identityInput: personal.identityInput,
          connectionString,
          store,
          scimLog: (event) => logSafely(output.logger ?? (() => {}), event),
          credentialRevocations: revocations,
        })
      : null;
    if (engine) cleanups.push(() => engine.close());
    const setupSeams = options.setupWalk
      ? await setupWalkSeams({ ssoFake })
      : null;
    // DG-347: the organization pack's icon sets live in its own folder here; the build merges
    // them into the frontend's `icons/`.
    const composed = composeManagedServices({
      // DG-259: the shipped catalog icons, served by Vite from `public/` here.
      iconRoot: [
        join(root, "public", "icons"),
        join(loadOrganizationPack({ root }).directory, "icons"),
      ],
      services: {
        store: null,
        ...(personal ? { identityProvider: "better-auth" } : {}),
        identity: personal ? personal.identityInput : provider.identityInput,
        cursorKeys: `dev:${secrets.cursorKey}`,
        apiKeyPepper: secrets.apiKeyPepper,
        // The hosted MCP operator switch (ATLAS_MCP_ENABLED), on here for
        // local testing; real deployments keep it off until G-HOSTED-MCP.
        mcpEnabled: true,
        // DG-338: the change stream's server setting
        // (ATLAS_EVENT_STREAM_ENABLED), on here; real deployments keep it
        // off until the DG-339 event-time step closes the pre-grant gap.
        eventStreamEnabled: true,
        // DG-308: the GitHub API base for feedback filing, as `config.mjs` reads it on a
        // deployment. The hosted walk sets it to its loopback fake GitHub; the composition
        // accepts nothing but the real API or a loopback http origin.
        feedbackGitHubApi: process.env.ATLAS_FEEDBACK_GITHUB_API_URL || null,
        // DG-388 and DG-226: the convert service for file import and the render service
        // for story PDF and thumbnails, as `config.mjs` reads them on a deployment
        // (devServiceSettings), else the ones this start runs itself. With neither, the
        // Create dialog's "A file" is shown as unavailable and the render features answer
        // 503 render-unavailable; the hosted walk sets the convert pair to its loopback fake.
        ...devCompositionServices({ env, rendering, converting }),
        // DG-401 slice C2: the setup wizard's address, as ATLAS_PUBLIC_ORIGIN sets it on a
        // deployment (config.mjs); nothing fixed by the environment.
        ...(options.setupWalk
          ? {
              setup: Object.freeze({
                publicOrigin: origin,
                environment: Object.freeze({}),
                secrets: Object.freeze({}),
              }),
            }
          : {}),
      },
      logger: output.logger,
      seams: {
        store,
        ...(personal
          ? // The owner is the administrator through the adapter's own owner group.
            { identityProvider: personal.adapter, identityEngine: engine }
          : {
              identityProvider: provider,
              administratorEvidence: provider.administratorEvidence,
            }),
        // DG-401 slice C2: the test sign-in reaches the stand-in Microsoft Entra, never the
        // network.
        // DG-399 D6: with --sso also the stand-in single sign-on provider on 127.0.0.1, and a
        // setup service whose validation takes its plain-http address.
        ...(setupSeams ?? {}),
        // DG-597: --audit-settle-ms (only with --ephemeral) shortens the audit export's
        // five-minute settle time for the browser walk.
        ...(options.auditSettleMs === undefined
          ? {}
          : { auditExportSettleMs: options.auditSettleMs }),
        // The staged starter content above: without it the action created three empty
        // folders and completed for good.
        createStarterContentServices: (config) =>
          createStarterContentServices({
            ...config,
            root: starterRoot,
          }),
      },
    });
    cleanups.push(() => composed.close());
    revocations.bind(composed.credentialRevocations);
    if (
      composed.status.identity !== "configured" ||
      composed.status.cursors !== "configured" ||
      composed.status.mcp !== "enabled"
    )
      throw new DevError("The managed services did not compose.");
    // DG-108: as the managed server's own start (`composeFromConfig`) and the local stack do,
    // an empty tenant catalog is filled from the release once, before the content that refers
    // to it. Without it hosted catalog edits answer 503; a failure only logs a code.
    await composed.seedCatalog().catch(() => {});
    // DG-245: as the managed server's own start, search index rows for documents an older
    // development database holds; it never throws.
    await composed.indexSearchText();
    // DG-217: as the managed server's own start, the daily jobs (statistics rollup catch-up,
    // then once per UTC day) in the background; a failing job only logs a code.
    void composed.startDailyJobs();

    lifecycle.check();
    // DG-397: the owner account, by the means the item's tests use until the setup wizard
    // (DG-401). Its password is made up here, kept in memory and shown only in the --json
    // ready line.
    const owner = engine ? await createDevOwnerAccount(engine) : null;
    const person = options.ownerOnlyPassword
      ? await createDevPasswordPerson(connectionString)
      : null;
    let seed = null;
    // The example content is signed in as the test users, whom personal sign-in does not have.
    if (options.seed && !personal) {
      output.log("Creating example content...");
      try {
        seed = await seedDevelopmentContent({ store, provider });
      } catch (error) {
        throw new DevError(
          `Creating the example content failed (${error?.code ?? error?.name ?? "unknown"}). Start with --no-seed, or run \`pnpm dev:managed:reset --yes\` for an empty database.`,
          error,
        );
      }
      output.event("dev-managed-seeded", { seed });
    }
    lifecycle.check();
    // DG-401: as the managed server's own start, a setup token while setup is still open (an
    // empty development database with no owner account and no seeded person; otherwise nothing
    // is issued). It is logged once and never throws.
    await composed.issueSetupToken().catch(() => {});

    const [
      { startManagedServer },
      { shutdownManagedServer },
      { releaseFromEnv, editionFromEnv },
    ] = await Promise.all([
      import("../server/managed/start.mjs"),
      import("../server/managed/app.mjs"),
      import("../server/managed/config.mjs"),
    ]);
    await devReleaseEnvironment(process.env);
    // DG-505: the organization names a completed setup stored, put in effect as a deployment's
    // start does (start.mjs reads config.organization), so a restart keeps them.
    const organization =
      await composed.dependencies.setup?.organizationInEffect?.();
    const server = await startManagedServer({
      config: {
        ...(organization ? { organization } : {}),
        host: listenHost,
        port: 0,
        distDir: await writeApiPlaceholder(runDir, origin),
        releaseVersion: "dev",
        releaseCommit: null,
        // DG-389: the image's version, build and commit, as the hosted image names them.
        release: releaseFromEnv(process.env),
        // DG-522: an edition's id and version; none in development.
        edition: editionFromEnv(process.env),
      },
      logger: output.logger,
      dependencies: composed.dependencies,
    });
    cleanups.push(() => shutdownManagedServer(server, { graceMs: 3000 }));
    requireLoopback(server.address(), "API server");
    const apiPort = server.address().port;
    const vite = await startVite({
      provider,
      port,
      apiPort,
      json: output.json,
    });
    cleanups.push(() => vite.close());
    requireLoopback(vite.httpServer?.address(), "app server");
    lifecycle.check();

    if (output.json)
      output.event("dev-managed-ready", {
        origin,
        apiOrigin: `http://${listenHost}:${apiPort}`,
        stateDir,
        database: database.external
          ? { external: true }
          : { container: database.container, port: database.port },
        identity: personal ? "better-auth" : "development",
        ...(ssoFake ? { sso: ssoSummary(ssoFake, options.sso) } : {}),
        ...(options.setupWalk ? { setupWalk: true } : {}),
        users: (provider?.users ?? []).map((u) => ({
          key: u.key,
          displayName: u.displayName,
          objectId: u.objectId,
        })),
        // DG-397: the only place the owner's sign-in is shown.
        ...(owner ? { owner } : {}),
        // DG-509: the person who is not the owner, with --owner-only-password only.
        ...(person ? { person } : {}),
        seed,
      });
    else
      banner({
        origin,
        database,
        provider,
        seed: options.seed,
        services: serviceLines,
        sso: ssoFake ? ssoSummary(ssoFake, options.sso) : null,
        output,
      });
    return { origin, apiPort, database };
  } catch (error) {
    await lifecycle.stop().catch(() => {});
    throw error;
  }
}

/**
 * `pnpm dev:managed:reset --yes`: removes only this script's container and volume
 * (`target`, DEV_DEFAULTS from the command line). The secrets file stays; the next
 * start creates an empty database with the same password.
 */
export async function resetDevManaged(
  options,
  output = createOutput(options),
  { target: requested = DEV_DEFAULTS, run = docker } = {},
) {
  const { container, volume, stateDir } = requireDevTarget(requested);
  refusePersistentTargetUnderTest({ container, volume, stateDir });
  if (!options.yes) {
    output.write(
      `This deletes the Docker container ${container} and the volume ${volume}: every folder, diagram and session of the development database. Run again with --yes to confirm.`,
    );
    return false;
  }
  await requireDocker(undefined, run);
  const existing = await inspect("container", container, run);
  refuseInspectedPersistentUnderTest(existing);
  if (existing && !ownedByHarness(existing.Config?.Labels))
    throw new DevError(
      `The container ${container} was not created by pnpm dev:managed; it was left alone.`,
    );
  if (existing) await run(["rm", "--force", container]);
  const data = await inspect("volume", volume, run);
  if (data && !ownedByHarness(data.Labels))
    throw new DevError(
      `The volume ${volume} was not created by pnpm dev:managed; it was left alone.`,
    );
  if (data) await run(["volume", "rm", volume]);
  output.write(
    existing || data
      ? `Deleted ${[existing && `container ${container}`, data && `volume ${volume}`].filter(Boolean).join(" and ")}. The next pnpm dev:managed starts with an empty database.`
      : "Nothing to delete: the development database does not exist.",
  );
  return true;
}

async function main(argv) {
  let options;
  try {
    options = parseDevArgs(argv);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const output = createOutput(options);
  if (options.reset) {
    try {
      process.exitCode = (await resetDevManaged(options, output)) ? 0 : 1;
    } catch (error) {
      console.error(
        error instanceof DevError ? error.message : "Reset failed.",
      );
      process.exitCode = 1;
    }
    return;
  }
  const lifecycle = createLifecycle();
  const interruptPolicy = createInterruptPolicy();
  let interrupted = false;
  let startup = Promise.resolve();
  const shutdown = () => {
    const action = interruptPolicy();
    if (action === "ignore") return;
    if (action === "force") {
      console.error("Stopped at once; the cleanup was skipped.");
      process.exit(130);
    }
    interrupted = true;
    // Startup ends at its next step; downloads and waits end at once.
    lifecycle.interrupt();
    output.log(
      "Stopping the app and the API server... (Ctrl+C again skips the cleanup)",
    );
    // Let an interrupted startup unwind (bounded), so a resource it was still
    // creating is cleaned up too.
    Promise.race([startup.catch(() => {}), sleep(10000)])
      .then(() => lifecycle.stop())
      .then(
        () => {
          if (output.json) output.event("dev-managed-stopped");
          else
            output.write(
              options.externalDatabase
                ? "Stopped. The database in ATLAS_DATABASE_URL was not touched."
                : options.ephemeral
                  ? "Stopped; the throwaway database was removed."
                  : "Stopped. The development database is still running; `pnpm dev:managed:reset --yes` deletes it.",
            );
          process.exit(0);
        },
        (error) => {
          console.error(failureMessage(error));
          process.exit(1);
        },
      );
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  try {
    startup = startDevManaged(options, output, lifecycle);
    await startup;
  } catch (error) {
    // Interrupted startup: the shutdown handler exits once cleanup is done.
    if (interrupted) return;
    if (output.json)
      output.event("dev-managed-failed", { message: failureMessage(error) });
    else console.error(failureMessage(error));
    process.exit(1);
  }
}

/** Printable failure text; a connection string never reaches the terminal. */
export function failureMessage(error) {
  const message =
    error instanceof DevError ||
    error?.name === "DevelopmentIdentityRefusedError"
      ? error.message
      : `pnpm dev:managed failed: ${error?.message ?? error}`;
  return message.replace(
    /postgres(?:ql)?:\/\/[^\s@]*@/gi,
    "postgresql://[redacted]@",
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  await main(process.argv.slice(2));
