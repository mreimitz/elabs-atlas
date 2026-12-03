import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { IMAGE_ORDER } from "../release/manifest.mjs";
import {
  checkRegistry,
  compareVersions,
  dockerRunner,
  main,
  parseArgs,
  pushRelease,
  registrySaysAbsent,
  tagPlan,
} from "../release/push.mjs";

const script = fileURLToPath(new URL("../release/push.mjs", import.meta.url));
const commit = "0123456789abcdef0123456789abcdef01234567";
const sha = "sha-0123456789ab";
const registry = "registry.example.test:5000/atlas-team";
const digestOf = (image) =>
  `sha256:${(image.length.toString(16) + "a".repeat(64)).slice(0, 64)}`;
const DIGESTS = Object.fromEntries(
  IMAGE_ORDER.map((image) => [image, digestOf(image)]),
);
const labels = (version) =>
  JSON.stringify({
    "org.opencontainers.image.version": version,
    "org.opencontainers.image.revision": commit,
  });

function refused(fn, code) {
  assert.throws(fn, (error) => error instanceof Error && error.code === code);
}

/**
 * A fake docker that records every call. `remote` maps a registry ref to the version its
 * image carries; a tag missing from it answers "not found". `fail` maps a ref to stderr.
 * `platforms` maps a ref to its [linux/amd64, linux/arm64] version labels. `drift` maps a ref
 * to the digest `imagetools create` lands it on instead of the one asked for.
 */
/** The ref a `buildx imagetools create` call tags. */
const tagOf = (args) =>
  args.includes("--tag") ? args[args.indexOf("--tag") + 1] : "";
const WRAPPED_INDEX = "sha256:" + "d".repeat(64);

function fakeDocker({
  version,
  remote = {},
  fail = {},
  local = {},
  platforms = {},
  drift = {},
} = {}) {
  const calls = [];
  const tags = new Map(
    Object.entries(remote).map(([ref, v]) => [
      ref,
      { version: v, digest: "sha256:" + "f".repeat(64) },
    ]),
  );
  const runner = (args) => {
    assert.ok(Array.isArray(args), "docker args are an argv array");
    for (const arg of args) assert.equal(typeof arg, "string");
    calls.push(args);
    const [a, b, c] = args;
    const ref = args.at(-1);
    if (a === "image" && b === "inspect") {
      return { status: 0, stdout: local[ref] ?? labels(version), stderr: "" };
    }
    if (a === "buildx" && b === "imagetools" && c === "inspect") {
      if (fail[ref]) return { status: 1, stdout: "", stderr: fail[ref] };
      const found = tags.get(ref);
      if (!found)
        return { status: 1, stdout: "", stderr: `ERROR: ${ref}: not found` };
      if (args[4] === "{{json .Manifest}}")
        return {
          status: 0,
          stdout: JSON.stringify({ schemaVersion: 2, digest: found.digest }),
          stderr: "",
        };
      const [amd64, arm64] = platforms[ref] ?? [found.version, found.version];
      return {
        status: 0,
        stdout: JSON.stringify({
          "linux/amd64": {
            config: {
              Labels: { "org.opencontainers.image.version": amd64 },
            },
          },
          "linux/arm64": {
            config: {
              Labels: { "org.opencontainers.image.version": arm64 },
            },
          },
        }),
        stderr: "",
      };
    }
    if (a === "tag") return { status: 0, stdout: "", stderr: "" };
    if (a === "push") {
      const image = ref.slice(registry.length + 1).split(":")[0];
      tags.set(ref, { version, digest: DIGESTS[image] });
      return { status: 0, stdout: `digest: ${DIGESTS[image]}`, stderr: "" };
    }
    if (a === "buildx" && b === "imagetools" && c === "create") {
      const [repo, digest] = ref.split("@");
      const image = repo.slice(registry.length + 1);
      assert.equal(digest, DIGESTS[image]);
      const target = tagOf(args);
      // Like buildx: one source that is a single-platform manifest (what `docker push`
      // stores) is wrapped in a new index with another digest unless --prefer-index=false.
      const landed = args.includes("--prefer-index=false")
        ? digest
        : WRAPPED_INDEX;
      tags.set(target, { version, digest: drift[target] ?? landed });
      return { status: 0, stdout: "", stderr: "" };
    }
    throw new Error(`unexpected docker call ${JSON.stringify(args)}`);
  };
  return { calls, runner };
}

