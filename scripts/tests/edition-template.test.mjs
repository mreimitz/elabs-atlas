// The edition template's image (DG-393 milestone 2, contracts C3 and C6): the Dockerfile's
// stages and labels, its build context (no Atlas source), the build arguments `atlas edition
// args` prints, the check the build stage runs on them, and build.sh.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import * as atlas from "../atlas.mjs";
import * as parity from "../builder-parity.mjs";
import {
  EDITION_LABELS,
  FROM_ARGS,
  builderProblems,
  editionBuildArgs,
  editionTag,
  inBuildProblems,
} from "../edition-image.mjs";
import { A4_LABELS, labelValues } from "../image-labels.mjs";
import { runtimeBase } from "../release/version.mjs";

const root = new URL("../../", import.meta.url).pathname;
const template = join(root, "edition-template");
const acme = join(root, "scripts/tests/fixtures/pack-contract-2/acme");
const text = (path) => readFileSync(join(root, path), "utf8");
const dockerfile = text("edition-template/Dockerfile");
const made = [];
after(() =>
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true })),
);

const C3_LABELS = [
  "org.atlas.edition",
  "org.atlas.edition.version",
  "org.atlas.edition.atlas-range",
];

/** The Dockerfile's stages: `{name, from, lines}`, plus the lines before the first FROM. */
function stages(source) {
  const logical = source
    .replace(/\\\n\s*/g, " ")
    .split("\n")
    .filter((line) => line.trim() && !line.trimStart().startsWith("#"));
  const result = { global: [], stages: [] };
  for (const line of logical) {
    const from = /^FROM (\S+) AS (\S+)$/.exec(line);
    if (from)
      result.stages.push({ name: from[2], from: from[1], lines: [line] });
    else if (result.stages.length) result.stages.at(-1).lines.push(line);
    else result.global.push(line);
  }
  return result;
}

const parsed = stages(dockerfile);
const stage = (name) => parsed.stages.find((s) => s.name === name);
const argsOf = (lines) =>
  lines.filter((l) => l.startsWith("ARG ")).map((l) => l.slice(4));

const FACTS = Object.freeze({
  version: "1.4.2",
  build: "1.261129.120000",
  commit: "c".repeat(40),
  packContract: { oldest: 2, current: 2 },
  schema: 103,
  runtimeBase: `node:22-bookworm-slim@sha256:${"b".repeat(64)}`,
  source: "https://example.org/atlas",
});

function declaration(overrides = {}) {
  return {
    edition: "acme",
    version: "2.3.0",
    atlas: {
      version: "1.4.2",
      builder: `registry.example/atlas/atlas-builder:1.4.2@sha256:${"a".repeat(64)}`,
      runtime: FACTS.runtimeBase,
    },
    pack: "pack/acme",
    image: "registry.example/acme/acme-atlas",
    ...overrides,
  };
}

const RANGE = ">=0.1.0 <2.0.0";
const CREATED = "2026-11-29T12:00:00.000Z";
const argMap = (pairs) => Object.fromEntries(pairs);

