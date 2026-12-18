#!/usr/bin/env node
/**
 * The release path: the six steps of contract A7, in order, as one command (DG-391).
 *
 * CLI:
 *   node scripts/release/release.mjs --channel edge|rc|stable
 *     --registry <host[:port]/namespace> --out-dir <dir>
 *     --previous-image <previous runtime image ref> --previous-ref <previous release git ref>
 *     [--previous-version <x.y.z>]          (required for rc and stable)
 *     [--rc N] [--commit <40 hex>] [--staging-registry <host[:port]/namespace>]
 *     [--contract-change <pack|api|mcp|environment>=<breaking|added|changed>: <text> ...]
 *     [--previous-release-runs true|false] [--changes <file.md>]
 *     [--confirm <exact version>] [--public-launch] [--dry-run]
 *
 * Steps (each one runs only when the one before it passed):
 *   1. Proof runs. This script never runs them; the test supervisor does, on merged main.
 *      It refuses unless the gate stamps hold a green `pnpm gate --full` for the commit's
 *      tree, or a green `pnpm gate --after-full <commit>`: a full run on an earlier commit plus
 *      what changed since and what failed there (owner decision 2026-12-08: a small fix never
 *      needs a second full run). The second kind names the earlier run, its counts and its
 *      failures, and the log says so; it is never shown as one green full run. scripts/gate.mjs stamps `<git common dir>/atlas-gate/stamps/full-<tree>-<node>.json`
 *      where <tree> is the working tree written as a git tree; for a clean checkout of the
 *      commit that is exactly `git rev-parse <commit>^{tree}`, so the stamp is keyed to the
 *      tree. The stamp is a plain file in trusted local state: whoever can write that
 *      directory can write one, so this guards against a release of untested code by
 *      mistake, not against a person who forges evidence. The stamp found is recorded in
 *      release-run.json.
 *   2. Version: releaseName (scripts/release/version.mjs) from the commit's package.json.
 *      For stable and rc the script proposes major, minor or patch against
 *      --previous-version from the contract changes: any `breaking` change is major, any
 *      `added` change minor, otherwise patch. The owner then confirms (owner decision
 *      2026-11-21): on a terminal by answering y or typing the version to publish; otherwise
 *      with --confirm <exact version>. The confirmed version must be the one the commit's
 *      package.json names, the version every label, the manifest and /api/version carry; an
 *      override that differs is refused with the bump to commit first. Confirmation comes
 *      before the build because the version is baked into the image labels. Edge has no
 *      proposal; its version `0.0.0-edge.<12 hex>` is confirmed the same way.
 *   3. Build: scripts/release/build-images.mjs (six images, `<image>:sha-<12 hex>`).
 *   4. Smokes: scripts/smoke-{managed,ops,render,builder,local,convert}-image.mjs, each given its image
 *      tag as its first argument (every smoke reads its tag from argv[2]); the local smoke also
 *      gets the release's atlas-ops tag as its second, for the database jobs of its stack.
 *   5. Upgrade check (scripts/release/upgrade-check.mjs --new-ops --previous --version
 *      --previous-ops), then scripts/release/push.mjs --channel --registry (--source-registry
 *      for a multi-platform build). Nothing is pushed unless step 2's confirmation was given
 *      and steps 1 to 4 and the upgrade check passed.
 *      The previous release's ops image (DG-497) is --previous-image with the repository
 *      `atlas` read as `atlas-ops`, same registry and tag; a --previous-image that is not
 *      `[<registry>/]atlas:<tag>` is refused before anything runs. Before the upgrade check
 *      the task reads that tag from the registry (`docker buildx imagetools inspect`) and
 *      pulls it (`docker pull`), because the upgrade check never pulls (`--pull never`); the
 *      check then also runs the previous release's own migrate and grants jobs on the migrated
 *      database, the workflow rollback of DG-496. Only when the registry answers that the tag
 *      does not exist (a first release) is the rollback check skipped: the reason is logged
 *      and recorded in release-run.json (`previousOps`). Any other failed read or a failed
 *      pull stops the release (lead's choice, 2026-11-30). When the ops tag is absent and the
 *      registry reports the previous runtime tag (--previous-image) absent too, there is no
 *      previous release at all: the upgrade check is skipped, logged and recorded in
 *      release-run.json (`upgradeCheck`), and the plan names no upgrade check.
 *   6. Manifest: scripts/release/manifest.mjs with the digests push.mjs printed and
 *      --build, the build name build-images.mjs stamped into org.atlas.build (and read back),
 *      so the manifest, the note and the labels carry one build name.
 *
 * Edge (owner decision 2026-11-21): edge publishes only from the public launch, so it is
 * refused unless --public-launch is given. An edge build must also be the newest main: the
 * commit must equal the local `main` branch (refs/heads/main). The local branch, not
 * origin/main: the supervisor lands and proves on local main, origin/main is only as new as
 * the last fetch, and fetching would need GitHub access this script does not use.
 *
 * The working tree must be the commit (clean, HEAD equals --commit): the build context is
 * the working tree. Migrations added since --previous-ref need --previous-release-runs; it is
 * checked before the build so step 6 cannot fail after a push. --out-dir must be new or empty.
 *
 * --dry-run runs steps 1 and 2 (git reads and the stamp lookup only), prints the plan and
 * writes nothing: no docker command, no file. Every external command goes through an
 * injected runner as an argv array, never a shell. No sign-in, no GitHub token; the only
 * network is the given registry (and the staging registry for a multi-platform build).
 *
 * Exit 0 released (or planned), 1 refused or a failed step, 2 wrong usage, 130 interrupted.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import {
  cleanCommit,
  commitPackageVersion,
  isMultiPlatform,
  localTag,
  markInterrupted,
  processRunner,
  root,
  runStep,
} from "./build-images.mjs";
import { CONTRACT_KEYS, IMAGE_ORDER, migrationsAdded } from "./manifest.mjs";
import { checkRegistry, compareVersions, registrySaysAbsent } from "./push.mjs";
import { releaseName } from "./version.mjs";

export const CHANGE_KINDS = Object.freeze(["breaking", "added", "changed"]);
/**
 * Step 4: each smoke script with the images it is given, in argument order (A7 names managed,
 * ops and render). The first is the image it checks; the local smoke (DG-528) also runs the
 * release's atlas-ops for the database jobs of its stack. The convert smoke (DG-578) converts
 * its sample files with the network off.
 */
