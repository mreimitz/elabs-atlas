// DG-391 D2: scripts/release/build-images.mjs (step 3 of contract A7) and the multi-platform
// source mode of scripts/release/push.mjs. Every docker and git call goes through a fake
// runner; nothing here starts docker, builds or pushes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildImages,
  main,
  onThisMachine,
  parseArgs,
  processRunner,
} from "../release/build-images.mjs";
import { IMAGE_ORDER } from "../release/manifest.mjs";
import { main as pushMain, pushRelease } from "../release/push.mjs";
import { releaseFacts } from "../release/version.mjs";

const script = fileURLToPath(
  new URL("../release/build-images.mjs", import.meta.url),
);
const commit = "0123456789abcdef0123456789abcdef01234567";
const sha = "sha-0123456789ab";
const remote = "git@github.example.test:example/atlas.git";
const now = new Date("2026-11-24T08:09:10.000Z");
const created = "2026-11-24T08:09:10.000Z";
const staging = "127.0.0.1:5999/dg391-staging";
const builderName = "atlas-release-feedc0de";

const facts = (channel, packageVersion, rc) =>
  releaseFacts({ channel, commit, packageVersion, rc, now, remote });

/** The eight A4 build arguments, written out by hand (contract A4). */
function labelArgs(f) {
  return [
    "--build-arg",
    `ATLAS_VERSION=${f.version}`,
    "--build-arg",
    `ATLAS_COMMIT=${commit}`,
    "--build-arg",
    `ATLAS_CREATED=${created}`,
    "--build-arg",
    "ATLAS_SOURCE=https://github.example.test/example/atlas",
    "--build-arg",
    `ATLAS_BUILD=${f.build}`,
    "--build-arg",
    `ATLAS_PACK_CONTRACT=${f.packContract.oldest}-${f.packContract.current}`,
    "--build-arg",
    `ATLAS_SCHEMA=${f.schema}`,
    "--build-arg",
    "ATLAS_PACK=neutral",
  ];
}

/** The A4 labels an image built from these facts carries. */
function labelsOf(f) {
  return {
    "org.opencontainers.image.version": f.version,
    "org.opencontainers.image.revision": commit,
    "org.opencontainers.image.created": created,
    "org.opencontainers.image.source":
      "https://github.example.test/example/atlas",
    "org.atlas.build": f.build,
    "org.atlas.pack-contract": `${f.packContract.oldest}-${f.packContract.current}`,
    "org.atlas.schema": String(f.schema),
    "org.atlas.pack": "neutral",
  };
}

/**
 * A fake runner. `fail` maps "docker <args...>" prefixes to stderr; `labels` overrides the
 * labels one local image reports; `index` overrides one staging index.
 */
function fakeRunner({
  packageVersion,
  f,
  head = commit,
  dirty = "",
  fail = {},
  labels = {},
  index = {},
}) {
  const calls = [];
  const runner = (command, args, options = {}) => {
    assert.ok(Array.isArray(args), "argv array");
    for (const arg of args) assert.equal(typeof arg, "string");
    calls.push([command, args]);
    const key = [command, ...args].join(" ");
    for (const [prefix, stderr] of Object.entries(fail)) {
      if (key.startsWith(prefix)) return { status: 1, stdout: "", stderr };
    }
    if (command === "git") {
      assert.equal(options.capture, true);
      if (args[0] === "rev-parse") return { status: 0, stdout: `${head}\n` };
      if (args[0] === "status") return { status: 0, stdout: dirty };
      if (args[0] === "show")
        return {
          status: 0,
          stdout: JSON.stringify({ name: "x", version: packageVersion }),
        };
      if (args[0] === "remote") return { status: 0, stdout: `${remote}\n` };
    }
    if (command === "docker") {
      if (args[0] === "image" && args[1] === "inspect") {
        const image = args[2].split(":")[0];
        return {
          status: 0,
          stdout: JSON.stringify([
            { Config: { Labels: labels[image] ?? labelsOf(f) } },
          ]),
        };
      }
      if (args[0] === "buildx" && args[1] === "imagetools") {
        const ref = args.at(-1);
        const one = { config: { Labels: labelsOf(f) } };
        return {
          status: 0,
          stdout: JSON.stringify(
            index[ref] ?? { "linux/amd64": one, "linux/arm64": one },
          ),
        };
      }
      if (["buildx", "pull", "tag"].includes(args[0]))
        return { status: 0, stdout: "" };
    }
    throw new Error(`unexpected call ${key}`);
  };
  return { calls, runner };
}

