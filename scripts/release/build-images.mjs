#!/usr/bin/env node
/**
 * Build the six release images for one version and one commit (contract A1/A4, step 3 of
 * A7, DG-391; atlas-local DG-528; atlas-convert DG-578).
 *
 * CLI:
 *   node scripts/release/build-images.mjs --channel edge|rc|stable [--rc N] [--commit <40 hex>]
 *     [--staging-registry <host[:port]/namespace>] [--dry-run]
 *
 * The images are IMAGE_ORDER (scripts/release/manifest.mjs): atlas, atlas-ops, atlas-render,
 * atlas-builder, atlas-local, atlas-convert. Each is tagged locally `<image>:sha-<12 hex>`, the local source
 * scripts/release/push.mjs reads by default. The `docker build` arguments come from
 * imageBuildArgs (scripts/local-image.mjs) and the A4 label values from labelBuildArgs
 * (scripts/image-labels.mjs); the version, build name, schema, pack contract and source come
 * from releaseFacts (scripts/release/version.mjs). Nothing here computes them again. Every
 * image is labelled with the neutral pack: a release image is the neutral `atlas` (contract
 * A1), never the host's own pack.
 *
 * atlas-local (DG-528) is infra/local/Dockerfile built on this release's own atlas image, passed
 * in as the `runtime` build context (`docker-image://` of atlas's target: the local tag below
 * 1.0.0, the staging tag from 1.0.0, which the throwaway builder reads back per platform). It
 * takes no label arguments: it inherits atlas's labels and baked release name, and the read-back
 * below checks them like every other image's. IMAGE_ORDER builds atlas first.
 *
 * The build context is the working tree, so the working tree must be the commit: HEAD equals
 * --commit (when given) and `git status --porcelain` is empty, or the build is refused. The
 * package version is read from the commit's package.json.
 *
 * Platforms (owner decision 2026-11-21: linux/amd64 and linux/arm64 from 1.0.0). The line is
 * the commit's package.json version, so an edge build (`0.0.0-edge.<sha>`) of a 1.x line is
 * multi-platform too. Below 1.0.0 a release opts in by giving --staging-registry (owner decision
 * 2026-12-03, DG-528: the 0.1.0 previews run on Azure and on Windows and Intel Docker Desktop).
 *   - Below 1.0.0 without --staging-registry: one platform (the machine's),
 *     `docker buildx build --load` into the local image store.
 *   - From 1.0.0, or with --staging-registry: a classic overlay2 image store (the `docker` buildx driver) cannot hold a
 *     multi-platform image. The script creates a throwaway docker-container builder
 *     (`atlas-release-<random>`; host network only for a staging registry on this machine, which
 *     only it reaches; elsewhere its own network, since Docker Desktop's host network times out
 *     large downloads),
 *     builds both platforms with `--push` to `<staging registry>/<image>:sha-<12 hex>`, checks
 *     that each staging index holds exactly the two platforms with the same labels, then pulls
 *     the machine's platform back and tags it `<image>:sha-<12 hex>` for the smokes and the
 *     label read-back. push.mjs --source-registry later copies the full index from staging.
 *     The builder is removed on every path, a failed build included.
 *
 * After the build every local image is read back (`docker image inspect`): every A4 label is
 * present, valid and equal to the release facts, and all six carry the same version,
 * revision, build and created values. Any difference refuses the build.
 *
 * Stdout on success: one JSON line {version, build, created, commit, channel, multiPlatform,
 * platforms, staging, images: {"<image>": "<image>:sha-<12 hex>"}}; progress on stderr.
 * --dry-run prints the plan (the docker argv lists) and runs no docker command.
 * Exit 0 success, 1 refused or a failed step, 2 wrong usage, 130 interrupted.
 * Every command runs as an argv array, never through a shell. No sign-in, no GitHub token.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NEUTRAL_PACK } from "../../server/organization-pack.mjs";
import { checkImageLabels } from "../image-labels.mjs";
import { imageBuildArgs } from "../local-image.mjs";
import { IMAGE_ORDER } from "./manifest.mjs";
import { checkRegistry, compareVersions } from "./push.mjs";
import { releaseFacts } from "./version.mjs";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const RELEASE_PLATFORMS = Object.freeze(["linux/amd64", "linux/arm64"]);
/** The imageBuildArgs kind of each release image. */
export const IMAGE_KINDS = Object.freeze({
  atlas: "managed",
  "atlas-ops": "ops",
  "atlas-render": "render",
  "atlas-builder": "builder",
  "atlas-local": "local",
  "atlas-convert": "convert",
});
/** atlas-local is built on this image (its `runtime` build context). */
const LOCAL_BASE = "atlas";
const CREATED_LABEL = "org.opencontainers.image.created";
const BUILD_LABEL = "org.atlas.build";

