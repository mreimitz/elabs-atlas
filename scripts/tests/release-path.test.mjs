// DG-391 D2: scripts/release/release.mjs runs the six steps of contract A7 in order. Every git
// and child-script call goes through a fake runner and every file through a fake fs; nothing
// here builds, smokes, pushes or writes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { IMAGE_ORDER } from "../release/manifest.mjs";
import {
  findFullStamp,
  main,
  parseArgs,
  PLANNED_BUILD,
  parseContractChange,
  previousOpsImage,
  proposeBump,
  release,
} from "../release/release.mjs";
import { parseArgs as upgradeParseArgs } from "../release/upgrade-check.mjs";

const script = fileURLToPath(
  new URL("../release/release.mjs", import.meta.url),
);
const commit = "0123456789abcdef0123456789abcdef01234567";
const sha = "sha-0123456789ab";
const tree = "fedcba9876543210fedcba9876543210fedcba98";
const common = "/repo/.git";
const stamps = join(common, "atlas-gate", "stamps");
const registry = "127.0.0.1:5999/dg391-test";
const staging = "127.0.0.1:5998/dg391-staging";
const outDir = "/scratch/release-out";
const previousImage = "127.0.0.1:5999/dg391-test/atlas:0.3.0";
const previousRef = "v0.3.0";
const previousOps = "127.0.0.1:5999/dg391-test/atlas-ops:0.3.0";
const opsRead = [
  "docker",
  [
    "buildx",
    "imagetools",
    "inspect",
    "--format",
    "{{json .Manifest}}",
    previousOps,
  ],
];
const opsPull = ["docker", ["pull", previousOps]];
/** The build name the fake build-images.mjs reports (its org.atlas.build label). */
const builtName = "1.261124.94100";
const node = process.execPath;
const images = Object.fromEntries(
  IMAGE_ORDER.map((image) => [image, `${image}:${sha}`]),
);
const digests = Object.fromEntries(
  IMAGE_ORDER.map((image, at) => [image, `sha256:${String(at).repeat(64)}`]),
);
const fullStamp = {
  command: "--full",
  tree,
  node: "v22.22.0",
  cwd: "/repo/",
  head: commit,
  finished: "2026-11-24T09:41:00.683Z",
  seconds: 1120,
};

/**
 * A fake world: git answers, child-script exit codes and an in-memory file system. `events`
 * records every runner call and every file write, in order.
 */
function world({
  packageVersion = "0.4.0",
  head = commit,
  main = commit,
  dirty = "",
  stampFiles = { [`full-${tree}-v22.22.0.json`]: fullStamp },
  outEntries = null,
  exits = {},
  migrationsBefore = ["server/managed/migrations/101-file-import-jobs.sql"],
  migrationsNow = ["server/managed/migrations/101-file-import-jobs.sql"],
  built = null,
  // DG-497: what the registry says about the previous ops tag, and whether its pull works.
  registryRead = { status: 0, stdout: '{"digest":"sha256:1"}', stderr: "" },
  pull = { status: 0, stdout: "", stderr: "" },
  // What the registry says about the previous runtime tag, read only after the ops tag was
  // reported absent (a first release has neither).
  runtimeRead = { status: 0, stdout: '{"digest":"sha256:2"}', stderr: "" },
} = {}) {
  const events = [];
  const runner = (command, args, options = {}) => {
    assert.ok(Array.isArray(args), "argv array");
    for (const arg of args) assert.equal(typeof arg, "string");
    events.push(["run", command, args, options]);
    const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
    if (command === "git") {
      const key = args.join(" ");
      if (key === "rev-parse HEAD") return ok(`${head}\n`);
      if (key === "status --porcelain=v1 --untracked-files=normal")
        return ok(dirty);
      if (key === "rev-parse --verify refs/heads/main") return ok(`${main}\n`);
      if (key === `rev-parse ${head}^{tree}`) return ok(`${tree}\n`);
      if (key === "rev-parse --git-common-dir") return ok(`${common}\n`);
      if (key === `show ${head}:package.json`)
        return ok(JSON.stringify({ version: packageVersion }));
      if (args[0] === "ls-tree")
        return ok(
          (args[2] === previousRef ? migrationsBefore : migrationsNow).join(
            "\n",
          ),
        );
      throw new Error(`unexpected git ${key}`);
    }
    if (command === "docker") {
      if (args[0] === "buildx")
        return args.at(-1) === previousImage ? runtimeRead : registryRead;
      if (args[0] === "pull") return pull;
      throw new Error(`unexpected docker ${args.join(" ")}`);
    }
    assert.equal(command, node);
    const [file] = args;
    if (exits[file] !== undefined)
      return { status: exits[file], stdout: "", stderr: `${file} said no` };
    if (file === "scripts/release/build-images.mjs")
      return ok(
        `building...\n${JSON.stringify(
          built ?? {
            version: args.includes("edge")
              ? `0.0.0-edge.${head.slice(0, 12)}`
              : args.includes("rc")
                ? `${packageVersion}-rc.${args[args.indexOf("--rc") + 1]}`
                : packageVersion,
            build: builtName,
            commit: head,
            images,
          },
        )}\n`,
      );
    if (file === "scripts/release/push.mjs")
      return ok(`${JSON.stringify(digests)}\n`);
    return ok();
  };
  const files = new Map(
    Object.entries(stampFiles).map(([name, stamp]) => [
      join(stamps, name),
      typeof stamp === "string" ? stamp : JSON.stringify(stamp),
    ]),
  );
  const fs = {
    exists: (path) => path === outDir && outEntries !== null,
    readdir: (path) => {
      if (path === outDir) return outEntries ?? [];
      if (path === stamps)
        return [...files.keys()].map((file) => file.slice(stamps.length + 1));
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    },
    read: (path) => {
      if (!files.has(path)) throw new Error(`ENOENT ${path}`);
      return files.get(path);
    },
    mkdir: (path) => events.push(["mkdir", path]),
    write: (path, text) => events.push(["write", path, text]),
  };
  return { events, runner, fs };
}

