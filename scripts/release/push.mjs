#!/usr/bin/env node
/**
 * Push the five release images and move the channel tags (contract A2, step 5 of A7, DG-391).
 *
 * Pure functions plus a CLI. The release name comes from scripts/release/version.mjs and the
 * image list from scripts/release/manifest.mjs; neither is recomputed here. The registry
 * namespace is a required setting: nothing is hard-coded and nothing defaults to Docker Hub.
 * This script never signs in; it uses the caller's existing registry sign-in.
 *
 * CLI:
 *   node scripts/release/push.mjs --channel edge|rc|stable --registry <host[:port]/namespace>
 *     --commit <40 hex> [--version <x.y.z | x.y.z-rc.N | 0.0.0-edge.<12 hex>>]
 *     [--source-tag <image>=<local ref> ... | --source-registry <host[:port]/namespace>]
 *     [--dry-run]
 *
 * --version is required for rc and stable; for edge it may be left out (the edge name is
 * derived from the commit). --source-tag names the local image to push for one image; an
 * image without one is pushed from the local tag `<image>:sha-<12 hex>`.
 *
 * --source-registry (multi-platform releases, from 1.0.0): the images are not pushed from the
 * local image store but copied from `<source registry>/<image>:sha-<12 hex>`, the staging
 * registry scripts/release/build-images.mjs pushed its linux/amd64 + linux/arm64 indexes to.
 * A classic Docker image store cannot hold a multi-platform image, so a local push would
 * publish one platform only. In this mode check 1 reads the labels of every platform of the
 * staging index, and the first fixed tag is created with `imagetools create` from the staging
 * ref, which copies the whole index. It cannot be combined with --source-tag, and the source
 * registry must differ from --registry.
 *
 * Order of work (nothing is written to the registry until every check passed):
 *   1. Every source image (local, or every platform of the staging index) carries the
 *      release's version and commit labels.
 *   2. No fixed tag of any image exists in the registry. One existing fixed tag refuses the
 *      whole release, so either all five images get their fixed tags or none do.
 *   3. Each versioned moving tag (X.Y, X, stable, rc) is read: if the registry's current
 *      tag carries a newer version, that tag is skipped for that image (never moved back).
 *      `edge` always moves: this script cannot order edge builds (they share no version), so
 *      the ordering belongs to release.mjs, which pushes edge only for the newest main that
 *      passed the proof runs.
 *   4. All fixed tags of all images are pushed; then the moving tags, by digest.
 * --dry-run runs checks 1 to 3 (registry reads only) and prints the plan instead of pushing.
 *
 * Fixed tags per channel: stable `X.Y.Z`, rc `X.Y.Z-rc.N`, edge `sha-<12 hex>` (see tagPlan).
 *
 * A push that fails partway (after the checks) leaves the fixed tags already pushed in the
 * registry, and a re-run is then refused by check 2. There is no resume mode: recovery means a
 * new version (the next patch or rc number), or the owner deletes the pushed tags first.
 *
 * Checks 2 and 3 are reads; a registry offers no transaction, so another push can land between
 * the check and the push. Where the registry offers tag immutability (an immutable-tags or
 * tag-protection rule for the release namespace), turn it on so the registry itself refuses a
 * second push of a fixed tag.
 *
 * A registry read counts a tag as absent only when the last line of stderr is the registry's
 * answer for that exact reference (`ERROR: <ref>: not found`, or a manifest/name unknown error
 * naming it) and nothing on stderr reports a sign-in, credential or helper failure. Any other
 * failure refuses the release.
 *
 * Registry reads and tag moves use `docker buildx imagetools`: it reads multi-platform
 * indexes (A1 publishes linux/amd64 and linux/arm64) straight from the registry with no local
 * manifest cache, and `imagetools create --prefer-index=false --tag <ref> <repo>@<digest>`
 * points a tag at an existing digest without pushing the image again. `--prefer-index=false`
 * is required: with one source, buildx otherwise wraps a single-platform manifest (what a
 * local `docker push` stores) in a new index with another digest, and the digest check after
 * every tag move refuses it (live proof 2026-11-29). With the flag a single source, manifest
 * or index, is copied byte for byte, so the staging copy keeps the staged index's digest too.
 *
 * Stdout on success: one JSON line {"<image>": "sha256:<hex>", ...}, the input to
 * manifest.mjs --digests. Progress and skipped tags go to stderr. Exit 0 on success, 1 on a
 * refused release or a failed step (message on stderr), 2 on wrong usage.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { IMAGE_ORDER } from "./manifest.mjs";
import { releaseName } from "./version.mjs";

const VERSION_LABEL = "org.opencontainers.image.version";
const REVISION_LABEL = "org.opencontainers.image.revision";
const MANIFEST_FORMAT = "{{json .Manifest}}";
const IMAGE_FORMAT = "{{json .Image}}";
const LABELS_FORMAT = "{{json .Config.Labels}}";
/** Failures that may contain "not found" but are not the registry's answer about a tag. */
const NOT_AN_ANSWER =
  /executable file not found|credential|unauthori[sz]ed|denied|forbidden|x509|certificate|timeout|connection refused|no such host/i;