test("the template Dockerfile: the builder by digest, step 1, the build, then the runtime base", () => {
  // No `# syntax=` directive (DG-393 N7): the built-in frontend builds it, nothing else is pulled.
  assert.doesNotMatch(dockerfile, /^#\s*syntax\s*=/im);
  // The two base images have no default: a build without build.sh's arguments fails at FROM.
  assert.deepEqual(parsed.global, ["ARG ATLAS_BUILDER", "ARG ATLAS_RUNTIME"]);
  assert.deepEqual(
    parsed.stages.map(({ name, from }) => [name, from]),
    [
      ["build", "${ATLAS_BUILDER}"],
      ["runtime", "${ATLAS_RUNTIME}"],
    ],
  );
  const build = stage("build").lines;
  const runs = build.filter((l) => l.startsWith("RUN "));
  assert.deepEqual(runs, [
    "RUN atlas pack check --edition /edition",
    "RUN atlas build --edition /edition --out /out/runtime",
    "RUN atlas pack check --edition /edition --in-build",
  ]);
  // No build argument is in scope before the build, so a new build time reuses its layer.
  const buildAt = build.indexOf(runs[1]);
  assert.deepEqual(argsOf(build.slice(0, buildAt)), []);
  // The in-build check sees every argument it compares, and whether build.sh built with a
  // local builder (the only way an edge builder passes).
  assert.deepEqual(argsOf(build.slice(buildAt, build.indexOf(runs[2]))), [
    ...FROM_ARGS,
    ...EDITION_LABELS.map(({ arg }) => arg),
    "ATLAS_BUILDER_LOCAL",
  ]);
  const runtime = stage("runtime").lines;
  assert.ok(
    runtime.includes("COPY --from=build --chown=0:0 /out/runtime/ ./"),
    "the staged runtime, root-owned",
  );
  assert.deepEqual(
    runtime.filter((l) => l.startsWith("COPY ")),
    ["COPY --from=build --chown=0:0 /out/runtime/ ./"],
    "the runtime stage copies nothing but the staged runtime",
  );
  assert.equal(runtime.at(-1), 'CMD ["node", "server/managed/start.mjs"]');
});

test("the template's runtime stage runs the app as the core's runtime stage does", () => {
  const core = stages(text("Dockerfile")).stages.find(
    (s) => s.name === "runtime",
  ).lines;
  const edition = stage("runtime").lines;
  const keep = (lines) =>
    lines.filter((l) => /^(WORKDIR|ENV|USER|EXPOSE|HEALTHCHECK|CMD) /.test(l));
  // The core maps its A4 arguments onto the app's environment; the template maps its own.
  const rename = (l) =>
    l
      .replace("${ATLAS_VERSION}", "${LABEL_VERSION}")
      .replace("${ATLAS_BUILD}", "${LABEL_BUILD}")
      .replace("${ATLAS_COMMIT}", "${LABEL_REVISION}");
  // DG-522: the edition's own id and version, for GET /api/version; the core has no edition.
  const EDITION_ENV =
    "ENV ATLAS_EDITION=${LABEL_EDITION} ATLAS_EDITION_VERSION=${LABEL_EDITION_VERSION}";
  assert.equal(edition.filter((l) => l === EDITION_ENV).length, 1);
  assert.deepEqual(
    keep(edition).filter((l) => l !== EDITION_ENV),
    keep(core).map(rename),
  );
  assert.ok(!keep(core).some((l) => l.includes("ATLAS_EDITION")));
  assert.equal(
    stage("runtime").from,
    "${ATLAS_RUNTIME}",
    "the runtime base atlas.runtime names (checked against the builder's runtimeBase)",
  );
});

test("the edition image carries the labels of contracts A4 and C3, each from its build argument", () => {
  const label = stage("runtime").lines.find((l) => l.startsWith("LABEL "));
  const pairs = [...label.matchAll(/(\S+)="\$\{([A-Z_]+)\}"/g)].map((m) => ({
    label: m[1],
    arg: m[2],
  }));
  assert.deepEqual(pairs, EDITION_LABELS);
  const labels = pairs.map((p) => p.label);
  for (const { label: name } of A4_LABELS)
    assert.ok(labels.includes(name), `A4 label ${name}`);
  for (const name of C3_LABELS) assert.ok(labels.includes(name), name);
  assert.equal(labels.length, A4_LABELS.length + C3_LABELS.length);
  // No placeholder default: build.sh always passes them, and the build checks them.
  assert.deepEqual(
    argsOf(stage("runtime").lines),
    pairs.map((p) => p.arg),
  );
  // None shadows the builder's baked ATLAS_* environment inside the build stage.
  for (const { arg } of EDITION_LABELS) assert.match(arg, /^LABEL_/);
});

test("the build context is the template's own files: no Atlas source, no pack checks", () => {
  const sources = parsed.stages
    .flatMap((s) => s.lines)
    .filter((l) => /^COPY (?!--from)/.test(l))
    .map((l) => l.split(/\s+/).slice(1, -1).join(" "));
  assert.deepEqual(sources, ["atlas.edition.json", "pack/", "pack/"]);
  const ignore = readFileSync(join(template, ".dockerignore"), "utf8").split(
    "\n",
  );
  for (const path of [
    "Dockerfile",
    "atlas.edition.json",
    "pack/acme/pack.json",
    "pack/acme/brand/logo.svg",
  ])
    assert.ok(parity.dockerignoreAdmits(ignore, path), `${path} enters`);
  for (const path of [
    "pack/acme/checks/brand.test.mjs",
    "pack/acme/split/part.yaml",
    "pack/README.md",
    "build.sh",
    "atlas.edition.schema.json",
    "deploy/compose/compose.yaml",
    "package.json",
    "src/main.tsx",
    "server/managed/start.mjs",
    ".env",
    "pack/acme/.env.local",
    ".git/config",
  ])
    assert.ok(!parity.dockerignoreAdmits(ignore, path), `${path} stays out`);
});

test("editionBuildArgs: the FROM images from the declaration, A4 as the core computes it, C3 from declaration and pack", () => {
  const pairs = editionBuildArgs({
    declaration: declaration(),
    range: RANGE,
    facts: FACTS,
    created: CREATED,
  });
  assert.deepEqual(
    pairs.map(([name]) => name),
    [...FROM_ARGS, ...EDITION_LABELS.map(({ arg }) => arg)],
  );
  const args = argMap(pairs);
  assert.equal(args.ATLAS_BUILDER, declaration().atlas.builder);
  assert.equal(args.ATLAS_RUNTIME, declaration().atlas.runtime);
  // The A4 values are exactly the ones the core's images get for this pack.
  const a4 = labelValues(FACTS, { created: CREATED, pack: "acme" });
  for (const { label, arg } of EDITION_LABELS)
    if (Object.hasOwn(a4, label)) assert.equal(args[arg], a4[label], label);
  assert.equal(args.LABEL_EDITION, "acme");
  assert.equal(args.LABEL_EDITION_VERSION, "2.3.0");
  assert.equal(args.LABEL_EDITION_ATLAS_RANGE, RANGE);
});

test("editionTag is <image>:<edition version>-atlas<atlas version> (contract C6)", () => {
  assert.equal(
    editionTag(declaration()),
    "registry.example/acme/acme-atlas:2.3.0-atlas1.4.2",
  );
  assert.equal(
    editionTag(
      declaration({
        image: "acme-atlas",
        version: "2.4.0-rc.1",
        atlas: { ...declaration().atlas, version: "1.5.0-rc.2" },
      }),
    ),
    "acme-atlas:2.4.0-rc.1-atlas1.5.0-rc.2",
  );
});

test("inBuildProblems: exact arguments pass; a missing, changed or malformed one is named", () => {
  const good = argMap(
    editionBuildArgs({
      declaration: declaration(),
      range: RANGE,
      facts: FACTS,
      created: CREATED,
    }),
  );
  const check = (env, decl = declaration(), facts = FACTS) =>
    inBuildProblems({
      declaration: decl,
      range: RANGE,
      facts,
      env,
      runningVersion: "1.4.2",
    });
  assert.deepEqual(check(good), []);
  // The build time is the one value that differs between two builds: its shape only.
  assert.deepEqual(
    check({ ...good, LABEL_CREATED: "2027-01-01T00:00:00Z" }),
    [],
  );
  for (const [name] of Object.entries(good)) {
    if (name === "LABEL_CREATED") continue;
    const changed = check({ ...good, [name]: `${good[name]}x` });
    assert.equal(changed.length, 1, name);
    assert.match(changed[0], new RegExp(`^build argument ${name} "`));
    const missing = check({ ...good, [name]: "" });
    assert.equal(missing.length, 1, name);
    assert.match(missing[0], new RegExp(`^build argument ${name} is missing`));
  }
  assert.match(
    check({ ...good, LABEL_CREATED: "yesterday" })[0],
    /^build argument LABEL_CREATED "yesterday" is not a UTC time/,
  );
});

test("builderProblems: the builder must be the release atlas.edition.json names", () => {
  const ok = (decl, facts, runningVersion = "1.4.2", localBuilder = "") =>
    builderProblems({ declaration: decl, facts, runningVersion, localBuilder });
  assert.deepEqual(ok(declaration(), FACTS), []);
  const other = ok(declaration(), { ...FACTS, version: "1.4.3" });
  assert.equal(other.length, 1);
  assert.match(
    other[0],
    /atlas\.version "1\.4\.2" is not this builder's Atlas 1\.4\.3/,
  );
  const runtime = ok(declaration(), {
    ...FACTS,
    runtimeBase: `node:22-bookworm-slim@sha256:${"d".repeat(64)}`,
  });
  assert.equal(runtime.length, 1);
  assert.match(
    runtime[0],
    /atlas\.runtime ".*" is not this builder's runtime base/,
  );
  // An edge builder names no release; with a local builder (ATLAS_BUILDER_LOCAL) it stands
  // for the package version it was built from.
  const edge = { ...FACTS, version: "0.0.0-edge.0123456789ab" };
  const declared = declaration({
    atlas: { ...declaration().atlas, version: "0.1.0" },
  });
  assert.deepEqual(ok(declared, edge, "0.1.0", "atlas-builder-test"), []);
  assert.match(
    ok(declared, edge, "0.2.0", "atlas-builder-test")[0],
    /an edge build of 0\.2\.0/,
  );
  // Without ATLAS_BUILDER_LOCAL an edge builder is refused (DG-393 N5): it never yields a
  // release tag such as -atlas0.1.0.
  for (const local of ["", undefined]) {
    const refused = ok(declared, edge, "0.1.0", local);
    assert.equal(refused.length, 1);
    assert.match(
      refused[0],
      /edge build 0\.0\.0-edge\.0123456789ab, not an Atlas release; an edge builder builds only with ATLAS_BUILDER_LOCAL set/,
    );
  }
  // A release candidate is its own release: the base version does not stand for it.
  assert.equal(
    ok(declaration(), { ...FACTS, version: "1.4.2-rc.1" }).length,
    1,
  );
  assert.match(
    ok(declaration(), { ...FACTS, commit: null, schema: null })[0],
    /no commit, schema in its release facts/,
  );
});

/** An edition folder: the declaration (atlas.version 0.1.0, acme's range) and the acme pack. */
function editionFolder(decl) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-edition-image-"));
  made.push(dir);
  mkdirSync(join(dir, "pack"));
  cpSync(acme, join(dir, "pack", "acme"), { recursive: true });
  writeFileSync(join(dir, "atlas.edition.json"), JSON.stringify(decl));
  return dir;
}