const base = {
  channel: "stable",
  registry,
  outDir,
  previousImage,
  previousRef,
  previousVersion: "0.3.0",
};

const runs = (events) => events.filter(([kind]) => kind === "run");
const children = (events) =>
  runs(events)
    .filter(([, command]) => command === node)
    .map(([, , args]) => args[0]);
const writes = (events) => events.filter(([kind]) => kind !== "run");

const gitSteps = (extra = []) => [
  ["git", ["rev-parse", "HEAD"]],
  ["git", ["status", "--porcelain=v1", "--untracked-files=normal"]],
  ...extra,
  ["git", ["rev-parse", `${commit}^{tree}`]],
  ["git", ["rev-parse", "--git-common-dir"]],
  ["git", ["show", `${commit}:package.json`]],
  [
    "git",
    ["ls-tree", "--name-only", previousRef, "server/managed/migrations/"],
  ],
  ["git", ["ls-tree", "--name-only", commit, "server/managed/migrations/"]],
];

test("a confirmed stable release runs the six steps in order and writes only after the push", async () => {
  const w = world({ packageVersion: "0.4.0" });
  const result = await release({
    ...base,
    contractChanges: [parseContractChange("api=added: GET /api/things")],
    confirm: "0.4.0",
    runner: w.runner,
    fs: w.fs,
  });
  const manifestArgs = [
    "--out-dir",
    outDir,
    "--channel",
    "stable",
    "--commit",
    commit,
    "--build",
    builtName,
    "--digests",
    join(outDir, "image-digests.json"),
    "--previous",
    previousRef,
    "--previous-version",
    "0.3.0",
    "--contract-change",
    "api=added: GET /api/things",
  ];
  assert.deepEqual(
    w.events.map(([kind, command, args]) =>
      kind === "run" ? [command, args] : [kind, command],
    ),
    [
      ...gitSteps(),
      [
        node,
        [
          "scripts/release/build-images.mjs",
          "--channel",
          "stable",
          "--commit",
          commit,
        ],
      ],
      [node, ["scripts/smoke-managed-image.mjs", `atlas:${sha}`]],
      [node, ["scripts/smoke-ops-image.mjs", `atlas-ops:${sha}`]],
      [node, ["scripts/smoke-render-image.mjs", `atlas-render:${sha}`]],
      [node, ["scripts/smoke-builder-image.mjs", `atlas-builder:${sha}`]],
      [
        node,
        [
          "scripts/smoke-local-image.mjs",
          `atlas-local:${sha}`,
          `atlas-ops:${sha}`,
        ],
      ],
      [node, ["scripts/smoke-convert-image.mjs", `atlas-convert:${sha}`]],
      opsRead,
      opsPull,
      [
        node,
        [
          "scripts/release/upgrade-check.mjs",
          "--new-ops",
          `atlas-ops:${sha}`,
          "--previous",
          previousImage,
          "--version",
          "0.4.0",
          "--previous-ops",
          previousOps,
        ],
      ],
      [
        node,
        [
          "scripts/release/push.mjs",
          "--channel",
          "stable",
          "--registry",
          registry,
          "--commit",
          commit,
          "--version",
          "0.4.0",
        ],
      ],
      ["mkdir", outDir],
      ["write", join(outDir, "image-digests.json")],
      [node, ["scripts/release/manifest.mjs", ...manifestArgs]],
      ["write", join(outDir, "release-run.json")],
    ],
  );
  assert.deepEqual(
    JSON.parse(writes(w.events)[1][2]),
    digests,
    "the digests push.mjs printed go to manifest.mjs",
  );
  const record = JSON.parse(writes(w.events)[2][2]);
  assert.equal(record.proof.file, `full-${tree}-v22.22.0.json`);
  assert.equal(record.proof.head, commit);
  assert.deepEqual(record.proposal, { bump: "minor", version: "0.4.0" });
  assert.equal(record.confirmed, "0.4.0");
  assert.equal(record.build, builtName);
  assert.deepEqual(record.previousOps, {
    image: previousOps,
    status: "pulled",
  });
  assert.deepEqual(record.commands.at(-1), [
    "scripts/release/manifest.mjs",
    manifestArgs,
  ]);
  assert.deepEqual(result.digests, digests);
});