const localInspect = (image) => [
  "image",
  "inspect",
  "--format",
  "{{json .Config.Labels}}",
  `${image}:${sha}`,
];
const manifestInspect = (ref) => [
  "buildx",
  "imagetools",
  "inspect",
  "--format",
  "{{json .Manifest}}",
  ref,
];
const imageInspect = (ref) => [
  "buildx",
  "imagetools",
  "inspect",
  "--format",
  "{{json .Image}}",
  ref,
];
const create = (ref, image) => [
  "buildx",
  "imagetools",
  "create",
  "--prefer-index=false",
  "--tag",
  ref,
  `${registry}/${image}@${DIGESTS[image]}`,
];
const writes = (calls) =>
  calls.filter(
    (args) => args[0] === "tag" || args[0] === "push" || args[2] === "create",
  );

test("a stable release has the fixed X.Y.Z tag and moves X.Y, X and stable", () => {
  const images = IMAGE_ORDER.map((image) => ({
    image,
    fixed: ["1.4.2"],
    moving: ["1.4", "1", "stable"],
  }));
  assert.deepEqual(tagPlan({ channel: "stable", version: "1.4.2", commit }), {
    channel: "stable",
    version: "1.4.2",
    commit,
    images,
  });
});

test("a release candidate has the fixed X.Y.Z-rc.N tag and moves rc", () => {
  const images = IMAGE_ORDER.map((image) => ({
    image,
    fixed: ["1.5.0-rc.1"],
    moving: ["rc"],
  }));
  assert.deepEqual(tagPlan({ channel: "rc", version: "1.5.0-rc.1", commit }), {
    channel: "rc",
    version: "1.5.0-rc.1",
    commit,
    images,
  });
});

test("an edge build has only the fixed sha tag and moves edge", () => {
  const images = IMAGE_ORDER.map((image) => ({
    image,
    fixed: [sha],
    moving: ["edge"],
  }));
  const expected = {
    channel: "edge",
    version: "0.0.0-edge.0123456789ab",
    commit,
    images,
  };
  assert.deepEqual(tagPlan({ channel: "edge", commit }), expected);
  assert.deepEqual(
    tagPlan({ channel: "edge", version: "0.0.0-edge.0123456789ab", commit }),
    expected,
  );
});

test("a version that does not match its channel or commit is refused", () => {
  const plan =
    (channel, version, c = commit) =>
    () =>
      tagPlan({ channel, version, commit: c });
  refused(plan("stable", "1.5.0-rc.1"), "push_version_channel_mismatch");
  refused(plan("rc", "1.4.2"), "push_version_channel_mismatch");
  refused(plan("edge", "1.4.2"), "push_version_channel_mismatch");
  refused(
    plan("stable", "0.0.0-edge.0123456789ab"),
    "push_version_channel_mismatch",
  );
  refused(plan("stable", undefined), "push_version_channel_mismatch");
  refused(plan("rc", undefined), "push_version_channel_mismatch");
  refused(plan("edge", "0.0.0-edge.ffffffffffff"), "push_version_invalid");
  refused(plan("stable", "1.4"), "release_package_version_invalid");
  refused(plan("stable", "01.4.2"), "release_package_version_invalid");
  refused(plan("rc", "1.5.0-rc.0"), "release_rc_invalid");
  refused(plan("nightly", "1.4.2"), "release_channel_invalid");
  refused(plan("stable", "1.4.2", "0123"), "release_commit_invalid");
});

/** Every docker call of a stable 1.4.2 release with no moving tag in the registry yet. */
function stable142Calls() {
  const ref = (image, tag) => `${registry}/${image}:${tag}`;
  return [
    ...IMAGE_ORDER.map(localInspect),
    ...IMAGE_ORDER.map((image) => manifestInspect(ref(image, "1.4.2"))),
    ...IMAGE_ORDER.flatMap((image) =>
      ["1.4", "1", "stable"].map((tag) => imageInspect(ref(image, tag))),
    ),
    ...IMAGE_ORDER.flatMap((image) => [
      ["tag", `${image}:${sha}`, ref(image, "1.4.2")],
      ["push", ref(image, "1.4.2")],
      manifestInspect(ref(image, "1.4.2")),
    ]),
    ...IMAGE_ORDER.flatMap((image) =>
      ["1.4", "1", "stable"].flatMap((tag) => [
        create(ref(image, tag), image),
        manifestInspect(ref(image, tag)),
      ]),
    ),
  ];
}