const gitReads = () => [
  ["git", ["rev-parse", "HEAD"]],
  ["git", ["status", "--porcelain=v1", "--untracked-files=normal"]],
  ["git", ["show", `${commit}:package.json`]],
  ["git", ["remote", "get-url", "origin"]],
];

/** The build-only argv of each image after `buildx build <mode flags>`. */
function imageArgs(image, tag, f) {
  switch (image) {
    case "atlas":
      return ["--tag", tag, ...labelArgs(f), "."];
    case "atlas-ops":
      return ["--target", "ops", "--tag", tag, ...labelArgs(f), "."];
    case "atlas-render":
      return [
        "--file",
        "services/render/Dockerfile",
        "--tag",
        tag,
        ...labelArgs(f),
        ".",
      ];
    case "atlas-builder":
      return ["--target", "builder", "--tag", tag, ...labelArgs(f), "."];
    case "atlas-local":
      // DG-528: built on this release's own atlas (same registry prefix and tag), whose labels
      // it inherits; it takes no label arguments.
      return [
        "--file",
        "infra/local/Dockerfile",
        "--build-context",
        `runtime=docker-image://${tag.replace("/atlas-local:", "/atlas:").replace(/^atlas-local:/, "atlas:")}`,
        "--tag",
        tag,
        ".",
      ];
    case "atlas-convert":
      // DG-578: the convert service, with the same A4 label arguments as the others.
      return [
        "--file",
        "services/convert/Dockerfile",
        "--tag",
        tag,
        ...labelArgs(f),
        ".",
      ];
  }
  throw new Error(image);
}

const inspects = IMAGE_ORDER.map((image) => [
  "docker",
  ["image", "inspect", `${image}:${sha}`],
]);

test("below 1.0.0 the six images are built for one platform with --load, then read back", () => {
  const f = facts("stable", "0.4.0");
  const fake = fakeRunner({ packageVersion: "0.4.0", f });
  const result = buildImages({
    channel: "stable",
    runner: fake.runner,
    now,
    suffix: "feedc0de",
  });
  assert.deepEqual(fake.calls, [
    ...gitReads(),
    ...IMAGE_ORDER.map((image) => [
      "docker",
      ["buildx", "build", "--load", ...imageArgs(image, `${image}:${sha}`, f)],
    ]),
    ...inspects,
  ]);
  assert.deepEqual(result, {
    version: "0.4.0",
    build: f.build,
    created,
    commit,
    channel: "stable",
    multiPlatform: false,
    platforms: ["native"],
    staging: null,
    images: Object.fromEntries(
      IMAGE_ORDER.map((image) => [image, `${image}:${sha}`]),
    ),
    dryRun: false,
  });
});

test("from 1.0.0 a throwaway builder pushes linux/amd64 and linux/arm64 to staging, then is removed", () => {
  const f = facts("rc", "1.2.0", "3");
  const fake = fakeRunner({ packageVersion: "1.2.0", f });
  const result = buildImages({
    channel: "rc",
    rc: "3",
    stagingRegistry: staging,
    runner: fake.runner,
    now,
    suffix: "feedc0de",
  });
  assert.equal(result.version, "1.2.0-rc.3");
  assert.deepEqual(result.platforms, ["linux/amd64", "linux/arm64"]);
  assert.equal(result.staging, staging);
  assert.deepEqual(fake.calls, [
    ...gitReads(),
    [
      "docker",
      [
        "buildx",
        "create",
        "--name",
        builderName,
        "--driver",
        "docker-container",
        "--driver-opt",
        "network=host",
      ],
    ],
    ...IMAGE_ORDER.map((image) => [
      "docker",
      [
        "buildx",
        "build",
        "--builder",
        builderName,
        "--platform",
        "linux/amd64,linux/arm64",
        "--provenance=false",
        "--sbom=false",
        "--push",
        ...imageArgs(image, `${staging}/${image}:${sha}`, f),
      ],
    ]),
    ["docker", ["buildx", "rm", builderName]],
    ...IMAGE_ORDER.flatMap((image) => {
      const ref = `${staging}/${image}:${sha}`;
      return [
        [
          "docker",
          [
            "buildx",
            "imagetools",
            "inspect",
            "--format",
            "{{json .Image}}",
            ref,
          ],
        ],
        ["docker", ["pull", ref]],
        ["docker", ["tag", ref, `${image}:${sha}`]],
      ];
    }),
    ...inspects,
  ]);
});

