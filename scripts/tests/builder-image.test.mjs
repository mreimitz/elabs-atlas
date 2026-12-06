import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as managed from "../build-managed.mjs";
import * as parity from "../builder-parity.mjs";
import * as smoke from "../smoke-builder-image.mjs";
import {
  builderTreeFiles,
  copiedPaths,
  inImage,
  stage,
} from "./helpers/builder-tree.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const text = (path) => readFileSync(join(root, path), "utf8");
const dockerfile = text("Dockerfile");
const BUILD_OUTPUTS = [".managed/", "dist/", ".viewer/"];

const instructions = (section) =>
  [...section.matchAll(/^(COPY|RUN|USER|CMD|ENV|WORKDIR) .*$/gm)].map(
    (m) => m[0],
  );

test("the builder stage: shared sources, the neutral pack only, the ops inputs, the atlas command, user node", () => {
  const builder = stage(dockerfile, "builder");
  assert.match(builder, /^FROM source AS builder$/m);
  assert.deepEqual(
    [...builder.matchAll(/^COPY (pack\/\S*)/gm)].map((m) => m[1]),
    ["pack/neutral/"],
    "only the neutral pack; an edition adds its own",
  );
  const scripts = [...builder.matchAll(/^COPY (.+) \.\/scripts\/$/gm)].flatMap(
    (m) => m[1].split(" "),
  );
  for (const file of managed.OPS_SCRIPTS)
    assert.ok(scripts.includes(file), file);
  assert.match(builder, /^COPY infra\/azure\/sql\/ \.\/infra\/azure\/sql\/$/m);
  assert.deepEqual(instructions(builder).slice(-2), [
    "USER node",
    'CMD ["atlas", "--help"]',
  ]);
  assert.match(builder, /exec node \/app\/scripts\/atlas\.mjs "\$@"/);
  assert.match(
    builder,
    /chown node:node \/app\/pack \/app\/dist \/app\/\.managed \/app\/\.viewer \/app\/node_modules\/\.vite \/app\/node_modules\/\.vite-atlas-managed \/out$/m,
  );
  assert.match(
    builder,
    /^ENV COREPACK_HOME=\/usr\/local\/share\/corepack COREPACK_ENABLE_NETWORK=0$/m,
  );
  const copies = [...builder.matchAll(/^COPY .*$/gm)]
    .map((m) => m[0])
    .join("\n");
  assert.doesNotMatch(copies, /planning|docs\/|\.git\b|tests\//);
  assert.doesNotMatch(stage(dockerfile, "source"), /^COPY pack\//m);
});

test("everything the atlas command imports is copied into the builder and allowed by .dockerignore", () => {
  const ignore = text(".dockerignore").split("\n");
  const paths = copiedPaths();
  const seen = new Set();
  const queue = ["scripts/atlas.mjs", "test-kit/index.mjs"];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(inImage(file, paths), `${file} is copied into the image`);
    assert.ok(
      ignore.includes(`!${file}`) ||
        ignore.some(
          (line) => line.endsWith("/**") && file.startsWith(line.slice(1, -2)),
        ),
      `${file} is allowed by .dockerignore`,
    );
    const source = text(file);
    const specifiers = [
      ...[...source.matchAll(/["'](\.\.?\/[^"']+\.mjs)["']/g)].map((m) =>
        posix.normalize(posix.join(posix.dirname(file), m[1])),
      ),
      ...[...source.matchAll(/["'](scripts\/[a-z/-]+\.mjs)["']/g)].map(
        (m) => m[1],
      ),
      // The kit names its modules as repository paths, not relative imports; every kit module
      // (the index and the capability modules it re-exports) is read for them.
      ...(file.startsWith("test-kit/")
        ? [
            ...source.matchAll(
              /["']((?:server|src|scripts|test-kit)\/[A-Za-z0-9_/.-]+\.mjs)["']/g,
            ),
          ].map((m) => m[1])
        : []),
    ];
    for (const next of specifiers)
      // Build outputs (.managed/, dist/, .viewer/) are made inside the image by `atlas build`
      // into the writable folders asserted above, never copied; a checkout that has built
      // them locally must not make the walk demand them.
      // The pack test kit lists core modules as path strings it loads lazily; every path the
      // kit names is walked like an import (the measurement scripts of layoutHarness() too).
      if (
        !BUILD_OUTPUTS.some((dir) => next.startsWith(dir)) &&
        existsSync(join(root, next))
      )
        queue.push(next);
  }
  for (const file of [
    "scripts/pack-checks.mjs",
    "scripts/release/version.mjs",
    "scripts/register-css-test-loader.mjs",
    "scripts/css-test-loader.mjs",
    "scripts/pack-check-reporter.mjs",
    "scripts/build-managed.mjs",
    "server/organization-pack.mjs",
    "scripts/dev-managed.mjs",
    // `atlas dev --sso` (DG-399): the fake provider and the certificate maker it imports.
    "scripts/dev-sso-fake.mjs",
    "scripts/saml-certificate.mjs",
    "scripts/migrate-managed.mjs",
    "server/local-settings.mjs",
    "server/viewer-plugin.mjs",
    // The measurement scripts of the kit's layoutHarness() and the kit modules they import.
    "scripts/kind-baseline.mjs",
    "scripts/layout-baseline.mjs",
    "scripts/layout-quality.mjs",
    "scripts/acts-measure.mjs",
    "test-kit/vite-server.mjs",
    "test-kit/fixtures/layers.mjs",
    "test-kit/data.mjs",
  ])
    assert.ok(seen.has(file), `the walk reaches ${file}`);
  assert.ok(
    ![...seen].some((file) => file.startsWith("scripts/tests/")),
    "nothing the builder runs imports the core's tests or their helpers",
  );
  assert.ok(
    inImage("Dockerfile", paths),
    "atlas version reads the runtime base from the Dockerfile",
  );
});

test("the edition template builds as node from the builder onto the runtime base, root-owned", () => {
  const edition = text("scripts/edition/Dockerfile");
  assert.match(edition, /^FROM \$\{ATLAS_BUILDER\} AS build$/m);
  assert.match(edition, /^FROM \$\{ATLAS_RUNTIME_BASE\} AS runtime$/m);
  assert.match(
    edition,
    /atlas build --pack "\$\{ATLAS_PACK\}" --out \/out\/runtime$/m,
  );
  assert.match(
    edition,
    /^COPY --from=build --chown=0:0 \/out\/runtime\/ \.\/$/m,
  );
  const core = instructions(stage(dockerfile, "runtime"));
  const ed = instructions(stage(edition, "runtime"));
  for (const line of [
    "WORKDIR /app",
    core[1],
    "USER node",
    'CMD ["node", "server/managed/start.mjs"]',
  ])
    assert.ok(ed.includes(line), line);
  const ignore = text("scripts/edition/.dockerignore").split("\n");
  for (const line of [
    "**",
    "!Dockerfile",
    "!pack/**",
    "pack/*/checks",
    "pack/*/checks/**",
    "pack/*/split",
    "pack/*/split/**",
    "pack/README.md",
  ])
    assert.ok(ignore.includes(line), line);
});

test("hashTree lists files, folders and links; compareTrees names every difference", () => {
  const dir = mkdtempSync(join(tmpdir(), "builder-parity-test-"));
  try {
    mkdirSync(join(dir, "a/b"), { recursive: true });
    writeFileSync(join(dir, "a/b/x.txt"), "x");
    writeFileSync(join(dir, "top.txt"), "top");
    symlinkSync("a/b/x.txt", join(dir, "link"));
    chmodSync(join(dir, "a"), 0o755);
    chmodSync(join(dir, "a/b/x.txt"), 0o644);
    const tree = parity.hashTree(dir);
    assert.deepEqual(
      tree.map((e) => e.path),
      ["a", "a/b", "a/b/x.txt", "link", "top.txt"],
    );
    assert.equal(
      tree[2].digest,
      "sha256:2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881 mode:644",
    );
    assert.match(tree[3].digest, /^symlink:a\/b\/x\.txt mode:[0-7]{3}$/);
    assert.equal(tree[0].digest, "dir mode:755");
    // The same bytes with another permission (an executable bit) are a difference.
    chmodSync(join(dir, "a/b/x.txt"), 0o755);
    const executable = parity.hashTree(dir);
    assert.equal(
      executable[2].digest,
      "sha256:2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881 mode:755",
    );
    assert.deepEqual(parity.compareTrees(tree, executable).changed, [
      "a/b/x.txt",
    ]);
    chmodSync(join(dir, "a/b/x.txt"), 0o644);
    const same = parity.compareTrees(tree, [...tree].reverse());
    assert.equal(same.identical, true);
    assert.deepEqual(same.counts, {
      edition: { entries: 5, files: 2 },
      inTree: { entries: 5, files: 2 },
    });
    const other = [
      ...tree
        .filter((e) => e.path !== "top.txt")
        .map((e) =>
          e.path === "a/b/x.txt" ? { ...e, digest: "sha256:00" } : e,
        ),
      { path: "extra", digest: "sha256:11" },
    ];
    const diff = parity.compareTrees(tree, other);
    assert.equal(diff.identical, false);
    assert.deepEqual(diff.onlyEdition, ["top.txt"]);
    assert.deepEqual(diff.onlyInTree, ["extra"]);
    assert.deepEqual(diff.changed, ["a/b/x.txt"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dockerignoreAdmits: the last matching pattern decides, folders and ** included", () => {
  const lines = [
    "# deny by default",
    "*",
    "!scripts/",
    "!scripts/atlas.mjs",
    "!src/**",
    "src/**/*.test.ts",
    "!server/managed/",
    "server/managed/tests",
    "",
  ];
  const admits = (path) => parity.dockerignoreAdmits(lines, path);
  assert.equal(admits("scripts/atlas.mjs"), true);
  assert.equal(
    admits("scripts/other.mjs"),
    true,
    "!scripts/ admits the folder",
  );
  assert.equal(admits("README.md"), false);
  assert.equal(admits("src/a/b/c.ts"), true);
  assert.equal(admits("src/a/b/c.test.ts"), false);
  assert.equal(admits("server/managed/app.mjs"), true);
  assert.equal(admits("server/managed/tests/x.mjs"), false);
  assert.equal(
    parity.dockerignoreAdmits(["pack/*/split"], "pack/acme/split/a"),
    false,
  );
  assert.equal(
    parity.dockerignoreAdmits(["pack/*/split"], "pack/acme/other"),
    true,
  );
  assert.equal(parity.dockerignoreAdmits(["a?c"], "abc"), false);
  assert.equal(
    parity.dockerignoreAdmits(["a.c"], "abc"),
    true,
    "a dot is literal",
  );
});

test("parityBuilds: the edition from the builder and the runtime base, the in-tree build with the same pack", () => {
  const builds = parity.parityBuilds({
    builderTag: "b",
    base: "node@sha256:1",
    editionTag: "e",
    editionContext: "/ctx/e",
    inTreeTag: "i",
    inTreeContext: "/ctx/i",
  });
  assert.deepEqual(builds.edition, [
    "build",
    "--build-arg",
    "ATLAS_BUILDER=b",
    "--build-arg",
    "ATLAS_RUNTIME_BASE=node@sha256:1",
    "--build-arg",
    "ATLAS_PACK=acme",
    "--tag",
    "e",
    "/ctx/e",
  ]);
  assert.deepEqual(builds.inTree, [
    "build",
    "--build-arg",
    "ATLAS_PACK=acme",
    "--tag",
    "i",
    "/ctx/i",
  ]);
});

const HEAD = "c".repeat(40);

/** What the kit probe prints in a complete builder. */
const KIT_FACTS = JSON.stringify({
  kit: "1.1.0",
  fixtures: "/app/test-kit/data/presentations/",
  expected: 38,
  lint: 37,
  base: true,
  files: 63,
  author: "Atlas",
  checked: true,
  skills: true,
  cliBuild: true,
  cliCheck: true,
  words: [],
  layout: {
    kindInputs: 120,
    kindDrift: [],
    layouts: 240,
    layoutDrift: [],
    quality: { engine: "elk", width: 1380, height: 464, routedEdges: 9 },
    acts: { width: 1380, height: 464, ranks: 3, overlaps: 0 },
  },
});

function fakeParity({
  trees,
  fail = {},
  revision = HEAD,
  dirty = "",
  untracked = [],
  docker: available = true,
} = {}) {
  const calls = [];
  const removed = [];
  const docker = (args) => {
    calls.push(args);
    const key = args[0] === "image" ? `image ${args[1]}` : args[0];
    if (key === "version")
      return { status: available ? 0 : 1, stdout: "", stderr: "" };
    if (key === "image inspect")
      return revision === null
        ? { status: 1, stdout: "", stderr: "" }
        : { status: 0, stdout: `${revision}\n`, stderr: "" };
    if (key === "build" && fail.build === args.at(-1))
      return { status: 1, stdout: "", stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  const result = parity.runParity({
    docker,
    git: (...args) =>
      args[0] === "rev-parse"
        ? HEAD
        : args[0] === "ls-files"
          ? untracked.join("\0")
          : dirty,
    dockerignore: () => "*\n!scripts/\n!scripts/atlas.mjs\nscripts/tests\n",
    builderTag: "builder",
    base: () => "node@sha256:1",
    workDir: () => "/work",
    contexts: () => ({ edition: "/work/edition", inTree: "/work/in-tree" }),
    hash: (dir) => trees[dir.endsWith("edition") ? 0 : 1],
    removeDir: (dir) => removed.push(dir),
    suffix: "t",
    out: () => {},
    err: () => {},
  });
  return { result, calls, removed };
}

test("runParity: 0 identical, 1 different or a failed build, 2 not run; it cleans up on every path", () => {
  const tree = [{ path: "x", digest: "sha256:1" }];
  const cleanup = (calls) =>
    calls
      .filter((c) => c[0] === "rm" || (c[0] === "image" && c[1] === "rm"))
      .map((c) => c.at(-1));
  const same = fakeParity({ trees: [tree, tree] });
  assert.equal(same.result, 0);
  assert.deepEqual(cleanup(same.calls), [
    "atlas-parity-edition-t-export",
    "atlas-parity-in-tree-t-export",
    "atlas-parity-edition-t",
    "atlas-parity-in-tree-t",
  ]);
  assert.deepEqual(same.removed, ["/work"]);
  assert.ok(
    same.calls.some(
      (c) => c[0] === "cp" && c[1] === "atlas-parity-edition-t-export:/app",
    ),
  );
  const differ = fakeParity({
    trees: [tree, [{ path: "x", digest: "sha256:2" }]],
  });
  assert.equal(differ.result, 1);
  assert.equal(cleanup(differ.calls).length, 4);
  assert.deepEqual(differ.removed, ["/work"]);
  const broken = fakeParity({
    trees: [tree, tree],
    fail: { build: "/work/in-tree" },
  });
  assert.equal(broken.result, 1);
  assert.deepEqual(cleanup(broken.calls), [
    "atlas-parity-edition-t-export",
    "atlas-parity-edition-t",
  ]);
  assert.deepEqual(broken.removed, ["/work"]);
  for (const notRun of [
    fakeParity({ trees: [tree, tree], docker: false }),
    fakeParity({ trees: [tree, tree], revision: null }),
    fakeParity({ trees: [tree, tree], revision: "d".repeat(40) }),
    fakeParity({ trees: [tree, tree], revision: "unknown" }),
    fakeParity({ trees: [tree, tree], dirty: " M Dockerfile" }),
    // an untracked file the image build would copy
    fakeParity({ trees: [tree, tree], untracked: ["scripts/atlas.mjs"] }),
  ]) {
    assert.equal(notRun.result, 2);
    assert.ok(!notRun.calls.some((c) => c[0] === "build"), "nothing is built");
    assert.deepEqual(notRun.removed, []);
  }
  // Untracked files that .dockerignore keeps out of the build context do not stop it.
  assert.equal(
    fakeParity({
      trees: [tree, tree],
      untracked: ["notes.txt", "scripts/tests/new.test.mjs"],
    }).result,
    0,
  );
});

test("smoke: the probe image adds only the pack; version problems are named", () => {
  assert.equal(
    smoke.probeDockerfile("b:1"),
    "FROM b:1\nCOPY acme/ /app/pack/acme/\n",
  );
  const base = "node@sha256:1";
  const good = JSON.stringify({
    version: "0.0.0-edge.cccccccccccc",
    commit: HEAD,
    runtimeBase: base,
    packContract: { oldest: 1, current: 1 },
    schema: 99,
  });
  assert.deepEqual(
    smoke.versionProblems(good, { revision: HEAD, runtimeBase: base }),
    [],
  );
  assert.equal(
    smoke.versionProblems("nope", { revision: HEAD, runtimeBase: base }).length,
    1,
  );
  const unbaked = JSON.stringify({
    version: null,
    commit: null,
    runtimeBase: base,
    packContract: { oldest: 1, current: 1 },
    schema: 99,
  });
  assert.equal(
    smoke.versionProblems(unbaked, { revision: HEAD, runtimeBase: base })
      .length,
    2,
  );
  assert.deepEqual(
    smoke.versionProblems(unbaked, { revision: "unknown", runtimeBase: base }),
    [],
  );
  assert.equal(
    smoke.versionProblems(good, { revision: HEAD, runtimeBase: "other" })
      .length,
    1,
  );
  const steps = smoke.smokeSteps({
    builderTag: "b",
    probeTag: "p",
    expect: { revision: HEAD, runtimeBase: base, pnpm: "9.15.4" },
  });
  for (const step of steps)
    assert.deepEqual(
      step.args.slice(0, 4),
      ["run", "--rm", "--network", "none"],
      step.name,
    );
  assert.deepEqual(
    steps.map((s) => s.name),
    [
      "whoami",
      "contract A3 contents",
      "pack test kit names",
      "atlas pack check --pack acme",
      "atlas build --pack acme --ops",
      "atlas version",
      "pnpm --version (offline)",
    ],
  );
  assert.deepEqual(steps[3].args.slice(4), [
    "p",
    "atlas",
    "pack",
    "check",
    "--pack",
    "acme",
  ]);
  assert.deepEqual(steps[5].args.slice(4), ["p", "atlas", "version"]);
  // DG-529: the kit probe runs in the plain builder and reads the kit by its image path.
  assert.deepEqual(steps[2].args.slice(4, 8), [
    "b",
    "node",
    "--input-type=module",
    "--eval",
  ]);
  assert.match(steps[2].args[8], /import\("\/app\/test-kit\/index\.mjs"\)/);
  for (const name of [
    'core("presentation-fixtures")',
    "authoringPackage(",
    "checkAuthoringPackage(",
    'coreFile("served-skills")',
    '"/app/scripts/authoring-package.mjs"',
    'cli("build", bundle)',
    'cli("check", bundle)',
    "organizationWords()",
    "layoutHarness()",
    // The layout quality and acts measurements run too, on one base corpus file.
    "h.layoutQuality.openHarness(modules)",
    'quality.analyze(input.text, "LR")',
    "h.acts.loadMeasure()",
    'acts.measure(input.text, "LR")',
    JSON.stringify(smoke.MEASURED_INPUT),
  ])
    assert.ok(steps[2].args[8].includes(name), name);
  assert.deepEqual(steps[2].check({ status: 0, stdout: KIT_FACTS }), []);
  assert.deepEqual(
    steps[2].check({
      status: 0,
      stdout: JSON.stringify({
        ...JSON.parse(KIT_FACTS),
        fixtures: "/app/tests/fixtures/presentations/",
        checked: false,
      }),
    }),
    [
      'presentation fixtures read from "/app/tests/fixtures/presentations/", not the staged kit data',
      "the authoring package did not build and check",
    ],
  );
  assert.deepEqual(
    steps[2].check({
      status: 0,
      stdout: JSON.stringify({ ...JSON.parse(KIT_FACTS), cliCheck: false }),
    }),
    [
      "node scripts/authoring-package.mjs build|check does not reproduce the kit's package",
    ],
  );
  assert.deepEqual(
    steps[2].check({
      status: 0,
      stdout: JSON.stringify({
        ...JSON.parse(KIT_FACTS),
        words: ["someword"],
        layout:
          "Pack test kit: layoutHarness() needs scripts/kind-baseline.mjs, which this tree does not carry",
      }),
    }),
    [
      'organizationWords() gave ["someword"], not the neutral pack\'s none',
      'layoutHarness() gave "Pack test kit: layoutHarness() needs scripts/kind-baseline.mjs, which this tree does not carry", not a measurement',
    ],
  );
  // A measurement that drifts from the committed baselines, or measured nothing.
  assert.deepEqual(
    steps[2].check({
      status: 0,
      stdout: JSON.stringify({
        ...JSON.parse(KIT_FACTS),
        layout: {
          ...JSON.parse(KIT_FACTS).layout,
          kindInputs: 0,
          kindDrift: ["probes/a.yaml: view changed"],
          layouts: 4,
          layoutDrift: ["b", "c", "d", "e"],
        },
      }),
    }),
    [
      "layoutHarness() measured no inputs",
      "layoutHarness() drifted from the committed baselines: probes/a.yaml: view changed; b; c; and 2 more",
    ],
  );
  // A layout quality or acts result that is missing, skipped or empty is not a measurement.
  const measured = JSON.parse(KIT_FACTS).layout;
  const layoutWith = (layout) =>
    steps[2].check({
      status: 0,
      stdout: JSON.stringify({
        ...JSON.parse(KIT_FACTS),
        layout: { ...measured, ...layout },
      }),
    });
  const input = "corpus/examples/clickhouse-cloud-stack.yaml";
  assert.equal(smoke.MEASURED_INPUT, input);
  assert.deepEqual(layoutWith({ quality: undefined, acts: undefined }), [
    `layoutQuality.openHarness().analyze() gave undefined, not a measurement of ${input}`,
    `acts.loadMeasure().measure() gave undefined, not a measurement of ${input}`,
  ]);
  assert.deepEqual(
    layoutWith({
      quality: { skipped: "does not compile to a diagram" },
      acts: { ...measured.acts, width: 0 },
    }),
    [
      `layoutQuality.openHarness().analyze() gave {"skipped":"does not compile to a diagram"}, not a measurement of ${input}`,
      `acts.loadMeasure().measure() gave {"width":0,"height":464,"ranks":3,"overlaps":0}, not a measurement of ${input}`,
    ],
  );
  assert.deepEqual(
    layoutWith({
      quality: { ...measured.quality, routedEdges: 0 },
      acts: { ...measured.acts, overlaps: null },
    }),
    [
      `layoutQuality.openHarness().analyze() gave {"engine":"elk","width":1380,"height":464,"routedEdges":0}, not a measurement of ${input}`,
      `acts.loadMeasure().measure() gave {"width":1380,"height":464,"ranks":3,"overlaps":null}, not a measurement of ${input}`,
    ],
  );
  assert.deepEqual(steps[2].check({ status: 1, stdout: "" }), [
    "exit 1",
    'the kit probe printed no JSON: ""',
  ]);
  assert.deepEqual(
    steps[1].check({ status: 0, stdout: "present: /app/docs\n" }),
    ["unexpected in the image: present: /app/docs"],
  );
});

function fakeSmoke({
  user = "node",
  pack = "neutral",
  failStep,
  absent = false,
} = {}) {
  const labels = {
    "org.opencontainers.image.version": "0.0.0-edge.cccccccccccc",
    "org.opencontainers.image.revision": HEAD,
    "org.opencontainers.image.created": "2026-11-24T10:00:00.000Z",
    "org.opencontainers.image.source": "https://example.com/atlas",
    "org.atlas.build": "1.261124.100000",
    "org.atlas.pack-contract": "1-2",
    "org.atlas.schema": "99",
    "org.atlas.pack": pack,
  };
  const calls = [];
  const removed = [];
  const docker = (args) => {
    calls.push(args);
    if (args[0] === "version") return { status: 0, stdout: "", stderr: "" };
    if (args[0] === "image" && args[1] === "inspect")
      return absent
        ? { status: 1, stdout: "", stderr: "" }
        : {
            status: 0,
            stdout: JSON.stringify([
              { Config: { User: user, Labels: labels } },
            ]),
            stderr: "",
          };
    if (args[0] === "inspect") return { status: 0, stdout: "0\n", stderr: "" };
    if (args[0] === "exec" && args.includes("node"))
      return {
        status: 0,
        stdout: '{"ready":200,"version":200,"body":"{}"}\n',
        stderr: "",
      };
    if (args[0] !== "run") return { status: 0, stdout: "", stderr: "" };
    const command = args.slice(5).join(" ");
    if (failStep && command.includes(failStep))
      return { status: 1, stdout: "", stderr: "boom" };
    if (command === "whoami")
      return { status: 0, stdout: "node\n", stderr: "" };
    if (command === "atlas version")
      return {
        status: 0,
        stdout: JSON.stringify({
          version: "v",
          commit: HEAD,
          runtimeBase: "node@sha256:1",
          packContract: { oldest: 1, current: 2 },
          schema: 99,
        }),
        stderr: "",
      };
    if (args.includes("pnpm"))
      return { status: 0, stdout: "9.15.4\n", stderr: "" };
    if (args.includes("--input-type=module"))
      return { status: 0, stdout: `${KIT_FACTS}\n`, stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  const result = smoke.runSmoke({
    docker,
    builderTag: "b",
    suffix: "t",
    probeTag: "probe",
    password: "pw-secret",
    makeContext: () => "/ctx",
    removeContext: (dir) => removed.push(dir),
    expectedRuntimeBase: () => "node@sha256:1",
    pnpmVersion: () => "9.15.4",
    out: () => {},
    err: () => {},
  });
  return { result, calls, removed };
}

test("runSmoke: 0 pass, 1 a failed step or a wrong image, 2 not run; the probe image is removed", () => {
  const pass = fakeSmoke();
  assert.equal(pass.result, 0);
  assert.deepEqual(pass.calls.at(-1), ["image", "rm", "--force", "probe"]);
  assert.deepEqual(pass.removed, ["/ctx"]);
  for (const failStep of ["pack check", "atlas build", "atlas version"]) {
    const failed = fakeSmoke({ failStep });
    assert.equal(failed.result, 1, failStep);
    assert.deepEqual(failed.calls.at(-1), ["image", "rm", "--force", "probe"]);
    assert.deepEqual(failed.removed, ["/ctx"]);
  }
  assert.equal(fakeSmoke({ user: "root" }).result, 1);
  assert.equal(fakeSmoke({ pack: "acme" }).result, 1);
  const absent = fakeSmoke({ absent: true });
  assert.equal(absent.result, 2);
  assert.ok(!absent.calls.some((c) => c[0] === "build"));
  // The dev step runs in the pass and its containers go before the probe image.
  const rms = pass.calls.filter((c) => c[0] === "rm").map((c) => c.at(-1));
  assert.deepEqual(rms, [
    "atlas-builder-smoke-dev-t",
    "atlas-builder-smoke-pg-t",
  ]);
  assert.ok(!JSON.stringify(pass.calls).includes("pw-secret"));
});

test("the atlas dev smoke step: a throwaway database, the builder in its network, no secret in argv", () => {
  const plan = smoke.devSmokePlan({ probeTag: "probe", suffix: "123-abcd" });
  assert.equal(smoke.DEV_SMOKE_PORT, 6290);
  assert.deepEqual(plan.startDatabase, [
    "run",
    "--detach",
    "--name",
    "atlas-builder-smoke-pg-123-abcd",
    "--network",
    "none",
    "--env",
    "POSTGRES_PASSWORD",
    "--env",
    "POSTGRES_USER=atlas_smoke",
    "--env",
    "POSTGRES_DB=atlas_smoke",
    "postgres:16",
  ]);
  assert.deepEqual(plan.databaseReady.slice(0, 2), [
    "exec",
    "atlas-builder-smoke-pg-123-abcd",
  ]);
  assert.match(plan.databaseReady.at(-1), /pg_isready -q -h 127\.0\.0\.1/);
  assert.deepEqual(plan.startDev, [
    "run",
    "--detach",
    "--name",
    "atlas-builder-smoke-dev-123-abcd",
    "--network",
    "container:atlas-builder-smoke-pg-123-abcd",
    "--env",
    "ATLAS_DATABASE_URL",
    "probe",
    "atlas",
    "dev",
    "--pack",
    "acme",
    "--port",
    "6290",
  ]);
  assert.deepEqual(plan.probe.slice(0, 5), [
    "exec",
    "atlas-builder-smoke-dev-123-abcd",
    "node",
    "--input-type=module",
    "-e",
  ]);
  assert.match(plan.probe.at(-1), /http:\/\/localhost:6290/);
  assert.match(plan.probe.at(-1), /\/health\/ready/);
  assert.match(plan.probe.at(-1), /\/api\/version/);
  assert.deepEqual(plan.stop, [
    "stop",
    "--time",
    "30",
    "atlas-builder-smoke-dev-123-abcd",
  ]);
  assert.deepEqual(plan.remove, [
    ["rm", "--force", "atlas-builder-smoke-dev-123-abcd"],
    ["rm", "--force", "atlas-builder-smoke-pg-123-abcd"],
  ]);
  const environment = smoke.devSmokeEnvironment("s3cret");
  assert.deepEqual(environment.database, { POSTGRES_PASSWORD: "s3cret" });
  assert.equal(
    environment.dev.ATLAS_DATABASE_URL,
    "postgresql://atlas_smoke:s3cret@127.0.0.1:5432/atlas_smoke",
  );
  // Never the shared development database, its volume or the owner's port.
  const all = JSON.stringify(plan);
  for (const forbidden of ["elabs-dev-postgres", "elabs-dev-pgdata", "6181"])
    assert.ok(!all.includes(forbidden), forbidden);
});

function fakeDevDocker({ fail, exitCode = "0" } = {}) {
  const calls = [];
  const docker = (args, options = {}) => {
    calls.push({ args, env: options.env });
    const key = `${args[0]} ${args[1]}`;
    if (fail && key.startsWith(fail))
      return { status: 1, stdout: "", stderr: "failed for s3cret" };
    if (args[0] === "exec" && args.includes("node"))
      return {
        status: 0,
        stdout: '{"ready":200,"version":200,"body":"{}"}\n',
        stderr: "",
      };
    if (args[0] === "inspect")
      return { status: 0, stdout: `${exitCode}\n`, stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  return { calls, docker };
}

test("runDevSmoke: secrets only in docker's environment, both containers always removed", () => {
  const printed = [];
  const run = (fake) =>
    smoke.runDevSmoke({
      docker: fake.docker,
      probeTag: "probe",
      suffix: "t",
      password: "s3cret",
      err: (line) => printed.push(line),
    });
  const ok = fakeDevDocker();
  assert.deepEqual(run(ok), []);
  assert.deepEqual(
    ok.calls.map((c) => c.args[0]),
    ["run", "exec", "run", "exec", "stop", "inspect", "rm", "rm"],
  );
  assert.deepEqual(ok.calls[0].env, { POSTGRES_PASSWORD: "s3cret" });
  assert.match(ok.calls[2].env.ATLAS_DATABASE_URL, /s3cret/);
  for (const { args, env } of ok.calls) {
    assert.ok(!args.join(" ").includes("s3cret"), args.join(" "));
    if (args[0] !== "run") assert.equal(env, undefined);
  }
  for (const [fail, problem] of [
    ["run --detach", /start the database: exit 1/],
    ["exec atlas-builder-smoke-pg-t", /database ready: exit 1/],
  ]) {
    const failed = fakeDevDocker({ fail });
    const problems = run(failed);
    assert.match(problems.join("\n"), problem);
    assert.deepEqual(
      failed.calls.slice(-2).map((c) => c.args),
      [
        ["rm", "--force", "atlas-builder-smoke-dev-t"],
        ["rm", "--force", "atlas-builder-smoke-pg-t"],
      ],
    );
  }
  const dirty = fakeDevDocker({ exitCode: "143" });
  assert.deepEqual(run(dirty), ["atlas dev exited 143 on stop"]);
  assert.equal(dirty.calls.at(-1).args.at(-1), "atlas-builder-smoke-pg-t");
  assert.ok(
    !printed.join("\n").includes("s3cret"),
    "the password is never printed",
  );
});

test("the builder package scripts", () => {
  const scripts = JSON.parse(text("package.json")).scripts;
  assert.equal(
    scripts["image:builder"],
    "node scripts/local-image.mjs builder",
  );
  assert.equal(
    scripts["smoke:builder"],
    "node scripts/smoke-builder-image.mjs",
  );
  assert.equal(scripts["builder:parity"], "node scripts/builder-parity.mjs");
  assert.ok(
    existsSync(
      join(dirname(fileURLToPath(import.meta.url)), "../edition/.dockerignore"),
    ),
  );
});

test("the builder carries the pack test kit and .dockerignore allows it", () => {
  const paths = copiedPaths();
  const ignore = text(".dockerignore").split("\n");
  for (const file of ["test-kit/index.mjs", "test-kit/package.json"])
    assert.ok(inImage(file, paths), `${file} is copied into the image`);
  assert.ok(ignore.includes("!test-kit/**"), "test-kit/** is allowed");
  assert.ok(ignore.includes("!schema/organization-pack.v2.json"));
  assert.match(text("Dockerfile"), /schema\/organization-pack\.v2\.json/);
});

/** The kit's modules: test-kit/index.mjs first, then every other module below test-kit/. */
function kitModules() {
  const files = readdirSync(join(root, "test-kit"), { recursive: true })
    .map((file) => `test-kit/${String(file).split("\\").join("/")}`)
    .filter(
      (file) =>
        file.endsWith(".mjs") &&
        !file.startsWith("test-kit/data/") &&
        file !== "test-kit/index.mjs",
    )
    .sort();
  return ["test-kit/index.mjs", ...files];
}

/**
 * The names of SERVER_MODULES (test-kit/core.mjs) the builder lacks: none since kit 1.1.0, which
 * keeps the 1.0 render entries in test-kit/surfaces/entries/.
 */
const KIT_SERVER_MODULES_SOURCE_ONLY = {};

/**
 * The names the kit publishes that only a source checkout resolves, each with the kit comment
 * that says so. Every other name must resolve in the builder image: since the measurement
 * scripts of layoutHarness() import only kit modules, none of the scripts the kit runs is
 * source checkout only.
 */
const KIT_NAMES_SOURCE_ONLY = {
  ...KIT_SERVER_MODULES_SOURCE_ONLY,
};

test("every name the pack test kit publishes resolves in the builder image (DG-529)", async () => {
  const kit = await import("../../test-kit/index.mjs");
  const data = await import("../../test-kit/data.mjs");
  // The kit's source: the index and every module of test-kit/ it is built from.
  const kitSource = kitModules().map(text).join("\n");
  const ignore = text(".dockerignore").split("\n");
  const paths = copiedPaths();
  const staged = data.dataFiles(root);
  const builder = stage(dockerfile, "builder");
  assert.match(
    builder,
    /^COPY --from=test-kit-data \/kit-data\/ \.\/test-kit\/data\/$/m,
    "the builder carries the staged kit data at test-kit/data/",
  );
  assert.match(
    stage(dockerfile, "test-kit-data"),
    /^RUN node test-kit\/data\.mjs \/kit-data$/m,
  );
  const packages = Object.keys({
    ...JSON.parse(text("package.json")).dependencies,
    ...JSON.parse(text("package.json")).devDependencies,
  });
  // A folder counts when the build context admits a file below it (.dockerignore names files).
  const admitted = (path) =>
    parity.dockerignoreAdmits(ignore, path) ||
    (existsSync(join(root, path)) &&
      statSync(join(root, path)).isDirectory() &&
      readdirSync(join(root, path), { recursive: true }).some((file) =>
        parity.dockerignoreAdmits(ignore, `${path}/${file}`),
      ));
  // The image's own files, globbed copies included: a file copied by a pattern
  // (catalog/*.yaml) or a folder copied in parts (workspace/, public/) is there too.
  const tree = builderTreeFiles();
  const builderHas = (path) =>
    ((inImage(path, paths) || inImage(`${path}/`, paths)) && admitted(path)) ||
    tree.some((file) => file === path || file.startsWith(`${path}/`));
  // Where a published path is in the builder: copied, made by `atlas build`, installed, or the
  // staged copy of the kit's data that coreFile and authoringPackage read.
  // A bare name is a package, except a core file: those are always repository paths (since
  // 1.2.0 `workspace` and `public` are top-level folders).
  const resolves = (path, kind) => {
    // The repository root (core file `repository-root`, since 1.2.0) is /app itself.
    if (path === "." && kind === "core file") return true;
    if (!path.includes("/") && kind !== "core file")
      return packages.includes(path);
    if (BUILD_OUTPUTS.some((dir) => path.startsWith(dir))) return true;
    if (path.startsWith("node_modules/"))
      return packages.some((name) => path.startsWith(`node_modules/${name}/`));
    if (builderHas(path)) return true;
    return staged.authoring.some(
      (file) => file === path || file.startsWith(`${path}/`),
    );
  };
  const published = [
    ...Object.entries(kit.CORE_MODULES).map(([n, p]) => [
      `core module ${n}`,
      p,
    ]),
    ...Object.entries(kit.SERVER_MODULES).map(([n, p]) => [
      `server module ${n}`,
      p,
    ]),
    ...Object.entries(kit.CORE_FILES).map(([n, p]) => [
      `core file ${n}`,
      p,
      "core file",
    ]),
    ...[...kitSource.matchAll(/["'](scripts\/[a-z/-]+\.mjs)["']/g)].map((m) => [
      `script ${m[1]}`,
      m[1],
    ]),
  ];
  assert.ok(
    published.some(([name]) => name === "script scripts/authoring-package.mjs"),
    "the walk sees the authoring package tool the kit runs",
  );
  for (const script of [
    "kind-baseline",
    "layout-baseline",
    "layout-quality",
    "acts-measure",
  ])
    assert.ok(
      published.some(([name]) => name === `script scripts/${script}.mjs`),
      `the walk sees the measurement script ${script} layoutHarness() runs`,
    );
  // A name the builder has only as staged kit data resolves only if the kit reads it there.
  const onlyStaged = published.filter(
    ([, path, kind]) =>
      path.includes("/") &&
      !BUILD_OUTPUTS.some((dir) => path.startsWith(dir)) &&
      !path.startsWith("node_modules/") &&
      !builderHas(path) &&
      resolves(path, kind),
  );
  for (const [name] of onlyStaged)
    assert.ok(
      name.startsWith("core file ") &&
        /export function coreFile\([^)]*\) \{\s*return located\(/.test(
          kitSource,
        ),
      `${name} is in the builder only as staged kit data, which the kit reads through located()`,
    );
  assert.match(
    kitSource,
    /build\(dataRoot\("authoring", root\), options\)/,
    "authoringPackage builds from the kit's authoring data",
  );
  const missing = published
    .filter(([, path, kind]) => !resolves(path, kind))
    .map(([name]) => name)
    .sort();
  assert.deepEqual(
    missing,
    Object.keys(KIT_NAMES_SOURCE_ONLY).sort(),
    "a published kit name the builder lacks fails here; only the documented source-only names may",
  );
  for (const [name, note] of Object.entries(KIT_NAMES_SOURCE_ONLY)) {
    const path = published.find(([n]) => n === name)[1];
    const line = kitSource
      .split("\n")
      .findIndex((l) => l.includes(`"${path}"`));
    assert.ok(line >= 0, `${name} is in the kit`);
    assert.ok(
      kitSource
        .split("\n")
        .slice(Math.max(0, line - 3), line + 1)
        .some((l) => l.includes(note)),
      `the kit marks ${name} "${note}"`,
    );
  }
  assert.ok(
    !/Source checkout only: the presentation|\(source checkout only\): its pack/i.test(
      kitSource,
    ),
    "presentation-fixtures and authoringPackage are no longer source checkout only",
  );
  assert.doesNotMatch(
    kitSource,
    /\(source checkout only\)|only a source checkout carries/,
    "layoutHarness() is no longer source checkout only",
  );
});

/**
 * What server/catalog-fs.mjs (the module catalogRead() reads through) gives: its exports, and
 * the shape of the catalog catalogRead() reads. Run in the builder-shaped tree (part of
 * TREE_PROBE) and in this checkout; the two must agree.
 */
async function catalogFacts(kit, moduleUrl) {
  const module = await import(moduleUrl);
  const catalog = await (await kit.catalogRead()).readAll([]);
  return {
    exports: Object.keys(module).sort(),
    catalog: Object.keys(catalog).sort(),
  };
}

/** The base corpus file the layout measurement lays out (there with every pack). */
const MEASURED = "corpus/examples/clickhouse-cloud-stack.yaml";

/**
 * A real layout measurement through the kit's layoutHarness(): the kind and layout snapshots of
 * every input against their committed baselines, the quality metrics and the acts extent of one
 * corpus file. Run in the builder-shaped tree (its source is part of TREE_PROBE) and in this
 * checkout, which must agree.
 */
async function measureLayout(kit, measured) {
  const h = await kit.layoutHarness();
  const kind = await h.kindBaseline.snapshotAll();
  const input = (await h.kindBaseline.inputs()).find(
    (i) => i.name === measured,
  );
  if (!input) return `no input ${measured}`;
  const modules = await h.layoutBaseline.loadModules();
  const quality = await h.layoutQuality.openHarness(modules);
  let layout;
  let analysis;
  try {
    layout = await h.layoutBaseline.snapshotAll(modules);
    analysis = await quality.analyze(input.text, "LR");
  } finally {
    await quality.close();
  }
  const acts = await h.acts.loadMeasure();
  let extent;
  try {
    const { width, height, ranks, overlaps } = await acts.measure(
      input.text,
      "LR",
    );
    extent = { width, height, ranks, overlaps };
  } finally {
    await acts.close();
  }
  return {
    kindInputs: Object.keys(kind).length,
    kindDrift: h.kindBaseline.diffSnapshots(
      (await h.kindBaseline.readBaseline()).files,
      kind,
    ),
    layouts: h.layoutBaseline.flatten(layout).size,
    layoutDrift: h.layoutBaseline.diffSnapshots(
      (await h.layoutBaseline.readBaseline()).files,
      layout,
    ),
    analysis: JSON.parse(JSON.stringify(analysis)),
    extent,
  };
}

/** What the kit probe reports in a builder-shaped tree (run there with the kit's test loader). */
const TREE_PROBE = `
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const tree = process.cwd();
const kit = await import("@atlas/pack-test-kit");
const planned = Symbol.for("atlas.pack-test-kit.planned");
const modules = {};
for (const file of JSON.parse(process.argv[1])) {
  try {
    modules[file] = Object.keys(await import(pathToFileURL(join(tree, file)).href)).sort();
  } catch (error) {
    modules[file] = String(error);
  }
}
const core = {};
for (const [name, path] of Object.entries(kit.CORE_MODULES)) {
  if (path.startsWith(".managed/")) { core[name] = "build output"; continue; }
  try { await kit.core(name); core[name] = "ok"; } catch (error) { core[name] = String(error); }
}
const server = {};
for (const [name, path] of Object.entries(kit.SERVER_MODULES))
  server[name] = existsSync(join(tree, path));
const files = {};
for (const name of Object.keys(kit.CORE_FILES)) {
  const file = kit.coreFile(name);
  files[name] = (file === tree || file.startsWith(tree + "/")) && existsSync(file);
}
const refusals = {};
for (const [name, value] of Object.entries(kit))
  if (typeof value === "function" && value[planned]) {
    try { await value(); refusals[name] = "no refusal"; }
    catch (error) { refusals[name] = error instanceof kit.PackTestKitError ? error.message : String(error); }
  }
// Kit 1.1 publishes every name, so stubs the kit's own factory builds prove the refusal here.
const factory = await import(pathToFileURL(join(tree, "test-kit/errors.mjs")).href);
const outcome = async (stub, ...args) => {
  try { await stub(...args); return "no refusal"; }
  catch (error) { return error instanceof kit.PackTestKitError ? error.message : String(error); }
};
const synthetic = {};
for (const [name, stub] of [
  ["probeName", factory.planned("probeName")],
  ["probeNameAsync", factory.plannedAsync("probeNameAsync")],
])
  synthetic[name] = {
    marked: stub[planned] === true,
    bare: await outcome(stub),
    withArgs: await outcome(stub, "x", { id: "neutral" }),
  };
// The harnesses and two render entries a pack check loads, run for real.
const harness = {};
const attempt = async (name, run) => {
  try { harness[name] = await run(); } catch (error) { harness[name] = String(error); }
};
await attempt("organizationWords", () => kit.organizationWords());
const authoring = await kit.authoringPackage().catch((error) => String(error));
await attempt("authoringCheck", async () =>
  typeof authoring === "string" ? authoring : authoring.check() === authoring.bundle.sha256);
await attempt("checkAuthoringPackage", async () =>
  typeof authoring === "string" ? authoring
    : (await kit.checkAuthoringPackage(authoring.bundle)) === authoring.bundle.sha256);
await attempt("render", async () =>
  typeof authoring === "string" ? authoring : authoring.render("{{pack:unknown-key}}"));
${catalogFacts.toString()}
// catalogRead() reads through server/catalog-fs.mjs: the module itself, and the capability.
await attempt("catalogRead", () => catalogFacts(kit, pathToFileURL(join(tree, "server/catalog-fs.mjs")).href));
${measureLayout.toString()}
await attempt("layoutHarness", () => measureLayout(kit, ${JSON.stringify(MEASURED)}));
const loaded = {};
const testServer = await kit.testServer();
try {
  for (const name of ["kind-chrome", "release-notes"])
    try { loaded[name] = Object.keys(await testServer.load(name)).length > 0; }
    catch (error) { loaded[name] = String(error); }
} finally {
  await testServer.close();
}
console.log(JSON.stringify({
  exports: Object.keys(kit).sort(),
  kitVersion: kit.KIT_VERSION,
  pack: (await kit.loadPack()).id,
  modules, core, server, files, refusals, synthetic, harness, loaded,
}));
`;

test("the pack test kit and every capability module load in a builder-shaped tree, and every name resolves there (DG-529)", async () => {
  const kit = await import("../../test-kit/index.mjs");
  const data = await import("../../test-kit/data.mjs");
  const files = builderTreeFiles();
  for (const file of [
    "test-kit/index.mjs",
    "test-kit/errors.mjs",
    "scripts/register-css-test-loader.mjs",
    "pack/neutral/pack.json",
  ])
    assert.ok(files.includes(file), `${file} is in the builder tree`);
  for (const file of [
    "scripts/tests/builder-image.test.mjs",
    "tests/fixtures/presentations/expected.json",
    "mcp/authoring-package.json",
    "scripts/tests/helpers/vite-server.mjs",
    "scripts/tests/helpers/dialect-fixtures.mjs",
    "scripts/fixtures/layout-baseline/layout.json",
  ])
    assert.ok(!files.includes(file), `${file} stays out of the builder tree`);
  for (const file of [
    "scripts/check-organization-words.mjs",
    "server/catalog-fs.mjs",
    "scripts/kind-baseline.mjs",
    "scripts/layout-baseline.mjs",
    "scripts/layout-quality.mjs",
    "scripts/acts-measure.mjs",
    "scripts/curate-pack-catalog.mjs",
    "scripts/pack-curation.mjs",
    "test-kit/vite-server.mjs",
    "schema/arch-diagram.v2.schema.json",
    "schema/story-template.v1.json",
  ])
    assert.ok(files.includes(file), `${file} is in the builder tree`);
  const work = mkdtempSync(join(tmpdir(), "atlas-kit-builder-tree-"));
  try {
    const tree = join(work, "app");
    for (const file of files) {
      mkdirSync(dirname(join(tree, file)), { recursive: true });
      cpSync(join(root, file), join(tree, file));
    }
    // COPY --from=test-kit-data /kit-data/ ./test-kit/data/, and the installed packages.
    data.stageData(join(tree, data.STAGED_DATA));
    symlinkSync(join(root, "node_modules"), join(tree, "node_modules"), "dir");
    const kitFiles = kitModules();
    const env = { ...process.env };
    delete env.ATLAS_PACK;
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "./scripts/register-css-test-loader.mjs",
        "--input-type=module",
        "--eval",
        TREE_PROBE,
        JSON.stringify(kitFiles),
      ],
      { cwd: tree, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(run.status, 0, run.stderr);
    const facts = JSON.parse(run.stdout.trim().split("\n").at(-1));
    assert.deepEqual(facts.exports, Object.keys(kit).sort());
    assert.equal(facts.kitVersion, kit.KIT_VERSION);
    assert.equal(facts.pack, "neutral");
    for (const file of kitFiles)
      assert.ok(
        Array.isArray(facts.modules[file]),
        `${file} loads in the builder tree: ${facts.modules[file]}`,
      );
    assert.deepEqual(
      facts.modules["test-kit/index.mjs"],
      Object.keys(kit).sort(),
    );
    for (const [name, path] of Object.entries(kit.CORE_MODULES))
      assert.equal(
        facts.core[name],
        BUILD_OUTPUTS.some((dir) => path.startsWith(dir))
          ? "build output"
          : "ok",
        `core("${name}") imports in the builder tree`,
      );
    const sourceOnly = Object.keys(KIT_NAMES_SOURCE_ONLY)
      .filter((name) => name.startsWith("server module "))
      .map((name) => name.slice("server module ".length));
    for (const name of Object.keys(kit.SERVER_MODULES))
      assert.equal(
        facts.server[name],
        !sourceOnly.includes(name),
        `server module ${name} ${sourceOnly.includes(name) ? "is source checkout only" : "is in the builder tree"}`,
      );
    for (const name of Object.keys(kit.CORE_FILES))
      assert.equal(facts.files[name], true, `coreFile("${name}") resolves`);
    assert.deepEqual(
      Object.keys(facts.refusals).sort(),
      Object.keys(kit)
        .filter(
          (name) => kit[name]?.[Symbol.for("atlas.pack-test-kit.planned")],
        )
        .sort(),
      "every planned name is probed in the builder tree",
    );
    for (const [name, message] of Object.entries(facts.refusals))
      assert.equal(
        message,
        `Pack test kit: ${name}() is planned and not yet available in this kit version`,
      );
    // Kit 1.1 publishes every name (the set above is empty): a stub the kit's factory builds
    // still refuses in the builder tree, marked planned, whatever its arguments.
    const refusal = (name) =>
      `Pack test kit: ${name}() is planned and not yet available in this kit version`;
    assert.deepEqual(facts.synthetic, {
      probeName: {
        marked: true,
        bare: refusal("probeName"),
        withArgs: refusal("probeName"),
      },
      probeNameAsync: {
        marked: true,
        bare: refusal("probeNameAsync"),
        withArgs: refusal("probeNameAsync"),
      },
    });
    // The harnesses run in the builder: the neutral pack declares no organization words, the
    // authoring package builds and checks from the staged copy, and layoutHarness measures
    // from the staged fixtures: no drift from the committed baselines, and the very numbers
    // this checkout measures.
    const {
      layoutHarness: measured,
      catalogRead: catalog,
      ...others
    } = facts.harness;
    assert.deepEqual(others, {
      organizationWords: [],
      authoringCheck: true,
      checkAuthoringPackage: true,
      render: "{{pack:unknown-key}}",
    });
    assert.equal(typeof measured, "object", `layoutHarness: ${measured}`);
    assert.deepEqual(measured.kindDrift, [], "kind baseline drift in the tree");
    assert.deepEqual(measured.layoutDrift, [], "layout drift in the tree");
    assert.ok(measured.kindInputs > 0 && measured.layouts > 0);
    assert.equal(typeof measured.analysis.skipped, "undefined");
    assert.ok(measured.extent.width > 0 && measured.extent.height > 0);
    assert.deepEqual(measured, await measureLayout(kit, MEASURED));
    // server/catalog-fs.mjs loads in the tree, and catalogRead() reads the catalog through it.
    assert.equal(typeof catalog, "object", `catalogRead: ${catalog}`);
    assert.ok(catalog.exports.includes("readAll"), catalog.exports.join());
    assert.ok(catalog.catalog.length > 0, "catalogRead() reads a catalog");
    assert.deepEqual(
      catalog,
      await catalogFacts(
        kit,
        new URL("../../server/catalog-fs.mjs", import.meta.url).href,
      ),
    );
    assert.deepEqual(facts.loaded, {
      "kind-chrome": true,
      "release-notes": true,
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("the test-kit-data stage copies every file the kit stages, and .dockerignore admits each", async () => {
  const data = await import("../../test-kit/data.mjs");
  const ignore = text(".dockerignore").split("\n");
  // The stage starts from `source`, so it has the source stage's files and its own.
  const stagePaths = copiedPaths(["source", "test-kit-data"]);
  const staged = data.dataFiles(root);
  // Every set the kit stages: the authoring sources at their paths, each fixture set below its
  // checkout folder.
  assert.deepEqual(Object.keys(staged), [
    "authoring",
    ...Object.keys(data.FIXTURE_DATA),
  ]);
  const files = [
    ...staged.authoring,
    ...Object.entries(data.FIXTURE_DATA).flatMap(([name, set]) =>
      staged[name].map((f) => `${set.checkout}/${f}`),
    ),
  ];
  for (const file of [
    "docs/illustration-authoring.md",
    "mcp/skills/atlas/SKILL.md",
    "tests/fixtures/presentations/expected.json",
    "src/spec/dialect/__fixtures__/valid-min.yaml",
    "scripts/fixtures/kind-baseline/catalog.json",
    "scripts/fixtures/layout-baseline/layout.json",
    "scripts/tests/fixtures/banking-model.json",
    "tests/fixtures/stories/minimal-mixed.md",
    "tests/fixtures/story-player/til-layers-embed.mjs",
    "tests/story-template-harness/fixtures.mjs",
  ])
    assert.ok(files.includes(file), file);
  for (const file of files) {
    assert.ok(
      inImage(file, stagePaths),
      `${file} is copied into the test-kit-data stage`,
    );
    assert.ok(
      parity.dockerignoreAdmits(ignore, file),
      `${file} is allowed by .dockerignore`,
    );
  }
  // The context stays narrow: other documents, tests and agent skills stay out.
  for (const file of [
    "docs/testing.md",
    "mcp/README.md",
    "tests/fixtures/story-sessions/studio-session.json",
    "tests/fixtures/story-player/chrome-baselines/strip-1280-dark.png",
    "tests/fixtures/story-player/story-store-entry.ts",
    "tests/story-template-harness/main.tsx",
    "scripts/tests/fixtures/tree-entry.ts",
    ".agents/skills/atlas-change/SKILL.md",
    "test-kit/data/presentations/expected.json",
    // The explicit exclusions hold below the two folders admitted after them.
    "mcp/skills/atlas/.env",
    "mcp/skills/.env.local",
    "mcp/skills/atlas/credentials.json",
    "mcp/skills/atlas/x.pem",
    "mcp/skills/node_modules/a/index.js",
    "mcp/skills/.git/config",
    "mcp/skills/.agents/notes.md",
    "mcp/skills/atlas/AGENTS.md",
    "mcp/skills/atlas/__tests__/a.mjs",
    "mcp/skills/atlas/x.test.mjs",
    "tests/fixtures/presentations/a.key",
    "tests/fixtures/presentations/.env",
    "tests/fixtures/presentations/lint/x.test.mjs",
    "tests/fixtures/presentations/lint/x.spec.ts",
    "tests/fixtures/presentations/credentials.yaml",
    "tests/fixtures/presentations/node_modules/a/index.js",
    "tests/fixtures/presentations/__fixtures__/a.json",
    // A .git file (a worktree's pointer) below either admitted folder stays out too.
    "mcp/skills/.git",
    "tests/fixtures/presentations/.git",
    // And below the carried fixture folders (test-kit/data.mjs, FIXTURE_DATA).
    "tests/fixtures/stories/.env",
    "tests/fixtures/stories/lint/a.key",
    "tests/fixtures/story-ops/credentials.json",
    "tests/fixtures/story-ops/x.test.mjs",
    "tests/fixtures/design/node_modules/a/index.js",
    "tests/fixtures/design/.git/config",
    "tests/fixtures/stories/.git",
    "tests/fixtures/story-player/x.test.mjs",
    "tests/fixtures/story-player/.env.json",
    "scripts/fixtures/kind-baseline/corpus/x.pem",
    "scripts/fixtures/kind-baseline/__tests__/a.mjs",
    "scripts/fixtures/layout-quality/AGENTS.md",
    "scripts/fixtures/layout-baseline/.env",
    "scripts/fixtures/layout-baseline/x.test.mjs",
    "scripts/fixtures/layout-quality/__fixtures__/a.yaml",
    // And below the dialect fixtures, admitted after the re-applied __fixtures__ exclusion.
    "src/spec/dialect/__fixtures__/.env",
    "src/spec/dialect/__fixtures__/illustration/a.key",
    "src/spec/dialect/__fixtures__/.git",
    "src/spec/dialect/__fixtures__/.git/config",
    "src/spec/dialect/__fixtures__/node_modules/a/index.js",
    "src/spec/dialect/__fixtures__/x.test.yaml",
    "src/spec/dialect/__fixtures__/credentials.yaml",
    "src/spec/dialect/__fixtures__/__tests__/a.mjs",
    // SKILL.md and a tests folder below the dialect fixtures stay out as well.
    "src/spec/dialect/__fixtures__/SKILL.md",
    "src/spec/dialect/__fixtures__/illustration/SKILL.md",
    "src/spec/dialect/__fixtures__/tests",
    "src/spec/dialect/__fixtures__/tests/a.yaml",
    "src/spec/dialect/__fixtures__/illustration/tests/a.yaml",
  ])
    assert.equal(parity.dockerignoreAdmits(ignore, file), false, file);
  // Those two exclusions stay scoped: the served skills and the core fixtures under tests/
  // are still admitted, and the admits sit above the second exclusion block.
  for (const file of [
    "mcp/skills/atlas/SKILL.md",
    "tests/fixtures/stories/minimal-mixed.md",
    "tests/fixtures/presentations/expected.json",
  ])
    assert.ok(parity.dockerignoreAdmits(ignore, file), file);
  const lines = ignore.map((line) => line.trim());
  const secondBlock = lines.indexOf(
    "**/.env*",
    lines.indexOf("!mcp/skills/**"),
  );
  for (const admit of [
    "!mcp/skills/**",
    "!tests/fixtures/presentations/**",
    "!tests/fixtures/stories/**",
  ])
    assert.ok(
      lines.indexOf(admit) >= 0 && lines.indexOf(admit) < secondBlock,
      `${admit} sits above the second exclusion block`,
    );
  // The story player's COPY line names exactly the files the kit stages from that folder: no
  // missing one and no extra one.
  const storyPlayer = data.FIXTURE_DATA["story-player"].checkout;
  const storyPlayerCopies = [
    ...stage(dockerfile, "test-kit-data").matchAll(/^COPY (?!--)(.+) (\S+)$/gm),
  ]
    .flatMap((m) => m[1].split(" "))
    .filter((src) => src.startsWith(`${storyPlayer}/`))
    .sort();
  assert.deepEqual(
    storyPlayerCopies,
    staged["story-player"].map((f) => `${storyPlayer}/${f}`).sort(),
  );
});

test("below the measurement and dialect fixtures, instructions, keys, npm settings, tests and nested __fixtures__ stay out (DG-529)", () => {
  const ignore = text(".dockerignore").split("\n");
  // The source and test-kit-data stages copy these folders whole, so only .dockerignore keeps a
  // file below them out of the image.
  const paths = copiedPaths(["source", "test-kit-data"]);
  const hostile = [
    ...[
      "scripts/fixtures/kind-baseline",
      "scripts/fixtures/kind-baseline/corpus/examples",
      "scripts/fixtures/layout-baseline",
      "scripts/fixtures/layout-quality",
    ].flatMap((dir) => [
      `${dir}/id_rsa`,
      `${dir}/id_rsa.pub`,
      `${dir}/.npmrc`,
      `${dir}/CLAUDE.md`,
      `${dir}/README.md`,
      `${dir}/SKILL.md`,
      `${dir}/tests`,
      `${dir}/tests/a.yaml`,
    ]),
    "src/spec/dialect/__fixtures__/id_rsa",
    "src/spec/dialect/__fixtures__/illustration/id_rsa_ed25519",
    "src/spec/dialect/__fixtures__/.npmrc",
    "src/spec/dialect/__fixtures__/illustration/.npmrc",
    "src/spec/dialect/__fixtures__/CLAUDE.md",
    "src/spec/dialect/__fixtures__/illustration/CLAUDE.md",
    "src/spec/dialect/__fixtures__/README.md",
    "src/spec/dialect/__fixtures__/illustration/README.md",
    // Only the top level of the dialect fixtures is kit data.
    "src/spec/dialect/__fixtures__/__fixtures__",
    "src/spec/dialect/__fixtures__/__fixtures__/a.yaml",
    "src/spec/dialect/__fixtures__/illustration/__fixtures__/a.yaml",
  ];
  for (const file of hostile) {
    assert.ok(inImage(file, paths), `${file} is below a copied folder`);
    assert.equal(parity.dockerignoreAdmits(ignore, file), false, file);
  }
  // The data itself stays in, top level and nested, and so does what the narrower exclusions
  // must not reach: the served skills and the core fixtures' README and tests paths.
  for (const file of [
    "scripts/fixtures/kind-baseline/corpus/examples/clickhouse-cloud-stack.yaml",
    "scripts/fixtures/layout-baseline/layout.json",
    "scripts/fixtures/layout-quality/order-platform.yaml",
    "src/spec/dialect/__fixtures__/valid-min.yaml",
    "src/spec/dialect/__fixtures__/illustration/anatomy.yaml",
    "mcp/skills/atlas/SKILL.md",
    "tests/fixtures/presentations/README.md",
  ])
    assert.ok(parity.dockerignoreAdmits(ignore, file), file);
  // Every file the builder carries from those folders is admitted data, none of the names above.
  const carried = builderTreeFiles().filter(
    (file) =>
      file.startsWith("scripts/fixtures/") ||
      file.startsWith("src/spec/dialect/__fixtures__/"),
  );
  assert.ok(carried.length > 0, "the builder carries the fixture folders");
  for (const file of carried)
    assert.doesNotMatch(
      file,
      /(^|\/)(id_rsa[^/]*|\.npmrc|CLAUDE\.md|README\.md|SKILL\.md|tests\/.*)$|__fixtures__\/.*__fixtures__\//,
      file,
    );
});

test("the kit's harness files enter the builder context, and nothing beside them does (DG-529)", () => {
  const ignore = text(".dockerignore").split("\n");
  const paths = copiedPaths();
  for (const file of [
    "scripts/check-organization-words.mjs",
    "server/catalog-fs.mjs",
    "schema/arch-diagram.v2.schema.json",
    "schema/story-template.v1.json",
    "scripts/kind-baseline.mjs",
    "scripts/layout-baseline.mjs",
    "scripts/layout-quality.mjs",
    "scripts/acts-measure.mjs",
    "scripts/curate-pack-catalog.mjs",
    "scripts/pack-curation.mjs",
  ]) {
    assert.ok(inImage(file, paths), `${file} is copied into the builder`);
    assert.equal(parity.dockerignoreAdmits(ignore, file), true, file);
  }
  // Secrets, env files, keys, installed packages, .git, tests and core fixtures stay out.
  for (const file of [
    ".git",
    ".git/config",
    "server/.git",
    "schema/.env",
    "server/.env.local",
    "scripts/.env",
    "schema/credentials.json",
    "server/x.pem",
    "schema/x.key",
    "server/node_modules/a/index.js",
    "scripts/tests/builder-image.test.mjs",
    "scripts/check-organization-words.test.mjs",
    "server/catalog-fs.test.mjs",
    "schema/arch-diagram.v2.schema.test.json",
    // The dialect fixtures are kit data (test-kit/data.mjs); every other core fixture stays out.
    "src/spec/compose/__fixtures__/a.yaml",
    "tests/fixtures/story-sessions/studio-session.json",
  ])
    assert.equal(parity.dockerignoreAdmits(ignore, file), false, file);
  // The context admits the scripts/, schema/ and server/ folders whole (a folder exception
  // covers what is below it), so what the builder lacks there it lacks because no COPY names it:
  // the measurement scripts' fixtures among them (the builder holds them only as staged kit
  // data, test-kit/data/) and the core's test helpers.
  for (const file of [
    "scripts/fixtures/kind-baseline/index.json",
    "scripts/fixtures/layout-baseline/layout.json",
    "scripts/fixtures/layout-quality/order-platform.yaml",
    "scripts/tests/helpers/vite-server.mjs",
    "schema/arch-diagram.v0.schema.json",
  ])
    assert.equal(inImage(file, paths), false, file);
});