/**
 * True only when `imagetools inspect` stderr is the registry saying that this ref does not
 * exist. Anything else (a credential helper missing, a network error, another ref) is false.
 * @param {string} stderr
 * @param {string} ref
 */
export function registrySaysAbsent(stderr, ref) {
  if (NOT_AN_ANSWER.test(stderr)) return false;
  const lines = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines.at(-1) ?? "";
  if (last === `ERROR: ${ref}: not found`) return true;
  return (
    last.startsWith("ERROR: ") &&
    last.includes(ref) &&
    /\b(manifest unknown|name unknown)\b/i.test(last)
  );
}
const DIGEST = /^sha256:[0-9a-f]{64}$/;

function refuse(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Read the channel a version string names, and the releaseName inputs it carries.
 * @param {string|undefined} version
 */
function versionShape(version) {
  if (version === undefined) return { channel: "edge" };
  if (typeof version !== "string") return { channel: "invalid" };
  if (version.startsWith("0.0.0-edge.")) return { channel: "edge" };
  const rc = /^(.*)-rc\.(.*)$/.exec(version);
  if (rc) return { channel: "rc", packageVersion: rc[1], rc: rc[2] };
  return { channel: "stable", packageVersion: version };
}

/**
 * Check a version against its channel and commit through releaseName, the one source of a
 * release's name. Returns the canonical version.
 * @param {{channel: string, version?: string, commit: string}} input
 * @returns {string}
 */
export function releaseVersion({ channel, version, commit }) {
  const shape = versionShape(version);
  let name;
  try {
    name = releaseName({
      channel,
      commit,
      packageVersion: shape.packageVersion,
      rc: shape.rc,
    });
  } catch (error) {
    if (
      error.code === "release_channel_invalid" ||
      error.code === "release_commit_invalid" ||
      shape.channel === channel
    ) {
      throw error;
    }
    name = null;
  }
  if (shape.channel !== channel) {
    throw refuse(
      "push_version_channel_mismatch",
      version === undefined
        ? `Channel ${channel} needs --version.`
        : `Version ${String(version)} does not belong to channel ${channel}.`,
    );
  }
  if (version !== undefined && name.version !== version) {
    throw refuse(
      "push_version_invalid",
      `Version ${version} is not the ${channel} name for commit ${commit.slice(0, 12)} (expected ${name.version}).`,
    );
  }
  return name.version;
}

/**
 * The fixed and moving tags of every image for one release (contract A2).
 * Fixed tags never move; moving tags follow the newest release of their kind.
 * @param {{channel: string, version?: string, commit: string}} input
 * @returns {{channel: string, version: string, commit: string, images: {image: string, fixed: string[], moving: string[]}[]}}
 */
export function tagPlan({ channel, version, commit }) {
  const canonical = releaseVersion({ channel, version, commit });
  // `sha-<12 hex>` belongs to the edge channel only: contract A2 defines it as "Exactly that
  // commit (every `edge` build has one)" and lists no sha tag for stable or rc. A stable or rc
  // image of the same commit has another digest (its version label differs), so giving it the
  // sha tag too would collide with the commit's edge build and refuse the release.
  let fixed;
  let moving;
  if (channel === "stable") {
    const [major, minor] = canonical.split(".");
    fixed = [canonical];
    moving = [`${major}.${minor}`, major, "stable"];
  } else if (channel === "rc") {
    fixed = [canonical];
    moving = ["rc"];
  } else {
    fixed = [`sha-${commit.slice(0, 12)}`];
    moving = ["edge"];
  }
  return {
    channel,
    version: canonical,
    commit,
    images: IMAGE_ORDER.map((image) => ({
      image,
      fixed: [...fixed],
      moving: [...moving],
    })),
  };
}

/**
 * Validate the registry namespace setting. The host must name a registry explicitly (a dot,
 * a port or `localhost`), so a bare `acme/atlas` never falls through to Docker Hub.
 * @param {unknown} registry
 * @returns {string}
 */
export function checkRegistry(registry) {
  if (registry === undefined || registry === null || registry === "") {
    throw refuse(
      "push_registry_missing",
      "A registry is required (--registry <host[:port]/namespace>); there is no default.",
    );
  }
  const label = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?";
  const component = "[a-z0-9]+(?:(?:\\.|_|__|-+)[a-z0-9]+)*";
  const shape = new RegExp(
    `^(${label}(?:\\.${label})*)(?::(\\d{1,5}))?((?:/${component})+)$`,
  );
  const match = typeof registry === "string" ? shape.exec(registry) : null;
  const port = match?.[2] === undefined ? null : Number(match[2]);
  if (
    !match ||
    (port !== null && (port < 1 || port > 65535)) ||
    !(match[1].includes(".") || port !== null || match[1] === "localhost")
  ) {
    throw refuse(
      "push_registry_invalid",
      `Registry ${String(registry)} is not <host[:port]/namespace> with an explicit registry host.`,
    );
  }
  return registry;
}

function checkSourceTags(sourceTags, commit, sourceRegistry) {
  const given = sourceTags ?? {};
  for (const image of Object.keys(given)) {
    if (!IMAGE_ORDER.includes(image)) {
      throw refuse(
        "push_source_image_unknown",
        `--source-tag names ${image}, which is not one of ${IMAGE_ORDER.join(", ")}.`,
      );
    }
  }
  if (sourceRegistry !== undefined && Object.keys(given).length > 0) {
    throw refuse(
      "push_source_conflict",
      "Use --source-tag or --source-registry, not both.",
    );
  }
  const sources = {};
  for (const image of IMAGE_ORDER) {
    const ref =
      given[image] ??
      (sourceRegistry === undefined
        ? `${image}:sha-${commit.slice(0, 12)}`
        : `${sourceRegistry}/${image}:sha-${commit.slice(0, 12)}`);
    if (
      typeof ref !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$/.test(ref)
    ) {
      throw refuse(
        "push_source_invalid",
        `Local image ${String(ref)} for ${image} is not a valid image reference.`,
      );
    }
    sources[image] = ref;
  }
  return sources;
}

/** Semantic-version precedence; null when either side is not a version. */
export function compareVersions(a, b) {
  const shape =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
  const pa = shape.exec(a ?? "");
  const pb = shape.exec(b ?? "");
  if (!pa || !pb) return null;
  for (let i = 1; i <= 3; i += 1) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return Math.sign(d);
  }
  if (pa[4] === undefined || pb[4] === undefined) {
    if (pa[4] === pb[4]) return 0;
    return pa[4] === undefined ? 1 : -1;
  }
  const xa = pa[4].split(".");
  const xb = pb[4].split(".");
  for (let i = 0; i < Math.max(xa.length, xb.length); i += 1) {
    if (xa[i] === undefined) return -1;
    if (xb[i] === undefined) return 1;
    const na = /^\d+$/.test(xa[i]);
    const nb = /^\d+$/.test(xb[i]);
    if (na && nb) {
      const d = Number(xa[i]) - Number(xb[i]);
      if (d !== 0) return Math.sign(d);
    } else if (na !== nb) {
      return na ? -1 : 1;
    } else if (xa[i] !== xb[i]) {
      return xa[i] < xb[i] ? -1 : 1;
    }
  }
  return 0;
}