test("DG-528: atlas-local is built after atlas, on atlas's own tag, in both modes", () => {
  for (const [packageVersion, stagingRegistry, prefix] of [
    ["0.4.0", undefined, ""],
    ["1.0.0", staging, `${staging}/`],
  ]) {
    const result = buildImages({
      channel: "stable",
      stagingRegistry,
      dryRun: true,
      runner: fakeRunner({ packageVersion, f: facts("stable", packageVersion) })
        .runner,
      now,
      suffix: "feedc0de",
    });
    const builds = result.commands.filter((args) => args[1] === "build");
    const tagOf = (args) => args[args.indexOf("--tag") + 1];
    const atlasAt = builds.findIndex(
      (args) => tagOf(args) === `${prefix}atlas:${sha}`,
    );
    const localAt = builds.findIndex(
      (args) => tagOf(args) === `${prefix}atlas-local:${sha}`,
    );
    assert.ok(atlasAt >= 0 && localAt > atlasAt, packageVersion);
    const local = builds[localAt];
    assert.equal(
      local[local.indexOf("--build-context") + 1],
      `runtime=docker-image://${prefix}atlas:${sha}`,
    );
    assert.equal(local[local.indexOf("--file") + 1], "infra/local/Dockerfile");
    assert.ok(!local.includes("--build-arg"), "labels come from atlas");
    assert.equal(result.images["atlas-local"], `atlas-local:${sha}`);
  }
});

test("an edge build follows its line: one platform on 0.x, both platforms from 1.0.0", () => {
  const small = fakeRunner({
    packageVersion: "0.9.9",
    f: facts("edge", "0.9.9"),
  });
  const one = buildImages({ channel: "edge", runner: small.runner, now });
  assert.equal(one.version, "0.0.0-edge.0123456789ab");
  assert.equal(one.multiPlatform, false);
  const big = fakeRunner({
    packageVersion: "1.0.0",
    f: facts("edge", "1.0.0"),
  });
  assert.throws(
    () => buildImages({ channel: "edge", runner: big.runner, now }),
    (error) => error.code === "build_staging_missing",
  );
  assert.equal(big.calls.filter(([command]) => command === "docker").length, 0);
  const both = buildImages({
    channel: "edge",
    stagingRegistry: staging,
    runner: fakeRunner({ packageVersion: "1.0.0", f: facts("edge", "1.0.0") })
      .runner,
    now,
  });
  assert.equal(both.multiPlatform, true);
});

test("a staging registry below 1.0.0 builds both platforms (owner decision 2026-12-03)", () => {
  const fake = fakeRunner({
    packageVersion: "0.4.0",
    f: facts("stable", "0.4.0"),
  });
  const result = buildImages({
    channel: "stable",
    stagingRegistry: staging,
    runner: fake.runner,
    now,
  });
  assert.equal(result.multiPlatform, true);
  const builds = fake.calls.filter(
    ([command, args]) =>
      command === "docker" && args[0] === "buildx" && args[1] === "build",
  );
  assert.equal(builds.length, IMAGE_ORDER.length);
  for (const [, args] of builds) {
    assert.equal(
      args[args.indexOf("--platform") + 1],
      "linux/amd64,linux/arm64",
    );
    assert.ok(args.includes("--push"), args.join(" "));
  }
});