test("the upgrade check is called with its own CLI: --new-ops, --previous, --version, --previous-ops", async () => {
  for (const packageVersion of ["0.4.0", "1.2.0"]) {
    const w = world({ packageVersion });
    const planned = await release({
      ...base,
      ...(packageVersion === "1.2.0" ? { stagingRegistry: staging } : {}),
      dryRun: true,
      runner: w.runner,
      fs: w.fs,
    });
    const [file, args] = planned.commands.find(([name]) =>
      name.endsWith("upgrade-check.mjs"),
    );
    assert.equal(file, "scripts/release/upgrade-check.mjs");
    assert.deepEqual(upgradeParseArgs(args), {
      newOps: `atlas-ops:${sha}`,
      previous: previousImage,
      version: packageVersion,
      previousOps,
    });
    assert.deepEqual(planned.previousOps, {
      image: previousOps,
      status: "planned",
    });
  }
});

// DG-497: every release proves the workflow rollback of DG-496 by default. The task pulls the
// previous ops image itself (the upgrade check never pulls); only a tag the registry reports
// as absent (a first release) skips, with the reason logged and recorded (lead's choice).
test("the previous ops image is atlas-ops at the previous runtime image's registry and tag", () => {
  assert.equal(previousOpsImage(previousImage), previousOps);
  assert.equal(previousOpsImage("atlas:0.3.0"), "atlas-ops:0.3.0");
  assert.equal(
    previousOpsImage("reg.example:5000/a/b/atlas:1.2.0-rc.1"),
    "reg.example:5000/a/b/atlas-ops:1.2.0-rc.1",
  );
  for (const unresolvable of [
    "127.0.0.1:5999/dg391-test/atlas@sha256:" + "0".repeat(64),
    "127.0.0.1:5999/dg391-test/atlas:0.3.0@sha256:" + "0".repeat(64),
    "127.0.0.1:5999/dg391-test/atlas",
    "127.0.0.1:5999/dg391-test/atlas-render:0.3.0",
    "127.0.0.1:5999/dg391-test/myatlas:0.3.0",
    "",
  ])
    assert.equal(previousOpsImage(unresolvable), null, unresolvable);
});

test("a --previous-image that names no ops tag is refused before anything runs", async () => {
  const w = world();
  await assert.rejects(
    release({
      ...base,
      previousImage: `127.0.0.1:5999/dg391-test/atlas@sha256:${"0".repeat(64)}`,
      confirm: "0.4.0",
      runner: w.runner,
      fs: w.fs,
    }),
    (error) => error.code === "release_previous_ops_unresolvable",
  );
  assert.deepEqual(runs(w.events), []);
});

test("a previous ops tag the registry reports absent skips the rollback check with a stated reason", async () => {
  const w = world({
    registryRead: {
      status: 1,
      stdout: "",
      stderr: `ERROR: ${previousOps}: not found\n`,
    },
  });
  const logged = [];
  const result = await release({
    ...base,
    confirm: "0.4.0",
    runner: w.runner,
    fs: w.fs,
    log: (line) => logged.push(line),
  });
  const ran = runs(w.events).map(([, command, args]) => [command, args]);
  assert.ok(!ran.some(([, args]) => args[0] === "pull"), "nothing pulled");
  const upgrade = ran.find(([, args]) => args[0].endsWith("upgrade-check.mjs"));
  assert.deepEqual(upgradeParseArgs(upgrade[1].slice(1)), {
    newOps: `atlas-ops:${sha}`,
    previous: previousImage,
    version: "0.4.0",
  });
  assert.equal(result.previousOps.status, "skipped");
  assert.match(result.previousOps.reason, /does not exist in the registry/);
  assert.ok(
    logged.some(
      (line) => line.startsWith("Skipped: ") && line.includes(previousOps),
    ),
    "the skip is stated in the task's output",
  );
  const record = JSON.parse(
    writes(w.events).find(([, path]) => path?.endsWith("release-run.json"))[2],
  );
  assert.deepEqual(record.previousOps, result.previousOps);
  assert.deepEqual(
    record.commands.find(([file]) => file.endsWith("upgrade-check.mjs"))[1],
    upgrade[1].slice(1),
    "the record names the upgrade check as it ran",
  );
});