test("a full stable release pushes every fixed tag before any moving tag, by digest", () => {
  const fake = fakeDocker({ version: "1.4.2" });
  const result = pushRelease({
    channel: "stable",
    version: "1.4.2",
    commit,
    registry,
    runner: fake.runner,
  });
  assert.deepEqual(fake.calls, stable142Calls());
  assert.deepEqual(result.digests, DIGESTS);
  assert.deepEqual(result.skipped, []);
  const movingAt = writes(fake.calls).findIndex((args) =>
    /:(1\.4|1|stable)$/.test(tagOf(args)),
  );
  const lastFixedAt = writes(fake.calls).findLastIndex(
    (args) => args[0] === "push" || /:1\.4\.2$/.test(tagOf(args)),
  );
  assert.ok(
    lastFixedAt < movingAt,
    "every fixed tag precedes the first moving tag",
  );
});

test("an existing fixed tag refuses the whole release with zero pushes", () => {
  const taken = `${registry}/atlas-render:1.4.2`;
  const fake = fakeDocker({
    version: "1.4.2",
    remote: { [taken]: "1.4.2" },
  });
  refused(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.4.2",
        commit,
        registry,
        runner: fake.runner,
      }),
    "push_fixed_tag_exists",
  );
  assert.deepEqual(fake.calls, [
    ...IMAGE_ORDER.map(localInspect),
    ...IMAGE_ORDER.map((image) =>
      manifestInspect(`${registry}/${image}:1.4.2`),
    ),
  ]);
  assert.deepEqual(writes(fake.calls), []);
});

test("an existing sha tag refuses an edge build of the same commit with zero pushes", () => {
  const taken = `${registry}/atlas-builder:${sha}`;
  const fake = fakeDocker({
    version: "0.0.0-edge.0123456789ab",
    remote: { [taken]: "0.0.0-edge.0123456789ab" },
  });
  refused(
    () =>
      pushRelease({ channel: "edge", commit, registry, runner: fake.runner }),
    "push_fixed_tag_exists",
  );
  assert.deepEqual(fake.calls, [
    ...IMAGE_ORDER.map(localInspect),
    ...IMAGE_ORDER.map((image) =>
      manifestInspect(`${registry}/${image}:${sha}`),
    ),
  ]);
});

test("a stable release of a commit that already had an edge build never touches its sha tag", () => {
  // Contract A2: sha-<12 hex> belongs to edge. The commit's edge build already holds it,
  // with another digest; the stable release of the same commit must still go through.
  for (const { fixed, moving } of tagPlan({
    channel: "stable",
    version: "1.4.2",
    commit,
  }).images) {
    assert.ok(
      ![...fixed, ...moving].includes(sha),
      "no sha tag in a stable plan",
    );
  }
  const remote = Object.fromEntries(
    IMAGE_ORDER.map((image) => [
      `${registry}/${image}:${sha}`,
      "0.0.0-edge.0123456789ab",
    ]),
  );
  const fake = fakeDocker({ version: "1.4.2", remote });
  const result = pushRelease({
    channel: "stable",
    version: "1.4.2",
    commit,
    registry,
    runner: fake.runner,
  });
  assert.deepEqual(fake.calls, stable142Calls());
  assert.deepEqual(result.digests, DIGESTS);
});

test("the CLI exits 1 and pushes nothing when a fixed tag exists", () => {
  const taken = `${registry}/atlas:1.5.0-rc.1`;
  const fake = fakeDocker({
    version: "1.5.0-rc.1",
    remote: { [taken]: "1.5.0-rc.1" },
  });
  let out = "";
  let err = "";
  const code = main(
    [
      "--channel",
      "rc",
      "--version",
      "1.5.0-rc.1",
      "--commit",
      commit,
      "--registry",
      registry,
    ],
    { runner: fake.runner, out: (s) => (out += s), err: (s) => (err += s) },
  );
  assert.equal(code, 1);
  assert.equal(out, "");
  assert.match(err, /already has .*atlas:1\.5\.0-rc\.1/);
  assert.deepEqual(writes(fake.calls), []);
});