test("the builder joins the host network only for a staging registry on this machine", () => {
  const remote = "ghcr.io/example/staging";
  const fake = fakeRunner({
    packageVersion: "0.4.0",
    f: facts("stable", "0.4.0"),
  });
  buildImages({
    channel: "stable",
    stagingRegistry: remote,
    runner: fake.runner,
    now,
  });
  const create = fake.calls.find(
    ([command, args]) => command === "docker" && args[1] === "create",
  );
  assert.ok(create, "a builder is created");
  assert.ok(!create[1].includes("network=host"), create[1].join(" "));
  for (const near of ["127.0.0.1:5000/s", "localhost:5000/s", "[::1]:5000/s"])
    assert.equal(onThisMachine(near), true, near);
  for (const far of [remote, "registry.example:5000/s", "127.example/s"])
    assert.equal(onThisMachine(far), false, far);
});

test("the label read-back refuses a missing label and a label from another build", () => {
  const f = facts("stable", "0.4.0");
  const missing = { ...labelsOf(f) };
  delete missing["org.atlas.schema"];
  const fake = fakeRunner({
    packageVersion: "0.4.0",
    f,
    labels: {
      "atlas-ops": missing,
      "atlas-render": {
        ...labelsOf(f),
        "org.opencontainers.image.created": "2026-11-23T01:02:03.000Z",
      },
    },
  });
  assert.throws(
    () => buildImages({ channel: "stable", runner: fake.runner, now }),
    (error) =>
      error.code === "build_labels_wrong" &&
      /atlas-ops: org\.atlas\.schema: missing/.test(error.message) &&
      /atlas-render: org\.opencontainers\.image\.created "2026-11-23T01:02:03\.000Z" is not this build's 2026-11-24T08:09:10\.000Z/.test(
        error.message,
      ),
  );
  // Every image was read back before the refusal.
  assert.deepEqual(fake.calls.slice(-IMAGE_ORDER.length), inspects);
});

test("the label read-back refuses an image of another commit or version", () => {
  const f = facts("stable", "0.4.0");
  const fake = fakeRunner({
    packageVersion: "0.4.0",
    f,
    labels: {
      "atlas-builder": {
        ...labelsOf(f),
        "org.opencontainers.image.version": "0.3.9",
      },
    },
  });
  assert.throws(
    () => buildImages({ channel: "stable", runner: fake.runner, now }),
    (error) =>
      error.code === "build_labels_wrong" &&
      /atlas-builder: org\.opencontainers\.image\.version: "0\.3\.9" differs/.test(
        error.message,
      ),
  );
});

test("a failed multi-platform build still removes the builder and stops", () => {
  const f = facts("stable", "1.1.0");
  const fake = fakeRunner({
    packageVersion: "1.1.0",
    f,
    fail: {
      "docker buildx build --builder atlas-release-feedc0de --platform linux/amd64,linux/arm64 --provenance=false --sbom=false --push --file services/render/Dockerfile":
        "render failed",
    },
  });
  assert.throws(
    () =>
      buildImages({
        channel: "stable",
        stagingRegistry: staging,
        runner: fake.runner,
        now,
        suffix: "feedc0de",
      }),
    (error) =>
      error.code === "build_step_failed" && /render failed/.test(error.message),
  );
  const docker = fake.calls.filter(([command]) => command === "docker");
  assert.deepEqual(
    docker.map(([, args]) => args.slice(0, 2).join(" ")),
    [
      "buildx create",
      "buildx build",
      "buildx build",
      "buildx build",
      "buildx rm",
    ],
  );
  assert.deepEqual(docker.at(-1), ["docker", ["buildx", "rm", builderName]]);
});

test("a failed builder creation is still followed by a removal attempt", () => {
  const f = facts("stable", "1.1.0");
  const fake = fakeRunner({
    packageVersion: "1.1.0",
    f,
    fail: {
      "docker buildx create": "no driver",
      "docker buildx rm": "no such builder",
    },
  });
  const lines = [];
  assert.throws(
    () =>
      buildImages({
        channel: "stable",
        stagingRegistry: staging,
        runner: fake.runner,
        now,
        suffix: "feedc0de",
        log: (line) => lines.push(line),
      }),
    (error) => /no driver/.test(error.message),
  );
  assert.deepEqual(
    fake.calls.filter(([command]) => command === "docker").map(([, a]) => a[1]),
    ["create", "rm"],
  );
  assert.ok(lines.some((line) => /no such builder/.test(line)));
});

