#!/usr/bin/env node
/**
 * The release manifest and the release-note skeleton (contract A5/A6, DG-389).
 *
 * Pure functions plus a CLI. The release facts come from scripts/release/version.mjs
 * and are never recomputed here. Image digests are input: this script never contacts
 * a registry. The manifest is validated against schema/release-manifest.v1.json before
 * anything is written.
 *
 * CLI:
 *   node scripts/release/manifest.mjs --out-dir <dir> [--channel edge|rc|stable] [--rc N]
 *     [--commit <sha>] [--build <1.yymmdd.hhmmss>] (--digests <file.json> | --image <name>=sha256:<hex> ...)
 *     [--previous <git ref> | --migrations-added 100,101] [--previous-version <x.y.z>]
 *     [--previous-release-runs true|false] [--contract-change pack|api|mcp|environment=<text> ...]
 *     [--changes <file.md>]
 *
 * --digests is a JSON object {"atlas": "sha256:...", ...}. --previous diffs the NNN-*.sql names
 * in server/managed/migrations between that git ref and the working tree; --migrations-added
 * gives the versions directly. With neither, no migration is recorded as added.
 * --build names the build the images carry (their org.atlas.build label, as
 * scripts/release/build-images.mjs reports it), so a release has one build name; the release
 * path always passes it. Without it the build is the date name of now (version.mjs).
 * Writes release-manifest.json and release-note.md into --out-dir. Exit 0 on success, 1 on a
 * refused value or an invalid manifest (message on stderr), 2 on wrong usage.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { releaseFacts } from "./version.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const MIGRATIONS = "server/managed/migrations";

export const IMAGE_ORDER = [
  "atlas",
  "atlas-ops",
  "atlas-render",
  "atlas-builder",
  // DG-528: the single-person image of the Docker Desktop stack, built on the release's atlas.
  "atlas-local",
  // DG-578: the convert service (PDF and Office import), published with every release.
  "atlas-convert",
];
export const CONTRACT_KEYS = ["pack", "api", "mcp", "environment"];
/** The A6 headings, in order, below the title. */
export const NOTE_HEADINGS = [
  "Version and build",
  "Migration",
  "Contract changes",
  "Changes",
  "Image digests",
];