/** The builder's baked environment for a 0.1.0 release builder of this checkout. */
const BAKED = {
  ATLAS_VERSION: "0.1.0",
  ATLAS_BUILD: "1.261129.120000",
  ATLAS_COMMIT: "e".repeat(40),
  ATLAS_SOURCE: "https://example.org/atlas",
};

function run(argv, env) {
  const out = { stdout: "", stderr: "" };
  const code = atlas.main(argv, {
    env,
    git: () => {
      throw new Error("the baked environment wins over git");
    },
    now: () => new Date(CREATED),
    stdout: (t) => (out.stdout += t),
    stderr: (t) => (out.stderr += t),
    run: () => {
      throw new Error("no child process");
    },
  });
  return { code, ...out };
}

test("atlas edition args and tag, and pack check --in-build on what args printed", () => {
  const dir = editionFolder(
    declaration({
      atlas: {
        ...declaration().atlas,
        version: "0.1.0",
        runtime: runtimeBase(),
      },
    }),
  );
  const tag = run(["edition", "tag", dir], BAKED);
  assert.equal(tag.code, 0, tag.stderr);
  assert.equal(
    tag.stdout,
    "registry.example/acme/acme-atlas:2.3.0-atlas0.1.0\n",
  );
  const printed = run(["edition", "args", dir], BAKED);
  assert.equal(printed.code, 0, printed.stderr);
  const lines = printed.stdout.trim().split("\n");
  assert.deepEqual(
    lines.map((l) => l.split("=")[0]),
    [...FROM_ARGS, ...EDITION_LABELS.map(({ arg }) => arg)],
  );
  assert.ok(lines.includes(`LABEL_CREATED=${CREATED}`));
  assert.ok(lines.includes("LABEL_EDITION_ATLAS_RANGE=>=0.1.0 <1.0.0"));
  assert.ok(lines.includes(`LABEL_REVISION=${BAKED.ATLAS_COMMIT}`));
  const env = {
    ...BAKED,
    ...Object.fromEntries(
      lines.map((l) => [
        l.slice(0, l.indexOf("=")),
        l.slice(l.indexOf("=") + 1),
      ]),
    ),
  };
  const checked = run(["pack", "check", "--edition", dir, "--in-build"], env);
  assert.equal(checked.code, 0, checked.stderr);
  assert.match(checked.stdout, /this builder and the build arguments match/);
  const wrong = run(["pack", "check", "--edition", dir, "--in-build"], {
    ...env,
    LABEL_EDITION_VERSION: "9.9.9",
  });
  assert.equal(wrong.code, 1);
  assert.match(
    wrong.stderr,
    /build argument LABEL_EDITION_VERSION "9\.9\.9" is not "2\.3\.0"/,
  );
  // A builder of another release refuses to describe this edition.
  const other = run(["edition", "args", dir], {
    ...BAKED,
    ATLAS_VERSION: "0.2.0",
  });
  assert.equal(other.code, 1);
  assert.match(
    other.stderr,
    /atlas\.version "0\.1\.0" is not this builder's Atlas 0\.2\.0/,
  );
  assert.equal(other.stdout, "");
});