test("a staging index without both platforms is refused before anything is tagged locally", () => {
  const f = facts("stable", "1.1.0");
  const ref = `${staging}/atlas:${sha}`;
  const fake = fakeRunner({
    packageVersion: "1.1.0",
    f,
    index: { [ref]: { "linux/amd64": { config: { Labels: labelsOf(f) } } } },
  });
  assert.throws(
    () =>
      buildImages({
        channel: "stable",
        stagingRegistry: staging,
        runner: fake.runner,
        now,
        suffix: "feedc0de",
      }),
    (error) => error.code === "build_platforms_wrong",
  );
  assert.deepEqual(
    fake.calls.filter(([, args]) => args[0] === "pull" || args[0] === "tag"),
    [],
  );
});

test("a dirty tree or a commit that is not HEAD is refused before any docker call", () => {
  const f = facts("stable", "0.4.0");
  const dirty = fakeRunner({
    packageVersion: "0.4.0",
    f,
    dirty: "?? new.txt\n",
  });
  assert.throws(
    () => buildImages({ channel: "stable", runner: dirty.runner, now }),
    (error) => error.code === "release_tree_dirty",
  );
  const other = fakeRunner({
    packageVersion: "0.4.0",
    f,
    head: "f".repeat(40),
  });
  assert.throws(
    () => buildImages({ channel: "stable", commit, runner: other.runner, now }),
    (error) => error.code === "release_commit_not_head",
  );
  for (const fake of [dirty, other])
    assert.deepEqual(
      fake.calls.filter(([command]) => command === "docker"),
      [],
    );
});

test("a dry run plans every docker command and runs none", () => {
  const f = facts("stable", "1.0.0");
  const fake = fakeRunner({ packageVersion: "1.0.0", f });
  const result = buildImages({
    channel: "stable",
    stagingRegistry: staging,
    dryRun: true,
    runner: fake.runner,
    now,
    suffix: "feedc0de",
  });
  assert.deepEqual(fake.calls, gitReads());
  assert.equal(result.dryRun, true);
  assert.deepEqual(result.commands[0].slice(0, 2), ["buildx", "create"]);
  assert.deepEqual(result.commands.at(-1), ["buildx", "rm", builderName]);
  assert.equal(result.commands.length, IMAGE_ORDER.length + 2);
});

test("wrong usage exits 2 before any command runs", () => {
  const cases = [
    [],
    ["--channel", "nightly"],
    ["--channel", "rc"],
    ["--channel", "stable", "--rc", "1"],
    ["--channel", "stable", "--commit", "abc"],
    ["--channel", "stable", "--bogus", "x"],
    ["--channel", "stable", "--dry-run", "--dry-run"],
    ["--channel", "stable", "--staging-registry"],
  ];
  for (const argv of cases) {
    const calls = [];
    let err = "";
    const code = main(argv, {
      runner: (...call) => calls.push(call),
      out: () => {},
      err: (s) => (err += s),
    });
    assert.equal(code, 2, JSON.stringify(argv));
    assert.match(err, /Usage: node scripts\/release\/build-images\.mjs/);
    assert.deepEqual(calls, []);
  }
  assert.deepEqual(parseArgs(["--channel", "rc", "--rc", "2", "--dry-run"]), {
    channel: "rc",
    rc: "2",
    dryRun: true,
  });
  const child = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(child.status, 2);
  assert.match(child.stderr, /--channel edge\|rc\|stable is required/);
});

test("the CLI prints one JSON line and exits 1 on a refused build", () => {
  const f = facts("stable", "0.4.0");
  let out = "";
  assert.equal(
    main(["--channel", "stable"], {
      runner: fakeRunner({ packageVersion: "0.4.0", f }).runner,
      out: (s) => (out += s),
      err: () => {},
      now,
    }),
    0,
  );
  assert.equal(JSON.parse(out).images.atlas, `atlas:${sha}`);
  assert.equal(
    main(["--channel", "stable"], {
      runner: fakeRunner({ packageVersion: "0.4.0", f, dirty: " M x\n" })
        .runner,
      out: () => {},
      err: () => {},
      now,
    }),
    1,
  );
});