test("a moving minor, major or stable tag never moves backwards; it is skipped", () => {
  // Releasing 1.3.9 while 1.3 is at 1.3.8 and 1 and stable are at 1.4.2: only 1.3 moves.
  const remote = {};
  for (const image of IMAGE_ORDER) {
    remote[`${registry}/${image}:1.3`] = "1.3.8";
    remote[`${registry}/${image}:1`] = "1.4.2";
    remote[`${registry}/${image}:stable`] = "1.4.2";
  }
  const fake = fakeDocker({ version: "1.3.9", remote });
  const lines = [];
  const result = pushRelease({
    channel: "stable",
    version: "1.3.9",
    commit,
    registry,
    runner: fake.runner,
    log: (line) => lines.push(line),
  });
  assert.deepEqual(
    result.skipped,
    IMAGE_ORDER.flatMap((image) => [
      { image, tag: "1", current: "1.4.2" },
      { image, tag: "stable", current: "1.4.2" },
    ]),
  );
  assert.deepEqual(
    result.moving,
    IMAGE_ORDER.map((image) => `${registry}/${image}:1.3`),
  );
  assert.deepEqual(
    writes(fake.calls).filter((args) => args[2] === "create"),
    IMAGE_ORDER.map((image) => create(`${registry}/${image}:1.3`, image)),
  );
  assert.equal(
    lines.filter((line) => line.startsWith("Skipped")).length,
    IMAGE_ORDER.length * 2,
  );
});

test("a moving minor tag pointing at a newer patch is skipped, an older one moves", () => {
  const remote = {};
  for (const image of IMAGE_ORDER) {
    remote[`${registry}/${image}:1.4`] = image === "atlas" ? "1.4.5" : "1.4.1";
  }
  const fake = fakeDocker({ version: "1.4.2", remote });
  const result = pushRelease({
    channel: "stable",
    version: "1.4.2",
    commit,
    registry,
    runner: fake.runner,
  });
  assert.deepEqual(result.skipped, [
    { image: "atlas", tag: "1.4", current: "1.4.5" },
  ]);
  assert.deepEqual(result.moving, [
    `${registry}/atlas:1`,
    `${registry}/atlas:stable`,
    ...IMAGE_ORDER.slice(1).flatMap((image) =>
      ["1.4", "1", "stable"].map((tag) => `${registry}/${image}:${tag}`),
    ),
  ]);
});

test("rc never moves back to an older candidate", () => {
  const remote = Object.fromEntries(
    IMAGE_ORDER.map((image) => [`${registry}/${image}:rc`, "1.5.0-rc.2"]),
  );
  const fake = fakeDocker({ version: "1.5.0-rc.1", remote });
  const result = pushRelease({
    channel: "rc",
    version: "1.5.0-rc.1",
    commit,
    registry,
    runner: fake.runner,
  });
  assert.deepEqual(result.moving, []);
  assert.deepEqual(
    result.skipped,
    IMAGE_ORDER.map((image) => ({ image, tag: "rc", current: "1.5.0-rc.2" })),
  );
});

test("a moving tag without a readable version refuses before any push", () => {
  const fake = fakeDocker({
    version: "1.4.2",
    remote: { [`${registry}/atlas-ops:stable`]: undefined },
  });
  refused(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.4.2",
        commit,
        registry,
        runner: fake.runner,
      }),
    "push_moving_tag_unreadable",
  );
  assert.deepEqual(writes(fake.calls), []);
});

test("a registry read that fails for another reason than not found refuses before any push", () => {
  const fake = fakeDocker({
    version: "1.4.2",
    fail: { [`${registry}/atlas-builder:1.4.2`]: "ERROR: 401 Unauthorized" },
  });
  refused(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.4.2",
        commit,
        registry,
        runner: fake.runner,
      }),
    "push_step_failed",
  );
  assert.deepEqual(writes(fake.calls), []);
});

test("a local image with another version or commit refuses before any registry call", () => {
  const fake = fakeDocker({
    version: "1.4.2",
    local: { [`atlas-render:${sha}`]: labels("1.4.1") },
  });
  refused(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.4.2",
        commit,
        registry,
        runner: fake.runner,
      }),
    "push_source_mismatch",
  );
  assert.deepEqual(fake.calls, IMAGE_ORDER.slice(0, 3).map(localInspect));
});