test("a first release, with neither previous tag in the registry, skips the upgrade check and still pushes", async () => {
  const w = world({
    registryRead: {
      status: 1,
      stdout: "",
      stderr: `ERROR: ${previousOps}: not found\n`,
    },
    runtimeRead: {
      status: 1,
      stdout: "",
      stderr: `ERROR: ${previousImage}: not found\n`,
    },
  });
  const logged = [];
  const result = await release({
    ...base,
    confirm: "0.4.0",
    runner: w.runner,
    fs: w.fs,
    log: (line) => logged.push(line),
  });
  const ran = runs(w.events).map(([, command, args]) => [command, args]);
  assert.ok(
    !ran.some(([, args]) => args[0].endsWith("upgrade-check.mjs")),
    "no upgrade check ran",
  );
  assert.ok(
    ran.some(([, args]) => args[0] === "scripts/release/push.mjs"),
    "the images were pushed",
  );
  assert.ok(
    ran.some(([, args]) => args[0] === "scripts/release/manifest.mjs"),
    "the manifest was written",
  );
  assert.equal(result.upgradeCheck.status, "skipped");
  assert.match(result.upgradeCheck.reason, /no previous release/);
  assert.ok(
    logged.some(
      (line) => line.startsWith("Skipped: ") && line.includes(previousImage),
    ),
    "the skip is stated in the task's output",
  );
  const record = JSON.parse(
    writes(w.events).find(([, path]) => path?.endsWith("release-run.json"))[2],
  );
  assert.deepEqual(record.upgradeCheck, result.upgradeCheck);
  assert.ok(
    !record.commands.some(([file]) => file.endsWith("upgrade-check.mjs")),
    "the record names no upgrade check",
  );
});

test("an unreadable previous runtime tag after an absent ops tag stops the release before the push", async () => {
  const w = world({
    registryRead: {
      status: 1,
      stdout: "",
      stderr: `ERROR: ${previousOps}: not found\n`,
    },
    runtimeRead: {
      status: 1,
      stdout: "",
      stderr: "error getting credentials - err: exit status 1\n",
    },
  });
  await assert.rejects(
    release({ ...base, confirm: "0.4.0", runner: w.runner, fs: w.fs }),
    (error) => error.code === "release_previous_unreadable",
  );
  const ran = runs(w.events).map(([, , args]) => args[0]);
  assert.ok(!ran.includes("scripts/release/upgrade-check.mjs"));
  assert.ok(!ran.includes("scripts/release/push.mjs"), "nothing pushed");
});

test("a failed registry read or a failed pull of an existing tag stops the release before the upgrade check", async () => {
  for (const [what, setup, code] of [
    [
      "credential failure",
      {
        registryRead: {
          status: 1,
          stdout: "",
          stderr: "error getting credentials - err: exit status 1\n",
        },
      },
      "release_previous_ops_unreadable",
    ],
    [
      "another ref absent",
      {
        registryRead: {
          status: 1,
          stdout: "",
          stderr: "ERROR: some/other:1.0.0: not found\n",
        },
      },
      "release_previous_ops_unreadable",
    ],
    [
      "pull fails",
      { pull: { status: 1, stdout: "", stderr: "toomanyrequests" } },
      "release_previous_ops_pull_failed",
    ],
  ]) {
    const w = world(setup);
    await assert.rejects(
      release({ ...base, confirm: "0.4.0", runner: w.runner, fs: w.fs }),
      (error) => error.code === code,
      what,
    );
    const ran = children(w.events);
    assert.ok(!ran.includes("scripts/release/upgrade-check.mjs"), what);
    assert.ok(!ran.includes("scripts/release/push.mjs"), what);
    assert.deepEqual(writes(w.events), [], what);
  }
});

test("the manifest gets the build name build-images reported, and a build without one stops", async () => {
  const planned = await release({
    ...base,
    dryRun: true,
    runner: world().runner,
    fs: world().fs,
  });
  const plannedArgs = planned.commands.at(-1)[1];
  assert.equal(
    plannedArgs[plannedArgs.indexOf("--build") + 1],
    PLANNED_BUILD,
    "a plan names no build before the build ran",
  );
  for (const build of [undefined, "", "1.261124.094100", "2026-11-24"]) {
    const w = world({ built: { version: "0.4.0", build, commit, images } });
    await assert.rejects(
      release({ ...base, confirm: "0.4.0", runner: w.runner, fs: w.fs }),
      (error) => error.code === "release_build_mismatch",
      String(build),
    );
    assert.deepEqual(children(w.events), ["scripts/release/build-images.mjs"]);
  }
});