test("the default runner passes an argv array with no shell", () => {
  const seen = [];
  const result = processRunner(
    "docker",
    ["image", "inspect", "atlas:sha-0"],
    { capture: true, cwd: "/repo" },
    (...call) => {
      seen.push(call);
      return { status: 0, stdout: "[]", stderr: "", signal: null };
    },
  );
  assert.deepEqual(seen, [
    [
      "docker",
      ["image", "inspect", "atlas:sha-0"],
      {
        cwd: "/repo",
        encoding: "utf8",
        shell: false,
        maxBuffer: 1 << 28,
        stdio: ["ignore", "pipe", "pipe"],
      },
    ],
  ]);
  assert.deepEqual(result, {
    status: 0,
    signal: null,
    stdout: "[]",
    stderr: "",
  });
});

test("the manifest names the build the images carry, not a second one", () => {
  const f = facts("edge", "0.4.0");
  const fake = fakeRunner({ packageVersion: "0.4.0", f });
  const built = buildImages({
    channel: "edge",
    runner: fake.runner,
    now,
    suffix: "feedc0de",
  });
  const label = labelsOf(f)["org.atlas.build"];
  assert.equal(label, "1.261124.80910");
  // Every image was built with that build argument and read back with that label; atlas-local
  // inherits it from the atlas image it is built on (DG-528), and is read back like the rest.
  for (const [command, args] of fake.calls) {
    if (
      command === "docker" &&
      args[1] === "build" &&
      !args.includes("infra/local/Dockerfile")
    )
      assert.ok(args.includes(`ATLAS_BUILD=${label}`), args.join(" "));
  }
  assert.equal(built.build, label);
  const manifestScript = fileURLToPath(
    new URL("../release/manifest.mjs", import.meta.url),
  );
  const leftoverPrefix = "release-build-name-";
  const before = new Set(
    readdirSync(tmpdir()).filter((name) => name.startsWith(leftoverPrefix)),
  );
  const made = [];
  const manifestOf = (build) => {
    const out = mkdtempSync(join(tmpdir(), "release-build-name-"));
    made.push(out);
    const result = spawnSync(
      process.execPath,
      [
        manifestScript,
        "--out-dir",
        out,
        "--channel",
        "edge",
        "--commit",
        commit,
        "--build",
        build,
        ...IMAGE_ORDER.flatMap((image, at) => [
          "--image",
          `${image}=sha256:${String(at).repeat(64)}`,
        ]),
        "--migrations-added",
        "",
      ],
      { encoding: "utf8" },
    );
    return { result, out };
  };
  try {
    const { result, out } = manifestOf(built.build);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(
      readFileSync(join(out, "release-manifest.json"), "utf8"),
    );
    assert.equal(manifest.build, label);
    assert.equal(manifest.version, built.version);
    assert.match(
      readFileSync(join(out, "release-note.md"), "utf8"),
      /^- Build: 1\.261124\.80910$/m,
    );
    // A value that is not a build name is refused, and nothing is written.
    const refused = manifestOf("1.261124.080910");
    assert.equal(refused.result.status, 1);
    assert.deepEqual(readdirSync(refused.out), []);
  } finally {
    // The temporary directories are removed even when an assertion above fails.
    for (const dir of made) rmSync(dir, { recursive: true, force: true });
  }
  const leftover = readdirSync(tmpdir()).filter(
    (name) => name.startsWith("release-build-name-") && !before.has(name),
  );
  assert.deepEqual(leftover, []);
});

// push.mjs --source-registry: the multi-platform release is copied from staging.

const registry = "registry.example.test:5000/atlas-team";
const digest = (image) =>
  `sha256:${(image.length.toString(16) + "b".repeat(64)).slice(0, 64)}`;