/**
 * The default docker runner: an argv array through spawnSync, never a shell string.
 * @param {string[]} args
 * @param {{spawn?: typeof spawnSync}} [options]
 */
export function dockerRunner(args, { spawn = spawnSync } = {}) {
  const result = spawn("docker", args, {
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.error ? String(result.error.message) : (result.stderr ?? ""),
  };
}

function run(runner, args) {
  const result = runner(args) ?? {};
  return {
    status: result.status,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
}

function failed(step, result) {
  const detail = result.stderr.trim() || `exit ${String(result.status)}`;
  return refuse("push_step_failed", `${step} failed: ${detail}`);
}

/** Read a registry tag. Returns null when the tag does not exist; throws on any other failure. */
function inspectRemote(runner, ref, format) {
  const result = run(runner, [
    "buildx",
    "imagetools",
    "inspect",
    "--format",
    format,
    ref,
  ]);
  if (result.status === 0) {
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw refuse(
        "push_step_failed",
        `Reading ${ref} from the registry returned no JSON.`,
      );
    }
  }
  if (registrySaysAbsent(result.stderr, ref)) return null;
  throw failed(`Reading ${ref} from the registry`, result);
}

function remoteDigest(runner, ref) {
  const manifest = inspectRemote(runner, ref, MANIFEST_FORMAT);
  const digest = manifest?.digest;
  if (typeof digest !== "string" || !DIGEST.test(digest)) {
    throw refuse(
      "push_digest_unknown",
      `The registry names no sha256 digest for ${ref}.`,
    );
  }
  return digest;
}

/** The version label of a registry tag, across every platform of an index. */
function remoteVersion(image, ref) {
  const configs =
    image && typeof image === "object" && "config" in image
      ? [image]
      : Object.values(image ?? {});
  const versions = new Set(
    configs.map((config) => config?.config?.Labels?.[VERSION_LABEL]),
  );
  const [version] = versions;
  if (
    configs.length === 0 ||
    versions.size !== 1 ||
    compareVersions(version, version) === null
  ) {
    throw refuse(
      "push_moving_tag_unreadable",
      `${ref} carries no single readable ${VERSION_LABEL} label; it cannot be checked against this release.`,
    );
  }
  return version;
}

/**
 * Check every platform of a staging index: each carries the release's version and commit.
 * @param {unknown} image Parsed `imagetools inspect --format '{{json .Image}}'` output.
 */
function stagedLabelsMatch(image, plan) {
  const configs =
    image && typeof image === "object" && "config" in image
      ? [image]
      : Object.values(image ?? {});
  return (
    configs.length > 0 &&
    configs.every(
      (config) =>
        config?.config?.Labels?.[VERSION_LABEL] === plan.version &&
        config?.config?.Labels?.[REVISION_LABEL] === plan.commit,
    )
  );
}

/**
 * Check, then push one release. All docker calls go through `runner`.
 * @param {{
 *   channel: string, version?: string, commit: string, registry: string,
 *   sourceTags?: Record<string, string>, sourceRegistry?: string, dryRun?: boolean,
 *   runner?: (args: string[]) => {status: number|null, stdout?: string, stderr?: string},
 *   log?: (line: string) => void,
 * }} input
 */
export function pushRelease({
  channel,
  version,
  commit,
  registry,
  sourceTags,
  sourceRegistry,
  dryRun = false,
  runner = dockerRunner,
  log = () => {},
}) {
  checkRegistry(registry);
  if (sourceRegistry !== undefined) {
    checkRegistry(sourceRegistry);
    if (sourceRegistry === registry) {
      throw refuse(
        "push_source_registry_same",
        "The source (staging) registry must differ from --registry.",
      );
    }
  }
  const plan = tagPlan({ channel, version, commit });
  const sources = checkSourceTags(sourceTags, commit, sourceRegistry);
  const repo = (image) => `${registry}/${image}`;

  // 1. Sources carry this release's version and commit: the local image, or every platform
  //    of the staging index.
  for (const { image } of plan.images) {
    if (sourceRegistry !== undefined) {
      const staged = inspectRemote(runner, sources[image], IMAGE_FORMAT);
      if (staged === null || !stagedLabelsMatch(staged, plan)) {
        throw refuse(
          "push_source_mismatch",
          staged === null
            ? `Staging image ${sources[image]} does not exist.`
            : `Not every platform of staging image ${sources[image]} is labelled ${plan.version} at ${plan.commit}.`,
        );
      }
      continue;
    }
    const result = run(runner, [
      "image",
      "inspect",
      "--format",
      LABELS_FORMAT,
      sources[image],
    ]);
    if (result.status !== 0)
      throw failed(`Reading local image ${sources[image]}`, result);
    let labels;
    try {
      labels = JSON.parse(result.stdout) ?? {};
    } catch {
      labels = {};
    }
    if (
      labels[VERSION_LABEL] !== plan.version ||
      labels[REVISION_LABEL] !== plan.commit
    ) {
      throw refuse(
        "push_source_mismatch",
        `Local image ${sources[image]} is labelled ${String(labels[VERSION_LABEL])} at ${String(labels[REVISION_LABEL])}, not ${plan.version} at ${plan.commit}.`,
      );
    }
  }

  // 2. No fixed tag exists yet, for any image.
  const existing = [];
  for (const { image, fixed } of plan.images) {
    for (const tag of fixed) {
      const ref = `${repo(image)}:${tag}`;
      if (inspectRemote(runner, ref, MANIFEST_FORMAT) !== null)
        existing.push(ref);
    }
  }
  if (existing.length > 0) {
    throw refuse(
      "push_fixed_tag_exists",
      `Refused: fixed tags never move, and the registry already has ${existing.join(", ")}. Nothing was pushed.`,
    );
  }

  // 3. Versioned moving tags never move backwards; edge follows main and always moves.
  const moves = [];
  const skipped = [];
  for (const { image, moving } of plan.images) {
    for (const tag of moving) {
      const ref = `${repo(image)}:${tag}`;
      if (tag !== "edge") {
        const current = inspectRemote(runner, ref, IMAGE_FORMAT);
        if (current !== null) {
          const was = remoteVersion(current, ref);
          if (compareVersions(was, plan.version) > 0) {
            skipped.push({ image, tag, current: was });
            continue;
          }
        }
      }
      moves.push({ image, tag });
    }
  }
  for (const { image, tag, current } of skipped) {
    log(
      `Skipped ${repo(image)}:${tag}: it points at ${current}, newer than ${plan.version}.`,
    );
  }

  const fixedRefs = Object.fromEntries(
    plan.images.map(({ image, fixed }) => [
      image,
      fixed.map((tag) => `${repo(image)}:${tag}`),
    ]),
  );
  const movingRefs = moves.map(({ image, tag }) => `${repo(image)}:${tag}`);
  if (dryRun) {
    return {
      dryRun: true,
      version: plan.version,
      commit: plan.commit,
      fixed: fixedRefs,
      moving: movingRefs,
      skipped,
    };
  }

  // 4a. All fixed tags of all images.
  const digests = {};
  const retag = (ref, image) => {
    const created = run(runner, [
      "buildx",
      "imagetools",
      "create",
      "--prefer-index=false",
      "--tag",
      ref,
      `${repo(image)}@${digests[image]}`,
    ]);
    if (created.status !== 0) throw failed(`Tagging ${ref}`, created);
    const digest = remoteDigest(runner, ref);
    if (digest !== digests[image]) {
      throw refuse(
        "push_digest_mismatch",
        `${ref} points at ${digest}, not ${digests[image]}.`,
      );
    }
    log(`Pushed ${ref} (${digest})`);
  };
  for (const { image } of plan.images) {
    const [first, ...rest] = fixedRefs[image];
    if (sourceRegistry !== undefined) {
      // Copy the whole multi-platform index from staging; nothing goes through the local store.
      const copied = run(runner, [
        "buildx",
        "imagetools",
        "create",
        "--prefer-index=false",
        "--tag",
        first,
        sources[image],
      ]);
      if (copied.status !== 0) throw failed(`Copying ${first}`, copied);
    } else {
      const tagged = run(runner, ["tag", sources[image], first]);
      if (tagged.status !== 0) throw failed(`Tagging ${first}`, tagged);
      const pushed = run(runner, ["push", first]);
      if (pushed.status !== 0) throw failed(`Pushing ${first}`, pushed);
    }
    digests[image] = remoteDigest(runner, first);
    log(`Pushed ${first} (${digests[image]})`);
    for (const ref of rest) retag(ref, image);
  }

  // 4b. Moving tags, pointed at the digest of the fixed tags.
  for (const { image, tag } of moves) retag(`${repo(image)}:${tag}`, image);

  return {
    dryRun: false,
    version: plan.version,
    commit: plan.commit,
    digests,
    fixed: fixedRefs,
    moving: movingRefs,
    skipped,
  };
}

const USAGE =
  "Usage: node scripts/release/push.mjs --channel edge|rc|stable --registry <host[:port]/namespace> --commit <40 hex> [--version <x.y.z[-rc.N]>] [--source-tag <image>=<local ref> ... | --source-registry <host[:port]/namespace>] [--dry-run]";

function usageError(message) {
  return Object.assign(new Error(message), { usage: true });
}

function knownChannel(channel) {
  try {
    releaseName({ channel, commit: "0".repeat(40) });
  } catch (error) {
    return error.code !== "release_channel_invalid";
  }
  return true;
}

/**
 * Parse the CLI arguments. Throws an error with `usage: true` on wrong usage.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const single = new Set([
    "--channel",
    "--registry",
    "--version",
    "--commit",
    "--source-registry",
  ]);
  const given = { sourceTags: {}, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--dry-run") {
      if (given.dryRun) throw usageError("--dry-run is given twice.");
      given.dryRun = true;
      continue;
    }
    if (!single.has(flag) && flag !== "--source-tag")
      throw usageError(`Unknown argument ${flag}.`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--"))
      throw usageError(`${flag} needs a value.`);
    i += 1;
    if (flag === "--source-tag") {
      const at = value.indexOf("=");
      if (at < 1)
        throw usageError(`--source-tag ${value} is not <image>=<local ref>.`);
      const image = value.slice(0, at);
      if (image in given.sourceTags)
        throw usageError(`--source-tag names ${image} twice.`);
      given.sourceTags[image] = value.slice(at + 1);
      continue;
    }
    const key = flag.slice(2);
    if (key in given) throw usageError(`${flag} is given twice.`);
    given[key] = value;
  }
  for (const required of ["channel", "registry", "commit"]) {
    if (given[required] === undefined)
      throw usageError(`--${required} is required.`);
  }
  if (!knownChannel(given.channel))
    throw usageError(`--channel ${given.channel} is not edge, rc or stable.`);
  if (given.channel !== "edge" && given.version === undefined)
    throw usageError(`--version is required for channel ${given.channel}.`);
  if (
    given["source-registry"] !== undefined &&
    Object.keys(given.sourceTags).length > 0
  )
    throw usageError("Use --source-tag or --source-registry, not both.");
  return given;
}

/**
 * Run the CLI. Returns the exit code.
 * @param {string[]} argv
 * @param {{runner?: Function, out?: (s: string) => void, err?: (s: string) => void}} [io]
 */
export function main(
  argv,
  {
    runner = dockerRunner,
    out = (s) => process.stdout.write(s),
    err = (s) => process.stderr.write(s),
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
    const result = pushRelease({
      channel: given.channel,
      version: given.version,
      commit: given.commit,
      registry: given.registry,
      sourceTags: given.sourceTags,
      sourceRegistry: given["source-registry"],
      dryRun: given.dryRun,
      runner,
      log: (line) => err(`${line}\n`),
    });
    out(`${JSON.stringify(result.dryRun ? result : result.digests)}\n`);
    return 0;
  } catch (error) {
    err(`${error.message}\n`);
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = main(process.argv.slice(2));
}