test("the proposal is major for a breaking change, minor for an added one, otherwise patch", () => {
  const change = (value) => parseContractChange(value);
  assert.deepEqual(
    proposeBump("1.4.2", [
      change("api=added: GET /x"),
      change("pack=breaking: field y removed"),
    ]),
    { bump: "major", version: "2.0.0" },
  );
  assert.deepEqual(
    proposeBump("1.4.2", [
      change("mcp=added: tool z"),
      change("environment=changed: X read under both names"),
    ]),
    { bump: "minor", version: "1.5.0" },
  );
  assert.deepEqual(
    proposeBump("1.4.2", [change("environment=changed: X documented")]),
    { bump: "patch", version: "1.4.3" },
  );
  assert.deepEqual(proposeBump("1.4.2", []), {
    bump: "patch",
    version: "1.4.3",
  });
  assert.equal(parseContractChange("api=removed: x"), null);
  assert.equal(parseContractChange("db=added: x"), null);
  assert.equal(parseContractChange("api=added:x"), null);
  assert.throws(
    () => proposeBump("1.4", []),
    (error) => error.code === "release_previous_version_invalid",
  );
});

test("a release candidate proposes the candidate of the proposed release", async () => {
  const w = world({ packageVersion: "1.0.0" });
  const result = await release({
    ...base,
    channel: "rc",
    rc: "2",
    previousVersion: "0.9.1",
    stagingRegistry: staging,
    contractChanges: [parseContractChange("pack=breaking: contract 3")],
    dryRun: true,
    runner: w.runner,
    fs: w.fs,
  });
  assert.deepEqual(result.proposal, { bump: "major", version: "1.0.0-rc.2" });
  assert.equal(result.version, "1.0.0-rc.2");
  assert.deepEqual(result.commands[0], [
    "scripts/release/build-images.mjs",
    [
      "--channel",
      "rc",
      "--rc",
      "2",
      "--commit",
      commit,
      "--staging-registry",
      staging,
    ],
  ]);
  assert.deepEqual(result.commands.at(-2), [
    "scripts/release/push.mjs",
    [
      "--channel",
      "rc",
      "--registry",
      registry,
      "--commit",
      commit,
      "--version",
      "1.0.0-rc.2",
      "--source-registry",
      staging,
    ],
  ]);
});

test("below 1.0.0 a staging registry builds and pushes both platforms (owner decision 2026-12-03)", async () => {
  const w = world({ packageVersion: "0.4.0" });
  const result = await release({
    ...base,
    channel: "rc",
    rc: "2",
    previousVersion: "0.3.0",
    stagingRegistry: staging,
    dryRun: true,
    runner: w.runner,
    fs: w.fs,
  });
  const [build] = result.commands;
  assert.equal(build[0], "scripts/release/build-images.mjs");
  assert.deepEqual(build[1].slice(-2), ["--staging-registry", staging]);
  const push = result.commands.at(-2);
  assert.equal(push[0], "scripts/release/push.mjs");
  assert.deepEqual(push[1].slice(-2), ["--source-registry", staging]);
});

const afterStamp = {
  ...fullStamp,
  command: `--after-full ${"c".repeat(40)}`,
  after: {
    commit: "c".repeat(40),
    tree: "d".repeat(40),
    result: "failed",
    tests: 17023,
    pass: 17002,
    fail: 3,
    cancelled: 0,
    skipped: 18,
    failedFiles: ["scripts/tests/a.test.mjs"],
  },
  changed: ["src/a.ts"],
  unitFiles: ["scripts/tests/a.test.mjs", "scripts/tests/b.test.mjs"],
};

test("a full run on an earlier commit plus the --after-full run is proof, and is recorded and shown as that", async () => {
  const w = world({
    stampFiles: { [`after-full-${tree}-v22.22.0.json`]: afterStamp },
  });
  const lines = [];
  await release({
    ...base,
    confirm: "0.4.0",
    runner: w.runner,
    fs: w.fs,
    log: (line) => lines.push(line),
  });
  const record = JSON.parse(writes(w.events)[2][2]);
  assert.deepEqual(record.proof, {
    file: `after-full-${tree}-v22.22.0.json`,
    ...afterStamp,
  });
  assert.match(
    lines.join("\n"),
    /the full run on c{40} was failed \(17002 of 17023 tests passed, 3 failed in scripts\/tests\/a\.test\.mjs\)/,
  );
});