export const SMOKES = Object.freeze([
  ["scripts/smoke-managed-image.mjs", "atlas"],
  ["scripts/smoke-ops-image.mjs", "atlas-ops"],
  ["scripts/smoke-render-image.mjs", "atlas-render"],
  ["scripts/smoke-builder-image.mjs", "atlas-builder"],
  ["scripts/smoke-local-image.mjs", "atlas-local", "atlas-ops"],
  ["scripts/smoke-convert-image.mjs", "atlas-convert"],
]);
const DIGEST = /^sha256:[0-9a-f]{64}$/;
/** The build name pattern of schema/release-manifest.v1.json. */
const BUILD_NAME = /^1\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;
/** What a plan shows for the build name before build-images.mjs has reported it. */
export const PLANNED_BUILD = "<org.atlas.build reported by build-images.mjs>";

function refuse(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Read one `--contract-change` value: `<key>=<breaking|added|changed>: <text>`.
 * The whole `<key>=<text>` goes to manifest.mjs unchanged, so the note names the kind.
 * @param {string} value
 */
export function parseContractChange(value) {
  const match = /^([a-z]+)=(breaking|added|changed): (\S.*)$/s.exec(value);
  if (!match || !CONTRACT_KEYS.includes(match[1])) return null;
  return { key: match[1], kind: match[2], text: `${match[2]}: ${match[3]}` };
}

/**
 * Propose the next version from the contract changes: breaking is major, added is minor,
 * anything else patch.
 * @param {string} previousVersion `x.y.z`
 * @param {{key: string, kind: string}[]} changes
 */
export function proposeBump(previousVersion, changes) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(
    previousVersion ?? "",
  );
  if (!match) {
    throw refuse(
      "release_previous_version_invalid",
      `--previous-version ${String(previousVersion)} is not MAJOR.MINOR.PATCH.`,
    );
  }
  const [major, minor, patch] = match.slice(1).map(Number);
  const kinds = new Set(changes.map((change) => change.kind));
  if (kinds.has("breaking"))
    return { bump: "major", version: `${major + 1}.0.0` };
  if (kinds.has("added"))
    return { bump: "minor", version: `${major}.${minor + 1}.0` };
  return { bump: "patch", version: `${major}.${minor}.${patch + 1}` };
}