test("an edge build pushes sha tags, then moves edge without reading it", () => {
  const fake = fakeDocker({ version: "0.0.0-edge.0123456789ab" });
  const sources = { atlas: "local-atlas:dev" };
  const result = pushRelease({
    channel: "edge",
    commit,
    registry,
    sourceTags: sources,
    runner: fake.runner,
  });
  const ref = (image, tag) => `${registry}/${image}:${tag}`;
  const source = (image) => sources[image] ?? `${image}:${sha}`;
  assert.deepEqual(fake.calls, [
    ...IMAGE_ORDER.map((image) => [
      "image",
      "inspect",
      "--format",
      "{{json .Config.Labels}}",
      source(image),
    ]),
    ...IMAGE_ORDER.map((image) => manifestInspect(ref(image, sha))),
    ...IMAGE_ORDER.flatMap((image) => [
      ["tag", source(image), ref(image, sha)],
      ["push", ref(image, sha)],
      manifestInspect(ref(image, sha)),
    ]),
    ...IMAGE_ORDER.flatMap((image) => [
      create(ref(image, "edge"), image),
      manifestInspect(ref(image, "edge")),
    ]),
  ]);
  assert.deepEqual(result.digests, DIGESTS);
});

test("a dry run reads the registry and writes nothing", () => {
  const fake = fakeDocker({ version: "1.5.0-rc.1" });
  const result = pushRelease({
    channel: "rc",
    version: "1.5.0-rc.1",
    commit,
    registry,
    dryRun: true,
    runner: fake.runner,
  });
  assert.deepEqual(writes(fake.calls), []);
  assert.equal(result.dryRun, true);
  assert.deepEqual(
    result.moving,
    IMAGE_ORDER.map((image) => `${registry}/${image}:rc`),
  );
});

test("the CLI prints one JSON line of digests, the manifest --digests input", () => {
  const fake = fakeDocker({ version: "1.4.2" });
  let out = "";
  let err = "";
  const code = main(
    [
      "--channel",
      "stable",
      "--version",
      "1.4.2",
      "--commit",
      commit,
      "--registry",
      registry,
    ],
    { runner: fake.runner, out: (s) => (out += s), err: (s) => (err += s) },
  );
  assert.equal(code, 0, err);
  assert.equal(out, `${JSON.stringify(DIGESTS)}\n`);
});

test("no registry is assumed: a missing or implicit registry is refused with zero docker calls", () => {
  const fake = fakeDocker({ version: "1.4.2" });
  for (const value of [undefined, "", null]) {
    refused(
      () =>
        pushRelease({
          channel: "stable",
          version: "1.4.2",
          commit,
          registry: value,
          runner: fake.runner,
        }),
      "push_registry_missing",
    );
  }
  for (const value of [
    "acme/atlas",
    "https://registry.example.test/atlas",
    "registry.example.test",
    "registry.example.test/",
    "registry.example.test/Atlas",
    "-registry.example.test/atlas",
    "registry.example.test:0/atlas",
    "registry.example.test/atlas team",
  ]) {
    refused(
      () =>
        pushRelease({
          channel: "stable",
          version: "1.4.2",
          commit,
          registry: value,
          runner: fake.runner,
        }),
      "push_registry_invalid",
    );
  }
  assert.deepEqual(fake.calls, []);
  assert.equal(checkRegistry("localhost/atlas"), "localhost/atlas");
  assert.equal(
    checkRegistry("localhost:5000/team/atlas"),
    "localhost:5000/team/atlas",
  );
  assert.equal(
    checkRegistry("registry.example.test/team"),
    "registry.example.test/team",
  );
});