test("without green --full evidence for the commit's tree nothing runs past step 1", async () => {
  const after = `after-full-${tree}-v22.22.0.json`;
  const cases = {
    "an --after-full stamp of another tree": {
      [`after-full-${"a".repeat(40)}-v22.22.0.json`]: {
        ...afterStamp,
        tree: "a".repeat(40),
      },
    },
    "an --after-full stamp that names no full run": {
      [after]: { ...afterStamp, after: undefined },
    },
    "an --after-full stamp that did not repeat a failed file": {
      [after]: { ...afterStamp, unitFiles: ["scripts/tests/b.test.mjs"] },
    },
    "no stamp": {},
    "a stamp of another tree": {
      [`full-${"a".repeat(40)}-v22.22.0.json`]: {
        ...fullStamp,
        tree: "a".repeat(40),
      },
    },
    "a db stamp of this tree": {
      [`db-${tree}-v22.22.0.json`]: { ...fullStamp, command: "--db all" },
    },
    "a full-named stamp of another command": {
      [`full-${tree}-v22.22.0.json`]: { ...fullStamp, command: "--db all" },
    },
    "an unreadable stamp": { [`full-${tree}-v22.22.0.json`]: "{not json" },
  };
  for (const [label, stampFiles] of Object.entries(cases)) {
    const w = world({ stampFiles });
    await assert.rejects(
      release({ ...base, confirm: "0.4.0", runner: w.runner, fs: w.fs }),
      (error) => error.code === "release_proof_missing",
      label,
    );
    assert.deepEqual(children(w.events), [], label);
    assert.deepEqual(writes(w.events), [], label);
  }
  assert.equal(
    findFullStamp("/nowhere", tree, {
      readdir: () => {
        throw new Error("ENOENT");
      },
      read: () => "",
    }),
    null,
  );
});

test("nothing is built or pushed without the owner's confirmation", async () => {
  for (const [label, extra, code] of [
    ["no confirmation, not a terminal", {}, "release_not_confirmed"],
    ["a wrong --confirm", { confirm: "0.5.0" }, "release_confirm_mismatch"],
    [
      "an rc version for a stable release",
      { confirm: "0.4.0-rc.1" },
      "release_confirm_mismatch",
    ],
  ]) {
    const w = world({ packageVersion: "0.4.0" });
    await assert.rejects(
      release({ ...base, ...extra, runner: w.runner, fs: w.fs }),
      (error) => error.code === code,
      label,
    );
    assert.deepEqual(children(w.events), [], label);
    assert.deepEqual(writes(w.events), [], label);
  }
});

test("on a terminal the owner answers y, types an override, or stops", async () => {
  const asked = [];
  const answer = (text) => async (question) => {
    asked.push(question);
    return text;
  };
  // The proposal (patch: 0.3.1) differs from package.json (0.4.0).
  const declined = world({ packageVersion: "0.4.0" });
  await assert.rejects(
    release({
      ...base,
      ask: answer("n"),
      runner: declined.runner,
      fs: declined.fs,
    }),
    (error) => error.code === "release_not_confirmed",
  );
  assert.deepEqual(children(declined.events), []);
  assert.match(
    asked[0],
    /Proposed patch: 0\.3\.1\. This commit builds 0\.4\.0/,
  );

  const proposalOnly = world({ packageVersion: "0.4.0" });
  await assert.rejects(
    release({
      ...base,
      ask: answer("y"),
      runner: proposalOnly.runner,
      fs: proposalOnly.fs,
    }),
    (error) =>
      error.code === "release_confirm_mismatch" &&
      /commit that version to package\.json first/.test(error.message),
  );
  assert.deepEqual(children(proposalOnly.events), []);

  const override = world({ packageVersion: "0.4.0" });
  const result = await release({
    ...base,
    ask: answer("0.4.0"),
    runner: override.runner,
    fs: override.fs,
  });
  assert.equal(result.confirmed, "0.4.0");
  // Build, six smokes, upgrade check, push, manifest.
  assert.equal(children(override.events).length, 10);

  const accepted = world({ packageVersion: "0.3.1" });
  const yes = await release({
    ...base,
    ask: answer("y"),
    runner: accepted.runner,
    fs: accepted.fs,
  });
  assert.equal(yes.confirmed, "0.3.1");
});

test("edge is refused before the public launch, and only the newest main is published", async () => {
  const early = world();
  await assert.rejects(
    release({
      ...base,
      channel: "edge",
      previousVersion: undefined,
      confirm: "0.0.0-edge.0123456789ab",
      runner: early.runner,
      fs: early.fs,
    }),
    (error) => error.code === "release_edge_before_launch",
  );
  assert.deepEqual(early.events, []);

  const behind = world({ main: "b".repeat(40) });
  await assert.rejects(
    release({
      ...base,
      channel: "edge",
      previousVersion: undefined,
      publicLaunch: true,
      confirm: "0.0.0-edge.0123456789ab",
      runner: behind.runner,
      fs: behind.fs,
    }),
    (error) => error.code === "release_edge_not_newest_main",
  );
  assert.deepEqual(children(behind.events), []);

  const newest = world();
  const result = await release({
    ...base,
    channel: "edge",
    previousVersion: undefined,
    publicLaunch: true,
    confirm: "0.0.0-edge.0123456789ab",
    runner: newest.runner,
    fs: newest.fs,
  });
  assert.equal(result.version, "0.0.0-edge.0123456789ab");
  assert.equal(result.proposal, null);
  assert.deepEqual(
    runs(newest.events)
      .slice(0, 3)
      .map(([, command, args]) => [command, args]),
    gitSteps([["git", ["rev-parse", "--verify", "refs/heads/main"]]]).slice(
      0,
      3,
    ),
  );
});