/**
 * The green `pnpm gate --full` stamp for a tree, or null.
 * @param {string} stampsDir
 * @param {string} tree
 * @param {{readdir: Function, read: Function}} fs
 */
export function findFullStamp(stampsDir, tree, fs) {
  return findStamp(stampsDir, tree, fs, "full", () => true);
}

/**
 * The green `pnpm gate --after-full <commit>` stamp for a tree, or null. It counts only when it
 * names the full run it builds on and repeated every test file that failed there.
 * @param {string} stampsDir
 * @param {string} tree
 * @param {{readdir: Function, read: Function}} fs
 */
export function findAfterFullStamp(stampsDir, tree, fs) {
  return findStamp(
    stampsDir,
    tree,
    fs,
    "after-full",
    ({ after, unitFiles }) =>
      /^[0-9a-f]{40}$/.test(after?.commit ?? "") &&
      ["green", "failed"].includes(after.result) &&
      Array.isArray(after.failedFiles) &&
      Array.isArray(unitFiles) &&
      after.failedFiles.every((file) => unitFiles.includes(file)),
  );
}

function findStamp(stampsDir, tree, fs, kind, counts) {
  let names;
  try {
    names = fs.readdir(stampsDir);
  } catch {
    return null;
  }
  const prefix = `${kind}-${tree}-`;
  for (const name of [...names].sort()) {
    if (!name.startsWith(prefix) || !name.endsWith(".json")) continue;
    let stamp;
    try {
      stamp = JSON.parse(fs.read(join(stampsDir, name)));
    } catch {
      continue;
    }
    if (
      stamp?.tree === tree &&
      String(stamp.command ?? "")
        .split(/\s+/)
        .includes(`--${kind}`) &&
      counts(stamp)
    ) {
      return { file: name, ...stamp };
    }
  }
  return null;
}

/**
 * The previous release's ops image: --previous-image with the repository `atlas` read as
 * `atlas-ops`, same registry and tag. Null when the reference is not `[<registry>/]atlas:<tag>`
 * (a digest, another repository), because then no ops tag can be named from it.
 * @param {string} previousImage
 */
export function previousOpsImage(previousImage) {
  const match = /^((?:[^@\s]*\/)?)atlas(:[\w][\w.-]{0,127})$/.exec(
    String(previousImage ?? ""),
  );
  return match ? `${match[1]}atlas-ops${match[2]}` : null;
}

/**
 * Step 5's preparation: read the previous ops tag from the registry and pull it. Returns
 * `{ image, status: "pulled" }`, or `{ image, status: "skipped", reason }` only when the
 * registry answers that the tag does not exist. Any other failure refuses the release.
 */
export function fetchPreviousOps(runner, image, log = () => {}) {
  const read = runStep(
    runner,
    "docker",
    [
      "buildx",
      "imagetools",
      "inspect",
      "--format",
      "{{json .Manifest}}",
      image,
    ],
    { capture: true },
  );
  if (read.status !== 0) {
    if (registrySaysAbsent(read.stderr, image)) {
      const reason = `${image} does not exist in the registry (a first release): the workflow rollback check (upgrade-check --previous-ops) is skipped.`;
      log(`Skipped: ${reason}`);
      return { image, status: "skipped", reason };
    }
    throw refuse(
      "release_previous_ops_unreadable",
      `Reading ${image} from the registry failed: ${read.stderr.trim() || `exit ${String(read.status)}`}. Only a tag the registry reports as absent skips the rollback check; nothing was pushed.`,
    );
  }
  const pulled = runStep(runner, "docker", ["pull", image], { capture: true });
  if (pulled.status !== 0) {
    throw refuse(
      "release_previous_ops_pull_failed",
      `Pulling ${image} failed: ${pulled.stderr.trim() || `exit ${String(pulled.status)}`}. The tag exists, so the rollback check cannot be skipped; nothing was pushed.`,
    );
  }
  log(`Pulled ${image} for the workflow rollback check.`);
  return { image, status: "pulled" };
}

