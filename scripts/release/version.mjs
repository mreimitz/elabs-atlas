#!/usr/bin/env node
/**
 * The one source of a release's name and release facts (contract A2, DG-389).
 *
 * The version route, the image labels and the release manifest import this
 * module; none of them may compute a version, schema number, pack contract
 * range, runtime base or source URL on its own.
 *
 * CLI: node scripts/release/version.mjs [--channel edge|rc|stable] [--rc N] [--commit <sha>]
 * Prints the release facts as one JSON line. Exit 0 on success, 1 on a refused
 * value (message on stderr), 2 on wrong usage.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PACK_CONTRACT } from "../../server/organization-pack.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CHANNELS = ["edge", "rc", "stable"];

function refuse(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Name a release. `build` is the date name `1.<UTC yymmdd>.<UTC hhmmss>`, made
 * as scripts/deploy/azure-release.sh makes it: each part is read as a decimal
 * number, so leading zeros drop (03:05:07 becomes 30507).
 * @param {{channel?: string, packageVersion?: string, commit: string, now?: Date, rc?: number|string}} input
 * @returns {{version: string, build: string, commit: string, channel: string}}
 */
export function releaseName({
  channel = "edge",
  packageVersion,
  commit,
  now = new Date(),
  rc,
} = {}) {
  if (!CHANNELS.includes(channel)) {
    throw refuse(
      "release_channel_invalid",
      `Channel ${String(channel)} is not edge, rc or stable.`,
    );
  }
  if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit)) {
    throw refuse(
      "release_commit_invalid",
      "Commit must be 40 lowercase hex characters.",
    );
  }
  let version;
  if (channel === "edge") {
    version = `0.0.0-edge.${commit.slice(0, 12)}`;
  } else {
    if (
      typeof packageVersion !== "string" ||
      !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(packageVersion)
    ) {
      throw refuse(
        "release_package_version_invalid",
        `Package version ${String(packageVersion)} is not MAJOR.MINOR.PATCH.`,
      );
    }
    if (channel === "stable") {
      version = packageVersion;
    } else {
      const n =
        typeof rc === "string" && /^[1-9]\d*$/.test(rc) ? Number(rc) : rc;
      if (!Number.isSafeInteger(n) || n < 1) {
        throw refuse(
          "release_rc_invalid",
          "A release candidate needs a positive integer rc.",
        );
      }
      version = `${packageVersion}-rc.${n}`;
    }
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw refuse("release_time_invalid", "now must be a valid Date.");
  }
  const p = (n) => String(n).padStart(2, "0");
  const day = `${p(now.getUTCFullYear() % 100)}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}`;
  const time = `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
  const build = `1.${Number(day)}.${Number(time)}`;
  return { version, build, commit, channel };
}

/**
 * Highest numeric prefix of the NNN-*.sql migration files.
 * @param {string} [dir]
 * @returns {number}
 */
export function databaseSchemaVersion(
  dir = resolve(root, "server/managed/migrations"),
) {
  let highest = -1;
  for (const name of readdirSync(dir)) {
    const match = /^(\d+)-.*\.sql$/.exec(name);
    if (match) highest = Math.max(highest, Number.parseInt(match[1], 10));
  }
  if (highest < 0)
    throw refuse(
      "release_schema_missing",
      `No NNN-*.sql migrations in ${dir}.`,
    );
  return highest;
}

/**
 * The organization pack contract range this build reads and writes.
 * @returns {{oldest: number, current: number}}
 */
export function packContractRange() {
  return { oldest: PACK_CONTRACT.oldest, current: PACK_CONTRACT.current };
}

/**
 * The pinned `image@sha256:<digest>` of the runtime stage in the Dockerfile.
 * @param {string} [dockerfile] Dockerfile text; defaults to the root Dockerfile.
 * @returns {string}
 */
export function runtimeBase(
  dockerfile = readFileSync(resolve(root, "Dockerfile"), "utf8"),
) {
  const lines = String(dockerfile).split(/\r?\n/);
  const line = lines.find((text) =>
    /^\s*FROM\s.+\sAS\s+runtime\s*$/i.test(text),
  );
  if (!line)
    throw refuse(
      "release_runtime_base_missing",
      "No runtime stage in the Dockerfile.",
    );
  const match =
    /^\s*FROM\s+(?:--\S+\s+)*(\S+@sha256:[0-9a-f]{64})\s+AS\s+runtime\s*$/i.exec(
      line,
    );
  if (!match) {
    throw refuse(
      "release_runtime_base_unpinned",
      "The runtime stage base carries no sha256 digest.",
    );
  }
  return match[1];
}

/**
 * The public https source URL for a git remote URL, without credentials or .git.
 * @param {string} remote
 * @returns {string}
 */
export function sourceUrl(remote) {
  const text = String(remote ?? "").trim();
  let host;
  let path;
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/.exec(text);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    host = scp[1];
    path = scp[2];
  } else {
    let url;
    try {
      url = new URL(text);
    } catch {
      throw refuse("release_source_invalid", "The git remote is not a URL.");
    }
    if (!["https:", "http:", "ssh:", "git:"].includes(url.protocol)) {
      throw refuse(
        "release_source_invalid",
        `Unsupported remote protocol ${url.protocol}.`,
      );
    }
    host =
      url.hostname +
      (url.protocol.startsWith("http") && url.port ? `:${url.port}` : "");
    path = url.pathname;
  }
  path = path
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
  if (!host || !path)
    throw refuse(
      "release_source_invalid",
      "The git remote has no host or path.",
    );
  return `https://${host}/${path}`;
}

/**
 * Everything a release records: its name plus schema, pack contract, runtime base and source.
 * @param {Parameters<typeof releaseName>[0] & {migrationsDir?: string, dockerfile?: string, remote: string}} options
 */
export function releaseFacts(options = {}) {
  return {
    ...releaseName(options),
    schema: databaseSchemaVersion(options.migrationsDir),
    packContract: packContractRange(),
    runtimeBase: runtimeBase(options.dockerfile),
    source: sourceUrl(options.remote),
  };
}

function usage(message) {
  process.stderr.write(
    `${message}\nUsage: node scripts/release/version.mjs [--channel edge|rc|stable] [--rc N] [--commit <sha>]\n`,
  );
  process.exit(2);
}

function main(argv) {
  const known = new Set(["--channel", "--rc", "--commit"]);
  const given = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!known.has(argv[i])) usage(`Unknown argument ${argv[i]}.`);
    if (i + 1 >= argv.length) usage(`${argv[i]} needs a value.`);
    given[argv[i].slice(2)] = argv[i + 1];
  }
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  try {
    const commit = given.commit ?? git("rev-parse", "HEAD");
    const packageVersion = JSON.parse(
      readFileSync(resolve(root, "package.json"), "utf8"),
    ).version;
    const facts = releaseFacts({
      channel: given.channel,
      rc: given.rc,
      commit,
      packageVersion,
      remote: git("remote", "get-url", "origin"),
    });
    process.stdout.write(`${JSON.stringify(facts)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2));
}