test("a failed smoke or upgrade check stops before the push and writes nothing", async () => {
  for (const failing of [
    "scripts/smoke-render-image.mjs",
    "scripts/release/upgrade-check.mjs",
    "scripts/release/build-images.mjs",
  ]) {
    const w = world({ exits: { [failing]: 1 } });
    await assert.rejects(
      release({ ...base, confirm: "0.4.0", runner: w.runner, fs: w.fs }),
      (error) =>
        error.code === "release_step_failed" &&
        error.message.includes("said no"),
      failing,
    );
    const ran = children(w.events);
    assert.equal(ran.at(-1), failing);
    assert.ok(!ran.includes("scripts/release/push.mjs"), failing);
    assert.deepEqual(writes(w.events), [], failing);
  }
});

test("an interrupted step exits 130 and nothing after it runs", async () => {
  const w = world({ exits: { "scripts/release/upgrade-check.mjs": 130 } });
  let err = "";
  const code = await main(
    [
      "--channel",
      "stable",
      "--registry",
      registry,
      "--out-dir",
      outDir,
      "--previous-image",
      previousImage,
      "--previous-ref",
      previousRef,
      "--previous-version",
      "0.3.0",
      "--confirm",
      "0.4.0",
    ],
    {
      runner: w.runner,
      fs: w.fs,
      ask: null,
      out: () => {},
      err: (s) => (err += s),
    },
  );
  assert.equal(code, 130, err);
  assert.equal(children(w.events).at(-1), "scripts/release/upgrade-check.mjs");
});