/**
 * Step 5, a first release: asked only after the previous ops tag was reported absent. True
 * when the registry also reports the previous runtime tag absent, so there is no previous
 * release to upgrade from; false when the tag exists. Any other failed read refuses.
 */
export function previousRuntimeAbsent(runner, image) {
  const read = runStep(
    runner,
    "docker",
    [
      "buildx",
      "imagetools",
      "inspect",
      "--format",
      "{{json .Manifest}}",
      image,
    ],
    { capture: true },
  );
  if (read.status === 0) return false;
  if (registrySaysAbsent(read.stderr, image)) return true;
  throw refuse(
    "release_previous_unreadable",
    `Reading ${image} from the registry failed: ${read.stderr.trim() || `exit ${String(read.status)}`}. Only a tag the registry reports as absent skips the upgrade check; nothing was pushed.`,
  );
}

function git(runner, ...args) {
  const result = runStep(runner, "git", args, { capture: true });
  if (result.status !== 0) {
    throw refuse(
      "release_step_failed",
      `git ${args[0]} failed: ${result.stderr.trim() || `exit ${String(result.status)}`}`,
    );
  }
  return result.stdout.trim();
}

function node(runner, script, args, { capture = false, step }) {
  // Progress (stderr) always reaches the terminal; stdout is captured when its JSON is read.
  const result = runStep(
    runner,
    process.execPath,
    [script, ...args],
    capture ? { capture: true, stream: true } : {},
  );
  if (result.status !== 0) {
    throw refuse(
      "release_step_failed",
      `${step} failed (exit ${String(result.status)}); nothing after it ran.${result.stderr.trim() ? `\n${result.stderr.trim()}` : ""}`,
    );
  }
  return result;
}

function lastJsonLine(text, step) {
  const line = text.trim().split("\n").at(-1) ?? "";
  try {
    return JSON.parse(line);
  } catch {
    throw refuse("release_step_failed", `${step} printed no JSON result.`);
  }
}

/**
 * Ask the owner. Returns the version they confirm, or null when they decline.
 * @param {(question: string) => Promise<string|null>} ask
 */
async function confirmOnTerminal(
  ask,
  { version, packageVersion, proposal, channel, registry },
) {
  const proposed = proposal
    ? `Proposed ${proposal.bump}: ${proposal.version}. This commit builds ${version} (package.json ${packageVersion}). `
    : `This commit builds ${version}. `;
  const answer = await ask(
    `${proposed}Publish to ${channel} at ${registry}? Answer y to publish ${proposal ? proposal.version : version}, or type the version to publish as an override; anything else stops: `,
  );
  const text = String(answer ?? "").trim();
  if (text === "y" || text === "yes")
    return proposal ? proposal.version : version;
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(text) ? text : null;
}

/**
 * Run the release path. Every command goes through `runner(command, args, options)`.
 * @param {object} options parsed CLI options (see parseArgs) plus injected io
 */