function refuse(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

let validator;
function manifestValidator() {
  if (!validator) {
    const schema = JSON.parse(
      readFileSync(resolve(root, "schema/release-manifest.v1.json"), "utf8"),
    );
    const ajv = new Ajv2020({ strict: true, allErrors: true });
    addFormats(ajv);
    validator = ajv.compile(schema);
  }
  return validator;
}

/**
 * Validate a manifest against schema/release-manifest.v1.json.
 * @param {unknown} manifest
 * @returns {string[]} readable problems; empty when valid
 */
export function validateManifest(manifest) {
  const validate = manifestValidator();
  if (validate(manifest)) return [];
  return (validate.errors ?? []).map((error) => {
    const where = error.instancePath || "manifest";
    if (error.keyword === "required") {
      return `${where}: missing required ${error.params.missingProperty}${
        where === "/images" ? " (no digest)" : ""
      }`;
    }
    return `${where}: ${error.message}`;
  });
}

/**
 * Migration versions present in `current` and absent from `previous` (file names).
 * @param {string[]} previous
 * @param {string[]} current
 * @returns {number[]}
 */
export function migrationsAdded(previous, current) {
  const versions = (names) =>
    new Set(
      names
        .map((entry) => /^(\d+)-.*\.sql$/.exec(entry.split("/").pop()))
        .filter(Boolean)
        .map((match) => Number.parseInt(match[1], 10)),
    );
  const before = versions(previous);
  return [...versions(current)]
    .filter((n) => !before.has(n))
    .sort((a, b) => a - b);
}

/**
 * Build the manifest from release facts and input. Does not validate; call validateManifest.
 * @param {{
 *   facts: ReturnType<typeof releaseFacts>,
 *   images: Record<string, string>,
 *   migrationAdded?: number[],
 *   previousReleaseRuns?: boolean,
 *   contractChanges?: Partial<Record<"pack"|"api"|"mcp"|"environment", string>>,
 * }} input
 */
export function buildManifest({
  facts,
  images,
  migrationAdded = [],
  previousReleaseRuns,
  contractChanges = {},
}) {
  if (previousReleaseRuns === undefined) {
    if (migrationAdded.length > 0) {
      throw refuse(
        "manifest_previous_runs_missing",
        "Migrations are added: say whether the previous release still runs afterwards (previousReleaseRuns true or false).",
      );
    }
    previousReleaseRuns = true;
  }
  const ordered = {};
  for (const name of IMAGE_ORDER)
    if (name in images) ordered[name] = images[name];
  for (const name of Object.keys(images))
    if (!(name in ordered)) ordered[name] = images[name];
  return {
    version: facts.version,
    build: facts.build,
    commit: facts.commit,
    channel: facts.channel,
    schema: facts.schema,
    packContract: { ...facts.packContract },
    runtimeBase: facts.runtimeBase,
    migration: { added: [...migrationAdded], previousReleaseRuns },
    contractChanges: Object.fromEntries(
      CONTRACT_KEYS.map((key) => [key, contractChanges[key] ?? "none"]),
    ),
    images: ordered,
  };
}

function versionList(numbers) {
  const text = numbers.map(String);
  if (text.length <= 1) return text.join("");
  return `${text.slice(0, -1).join(", ")} and ${text.at(-1)}`;
}

/**
 * The release-note skeleton: every A6 field, in order. The Changes section holds
 * `changes` (Markdown) or a placeholder line for a person to fill in.
 * @param {ReturnType<typeof buildManifest>} manifest A validated manifest.
 * @param {{changes?: string, previousVersion?: string}} [options]
 * @returns {string}
 */
export function releaseNote(manifest, { changes, previousVersion } = {}) {
  const { migration, packContract, contractChanges } = manifest;
  const previous = previousVersion
    ? `previous release (${previousVersion})`
    : "previous release";
  let migrationText = "None.";
  if (migration.added.length > 0) {
    const many = migration.added.length > 1;
    migrationText = `Schema ${many ? "versions" : "version"} ${versionList(migration.added)} ${
      many ? "are" : "is"
    } added. The ${previous} ${
      migration.previousReleaseRuns
        ? "keeps running against the migrated database."
        : "does not run against the migrated database (no rollback)."
    }`;
  } else if (!migration.previousReleaseRuns) {
    migrationText = `None. The ${previous} does not run against this database (no rollback).`;
  }
  const accepted =
    packContract.oldest === packContract.current
      ? `contract ${packContract.current} accepted`
      : `contracts ${packContract.oldest} ${
          packContract.current - packContract.oldest === 1 ? "and" : "to"
        } ${packContract.current} accepted`;
  const say = (text) => String(text).replace(/\.$/, "");
  const lines = [
    `# Atlas ${manifest.version}`,
    "",
    "## Version and build",
    "",
    `- Version: ${manifest.version} (${manifest.channel})`,
    `- Build: ${manifest.build}`,
    `- Commit: ${manifest.commit}`,
    "",
    "## Migration",
    "",
    migrationText,
    "",
    "## Contract changes",
    "",
    `- Pack contract: ${say(contractChanges.pack)} (${accepted}).`,
    `- Hosted API: ${say(contractChanges.api)}.`,
    `- MCP contract: ${say(contractChanges.mcp)}.`,
    `- Environment keys: ${say(contractChanges.environment)}.`,
    "",
    "## Changes",
    "",
    changes?.trim()
      ? changes.trim()
      : "- TODO: write the user-facing changes of this release.",
    "",
    "## Image digests",
    "",
    ...Object.entries(manifest.images).map(
      ([name, digest]) => `- ${name}: ${digest}`,
    ),
    "",
  ];
  return lines.join("\n");
}

function remoteOrPlaceholder(git) {
  try {
    return git("remote", "get-url", "origin");
  } catch {
    return "https://example.invalid/atlas";
  }
}

function usage(message) {
  process.stderr.write(
    `${message}\nUsage: node scripts/release/manifest.mjs --out-dir <dir> [--channel edge|rc|stable] [--rc N] [--commit <sha>] [--build <1.yymmdd.hhmmss>] (--digests <file.json> | --image <name>=sha256:<hex> ...) [--previous <git ref> | --migrations-added 100,101] [--previous-version <x.y.z>] [--previous-release-runs true|false] [--contract-change <pack|api|mcp|environment>=<text> ...] [--changes <file.md>]\n`,
  );
  process.exit(2);
}

function parseArgs(argv) {
  const single = new Set([
    "--out-dir",
    "--channel",
    "--rc",
    "--commit",
    "--build",
    "--digests",
    "--previous",
    "--migrations-added",
    "--previous-version",
    "--previous-release-runs",
    "--changes",
  ]);
  const repeated = new Set(["--image", "--contract-change"]);
  const given = { image: [], "contract-change": [] };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    if (!single.has(flag) && !repeated.has(flag))
      usage(`Unknown argument ${flag}.`);
    if (i + 1 >= argv.length) usage(`${flag} needs a value.`);
    const key = flag.slice(2);
    if (repeated.has(flag)) given[key].push(argv[i + 1]);
    else given[key] = argv[i + 1];
  }
  if (!given["out-dir"]) usage("--out-dir is required.");
  if (given.digests && given.image.length > 0)
    usage("Use --digests or --image, not both.");
  if (given.previous !== undefined && given["migrations-added"] !== undefined)
    usage("Use --previous or --migrations-added, not both.");
  if (given.previous === undefined && given["migrations-added"] === undefined)
    usage(
      "Give --previous <git ref> or --migrations-added <list> (an empty list means none).",
    );
  return given;
}