test("atlas edition: an invalid declaration prints no arguments; wrong usage exits 2", () => {
  const dir = editionFolder(declaration({ version: "two" }));
  const bad = run(["edition", "args", dir], BAKED);
  assert.equal(bad.code, 1);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /version/);
  for (const argv of [
    ["edition"],
    ["edition", "labels", dir],
    ["edition", "args"],
    ["edition", "tag", dir, "extra"],
    ["pack", "check", "--in-build"],
    ["build", "--edition", dir, "--pack", "acme"],
  ])
    assert.equal(run(argv, BAKED).code, 2, argv.join(" "));
});

test("atlas build --edition builds the pack the declaration names", () => {
  const dir = editionFolder(
    declaration({ atlas: { ...declaration().atlas, version: "0.1.0" } }),
  );
  const calls = [];
  // The edition folder holds pack/acme, so it serves as the Atlas root here too.
  const code = atlas.main(
    ["build", "--edition", dir, "--out", "/out/runtime"],
    {
      env: { ...BAKED },
      packRoot: dir,
      stdout: () => {},
      stderr: () => {},
      run: (command, args, opts) => {
        calls.push({ args: args.slice(1), pack: opts.env.ATLAS_PACK });
        return 0;
      },
    },
  );
  assert.equal(code, 0);
  assert.deepEqual(calls, [
    { args: [], pack: "acme" },
    { args: ["--stage-runtime", "/out/runtime"], pack: "acme" },
  ]);
  const bad = editionFolder(declaration({ pack: "pack/other" }));
  const refused = atlas.main(["build", "--edition", bad], {
    env: { ...BAKED },
    packRoot: bad,
    stdout: () => {},
    stderr: () => {},
    run: () => {
      throw new Error("no build step for an invalid declaration");
    },
  });
  assert.equal(refused, 1);
});