export async function release({
  channel,
  registry,
  outDir,
  previousImage,
  previousRef,
  previousVersion,
  rc,
  commit,
  stagingRegistry,
  contractChanges = [],
  previousReleaseRuns,
  changes,
  confirm,
  publicLaunch = false,
  dryRun = false,
  runner = processRunner,
  ask = null,
  fs = {
    exists: existsSync,
    readdir: readdirSync,
    read: (file) => readFileSync(file, "utf8"),
    mkdir: (dir) => mkdirSync(dir, { recursive: true }),
    write: writeFileSync,
  },
  log = () => {},
}) {
  if (channel === "edge" && !publicLaunch) {
    throw refuse(
      "release_edge_before_launch",
      "The edge channel publishes only from the public launch (owner decision 2026-11-21); until then builds stay in the private registry as rc or stable. Give --public-launch once the owner has said so.",
    );
  }
  checkRegistry(registry);
  const previousOps = previousOpsImage(previousImage);
  if (previousOps === null) {
    throw refuse(
      "release_previous_ops_unresolvable",
      `--previous-image ${String(previousImage)} is not [<registry>/]atlas:<tag>, so the previous release's ops image (atlas-ops, same tag) cannot be named for the workflow rollback check. Give the previous runtime image by its tag.`,
    );
  }
  if (stagingRegistry !== undefined) {
    checkRegistry(stagingRegistry);
    if (stagingRegistry === registry) {
      throw refuse(
        "release_staging_is_registry",
        `--staging-registry ${stagingRegistry} is the release registry: a multi-platform build is staged elsewhere and copied, so the staging registry must differ.`,
      );
    }
  }
  if (changes !== undefined) {
    // manifest.mjs reads this file after the push; a missing file must stop the release now.
    let text = null;
    try {
      text = fs.read(resolve(changes));
    } catch {
      // reported below
    }
    if (text === null) {
      throw refuse(
        "release_changes_unreadable",
        `--changes ${changes} cannot be read; fix the path before anything is built or pushed.`,
      );
    }
  }
  // Paths given on the command line are read from the caller's directory; the child scripts
  // run in the repository root, so they get absolute paths.
  const out = resolve(outDir);
  if (fs.exists(out) && fs.readdir(out).length > 0) {
    throw refuse(
      "release_out_dir_used",
      `--out-dir ${outDir} is not empty; a release record is never overwritten.`,
    );
  }

  // Step 1: the commit, its tree and the proof stamp.
  log("Step 1/6: proof runs (gate stamp).");
  const head = cleanCommit(runner, commit);
  if (channel === "edge") {
    const main = git(runner, "rev-parse", "--verify", "refs/heads/main");
    if (main !== head) {
      throw refuse(
        "release_edge_not_newest_main",
        `Edge publishes only the newest main: HEAD ${head} is not main (${main}).`,
      );
    }
  }
  const tree = git(runner, "rev-parse", `${head}^{tree}`);
  const common = resolve(root, git(runner, "rev-parse", "--git-common-dir"));
  const stampsDir = join(common, "atlas-gate", "stamps");
  const proof =
    findFullStamp(stampsDir, tree, fs) ??
    findAfterFullStamp(stampsDir, tree, fs);
  if (!proof) {
    throw refuse(
      "release_proof_missing",
      `No green \`pnpm gate --full\` or \`pnpm gate --after-full <commit>\` stamp for tree ${tree} (commit ${head}) in ${stampsDir}. The test supervisor runs the proof on merged main; this script never runs it.`,
    );
  }

  if (proof.after) {
    const { after, unitFiles } = proof;
    log(
      `Proof: the full run on ${after.commit} was ${after.result}` +
        (after.result === "failed"
          ? ` (${after.pass} of ${after.tests} tests passed, ${after.fail} failed in ${after.failedFiles.join(", ")})`
          : "") +
        `; what changed since and what failed there passed on ${proof.head} (${unitFiles.length} test files, build, UI audit).`,
    );
  }

  // Step 2: version, proposal, confirmation.
  log("Step 2/6: version.");
  const packageVersion = commitPackageVersion(runner, head);
  const name = releaseName({ channel, packageVersion, commit: head, rc });
  let proposal = null;
  if (channel !== "edge") {
    proposal = proposeBump(previousVersion, contractChanges);
    // A release candidate proposes the candidate of the proposed release.
    if (channel === "rc")
      proposal.version = `${proposal.version}-rc.${name.version.split("-rc.")[1]}`;
    if (compareVersions(packageVersion, previousVersion) <= 0) {
      throw refuse(
        "release_version_not_newer",
        `package.json names ${packageVersion}, not newer than the previous release ${previousVersion}.`,
      );
    }
    log(
      `Proposed ${proposal.bump} from the contract changes: ${proposal.version}. package.json names ${packageVersion}.`,
    );
  }
  const migrations = migrationsAdded(
    git(
      runner,
      "ls-tree",
      "--name-only",
      previousRef,
      "server/managed/migrations/",
    )
      .split("\n")
      .filter(Boolean),
    git(runner, "ls-tree", "--name-only", head, "server/managed/migrations/")
      .split("\n")
      .filter(Boolean),
  );
  if (migrations.length > 0 && previousReleaseRuns === undefined) {
    throw refuse(
      "release_previous_runs_missing",
      `Migrations ${migrations.join(", ")} are added since ${previousRef}: give --previous-release-runs true|false.`,
    );
  }
  // From 1.0.0 always both platforms; below it, both only when a staging registry is given
  // (owner decision 2026-12-03, DG-528).
  const multiPlatform =
    isMultiPlatform(packageVersion) || stagingRegistry !== undefined;
  if (multiPlatform && stagingRegistry === undefined) {
    throw refuse(
      "release_staging_mismatch",
      `${packageVersion} is built for linux/amd64 and linux/arm64: give --staging-registry.`,
    );
  }

  let confirmed = null;
  const target = name.version;
  if (confirm !== undefined) {
    confirmed = confirm;
  } else if (!dryRun && ask) {
    const answer = await confirmOnTerminal(ask, {
      version: target,
      packageVersion,
      proposal,
      channel,
      registry,
    });
    if (answer === null)
      throw refuse(
        "release_not_confirmed",
        "Not confirmed; nothing was built or pushed.",
      );
    confirmed = answer;
  } else if (!dryRun) {
    throw refuse(
      "release_not_confirmed",
      `Nothing is published without the owner's confirmation: run on a terminal, or give --confirm ${target}.`,
    );
  }
  if (confirmed !== null && confirmed !== target) {
    throw refuse(
      "release_confirm_mismatch",
      `Confirmed ${confirmed}, but this commit builds ${target} (package.json ${packageVersion}). To publish ${confirmed}, commit that version to package.json first; nothing was built or pushed.`,
    );
  }

  const images = Object.fromEntries(
    IMAGE_ORDER.map((image) => [image, localTag(image, head)]),
  );
  const rcArgs = channel === "rc" ? ["--rc", String(rc)] : [];
  const buildArgs = [
    "--channel",
    channel,
    ...rcArgs,
    "--commit",
    head,
    ...(stagingRegistry !== undefined
      ? ["--staging-registry", stagingRegistry]
      : []),
  ];
  const smokeRuns = SMOKES.map(([script, ...names]) => [
    script,
    names.map((image) => images[image]),
  ]);
  const upgradeBase = [
    "--new-ops",
    images["atlas-ops"],
    "--previous",
    previousImage,
    "--version",
    packageVersion,
  ];
  // Planned with the previous ops image; step 5 drops it only on a registry-confirmed skip.
  let upgradeArgs = [...upgradeBase, "--previous-ops", previousOps];
  const pushArgs = [
    "--channel",
    channel,
    "--registry",
    registry,
    "--commit",
    head,
    "--version",
    target,
    ...(stagingRegistry !== undefined
      ? ["--source-registry", stagingRegistry]
      : []),
  ];
  const digestsFile = join(out, "image-digests.json");
  const manifestArgs = (build) => [
    "--out-dir",
    out,
    "--channel",
    channel,
    ...rcArgs,
    "--commit",
    head,
    "--build",
    build,
    "--digests",
    digestsFile,
    "--previous",
    previousRef,
    ...(previousReleaseRuns !== undefined
      ? ["--previous-release-runs", previousReleaseRuns]
      : []),
    ...(previousVersion !== undefined
      ? ["--previous-version", previousVersion]
      : []),
    ...contractChanges.flatMap(({ key, text }) => [
      "--contract-change",
      `${key}=${text}`,
    ]),
    ...(changes !== undefined ? ["--changes", resolve(changes)] : []),
  ];
  const plan = {
    channel,
    version: target,
    commit: head,
    tree,
    proof,
    proposal,
    packageVersion,
    multiPlatform,
    migrationsAdded: migrations,
    previousOps: { image: previousOps, status: "planned" },
    commands: [
      ["scripts/release/build-images.mjs", buildArgs],
      ...smokeRuns,
      ["scripts/release/upgrade-check.mjs", upgradeArgs],
      ["scripts/release/push.mjs", pushArgs],
      ["scripts/release/manifest.mjs", manifestArgs(PLANNED_BUILD)],
    ],
  };
  if (dryRun) return { dryRun: true, ...plan, confirmed };

  // Step 3: build.
  log("Step 3/6: build.");
  const built = lastJsonLine(
    node(runner, "scripts/release/build-images.mjs", buildArgs, {
      capture: true,
      step: "Build (build-images.mjs)",
    }).stdout,
    "Build",
  );
  if (
    built.version !== target ||
    built.commit !== head ||
    JSON.stringify(built.images) !== JSON.stringify(images)
  ) {
    throw refuse(
      "release_build_mismatch",
      `build-images.mjs built ${String(built.version)} at ${String(built.commit)}, not ${target} at ${head}.`,
    );
  }
  if (typeof built.build !== "string" || !BUILD_NAME.test(built.build)) {
    throw refuse(
      "release_build_mismatch",
      `build-images.mjs reported no build name (${String(built.build)}); the manifest needs the one the images carry.`,
    );
  }
  const manifestRun = manifestArgs(built.build);
  plan.commands[plan.commands.length - 1] = [
    "scripts/release/manifest.mjs",
    manifestRun,
  ];

  // Step 4: smokes.
  log("Step 4/6: smokes.");
  for (const [script, args] of smokeRuns)
    node(runner, script, args, { step: `Smoke ${script}` });

  // Step 5: upgrade check, then push.
  log("Step 5/6: upgrade check, then push.");
  plan.previousOps = fetchPreviousOps(runner, previousOps, log);
  const upgradeAt = plan.commands.findIndex(([file]) =>
    file.endsWith("upgrade-check.mjs"),
  );
  if (
    plan.previousOps.status === "skipped" &&
    previousRuntimeAbsent(runner, previousImage)
  ) {
    // A first release: neither previous tag exists, so there is nothing to upgrade from.
    const reason = `${previousImage} does not exist in the registry either (a first release): there is no previous release to upgrade from, so the upgrade check is skipped.`;
    log(`Skipped: ${reason}`);
    plan.upgradeCheck = { status: "skipped", reason };
    plan.commands.splice(upgradeAt, 1);
  } else {
    if (plan.previousOps.status === "skipped") upgradeArgs = upgradeBase;
    plan.commands[upgradeAt] = [
      "scripts/release/upgrade-check.mjs",
      upgradeArgs,
    ];
    node(runner, "scripts/release/upgrade-check.mjs", upgradeArgs, {
      step: "Upgrade check (upgrade-check.mjs)",
    });
  }
  const digests = lastJsonLine(
    node(runner, "scripts/release/push.mjs", pushArgs, {
      capture: true,
      step: "Push (push.mjs)",
    }).stdout,
    "Push",
  );
  if (
    JSON.stringify(Object.keys(digests ?? {})) !==
      JSON.stringify(IMAGE_ORDER) ||
    !Object.values(digests).every((digest) => DIGEST.test(digest))
  ) {
    throw refuse(
      "release_digests_invalid",
      `push.mjs printed no sha256 digest for each of ${IMAGE_ORDER.join(", ")}.`,
    );
  }

  // Step 6: manifest and note.
  log("Step 6/6: manifest.");
  fs.mkdir(out);
  fs.write(digestsFile, `${JSON.stringify(digests, null, 2)}\n`);
  node(runner, "scripts/release/manifest.mjs", manifestRun, {
    step: "Manifest (manifest.mjs)",
  });
  const record = {
    ...plan,
    confirmed,
    build: built.build,
    registry,
    previousImage,
    previousRef,
    images,
    digests,
  };
  fs.write(
    join(out, "release-run.json"),
    `${JSON.stringify(record, null, 2)}\n`,
  );
  return { dryRun: false, ...record };
}