function refuse(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * The default runner: one command as an argv array through spawnSync, never a shell.
 * `capture` pipes stdout (and, unless `stream`, stderr) back for the caller to read;
 * `stream` lets stderr (progress) reach the terminal while stdout is captured. With neither,
 * both go to the terminal (long builds and smokes).
 * @param {string} command
 * @param {string[]} args
 * @param {{capture?: boolean, stream?: boolean, cwd?: string}} [options]
 */
export function processRunner(
  command,
  args,
  { capture = false, stream = false, cwd = root } = {},
  spawn = spawnSync,
) {
  const stderr = capture && !stream ? "pipe" : "inherit";
  const result = spawn(command, args, {
    cwd,
    encoding: "utf8",
    shell: false,
    maxBuffer: 1 << 28,
    stdio: ["ignore", capture ? "pipe" : "inherit", stderr],
  });
  return {
    status: result.status,
    signal: result.signal ?? null,
    stdout: result.stdout ?? "",
    stderr: result.error ? String(result.error.message) : (result.stderr ?? ""),
  };
}

let interrupted = false;
/** Note a Ctrl-C (SIGINT or SIGTERM): the next step is not started. */
export function markInterrupted() {
  interrupted = true;
}

/** Run one command; an interrupted child or a Ctrl-C stops the whole release with exit 130. */
export function runStep(runner, command, args, options = {}) {
  if (interrupted)
    throw refuse("release_interrupted", "Interrupted; no further step runs.");
  const result = runner(command, args, options) ?? {};
  const out = {
    status: result.status,
    signal: result.signal ?? null,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
  if (
    out.signal === "SIGINT" ||
    out.signal === "SIGTERM" ||
    out.status === 130
  ) {
    throw refuse(
      "release_interrupted",
      `${command} ${args[0]} was interrupted.`,
    );
  }
  return out;
}

function failed(step, result) {
  const detail = result.stderr.trim() || `exit ${String(result.status)}`;
  return refuse("build_step_failed", `${step} failed: ${detail}`);
}

function git(runner, ...args) {
  const result = runStep(runner, "git", args, { capture: true });
  if (result.status !== 0) throw failed(`git ${args[0]}`, result);
  return result.stdout.trim();
}

/**
 * The commit the working tree is, refused unless the tree is clean (the build context is the
 * working tree, so a dirty tree would be labelled with a commit it is not).
 */
export function cleanCommit(runner, commit) {
  const head = git(runner, "rev-parse", "HEAD");
  if (commit !== undefined && commit !== head) {
    throw refuse(
      "release_commit_not_head",
      `--commit ${commit} is not HEAD (${head}); check the commit out first.`,
    );
  }
  const dirty = git(
    runner,
    "status",
    "--porcelain=v1",
    "--untracked-files=normal",
  );
  if (dirty !== "") {
    throw refuse(
      "release_tree_dirty",
      `The working tree differs from ${head}; a release builds only a clean checkout:\n${dirty}`,
    );
  }
  return head;
}

/** The package version (the release line) in the commit's package.json. */
export function commitPackageVersion(runner, commit) {
  const text = git(runner, "show", `${commit}:package.json`);
  let version;
  try {
    version = JSON.parse(text).version;
  } catch {
    version = undefined;
  }
  if (
    typeof version !== "string" ||
    compareVersions(version, version) === null
  ) {
    throw refuse(
      "release_package_version_invalid",
      `package.json at ${commit.slice(0, 12)} names no semantic version.`,
    );
  }
  return version;
}

/** From 1.0.0 every image is built for linux/amd64 and linux/arm64 (below it, only on request). */
export function isMultiPlatform(packageVersion) {
  const order = compareVersions(packageVersion, "1.0.0");
  if (order === null)
    throw refuse(
      "release_package_version_invalid",
      `${packageVersion} is not a semantic version.`,
    );
  return order >= 0;
}

/**
 * A staging registry on this machine (`localhost`, `127.x.x.x`, `[::1]`) is reached only through
 * the host network. Any other keeps the builder's own network: on Docker Desktop the host
 * network times out large HTTPS downloads (the render image's browser, 2026-12-03).
 */
export function onThisMachine(registry) {
  const host = registry.split("/")[0].replace(/:\d+$/, "");
  return (
    host === "localhost" ||
    host === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

export const localTag = (image, commit) =>
  `${image}:sha-${commit.slice(0, 12)}`;

/**
 * The docker argv lists of one release build. Pure.
 * @param {{facts: object, created: string, multiPlatform: boolean, stagingRegistry?: string, builderName?: string}} input
 */
export function buildPlan({
  facts,
  created,
  multiPlatform,
  stagingRegistry,
  builderName,
}) {
  const labels = { facts, created, pack: NEUTRAL_PACK };
  const targetOf = (image) => {
    const local = localTag(image, facts.commit);
    return multiPlatform ? `${stagingRegistry}/${local}` : local;
  };
  if (IMAGE_ORDER.indexOf(LOCAL_BASE) > IMAGE_ORDER.indexOf("atlas-local"))
    throw refuse(
      "build_order_invalid",
      `${LOCAL_BASE} must be built before atlas-local, which is built on it.`,
    );
  const images = IMAGE_ORDER.map((image) => {
    const kind = IMAGE_KINDS[image];
    const local = localTag(image, facts.commit);
    const staging = multiPlatform ? `${stagingRegistry}/${local}` : undefined;
    const target = staging ?? local;
    const tags = {
      managed: kind === "local" ? targetOf(LOCAL_BASE) : target,
      ops: target,
      render: target,
      convert: target,
      builder: target,
      local: target,
    };
    const [, ...rest] = imageBuildArgs(kind, tags, labels);
    const build = multiPlatform
      ? [
          "buildx",
          "build",
          "--builder",
          builderName,
          "--platform",
          RELEASE_PLATFORMS.join(","),
          "--provenance=false",
          "--sbom=false",
          "--push",
          ...rest,
        ]
      : ["buildx", "build", "--load", ...rest];
    return { image, kind, local, staging, build };
  });
  return {
    version: facts.version,
    build: facts.build,
    created,
    commit: facts.commit,
    channel: facts.channel,
    multiPlatform,
    platforms: multiPlatform ? [...RELEASE_PLATFORMS] : ["native"],
    staging: multiPlatform ? stagingRegistry : null,
    builder: multiPlatform
      ? {
          name: builderName,
          create: [
            "buildx",
            "create",
            "--name",
            builderName,
            "--driver",
            "docker-container",
            ...(onThisMachine(stagingRegistry)
              ? ["--driver-opt", "network=host"]
              : []),
          ],
          remove: ["buildx", "rm", builderName],
        }
      : null,
    images,
  };
}

/** Check one staging index: exactly the release platforms, each labelled as this release. */
function checkStagedIndex(result, ref, plan) {
  let index;
  try {
    index = JSON.parse(result.stdout);
  } catch {
    index = null;
  }
  const platforms = Object.keys(index ?? {}).sort();
  if (
    JSON.stringify(platforms) !== JSON.stringify([...RELEASE_PLATFORMS].sort())
  ) {
    throw refuse(
      "build_platforms_wrong",
      `${ref} holds platforms ${platforms.join(", ") || "none"}, not ${RELEASE_PLATFORMS.join(", ")}.`,
    );
  }
  for (const platform of platforms) {
    const labels = index[platform]?.config?.Labels ?? {};
    if (
      labels["org.opencontainers.image.version"] !== plan.version ||
      labels["org.opencontainers.image.revision"] !== plan.commit ||
      labels[CREATED_LABEL] !== plan.created ||
      labels[BUILD_LABEL] !== plan.build
    ) {
      throw refuse(
        "build_labels_wrong",
        `${ref} (${platform}) is not labelled ${plan.version} at ${plan.commit}, built ${plan.created}.`,
      );
    }
  }
}

/**
 * Read the labels of every built local image back and refuse unless all are present, valid,
 * equal to the release facts, and identical across the six images.
 */
export function readBackLabels(runner, plan, facts) {
  const problems = [];
  for (const { image, local } of plan.images) {
    const result = runStep(runner, "docker", ["image", "inspect", local], {
      capture: true,
    });
    if (result.status !== 0) {
      problems.push(
        `${image}: ${local} cannot be read (${result.stderr.trim() || `exit ${String(result.status)}`})`,
      );
      continue;
    }
    let inspect;
    try {
      inspect = JSON.parse(result.stdout);
    } catch {
      problems.push(`${image}: docker image inspect gave no JSON`);
      continue;
    }
    for (const problem of checkImageLabels(inspect, {
      facts,
      pack: NEUTRAL_PACK,
    }))
      problems.push(`${image}: ${problem}`);
    const labels =
      (Array.isArray(inspect) ? inspect[0] : inspect)?.Config?.Labels ?? {};
    if (labels[CREATED_LABEL] !== plan.created)
      problems.push(
        `${image}: ${CREATED_LABEL} ${JSON.stringify(labels[CREATED_LABEL])} is not this build's ${plan.created}`,
      );
    if (labels[BUILD_LABEL] !== plan.build)
      problems.push(
        `${image}: ${BUILD_LABEL} ${JSON.stringify(labels[BUILD_LABEL])} is not this build's ${plan.build}`,
      );
  }
  if (problems.length > 0) {
    throw refuse(
      "build_labels_wrong",
      `The built images do not carry one release's A4 labels:\n- ${problems.join("\n- ")}`,
    );
  }
}

/**
 * Build the six release images. Every command goes through `runner(command, args, options)`.
 * @param {{
 *   channel: string, rc?: string, commit?: string, stagingRegistry?: string, dryRun?: boolean,
 *   runner?: Function, now?: Date, suffix?: string, log?: (line: string) => void,
 * }} input
 */
export function buildImages({
  channel,
  rc,
  commit,
  stagingRegistry,
  dryRun = false,
  runner = processRunner,
  now = new Date(),
  suffix = randomBytes(4).toString("hex"),
  log = () => {},
}) {
  if (stagingRegistry !== undefined) checkRegistry(stagingRegistry);
  const head = cleanCommit(runner, commit);
  const packageVersion = commitPackageVersion(runner, head);
  const multiPlatform =
    isMultiPlatform(packageVersion) || stagingRegistry !== undefined;
  if (multiPlatform && stagingRegistry === undefined) {
    throw refuse(
      "build_staging_missing",
      `${packageVersion} is built for ${RELEASE_PLATFORMS.join(" and ")}: give --staging-registry <host[:port]/namespace> (a local image store cannot hold a multi-platform image).`,
    );
  }
  const facts = releaseFacts({
    channel,
    rc,
    commit: head,
    packageVersion,
    now,
    remote: git(runner, "remote", "get-url", "origin"),
  });
  const plan = buildPlan({
    facts,
    created: now.toISOString(),
    multiPlatform,
    stagingRegistry,
    builderName: `atlas-release-${suffix}`,
  });
  const summary = {
    version: plan.version,
    build: plan.build,
    created: plan.created,
    commit: plan.commit,
    channel: plan.channel,
    multiPlatform,
    platforms: plan.platforms,
    staging: plan.staging,
    images: Object.fromEntries(
      plan.images.map(({ image, local }) => [image, local]),
    ),
  };
  if (dryRun) {
    return {
      ...summary,
      dryRun: true,
      commands: [
        ...(plan.builder ? [plan.builder.create] : []),
        ...plan.images.map(({ build }) => build),
        ...(plan.builder ? [plan.builder.remove] : []),
      ],
    };
  }

  const docker = (args, step, options = {}) => {
    const result = runStep(runner, "docker", args, options);
    if (result.status !== 0) throw failed(step, result);
    return result;
  };

  if (!multiPlatform) {
    for (const { image, build } of plan.images) {
      log(`Building ${image} (${plan.version}, one platform).`);
      docker(build, `Building ${image}`);
    }
  } else {
    // The builder is removed on every path once its creation was attempted: a failed or
    // interrupted create may still leave one behind.
    let failure = null;
    let created = false;
    try {
      log(`Creating the throwaway builder ${plan.builder.name}.`);
      docker(plan.builder.create, `Creating builder ${plan.builder.name}`, {
        capture: true,
      });
      created = true;
      for (const { image, build } of plan.images) {
        log(
          `Building ${image} (${plan.version}, ${RELEASE_PLATFORMS.join(", ")}).`,
        );
        docker(build, `Building ${image}`);
      }
    } catch (error) {
      failure = error;
    }
    // Cleanup runs even after a Ctrl-C, so it calls the runner directly, not runStep.
    const removed =
      runner("docker", plan.builder.remove, { capture: true }) ?? {};
    if (removed.status !== 0) {
      const detail =
        String(removed.stderr ?? "").trim() || `exit ${String(removed.status)}`;
      if (failure || !created)
        log(`Removing builder ${plan.builder.name} failed too: ${detail}`);
      else
        failure = refuse(
          "build_step_failed",
          `Removing builder ${plan.builder.name} failed: ${detail}`,
        );
    }
    if (failure) throw failure;
    for (const { staging, local } of plan.images) {
      const read = docker(
        [
          "buildx",
          "imagetools",
          "inspect",
          "--format",
          "{{json .Image}}",
          staging,
        ],
        `Reading ${staging}`,
        { capture: true },
      );
      checkStagedIndex(read, staging, plan);
      docker(["pull", staging], `Pulling ${staging}`, { capture: true });
      docker(["tag", staging, local], `Tagging ${local}`, { capture: true });
    }
  }
  readBackLabels(runner, plan, facts);
  return { ...summary, dryRun: false };
}

const USAGE =
  "Usage: node scripts/release/build-images.mjs --channel edge|rc|stable [--rc N] [--commit <40 hex>] [--staging-registry <host[:port]/namespace>] [--dry-run]";

function usageError(message) {
  return Object.assign(new Error(message), { usage: true });
}

/**
 * Parse the CLI arguments. Throws an error with `usage: true` on wrong usage.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const single = new Set([
    "--channel",
    "--rc",
    "--commit",
    "--staging-registry",
  ]);
  const given = { dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--dry-run") {
      if (given.dryRun) throw usageError("--dry-run is given twice.");
      given.dryRun = true;
      continue;
    }
    if (!single.has(flag)) throw usageError(`Unknown argument ${flag}.`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--"))
      throw usageError(`${flag} needs a value.`);
    i += 1;
    const key = flag.slice(2);
    if (key in given) throw usageError(`${flag} is given twice.`);
    given[key] = value;
  }
  if (!["edge", "rc", "stable"].includes(given.channel))
    throw usageError("--channel edge|rc|stable is required.");
  if ((given.channel === "rc") !== (given.rc !== undefined))
    throw usageError("--rc N is given exactly for channel rc.");
  if (given.commit !== undefined && !/^[0-9a-f]{40}$/.test(given.commit))
    throw usageError("--commit is 40 lowercase hex characters.");
  return given;
}

/**
 * Run the CLI. Returns the exit code.
 * @param {string[]} argv
 * @param {{runner?: Function, out?: (s: string) => void, err?: (s: string) => void, now?: Date, suffix?: string}} [io]
 */
export function main(
  argv,
  {
    runner = processRunner,
    out = (s) => process.stdout.write(s),
    err = (s) => process.stderr.write(s),
    now,
    suffix,
  } = {},
) {
  let given;
  try {
    given = parseArgs(argv);
  } catch (error) {
    err(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  try {
    const result = buildImages({
      channel: given.channel,
      rc: given.rc,
      commit: given.commit,
      stagingRegistry: given["staging-registry"],
      dryRun: given.dryRun,
      runner,
      now,
      suffix,
      log: (line) => err(`${line}\n`),
    });
    out(`${JSON.stringify(result)}\n`);
    return 0;
  } catch (error) {
    err(`${error.message}\n`);
    return error.code === "release_interrupted" ? 130 : 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  // Ctrl-C reaches the running child too; keeping this process alive lets the builder
  // cleanup in `finally` run before the exit (130).
  process.on("SIGINT", markInterrupted);
  process.on("SIGTERM", markInterrupted);
  process.exitCode = main(process.argv.slice(2));
}