test("the default runner calls docker with an argv array and no shell", () => {
  const seen = [];
  const spawn = (...args) => {
    seen.push(args);
    return { status: 0, stdout: "ok", stderr: "" };
  };
  const result = dockerRunner(
    ["push", "registry.example.test/team/atlas:1.4.2"],
    { spawn },
  );
  assert.deepEqual(seen, [
    [
      "docker",
      ["push", "registry.example.test/team/atlas:1.4.2"],
      { encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"] },
    ],
  ]);
  assert.deepEqual(result, { status: 0, stdout: "ok", stderr: "" });
});

test("the push script names no registry and builds no shell string", () => {
  const source = readFileSync(script, "utf8");
  assert.doesNotMatch(
    source,
    /ghcr\.io|docker\.io|azurecr\.io|quay\.io|gcr\.io|ecr\./,
  );
  const imports = [
    ...source.matchAll(/import \{([^}]*)\} from "node:child_process"/g),
  ].map((match) => match[1].trim());
  assert.deepEqual(imports, ["spawnSync"]);
  assert.doesNotMatch(source, /child_process"\)|shell:\s*true/);
  assert.doesNotMatch(source, /["']login["']/);
});

test("semantic versions compare by precedence", () => {
  assert.equal(compareVersions("1.4.5", "1.4.2"), 1);
  assert.equal(compareVersions("1.4.2", "1.4.2"), 0);
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.5.0-rc.1", "1.5.0"), -1);
  assert.equal(compareVersions("1.5.0-rc.10", "1.5.0-rc.9"), 1);
  assert.equal(compareVersions("1.4.2", "unknown"), null);
});

test("parseArgs reads repeated source tags and the dry-run switch", () => {
  assert.deepEqual(
    parseArgs([
      "--channel",
      "edge",
      "--registry",
      registry,
      "--commit",
      commit,
      "--source-tag",
      "atlas=a:1",
      "--source-tag",
      "atlas-ops=b:1",
      "--dry-run",
    ]),
    {
      channel: "edge",
      registry,
      commit,
      sourceTags: { atlas: "a:1", "atlas-ops": "b:1" },
      dryRun: true,
    },
  );
});

test("wrong usage exits 2 before docker is called", () => {
  const base = [
    "--channel",
    "stable",
    "--version",
    "1.4.2",
    "--commit",
    commit,
  ];
  const cases = [
    [],
    base,
    [...base, "--registry"],
    [...base, "--registry", registry, "--bogus", "x"],
    ["--channel", "nightly", "--commit", commit, "--registry", registry],
    ["--channel", "stable", "--commit", commit, "--registry", registry],
    ["--channel", "edge", "--registry", registry],
    [...base, "--registry", registry, "--channel", "rc"],
    [...base, "--registry", registry, "--source-tag", "atlas"],
    [...base, "--registry", registry, "--dry-run", "--dry-run"],
  ];
  for (const argv of cases) {
    const fake = fakeDocker({ version: "1.4.2" });
    let err = "";
    const code = main(argv, {
      runner: fake.runner,
      out: () => {},
      err: (s) => (err += s),
    });
    assert.equal(code, 2, `exit 2 for ${JSON.stringify(argv)}`);
    assert.match(err, /Usage: node scripts\/release\/push\.mjs/);
    assert.deepEqual(fake.calls, []);
  }
  const child = spawnSync(process.execPath, [script, ...base], {
    encoding: "utf8",
  });
  assert.equal(child.status, 2);
  assert.match(child.stderr, /--registry is required/);
  assert.equal(child.stdout, "");
});

test("a credential-helper failure is not read as an absent fixed tag; it refuses with zero writes", () => {
  const helper =
    'ERROR: error getting credentials - err: exec: "docker-credential-desktop": executable file not found in $PATH, out: ``';
  const fake = fakeDocker({
    version: "1.4.2",
    fail: { [`${registry}/atlas:1.4.2`]: helper },
  });
  refused(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.4.2",
        commit,
        registry,
        runner: fake.runner,
      }),
    "push_step_failed",
  );
  assert.deepEqual(fake.calls, [
    ...IMAGE_ORDER.map(localInspect),
    manifestInspect(`${registry}/atlas:1.4.2`),
  ]);
  assert.deepEqual(writes(fake.calls), []);
});

test("only the registry's answer for that exact ref counts as absent", () => {
  const ref = `${registry}/atlas:1.4.2`;
  assert.equal(registrySaysAbsent(`ERROR: ${ref}: not found`, ref), true);
  assert.equal(
    registrySaysAbsent(`WARNING: x\nERROR: ${ref}: not found\n`, ref),
    true,
  );
  assert.equal(
    registrySaysAbsent(
      `ERROR: ${ref}: manifest unknown: manifest unknown`,
      ref,
    ),
    true,
  );
  assert.equal(
    registrySaysAbsent(`ERROR: ${registry}/atlas:1.4.1: not found`, ref),
    false,
  );
  assert.equal(registrySaysAbsent("ERROR: not found", ref), false);
  assert.equal(
    registrySaysAbsent(
      `ERROR: ${ref}: not found\nerror getting credentials: executable file not found in $PATH`,
      ref,
    ),
    false,
  );
  assert.equal(
    registrySaysAbsent(`ERROR: ${ref}: 401 Unauthorized: not found`, ref),
    false,
  );
  assert.equal(registrySaysAbsent("", ref), false);
});

test("a local image with the right version but another commit refuses before any registry call", () => {
  const other = "fedcba9876543210fedcba9876543210fedcba98";
  const fake = fakeDocker({
    version: "1.4.2",
    local: {
      [`atlas-ops:${sha}`]: JSON.stringify({
        "org.opencontainers.image.version": "1.4.2",
        "org.opencontainers.image.revision": other,
      }),
    },
  });
  refused(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.4.2",
        commit,
        registry,
        runner: fake.runner,
      }),
    "push_source_mismatch",
  );
  assert.deepEqual(fake.calls, IMAGE_ORDER.slice(0, 2).map(localInspect));
});