const declaredBuilder = () =>
  JSON.parse(readFileSync(join(template, "atlas.edition.json"), "utf8")).atlas
    .builder;

/**
 * A fake docker on PATH: logs each call's arguments (NUL-separated) and answers the builder.
 * `argsBuilder` is the ATLAS_BUILDER line `atlas edition args` prints (the declared builder by
 * default); `fail` is `[pattern, status]`: a call whose arguments match exits with that status.
 */
function fakeDocker(dir, { argsBuilder = declaredBuilder(), fail } = {}) {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "docker.log");
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/sh
printf '%s\\0' "$@" >> "${log}"
printf '\\n' >> "${log}"
case "$*" in
  *"edition tag /edition"*) echo "registry.example/acme/acme-atlas:2.3.0-atlas1.4.2" ;;
  *"edition args /edition"*) printf 'ATLAS_BUILDER=${argsBuilder}\\nLABEL_EDITION_ATLAS_RANGE=>=0.1.0 <1.0.0\\n' ;;
esac
${fail ? `case "$*" in ${fail[0]}) exit ${fail[1]} ;; esac\n` : ""}`,
  );
  chmodSync(join(bin, "docker"), 0o755);
  return { bin, log };
}

function runBuildScript(env = {}, { docker = {}, edition, files = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-edition-build-"));
  made.push(dir);
  const repo = join(dir, "edition");
  mkdirSync(repo);
  for (const file of [
    "build.sh",
    "Dockerfile",
    ".dockerignore",
    "atlas.edition.json",
  ])
    cpSync(join(template, file), join(repo, file));
  if (edition !== undefined)
    writeFileSync(join(repo, "atlas.edition.json"), edition);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(repo, file, ".."), { recursive: true });
    writeFileSync(join(repo, file), content);
  }
  const { bin, log } = fakeDocker(dir, docker);
  const result = spawnSync("sh", [join(repo, "build.sh"), "--no-cache"], {
    encoding: "utf8",
    env: { PATH: `${bin}:/usr/bin:/bin`, ...env },
  });
  const calls = (existsSync(log) ? readFileSync(log, "utf8") : "")
    .split("\0\n")
    .filter(Boolean)
    .map((call) => call.split("\0"));
  return { ...result, calls, repo };
}

test("build.sh: step 1 and the arguments in the declared builder without a network, then docker build with the C6 tag", () => {
  const { status, stdout, stderr, calls, repo } = runBuildScript();
  assert.equal(status, 0, stderr);
  const builder = JSON.parse(
    readFileSync(join(template, "atlas.edition.json"), "utf8"),
  ).atlas.builder;
  const inBuilder = (...atlasArgs) => [
    "run",
    "--rm",
    "--network",
    "none",
    "-v",
    `${repo}:/edition:ro`,
    builder,
    "atlas",
    ...atlasArgs,
  ];
  assert.deepEqual(calls, [
    inBuilder("pack", "check", "--edition", "/edition"),
    inBuilder("edition", "tag", "/edition"),
    inBuilder("edition", "args", "/edition"),
    [
      "build",
      "--network",
      "none",
      "--no-cache",
      "--build-arg",
      `ATLAS_BUILDER=${builder}`,
      "--build-arg",
      "LABEL_EDITION_ATLAS_RANGE=>=0.1.0 <1.0.0",
      "--tag",
      "registry.example/acme/acme-atlas:2.3.0-atlas1.4.2",
      ".",
    ],
  ]);
  assert.equal(
    stdout.trim().split("\n").at(-1),
    "registry.example/acme/acme-atlas:2.3.0-atlas1.4.2",
  );
});

test("build.sh records the tag for step 3 and voids what an earlier run recorded (DG-393 milestone 4)", () => {
  const earlier = {
    ".atlas-release/tag": "registry.example/acme/acme-atlas:0.0.1-atlas0.0.1\n",
    ".atlas-release/ready":
      "registry.example/acme/acme-atlas:0.0.1-atlas0.0.1\n",
    ".atlas-release/digest": `registry.example/acme/acme-atlas@sha256:${"b".repeat(64)}\n`,
  };
  const built = runBuildScript({}, { files: earlier });
  assert.equal(built.status, 0, built.stderr);
  const recorded = (repo, name) => {
    const file = join(repo, ".atlas-release", name);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  };
  assert.equal(
    recorded(built.repo, "tag"),
    "registry.example/acme/acme-atlas:2.3.0-atlas1.4.2\n",
  );
  assert.equal(recorded(built.repo, "ready"), null);
  assert.equal(recorded(built.repo, "digest"), null);
  // A failed build records no tag, and leaves none of the earlier run's.
  const failed = runBuildScript(
    {},
    { files: earlier, docker: { fail: ['"build --network"*', 1] } },
  );
  assert.equal(failed.status, 1);
  for (const name of ["tag", "ready", "digest"])
    assert.equal(recorded(failed.repo, name), null, name);
});

test("build.sh with ATLAS_BUILDER_LOCAL: the local builder stands in for the declared one, and says so", () => {
  const { status, stderr, calls } = runBuildScript({
    ATLAS_BUILDER_LOCAL: "atlas-builder-test",
  });
  assert.equal(status, 0, stderr);
  const builder = JSON.parse(
    readFileSync(join(template, "atlas.edition.json"), "utf8"),
  ).atlas.builder;
  // Each atlas command runs in the local image and is told so (an edge builder needs it).
  for (const call of calls.slice(0, 3)) {
    const at = call.indexOf("atlas");
    assert.deepEqual(call.slice(at - 3, at), [
      "-e",
      "ATLAS_BUILDER_LOCAL=atlas-builder-test",
      "atlas-builder-test",
    ]);
  }
  const build = calls[3];
  const at = build.indexOf("--build-context");
  assert.ok(at > 0);
  assert.equal(build[at + 1], `${builder}=docker-image://atlas-builder-test`);
  assert.deepEqual(build.slice(at + 2, at + 4), [
    "--build-arg",
    "ATLAS_BUILDER_LOCAL=atlas-builder-test",
  ]);
  assert.match(
    stderr,
    /atlas\.builder replaced by the local image atlas-builder-test; the declared digest is not used/,
  );
});