const USAGE =
  "Usage: node scripts/release/release.mjs --channel edge|rc|stable --registry <host[:port]/namespace> --out-dir <dir> --previous-image <ref> --previous-ref <git ref> [--previous-version <x.y.z>] [--rc N] [--commit <40 hex>] [--staging-registry <host[:port]/namespace>] [--contract-change <pack|api|mcp|environment>=<breaking|added|changed>: <text> ...] [--previous-release-runs true|false] [--changes <file.md>] [--confirm <version>] [--public-launch] [--dry-run]";

function usageError(message) {
  return Object.assign(new Error(message), { usage: true });
}

const SINGLE = {
  "--channel": "channel",
  "--registry": "registry",
  "--out-dir": "outDir",
  "--previous-image": "previousImage",
  "--previous-ref": "previousRef",
  "--previous-version": "previousVersion",
  "--rc": "rc",
  "--commit": "commit",
  "--staging-registry": "stagingRegistry",
  "--previous-release-runs": "previousReleaseRuns",
  "--changes": "changes",
  "--confirm": "confirm",
};
const SWITCHES = { "--public-launch": "publicLaunch", "--dry-run": "dryRun" };

/**
 * Parse the CLI arguments. Throws an error with `usage: true` on wrong usage.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const given = { contractChanges: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag in SWITCHES) {
      if (given[SWITCHES[flag]]) throw usageError(`${flag} is given twice.`);
      given[SWITCHES[flag]] = true;
      continue;
    }
    if (!(flag in SINGLE) && flag !== "--contract-change")
      throw usageError(`Unknown argument ${flag}.`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--"))
      throw usageError(`${flag} needs a value.`);
    i += 1;
    if (flag === "--contract-change") {
      const change = parseContractChange(value);
      if (!change)
        throw usageError(
          `--contract-change ${value} is not <pack|api|mcp|environment>=<breaking|added|changed>: <text>.`,
        );
      if (given.contractChanges.some(({ key }) => key === change.key))
        throw usageError(`--contract-change names ${change.key} twice.`);
      given.contractChanges.push(change);
      continue;
    }
    const key = SINGLE[flag];
    if (key in given) throw usageError(`${flag} is given twice.`);
    given[key] = value;
  }
  for (const flag of [
    "--channel",
    "--registry",
    "--out-dir",
    "--previous-image",
    "--previous-ref",
  ]) {
    if (given[SINGLE[flag]] === undefined)
      throw usageError(`${flag} is required.`);
  }
  if (!["edge", "rc", "stable"].includes(given.channel))
    throw usageError(`--channel ${given.channel} is not edge, rc or stable.`);
  if ((given.channel === "rc") !== (given.rc !== undefined))
    throw usageError("--rc N is given exactly for channel rc.");
  if (given.channel !== "edge" && given.previousVersion === undefined)
    throw usageError(
      `--previous-version is required for channel ${given.channel}.`,
    );
  if (given.channel === "edge" && given.contractChanges.length > 0)
    throw usageError(
      "An edge build proposes no version; --contract-change is for rc and stable.",
    );
  if (given.commit !== undefined && !/^[0-9a-f]{40}$/.test(given.commit))
    throw usageError("--commit is 40 lowercase hex characters.");
  if (
    given.previousReleaseRuns !== undefined &&
    !["true", "false"].includes(given.previousReleaseRuns)
  )
    throw usageError("--previous-release-runs is true or false.");
  return given;
}

/** Ask on a terminal; null when stdin is not a terminal (then --confirm is required). */
async function terminalAsk(question) {
  if (!process.stdin.isTTY) return null;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

/**
 * Run the CLI. Returns the exit code.
 * @param {string[]} argv
 * @param {{runner?: Function, ask?: Function|null, fs?: object, out?: Function, err?: Function}} [io]
 */
export async function main(
  argv,
  {
    runner = processRunner,
    ask = process.stdin.isTTY ? terminalAsk : null,
    fs,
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
    const result = await release({
      ...given,
      runner,
      ask,
      ...(fs ? { fs } : {}),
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
  process.on("SIGINT", markInterrupted);
  process.on("SIGTERM", markInterrupted);
  process.exitCode = await main(process.argv.slice(2));
}