test("a moving tag that lands on another digest refuses the release", () => {
  const drifted = `${registry}/atlas-ops:1`;
  const fake = fakeDocker({
    version: "1.4.2",
    drift: { [drifted]: "sha256:" + "e".repeat(64) },
  });
  refused(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.4.2",
        commit,
        registry,
        runner: fake.runner,
      }),
    "push_digest_mismatch",
  );
  const all = stable142Calls();
  const stop = all.findIndex(
    (args) => JSON.stringify(args) === JSON.stringify(manifestInspect(drifted)),
  );
  assert.ok(stop > 0);
  assert.deepEqual(fake.calls, all.slice(0, stop + 1));
});

test("a release candidate pushed from the local store moves rc onto the pushed digest, copied as-is", () => {
  // Live proof 2026-11-29: without --prefer-index=false buildx wrapped the pushed manifest in
  // a new index, rc landed on another digest and the release was refused.
  const fake = fakeDocker({ version: "1.5.0-rc.1" });
  const result = pushRelease({
    channel: "rc",
    version: "1.5.0-rc.1",
    commit,
    registry,
    runner: fake.runner,
  });
  assert.deepEqual(result.digests, DIGESTS);
  const creates = fake.calls.filter((args) => args[2] === "create");
  assert.deepEqual(
    creates,
    IMAGE_ORDER.map((image) => create(`${registry}/${image}:rc`, image)),
  );
  for (const args of creates) assert.ok(args.includes("--prefer-index=false"));
});

test("every tag move of a stable release copies its single source as-is", () => {
  const fake = fakeDocker({ version: "1.4.2" });
  pushRelease({
    channel: "stable",
    version: "1.4.2",
    commit,
    registry,
    runner: fake.runner,
  });
  const creates = fake.calls.filter((args) => args[2] === "create");
  assert.equal(creates.length, IMAGE_ORDER.length * 3);
  for (const args of creates) {
    assert.equal(args[3], "--prefer-index=false");
    assert.equal(
      args.length,
      7,
      "one source only, so the copy is byte for byte",
    );
  }
});

test("a moving tag whose platforms carry different versions refuses before any push", () => {
  const split = `${registry}/atlas:stable`;
  const fake = fakeDocker({
    version: "1.4.2",
    remote: { [split]: "1.4.1" },
    platforms: { [split]: ["1.4.1", "1.4.5"] },
  });
  refused(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.4.2",
        commit,
        registry,
        runner: fake.runner,
      }),
    "push_moving_tag_unreadable",
  );
  assert.deepEqual(fake.calls, [
    ...IMAGE_ORDER.map(localInspect),
    ...IMAGE_ORDER.map((image) =>
      manifestInspect(`${registry}/${image}:1.4.2`),
    ),
    imageInspect(`${registry}/atlas:1.4`),
    imageInspect(`${registry}/atlas:1`),
    imageInspect(split),
  ]);
});
