import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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

const root = fileURLToPath(new URL("../../", import.meta.url));
const text = (path) => readFileSync(join(root, path), "utf8");
const dockerfile = text("Dockerfile");
const BUILD_OUTPUTS = [".managed/", "dist/", ".viewer/"];

function stage(source, name) {
  const from = source.search(new RegExp(`^FROM .* AS ${name}$`, "m"));
  assert.ok(from >= 0, `stage ${name}`);
  const next = source.indexOf("\nFROM ", from + 1);
  return source.slice(from, next === -1 ? undefined : next);
}

const instructions = (section) =>
  [...section.matchAll(/^(COPY|RUN|USER|CMD|ENV|WORKDIR) .*$/gm)].map(
    (m) => m[0],
  );

/** Files and folders the `source` and `builder` stages copy (relative to /app). */
function copiedPaths() {
  const paths = [];
  for (const name of ["source", "builder"])
    for (const m of stage(dockerfile, name).matchAll(
      /^COPY (?!--)(.+) (\S+)$/gm,
    ))
      for (const src of m[1].split(" ")) {
        if (src.includes("*")) continue;
        paths.push(
          m[2] === "./"
            ? src
            : src.endsWith("/")
              ? src
              : posix.join(m[2].replace(/^\.\//, ""), posix.basename(src)),
        );
      }
  return paths;
}
const inImage = (file, paths) =>
  paths.some((p) => p === file || (p.endsWith("/") && file.startsWith(p)));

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

/** What the kit names that only a source checkout has (see the kit's "source checkout only"). */
const KIT_SOURCE_CHECKOUT_ONLY = new Set([
  "scripts/tests/helpers/presentation-fixtures.mjs",
  "scripts/check-organization-words.mjs",
  "scripts/authoring-package.mjs",
]);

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
      // The kit names its modules as repository paths, not relative imports.
      ...(file === "test-kit/index.mjs"
        ? [
            ...source.matchAll(
              /["']((?:server|src|scripts)\/[A-Za-z0-9_/.-]+\.mjs)["']/g,
            ),
          ].map((m) => m[1])
        : []),
    ];
    for (const next of specifiers)
      // Build outputs (.managed/, dist/, .viewer/) are made inside the image by `atlas build`
      // into the writable folders asserted above, never copied; a checkout that has built
      // them locally must not make the walk demand them.
      // The pack test kit lists core modules as path strings it loads lazily; a name whose
      // file is absent fails only when a check asks for it. Those named below are source
      // checkout only by the kit's own comments (their files are core tests or tools the
      // builder does not carry); every other path the kit names is walked like an import.
      if (
        !BUILD_OUTPUTS.some((dir) => next.startsWith(dir)) &&
        !(
          file === "test-kit/index.mjs" && KIT_SOURCE_CHECKOUT_ONLY.has(next)
        ) &&
        existsSync(join(root, next))
      )
        queue.push(next);
  }
  for (const file of [
    "scripts/pack-checks.mjs",
    "scripts/release/version.mjs",
    "scripts/register-css-test-loader.mjs",
    "scripts/css-test-loader.mjs",
    "scripts/build-managed.mjs",
    "server/organization-pack.mjs",
    "scripts/dev-managed.mjs",
    // `atlas dev --sso` (DG-399): the fake provider and the certificate maker it imports.
    "scripts/dev-sso-fake.mjs",
    "scripts/saml-certificate.mjs",
    "scripts/migrate-managed.mjs",
    "server/local-settings.mjs",
    "server/viewer-plugin.mjs",
  ])
    assert.ok(seen.has(file), `the walk reaches ${file}`);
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
      "atlas pack check --pack acme",
      "atlas build --pack acme --ops",
      "atlas version",
      "pnpm --version (offline)",
    ],
  );
  assert.deepEqual(steps[2].args.slice(4), [
    "p",
    "atlas",
    "pack",
    "check",
    "--pack",
    "acme",
  ]);
  assert.deepEqual(steps[4].args.slice(4), ["p", "atlas", "version"]);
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