test("a dry run plans every step and writes nothing", async () => {
  const w = world();
  const result = await release({
    ...base,
    dryRun: true,
    runner: w.runner,
    fs: w.fs,
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.confirmed, null);
  assert.deepEqual(
    runs(w.events).map(([, command, args]) => [command, args]),
    gitSteps(),
  );
  assert.deepEqual(writes(w.events), []);
  assert.deepEqual(
    result.commands.map(([file]) => file),
    [
      "scripts/release/build-images.mjs",
      "scripts/smoke-managed-image.mjs",
      "scripts/smoke-ops-image.mjs",
      "scripts/smoke-render-image.mjs",
      "scripts/smoke-builder-image.mjs",
      "scripts/smoke-local-image.mjs",
      "scripts/smoke-convert-image.mjs",
      "scripts/release/upgrade-check.mjs",
      "scripts/release/push.mjs",
      "scripts/release/manifest.mjs",
    ],
  );
});

test("checks that would fail after a push are made before the build", async () => {
  const cases = [
    [
      "migrations without --previous-release-runs",
      {
        migrationsNow: [
          "server/managed/migrations/101-file-import-jobs.sql",
          "server/managed/migrations/102-x.sql",
        ],
      },
      {},
      "release_previous_runs_missing",
    ],
    [
      "a 1.x line without a staging registry",
      { packageVersion: "1.0.0" },
      { previousVersion: "0.9.0", confirm: "1.0.0" },
      "release_staging_mismatch",
    ],
    [
      "a used out dir",
      { outEntries: ["release-manifest.json"] },
      {},
      "release_out_dir_used",
    ],
    [
      "a staging registry equal to the release registry",
      { packageVersion: "1.0.0" },
      { previousVersion: "0.9.0", confirm: "1.0.0", stagingRegistry: registry },
      "release_staging_is_registry",
    ],
    [
      "a --changes file that cannot be read",
      {},
      { changes: "/scratch/missing-changes.md" },
      "release_changes_unreadable",
    ],
    ["a dirty tree", { dirty: " M x\n" }, {}, "release_tree_dirty"],
    [
      "a version not newer than the previous",
      { packageVersion: "0.3.0" },
      { confirm: "0.3.0" },
      "release_version_not_newer",
    ],
    [
      "an implicit registry",
      {},
      { registry: "acme/atlas" },
      "push_registry_invalid",
    ],
  ];
  for (const [label, worldOptions, extra, code] of cases) {
    const w = world(worldOptions);
    await assert.rejects(
      release({
        ...base,
        confirm: "0.4.0",
        ...extra,
        runner: w.runner,
        fs: w.fs,
      }),
      (error) => error.code === code,
      label,
    );
    assert.deepEqual(children(w.events), [], label);
    assert.deepEqual(writes(w.events), [], label);
  }
  const w = world({
    migrationsNow: [
      "server/managed/migrations/101-file-import-jobs.sql",
      "server/managed/migrations/102-x.sql",
    ],
  });
  const planned = await release({
    ...base,
    previousReleaseRuns: "true",
    dryRun: true,
    runner: w.runner,
    fs: w.fs,
  });
  assert.deepEqual(planned.migrationsAdded, [102]);
  assert.ok(
    planned.commands
      .at(-1)[1]
      .join(" ")
      .includes("--previous-release-runs true"),
  );
});

test("a build that reports another version or commit stops before the smokes", async () => {
  const w = world({ built: { version: "0.4.1", commit, images } });
  await assert.rejects(
    release({ ...base, confirm: "0.4.0", runner: w.runner, fs: w.fs }),
    (error) => error.code === "release_build_mismatch",
  );
  assert.deepEqual(children(w.events), ["scripts/release/build-images.mjs"]);
});

test("wrong usage exits 2 before any command runs", async () => {
  const required = [
    "--channel",
    "stable",
    "--registry",
    registry,
    "--out-dir",
    outDir,
    "--previous-image",
    previousImage,
    "--previous-ref",
    previousRef,
    "--previous-version",
    "0.3.0",
  ];
  const cases = [
    [],
    required.slice(0, -2),
    required.filter((_, at) => at < 6 || at > 7),
    [...required, "--bogus", "x"],
    [...required, "--rc", "1"],
    [...required, "--contract-change", "api=removed: x"],
    [
      ...required,
      "--contract-change",
      "api=added: a",
      "--contract-change",
      "api=added: b",
    ],
    [...required, "--previous-release-runs", "maybe"],
    [...required, "--commit", "abc"],
    [...required, "--dry-run", "--dry-run"],
    [...required, "--confirm"],
    [
      "--channel",
      "edge",
      "--registry",
      registry,
      "--out-dir",
      outDir,
      "--previous-image",
      previousImage,
      "--previous-ref",
      previousRef,
      "--contract-change",
      "api=added: a",
    ],
    [...required.slice(0, 1), "nightly", ...required.slice(2)],
  ];
  for (const argv of cases) {
    const events = [];
    let err = "";
    const code = await main(argv, {
      runner: (...call) => events.push(call),
      fs: {},
      ask: null,
      out: () => {},
      err: (s) => (err += s),
    });
    assert.equal(code, 2, JSON.stringify(argv));
    assert.match(err, /Usage: node scripts\/release\/release\.mjs/);
    assert.deepEqual(events, []);
  }
  assert.deepEqual(
    parseArgs([...required, "--public-launch", "--confirm", "0.4.0"]),
    {
      contractChanges: [],
      channel: "stable",
      registry,
      outDir,
      previousImage,
      previousRef,
      previousVersion: "0.3.0",
      publicLaunch: true,
      confirm: "0.4.0",
    },
  );
  const child = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(child.status, 2);
  assert.match(child.stderr, /--channel is required/);
  assert.equal(child.stdout, "");
});

test("the CLI exits 0 with one JSON line, and 1 on a refusal", async () => {
  const argv = [
    "--channel",
    "stable",
    "--registry",
    registry,
    "--out-dir",
    outDir,
    "--previous-image",
    previousImage,
    "--previous-ref",
    previousRef,
    "--previous-version",
    "0.3.0",
  ];
  const ok = world();
  let out = "";
  assert.equal(
    await main([...argv, "--confirm", "0.4.0"], {
      runner: ok.runner,
      fs: ok.fs,
      ask: null,
      out: (s) => (out += s),
      err: () => {},
    }),
    0,
  );
  assert.deepEqual(JSON.parse(out).digests, digests);
  const refused = world();
  assert.equal(
    await main(argv, {
      runner: refused.runner,
      fs: refused.fs,
      ask: null,
      out: () => {},
      err: () => {},
    }),
    1,
  );
  assert.deepEqual(children(refused.events), []);
});

test("the release scripts sign in nowhere, name no registry and build no shell string", async () => {
  const { readFileSync } = await import("node:fs");
  for (const file of ["release.mjs", "build-images.mjs"]) {
    const source = readFileSync(
      fileURLToPath(new URL(`../release/${file}`, import.meta.url)),
      "utf8",
    );
    assert.doesNotMatch(
      source,
      /ghcr\.io|docker\.io|azurecr\.io|quay\.io|gcr\.io|ecr\./,
      file,
    );
    assert.doesNotMatch(
      source,
      /["']login["']|GITHUB_TOKEN|shell:\s*true|\b(exec|execSync|spawn)\b[^;]*from "node:child_process"/,
      file,
    );
    assert.doesNotMatch(
      source,
      /["']fetch["']|["']push["'],\s*["']origin/,
      file,
    );
  }
});