function main(argv) {
  const given = parseArgs(argv);
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  try {
    let images = {};
    if (given.digests) {
      images = JSON.parse(readFileSync(resolve(given.digests), "utf8"));
    } else {
      for (const pair of given.image) {
        const at = pair.indexOf("=");
        if (at < 1)
          throw refuse(
            "manifest_image_invalid",
            `--image ${pair} is not name=sha256:<hex>.`,
          );
        images[pair.slice(0, at)] = pair.slice(at + 1);
      }
    }
    const commit = given.commit ?? git("rev-parse", "HEAD");
    let migrationAdded = [];
    if (given["migrations-added"] !== undefined) {
      migrationAdded = given["migrations-added"]
        .split(",")
        .filter(Boolean)
        .map((n) => (/^\d+$/.test(n) ? Number(n) : Number.NaN));
      if (migrationAdded.some(Number.isNaN)) {
        throw refuse(
          "manifest_migration_invalid",
          "--migrations-added is a comma-separated list of integers.",
        );
      }
    } else {
      const names = (ref) =>
        git("ls-tree", "--name-only", ref, `${MIGRATIONS}/`)
          .split("\n")
          .filter(Boolean);
      migrationAdded = migrationsAdded(names(given.previous), names(commit));
    }
    const runs = given["previous-release-runs"];
    if (runs !== undefined && runs !== "true" && runs !== "false") {
      throw refuse(
        "manifest_previous_runs_invalid",
        "--previous-release-runs is true or false.",
      );
    }
    if (runs === undefined && migrationAdded.length > 0) {
      usage(
        "Migrations are added: give --previous-release-runs true|false (does the previous release still run against the migrated database?).",
      );
    }
    const contractChanges = {};
    for (const pair of given["contract-change"]) {
      const at = pair.indexOf("=");
      const key = pair.slice(0, at);
      if (at < 1 || !CONTRACT_KEYS.includes(key)) {
        throw refuse(
          "manifest_contract_invalid",
          `--contract-change ${pair} is not <pack|api|mcp|environment>=<text>.`,
        );
      }
      contractChanges[key] = pair.slice(at + 1);
    }
    const named = releaseFacts({
      channel: given.channel,
      rc: given.rc,
      commit,
      packageVersion: JSON.parse(
        readFileSync(resolve(root, "package.json"), "utf8"),
      ).version,
      // The manifest does not carry the source URL; a checkout without origin still works.
      remote: remoteOrPlaceholder(git),
    });
    // One build name per release: the one the images carry, never a second one made now.
    // validateManifest refuses a value that is not a build name.
    const facts =
      given.build === undefined ? named : { ...named, build: given.build };
    const manifest = buildManifest({
      facts,
      images,
      migrationAdded,
      previousReleaseRuns: runs === undefined ? undefined : runs === "true",
      contractChanges,
    });
    const problems = validateManifest(manifest);
    if (problems.length > 0) {
      throw refuse(
        "manifest_invalid",
        `The release manifest is invalid:\n- ${problems.join("\n- ")}`,
      );
    }
    const note = releaseNote(manifest, {
      changes: given.changes
        ? readFileSync(resolve(given.changes), "utf8")
        : undefined,
      previousVersion: given["previous-version"],
    });
    const out = resolve(given["out-dir"]);
    mkdirSync(out, { recursive: true });
    writeFileSync(
      resolve(out, "release-manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    writeFileSync(resolve(out, "release-note.md"), note);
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
