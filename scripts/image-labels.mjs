#!/usr/bin/env node
/**
 * Contract A4 image labels (DG-389): the label list, the build arguments that carry
 * the values into the Dockerfiles, and the check that reads them back from a built image.
 *
 * Values come from scripts/release/version.mjs (releaseFacts); nothing here computes a
 * version, schema number, pack contract range or source URL.
 *
 * CLI (`pnpm image:labels`): runs `docker image inspect` on the local test images
 * (atlas, atlas-ops, atlas-render, atlas-builder) and fails on any missing or empty label or any value that
 * does not match the release facts of HEAD. Exit 0: all present and valid. 1: a label is
 * missing or wrong. 2: nothing could be checked (docker or an image is absent); never a silent pass.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolvePackId } from "../server/organization-pack.mjs";
import { localSettings, testImageTags } from "../server/local-settings.mjs";
import { releaseFacts } from "./release/version.mjs";

/** The one pack the builder image carries, and so its org.atlas.pack label (contract A3). */
export const BUILDER_PACK = "neutral";

/**
 * The local test image tags: the active pack's test tags (server/local-settings.mjs) plus
 * the builder image, `<imagePrefix>-builder-test` (DG-390), and the local image,
 * `<imagePrefix>-local-test` (DG-528).
 */
export function localImageTags(settings = localSettings()) {
  return Object.freeze({
    ...testImageTags(settings),
    builder: `${settings.imagePrefix}-builder-test`,
    local: `${settings.imagePrefix}-local-test`,
  });
}

/** The A4 label keys, with the Dockerfile build argument that carries each value. */
export const A4_LABELS = Object.freeze([
  { label: "org.opencontainers.image.version", arg: "ATLAS_VERSION" },
  { label: "org.opencontainers.image.revision", arg: "ATLAS_COMMIT" },
  { label: "org.opencontainers.image.created", arg: "ATLAS_CREATED" },
  { label: "org.opencontainers.image.source", arg: "ATLAS_SOURCE" },
  { label: "org.atlas.build", arg: "ATLAS_BUILD" },
  { label: "org.atlas.pack-contract", arg: "ATLAS_PACK_CONTRACT" },
  { label: "org.atlas.schema", arg: "ATLAS_SCHEMA" },
  { label: "org.atlas.pack", arg: "ATLAS_PACK" },
]);

/** Labels whose value depends on the build moment; the check tests their shape only. */
const BUILD_MOMENT = new Set([
  "org.opencontainers.image.created",
  "org.atlas.build",
]);

/** The label values of one build: A4 key to string. */
export function labelValues(facts, { created, pack }) {
  return {
    "org.opencontainers.image.version": facts.version,
    "org.opencontainers.image.revision": facts.commit,
    "org.opencontainers.image.created": created,
    "org.opencontainers.image.source": facts.source,
    "org.atlas.build": facts.build,
    "org.atlas.pack-contract": `${facts.packContract.oldest}-${facts.packContract.current}`,
    "org.atlas.schema": String(facts.schema),
    "org.atlas.pack": pack,
  };
}

/** `docker build` arguments (`--build-arg NAME=value`) that set every A4 label. */
export function labelBuildArgs(facts, options) {
  const values = labelValues(facts, options);
  return A4_LABELS.flatMap(({ label, arg }) => [
    "--build-arg",
    `${arg}=${values[label]}`,
  ]);
}

/**
 * The release facts a local build carries: edge channel, the checkout's HEAD, the
 * origin remote, build time now.
 */
export function localBuildLabels(cwd = process.cwd(), now = new Date()) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const facts = releaseFacts({
    channel: "edge",
    commit: git("rev-parse", "HEAD"),
    remote: git("remote", "get-url", "origin"),
    now,
  });
  return { facts, created: now.toISOString(), pack: resolvePackId().id };
}

/** The build (date name) pattern, read from the release manifest schema so the two cannot differ. */
export const BUILD_PATTERN = new RegExp(
  JSON.parse(
    readFileSync(
      new URL("../schema/release-manifest.v1.json", import.meta.url),
      "utf8",
    ),
  ).properties.build.pattern,
);

/** The created placeholder the Dockerfiles carry when no build argument is passed. */
export const CREATED_PLACEHOLDER = "1970-01-01T00:00:00Z";