function fakeDocker({ labels = {} } = {}) {
  const calls = [];
  const tags = new Map();
  const runner = (args) => {
    calls.push(args);
    const ref = args.at(-1);
    if (args[0] === "buildx" && args[2] === "inspect") {
      if (ref.startsWith(`${staging}/`)) {
        const one = {
          config: {
            Labels: labels[ref] ?? {
              "org.opencontainers.image.version": "1.2.0",
              "org.opencontainers.image.revision": commit,
            },
          },
        };
        return {
          status: 0,
          stdout: JSON.stringify({ "linux/amd64": one, "linux/arm64": one }),
        };
      }
      const found = tags.get(ref);
      if (!found)
        return { status: 1, stdout: "", stderr: `ERROR: ${ref}: not found` };
      if (args[4] === "{{json .Manifest}}")
        return { status: 0, stdout: JSON.stringify({ digest: found }) };
    }
    if (args[0] === "buildx" && args[2] === "create") {
      const source = ref;
      const image = source.includes("@")
        ? source.split("@")[0].split("/").at(-1)
        : source.split("/").at(-1).split(":")[0];
      tags.set(args[args.indexOf("--tag") + 1], digest(image));
      return { status: 0, stdout: "" };
    }
    throw new Error(`unexpected docker call ${JSON.stringify(args)}`);
  };
  return { calls, runner };
}

test("push --source-registry checks every staged platform, then copies each index from staging", () => {
  const fake = fakeDocker();
  const result = pushRelease({
    channel: "stable",
    version: "1.2.0",
    commit,
    registry,
    sourceRegistry: staging,
    runner: fake.runner,
  });
  const writes = fake.calls.filter((args) => args[2] === "create");
  assert.deepEqual(
    writes.slice(0, IMAGE_ORDER.length),
    IMAGE_ORDER.map((image) => [
      "buildx",
      "imagetools",
      "create",
      "--prefer-index=false",
      "--tag",
      `${registry}/${image}:1.2.0`,
      `${staging}/${image}:${sha}`,
    ]),
  );
  assert.deepEqual(
    fake.calls.slice(0, IMAGE_ORDER.length),
    IMAGE_ORDER.map((image) => [
      "buildx",
      "imagetools",
      "inspect",
      "--format",
      "{{json .Image}}",
      `${staging}/${image}:${sha}`,
    ]),
  );
  assert.equal(
    fake.calls.filter((args) => args[0] === "tag" || args[0] === "push").length,
    0,
  );
  assert.deepEqual(
    result.digests,
    Object.fromEntries(IMAGE_ORDER.map((image) => [image, digest(image)])),
  );
});

test("push --source-registry copies each staged index and moves every tag as-is, never re-wrapped", () => {
  const fake = fakeDocker();
  pushRelease({
    channel: "stable",
    version: "1.2.0",
    commit,
    registry,
    sourceRegistry: staging,
    runner: fake.runner,
  });
  const creates = fake.calls.filter((args) => args[2] === "create");
  assert.equal(creates.length, IMAGE_ORDER.length * 4);
  for (const args of creates) {
    assert.equal(args[3], "--prefer-index=false");
    assert.equal(args.length, 7);
  }
});

test("push --source-registry refuses a staged platform of another commit with zero writes", () => {
  const ref = `${staging}/atlas-render:${sha}`;
  const fake = fakeDocker({
    labels: {
      [ref]: {
        "org.opencontainers.image.version": "1.2.0",
        "org.opencontainers.image.revision": "f".repeat(40),
      },
    },
  });
  assert.throws(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.2.0",
        commit,
        registry,
        sourceRegistry: staging,
        runner: fake.runner,
      }),
    (error) => error.code === "push_source_mismatch",
  );
  assert.deepEqual(
    fake.calls.filter((args) => args[2] === "create"),
    [],
  );
});

test("push --source-registry cannot be the target registry nor combined with --source-tag", () => {
  const fake = fakeDocker();
  assert.throws(
    () =>
      pushRelease({
        channel: "stable",
        version: "1.2.0",
        commit,
        registry,
        sourceRegistry: registry,
        runner: fake.runner,
      }),
    (error) => error.code === "push_source_registry_same",
  );
  assert.deepEqual(fake.calls, []);
  let err = "";
  const code = pushMain(
    [
      "--channel",
      "stable",
      "--version",
      "1.2.0",
      "--commit",
      commit,
      "--registry",
      registry,
      "--source-registry",
      staging,
      "--source-tag",
      "atlas=a:1",
    ],
    { runner: fake.runner, out: () => {}, err: (s) => (err += s) },
  );
  assert.equal(code, 2);
  assert.match(err, /--source-tag or --source-registry, not both/);
  assert.deepEqual(fake.calls, []);
});