test("build.sh stops at a failed step 1 and builds nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-edition-build-"));
  made.push(dir);
  const repo = join(dir, "edition");
  mkdirSync(repo);
  for (const file of ["build.sh", "atlas.edition.json"])
    cpSync(join(template, file), join(repo, file));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "docker.log");
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/sh\necho "$*" >> "${log}"\nexit 1\n`,
  );
  chmodSync(join(bin, "docker"), 0o755);
  const result = spawnSync("sh", [join(repo, "build.sh")], {
    encoding: "utf8",
    env: { PATH: `${bin}:/usr/bin:/bin` },
  });
  assert.equal(result.status, 1);
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls.length, 1);
  assert.match(calls[0], /atlas pack check --edition \/edition$/);
  writeFileSync(join(repo, "atlas.edition.json"), "{}\n");
  const none = spawnSync("sh", [join(repo, "build.sh")], {
    encoding: "utf8",
    env: { PATH: `${bin}:/usr/bin:/bin` },
  });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /names no atlas\.builder/);
});

test("build.sh refuses an atlas.builder line that is not the builder the declaration names (DG-393 N3)", () => {
  const declared = readFileSync(join(template, "atlas.edition.json"), "utf8");
  const other = `registry.example/other/atlas-builder:9.9.9@sha256:${"f".repeat(64)}`;
  // A second "builder" key on the runtime line: sed reads the first, a JSON parser the last.
  const twice = declared.replace(
    /("runtime":\s*"[^"]*")/,
    `$1, "builder": "${other}"`,
  );
  assert.notEqual(twice, declared);
  assert.equal(JSON.parse(twice).atlas.builder, other);
  const { status, stderr, calls } = runBuildScript(
    {},
    {
      edition: twice,
      docker: { argsBuilder: JSON.parse(twice).atlas.builder },
    },
  );
  assert.equal(status, 1);
  assert.match(
    stderr,
    /atlas\.builder is ".*9\.9\.9@sha256:f+" to the builder but ".*" in the "builder" line this script reads/,
  );
  assert.equal(calls.length, 3, "no docker build");
  assert.ok(calls.every((call) => call[0] === "run"));
  // With a local builder too: the build context would not replace the FROM image.
  const local = runBuildScript(
    { ATLAS_BUILDER_LOCAL: "atlas-builder-test" },
    { edition: twice, docker: { argsBuilder: other } },
  );
  assert.equal(local.status, 1);
  assert.equal(local.calls.length, 3, "no docker build");
  // Two "builder" lines: no single line to read; nothing runs.
  const lines = declared.replace(
    /^(\s*)("builder":\s*"[^"]*",?)$/m,
    `$1$2\n$1"builder": "${other}",`,
  );
  assert.notEqual(lines, declared);
  const two = runBuildScript({}, { edition: lines });
  assert.equal(two.status, 2);
  assert.match(two.stderr, /more than one "builder" line/);
  assert.deepEqual(two.calls, []);
});

test("build.sh exits 1 for any failed step, whatever status Docker or the builder gave (DG-393 N4)", () => {
  for (const [pattern, status, step] of [
    [
      '*"pack check --edition /edition"*',
      125,
      /step 1, atlas pack check --edition failed \(status 125\)/,
    ],
    ['*"edition tag /edition"*', 2, /atlas edition tag failed \(status 2\)/],
    ['*"edition args /edition"*', 2, /atlas edition args failed \(status 2\)/],
    [
      '"build --network none"*',
      17,
      /step 2, docker build failed \(status 17\)/,
    ],
  ]) {
    const result = runBuildScript({}, { docker: { fail: [pattern, status] } });
    assert.equal(result.status, 1, pattern);
    assert.match(result.stderr, step);
    assert.doesNotMatch(result.stdout, /acme-atlas:/, "no tag printed");
  }
});

test("atlas edition args and --in-build refuse an edge builder unless ATLAS_BUILDER_LOCAL is set (DG-393 N5)", () => {
  const version = JSON.parse(text("package.json")).version;
  const dir = editionFolder(
    declaration({
      atlas: { ...declaration().atlas, version, runtime: runtimeBase() },
    }),
  );
  const edge = { ...BAKED, ATLAS_VERSION: "0.0.0-edge.0123456789ab" };
  const refused = run(["edition", "args", dir], edge);
  assert.equal(refused.code, 1);
  assert.equal(refused.stdout, "");
  assert.match(
    refused.stderr,
    /an edge builder builds only with ATLAS_BUILDER_LOCAL set/,
  );
  const local = { ...edge, ATLAS_BUILDER_LOCAL: "atlas-builder-test" };
  const printed = run(["edition", "args", dir], local);
  assert.equal(printed.code, 0, printed.stderr);
  const args = Object.fromEntries(
    printed.stdout
      .trim()
      .split("\n")
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
  const inBuild = (env) =>
    run(["pack", "check", "--edition", dir, "--in-build"], env);
  assert.equal(inBuild({ ...local, ...args }).code, 0);
  const bare = inBuild({ ...edge, ...args });
  assert.equal(bare.code, 1);
  assert.match(
    bare.stderr,
    /edge build 0\.0\.0-edge\.0123456789ab, not an Atlas release/,
  );
  // inBuildProblems reads the build argument itself.
  const facts = { ...FACTS, version: "0.0.0-edge.0123456789ab" };
  const decl = declaration({
    atlas: { ...declaration().atlas, version: "0.1.0" },
  });
  const env = argMap(
    editionBuildArgs({
      declaration: decl,
      range: RANGE,
      facts,
      created: CREATED,
    }),
  );
  const problems = (extra) =>
    inBuildProblems({
      declaration: decl,
      range: RANGE,
      facts,
      env: { ...env, ...extra },
      runningVersion: "0.1.0",
    });
  assert.deepEqual(problems({ ATLAS_BUILDER_LOCAL: "atlas-builder-test" }), []);
  assert.equal(problems({}).length, 1);
  assert.equal(problems({ ATLAS_BUILDER_LOCAL: "" }).length, 1);
});

test("the core .dockerignore admits only the declaration schema of edition-template/ (DG-393 N6)", () => {
  const ignore = text(".dockerignore").split("\n");
  assert.ok(
    parity.dockerignoreAdmits(
      ignore,
      "edition-template/atlas.edition.schema.json",
    ),
  );
  for (const path of [
    "edition-template/build.sh",
    "edition-template/Dockerfile",
    "edition-template/.dockerignore",
    "edition-template/atlas.edition.json",
    "edition-template/deploy/compose/compose.yaml",
    "edition-template/deploy/compose/env.example",
  ])
    assert.ok(!parity.dockerignoreAdmits(ignore, path), `${path} stays out`);
  assert.ok(!ignore.includes("!edition-template/"));
});

test("templateDeclaration: the local builder by image ID, the version it stands for, the pinned runtime", () => {
  const declared = JSON.parse(
    readFileSync(join(template, "atlas.edition.json"), "utf8"),
  );
  const id = `sha256:${"f".repeat(64)}`;
  const edge = parity.templateDeclaration({
    template: declared,
    builderTag: "atlas-builder-test",
    builderId: id,
    builderVersion: "0.0.0-edge.0123456789ab",
    base: runtimeBase(),
  });
  assert.deepEqual(edge.atlas, {
    version: JSON.parse(text("package.json")).version,
    builder: `atlas-builder-test@${id}`,
    runtime: runtimeBase(),
  });
  assert.equal(edge.edition, declared.edition);
  assert.equal(edge.version, declared.version);
  assert.equal(
    parity.templateDeclaration({
      template: declared,
      builderTag: "b",
      builderId: id,
      builderVersion: "1.4.2",
      base: "n@sha256:1",
    }).atlas.version,
    "1.4.2",
  );
});

test("templateLabelProblems: every A4 and C3 label equals what the edition derives", () => {
  const decl = declaration();
  const labels = Object.fromEntries(
    EDITION_LABELS.map(({ label, arg }) => [
      label,
      argMap(
        editionBuildArgs({
          declaration: decl,
          range: RANGE,
          facts: FACTS,
          created: CREATED,
        }),
      )[arg],
    ]),
  );
  const check = (l) =>
    parity.templateLabelProblems(l, {
      declaration: decl,
      range: RANGE,
      facts: FACTS,
    });
  assert.deepEqual(check(labels), []);
  assert.deepEqual(check({ ...labels, "org.atlas.edition.version": "1.0.0" }), [
    'org.atlas.edition.version: "1.0.0" is not "2.3.0"',
  ]);
  const { "org.atlas.edition.atlas-range": _range, ...without } = labels;
  assert.deepEqual(check(without), ["org.atlas.edition.atlas-range: missing"]);
  assert.deepEqual(
    check({ ...labels, "org.opencontainers.image.created": "" }),
    ["org.opencontainers.image.created: missing"],
  );
  assert.equal(check(null).length, EDITION_LABELS.length);
});

/** runParity in template mode with docker, the shell and the files faked. */
function fakeTemplateParity({ labels, buildStatus = 0, inspect = true } = {}) {
  const calls = [];
  const shells = [];
  const id = `sha256:${"f".repeat(64)}`;
  const facts = { ...FACTS, version: "0.0.0-edge.0123456789ab" };
  const decl = parity.templateDeclaration({
    template: declaration(),
    builderTag: "builder",
    builderId: id,
    builderVersion: facts.version,
    base: FACTS.runtimeBase,
  });
  const good = Object.fromEntries(
    EDITION_LABELS.map(({ label, arg }) => [
      label,
      argMap(
        editionBuildArgs({
          declaration: decl,
          range: RANGE,
          facts,
          created: CREATED,
        }),
      )[arg],
    ]),
  );
  const docker = (args) => {
    calls.push(args);
    if (args[0] === "image" && args[1] === "inspect") {
      const format = args[3];
      if (format.startsWith("{{.Id}}"))
        return inspect
          ? { status: 0, stdout: `${id} ${facts.version}\n`, stderr: "" }
          : { status: 1, stdout: "", stderr: "" };
      if (format === "{{json .Config.Labels}}")
        return {
          status: 0,
          stdout: JSON.stringify(labels ?? good),
          stderr: "",
        };
      return { status: 0, stdout: `${"c".repeat(40)}\n`, stderr: "" };
    }
    if (args[0] === "run")
      return { status: 0, stdout: JSON.stringify(facts), stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  const tree = [{ path: "x", digest: "sha256:1" }];
  const result = parity.runParity({
    template: true,
    docker,
    shell: (args, opts) => {
      shells.push({ args, opts });
      return { status: buildStatus };
    },
    readTemplate: () => declaration(),
    packRange: () => RANGE,
    git: (...args) =>
      args[0] === "rev-parse"
        ? "c".repeat(40)
        : args[0] === "ls-files"
          ? ""
          : "",
    dockerignore: () => "*\n",
    builderTag: "builder",
    base: () => FACTS.runtimeBase,
    workDir: () => "/work",
    contexts: (work, options) => {
      assert.deepEqual(options.declaration, decl);
      return { edition: "/work/edition", inTree: "/work/in-tree" };
    },
    hash: () => tree,
    removeDir: () => {},
    suffix: "t",
    out: () => {},
    err: () => {},
  });
  const removedImages = calls
    .filter((c) => c[0] === "image" && c[1] === "rm")
    .map((c) => c.at(-1));
  return { result, calls, shells, removedImages, decl };
}

test("runParity --template: build.sh with the local builder, the labels checked, every tag removed", () => {
  const ok = fakeTemplateParity();
  assert.equal(ok.result, 0);
  assert.deepEqual(ok.shells, [
    {
      args: ["/work/edition/build.sh", "--tag", "atlas-parity-edition-t"],
      opts: { env: { ATLAS_BUILDER_LOCAL: "builder" } },
    },
  ]);
  assert.ok(
    !ok.calls.some((c) => c[0] === "build" && c.at(-1) === "/work/edition"),
    "the edition side is not built with scripts/edition",
  );
  assert.deepEqual(ok.removedImages, [
    editionTag(ok.decl),
    "atlas-parity-edition-t",
    "atlas-parity-in-tree-t",
  ]);
  const wrong = fakeTemplateParity({ labels: { "org.atlas.edition": "acme" } });
  assert.equal(wrong.result, 1);
  assert.ok(
    !wrong.calls.some((c) => c[0] === "build"),
    "no in-tree build after a label failure",
  );
  assert.deepEqual(wrong.removedImages, [
    editionTag(wrong.decl),
    "atlas-parity-edition-t",
  ]);
  const failed = fakeTemplateParity({ buildStatus: 1 });
  assert.equal(failed.result, 1);
  assert.deepEqual(failed.removedImages, [editionTag(failed.decl)]);
  const notRun = fakeTemplateParity({ inspect: false });
  assert.equal(notRun.result, 2);
  assert.deepEqual(notRun.shells, []);
});