const SHAPES = {
  "org.opencontainers.image.version": [
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/,
    "a semantic version",
  ],
  "org.opencontainers.image.revision": [
    /^[0-9a-f]{40}$/,
    "a full 40-hex commit",
  ],
  "org.opencontainers.image.created": [
    {
      test: (v) =>
        /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) && v !== CREATED_PLACEHOLDER,
    },
    "a real UTC build time (not the epoch placeholder)",
  ],
  "org.opencontainers.image.source": [
    /^https:\/\/[^\s/]+\/\S+$/,
    "an https repository URL",
  ],
  "org.atlas.build": [BUILD_PATTERN, "a date name 1.<yymmdd>.<hhmmss>"],
  "org.atlas.pack-contract": [/^\d+-\d+$/, "a range like 1-2"],
  "org.atlas.schema": [/^\d+$/, "an integer"],
  "org.atlas.pack": [/^[a-z0-9][a-z0-9-]*$/, "a pack id"],
};

/**
 * Check the labels of one `docker image inspect` result.
 * @param {unknown} inspect Parsed `docker image inspect` JSON (an array of one image).
 * @param {{facts?: object, pack?: string}} [expected]
 *   With `facts`, every label except the build moment must equal what releaseFacts says.
 * @returns {string[]} Problems; empty when every label is present and valid.
 */
export function checkImageLabels(inspect, expected = {}) {
  const image = Array.isArray(inspect) ? inspect[0] : inspect;
  const labels = image?.Config?.Labels ?? {};
  const problems = [];
  for (const { label } of A4_LABELS) {
    const value = labels[label];
    if (value === undefined) problems.push(`${label}: missing`);
    else if (typeof value !== "string" || value.trim() === "")
      problems.push(`${label}: empty`);
  }
  if (problems.length) return problems;
  for (const { label } of A4_LABELS) {
    const [pattern, hint] = SHAPES[label];
    if (!pattern.test(labels[label]))
      problems.push(
        `${label}: ${JSON.stringify(labels[label])} is not ${hint}`,
      );
  }
  if (expected.facts && !problems.length) {
    const want = labelValues(expected.facts, {
      created: labels["org.opencontainers.image.created"],
      pack: expected.pack ?? labels["org.atlas.pack"],
    });
    for (const { label } of A4_LABELS) {
      if (!BUILD_MOMENT.has(label) && labels[label] !== want[label])
        problems.push(
          `${label}: ${JSON.stringify(labels[label])} differs from release facts ${JSON.stringify(want[label])}`,
        );
    }
  }
  return problems;
}

/**
 * Check the local test images. Every dependency is injectable so the exit-code mapping runs
 * without docker.
 * @returns {number} 0 every label present and valid, 1 a label problem, 2 NOT RUN (docker,
 *   an image, the origin remote or the inspect output is unavailable); never a silent pass.
 */
export function run({
  dockerVersion = () =>
    spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], {
      encoding: "utf8",
      timeout: 30000,
    }).status === 0,
  inspectImage = (tag) => {
    const result = spawnSync("docker", ["image", "inspect", tag], {
      encoding: "utf8",
      timeout: 60000,
    });
    return result.status === 0 ? result.stdout : null;
  },
  buildFacts = localBuildLabels,
  tags = localImageTags,
  out = console.log,
  err = console.error,
} = {}) {
  if (!dockerVersion()) {
    err("image:labels NOT RUN: docker is not available.");
    return 2;
  }
  let facts;
  let pack;
  try {
    ({ facts, pack } = buildFacts());
  } catch (error) {
    err(`image:labels NOT RUN: release facts unavailable: ${error.message}`);
    return 2;
  }
  let failed = false;
  let notRun = false;
  for (const kind of ["managed", "ops", "render", "builder"]) {
    const tag = tags()[kind];
    const raw = inspectImage(tag);
    if (raw === null) {
      err(
        `image:labels NOT RUN for ${kind}: image ${tag} is absent (build it with pnpm image:${kind}).`,
      );
      notRun = true;
      continue;
    }
    let inspect;
    try {
      inspect = JSON.parse(raw);
    } catch (error) {
      err(
        `image:labels NOT RUN for ${kind}: docker image inspect gave no JSON (${error.message}).`,
      );
      notRun = true;
      continue;
    }
    out(`${kind} (${tag}):`);
    out(JSON.stringify(inspect?.[0]?.Config?.Labels ?? null, null, 2));
    // The images are built from HEAD; a revision from another commit is a stale image.
    // The builder carries only the neutral pack, whatever pack the host resolves.
    const problems = checkImageLabels(inspect, {
      facts,
      pack: kind === "builder" ? BUILDER_PACK : pack,
    });
    if (problems.length) {
      failed = true;
      for (const p of problems) err(`FAIL ${kind}: ${p}`);
    } else out(`OK ${kind}: every A4 label present and valid.`);
  }
  return failed ? 1 : notRun ? 2 : 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = run();
}
