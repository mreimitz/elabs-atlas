import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  A4_LABELS,
  BUILD_PATTERN,
  CREATED_PLACEHOLDER,
  checkImageLabels,
  run,
  labelBuildArgs,
  labelValues,
} from "../image-labels.mjs";
import * as labelsModule from "../image-labels.mjs";
import { imageBuildArgs } from "../local-image.mjs";
import { releaseFacts } from "../release/version.mjs";

const commit = "0123456789abcdef0123456789abcdef01234567";
const now = new Date("2026-11-24T10:20:30Z");
const facts = releaseFacts({
  channel: "edge",
  commit,
  now,
  remote: "git@github.com:example/atlas.git",
});
const created = now.toISOString();
const good = () => labelValues(facts, { created, pack: "neutral" });
const inspectOf = (labels) => [{ Config: { Labels: labels } }];

test("the label list is exactly contract A4", () => {
  assert.deepEqual(A4_LABELS.map((l) => l.label).sort(), [
    "org.atlas.build",
    "org.atlas.pack",
    "org.atlas.pack-contract",
    "org.atlas.schema",
    "org.opencontainers.image.created",
    "org.opencontainers.image.revision",
    "org.opencontainers.image.source",
    "org.opencontainers.image.version",
  ]);
});

test("labels built from the release facts pass the check", () => {
  assert.deepEqual(
    checkImageLabels(inspectOf(good()), { facts, pack: "neutral" }),
    [],
  );
  assert.match(good()["org.atlas.pack-contract"], /^\d+-\d+$/);
  assert.equal(good()["org.opencontainers.image.version"], facts.version);
});

test("a missing or empty label fails, naming it", () => {
  for (const { label } of A4_LABELS) {
    const missing = good();
    delete missing[label];
    assert.deepEqual(checkImageLabels(inspectOf(missing)), [
      `${label}: missing`,
    ]);
    const empty = { ...good(), [label]: "" };
    assert.deepEqual(checkImageLabels(inspectOf(empty)), [`${label}: empty`]);
  }
  assert.equal(checkImageLabels([{ Config: {} }]).length, A4_LABELS.length);
});

test("a placeholder or wrong-shaped value fails", () => {
  const placeholder = {
    ...good(),
    "org.opencontainers.image.revision": "unknown",
    "org.atlas.schema": "unknown",
  };
  assert.equal(checkImageLabels(inspectOf(placeholder)).length, 2);
  const stale = { ...good(), "org.atlas.schema": "1" };
  const problems = checkImageLabels(inspectOf(stale), { facts });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /org\.atlas\.schema.*differs from release facts/);
});

test("build arguments carry every A4 value and only the web, ops, render and builder images take them", () => {
  const labels = { facts, created, pack: "neutral" };
  const tags = {
    managed: "m",
    ops: "o",
    render: "r",
    convert: "c",
    builder: "b",
  };
  for (const kind of ["managed", "ops", "render", "builder"]) {
    const args = imageBuildArgs(kind, tags, labels);
    assert.equal(args.at(-1), ".");
    for (const { label, arg } of A4_LABELS)
      assert.ok(
        args.includes(`${arg}=${good()[label]}`),
        `${kind} passes ${arg}`,
      );
    assert.equal(args.filter((a) => a === "--build-arg").length, 8);
  }
  assert.equal(labelBuildArgs(facts, labels).length, 16);
  assert.deepEqual(
    imageBuildArgs("convert", tags, labels),
    imageBuildArgs("convert", tags),
  );
  assert.deepEqual(imageBuildArgs("builder", tags), [
    "build",
    "--target",
    "builder",
    "--tag",
    "b",
    ".",
  ]);
});

test("DG-528: the local image is built on the web image's tag and inherits its labels", () => {
  const labels = { facts, created, pack: "neutral" };
  const tags = { managed: "m", local: "l" };
  const plain = [
    "build",
    "--file",
    "infra/local/Dockerfile",
    "--build-context",
    "runtime=docker-image://m",
    "--tag",
    "l",
    ".",
  ];
  assert.deepEqual(imageBuildArgs("local", tags), plain);
  // No label arguments: the labels come from the runtime image it is built on.
  assert.deepEqual(imageBuildArgs("local", tags, labels), plain);
});

test("the builder's build arguments always name the neutral pack, whatever the host resolved", () => {
  const labels = { facts, created, pack: "acme" };
  const tags = { managed: "m", ops: "o", render: "r", builder: "b" };
  const builder = imageBuildArgs("builder", tags, labels);
  assert.ok(builder.includes("ATLAS_PACK=neutral"));
  assert.ok(!builder.includes("ATLAS_PACK=acme"));
  for (const kind of ["managed", "ops", "render"])
    assert.ok(imageBuildArgs(kind, tags, labels).includes("ATLAS_PACK=acme"));
  // The caller's labels are not changed.
  assert.equal(labels.pack, "acme");
});

test("the builder test tag follows the image prefix and the builder is labelled neutral", () => {
  const tags = labelsModule.localImageTags({ imagePrefix: "acme" });
  assert.deepEqual(tags, {
    managed: "acme-internal-v1-test",
    ops: "acme-ops-test",
    render: "acme-render-test",
    convert: "acme-convert-test",
    builder: "acme-builder-test",
    local: "acme-local-test",
  });
  assert.equal(labelsModule.BUILDER_PACK, "neutral");
});

// Hard-coded on purpose (contract A4): the Dockerfile check must not depend on the module it checks.
const DOCKERFILE_PAIRS = [
  ["org.opencontainers.image.version", "ATLAS_VERSION"],
  ["org.opencontainers.image.revision", "ATLAS_COMMIT"],
  ["org.opencontainers.image.created", "ATLAS_CREATED"],
  ["org.opencontainers.image.source", "ATLAS_SOURCE"],
  ["org.atlas.build", "ATLAS_BUILD"],
  ["org.atlas.pack-contract", "ATLAS_PACK_CONTRACT"],
  ["org.atlas.schema", "ATLAS_SCHEMA"],
  ["org.atlas.pack", "ATLAS_PACK"],
];

test("the web, ops, builder and render Dockerfiles declare each A4 argument and label with a placeholder default", async () => {
  for (const [path, stage] of [
    ["Dockerfile", "ops"],
    ["Dockerfile", "builder"],
    ["Dockerfile", "runtime"],
    ["services/render/Dockerfile", "runtime"],
  ]) {
    const text = await readFile(
      new URL(`../../${path}`, import.meta.url),
      "utf8",
    );
    const from = text.search(new RegExp(`^FROM .* AS ${stage}$`, "m"));
    const next = text.indexOf("\nFROM ", from + 1);
    const section = text.slice(from, next === -1 ? undefined : next);
    for (const [label, arg] of DOCKERFILE_PAIRS) {
      assert.match(
        section,
        new RegExp(`^ARG ${arg}=`, "m"),
        `${path} ${stage} ARG ${arg}`,
      );
      assert.match(
        section,
        new RegExp(`${label.replaceAll(".", "\\.")}="\\$\\{${arg}:-[^}]+\\}"`),
        `${path} ${stage} label ${label} keeps a non-empty default`,
      );
    }
  }
  const web = await readFile(
    new URL("../../Dockerfile", import.meta.url),
    "utf8",
  );
  assert.match(
    web,
    /^ENV ATLAS_VERSION=\$\{ATLAS_VERSION\} ATLAS_BUILD=\$\{ATLAS_BUILD\} ATLAS_COMMIT=\$\{ATLAS_COMMIT\}$/m,
  );
  // The runtime and the builder (`atlas version` without .git) both bake the release name.
  assert.equal(
    web.match(
      /^ENV ATLAS_VERSION=\$\{ATLAS_VERSION\} ATLAS_BUILD=\$\{ATLAS_BUILD\} ATLAS_COMMIT=\$\{ATLAS_COMMIT\}$/gm,
    ).length,
    2,
  );
  // DG-390: `atlas version` in the builder names the source the label names.
  assert.match(
    stageSection(web, "builder"),
    /^ENV ATLAS_SOURCE=\$\{ATLAS_SOURCE\}$/m,
  );
});

function stageSection(text, stage) {
  const from = text.search(new RegExp(`^FROM .* AS ${stage}$`, "m"));
  const next = text.indexOf("\nFROM ", from + 1);
  return text.slice(from, next === -1 ? undefined : next);
}

test("the build label uses the release manifest schema's build pattern", async () => {
  const schema = JSON.parse(
    await readFile(
      new URL("../../schema/release-manifest.v1.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(
    BUILD_PATTERN.source,
    new RegExp(schema.properties.build.pattern).source,
  );
  assert.equal(
    BUILD_PATTERN.source,
    "^1\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})$",
  );
  for (const bad of [
    "1.0261124.145015",
    "1.0.01",
    "1.1234567.1",
    "2.261124.145015",
    "1.261124",
  ]) {
    const problems = checkImageLabels(
      inspectOf({ ...good(), "org.atlas.build": bad }),
    );
    assert.equal(problems.length, 1, bad);
  }
  for (const ok of ["1.261124.145015", "1.0.0", "1.261124.30507"]) {
    assert.deepEqual(
      checkImageLabels(inspectOf({ ...good(), "org.atlas.build": ok })),
      [],
      ok,
    );
  }
});

test("the epoch placeholder is not a build time", () => {
  assert.equal(CREATED_PLACEHOLDER, "1970-01-01T00:00:00Z");
  const problems = checkImageLabels(
    inspectOf({
      ...good(),
      "org.opencontainers.image.created": CREATED_PLACEHOLDER,
    }),
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /org\.opencontainers\.image\.created.*placeholder/);
});

test("run checks the builder too and expects its neutral pack label", () => {
  const tags = () => ({ managed: "m", ops: "o", render: "r", builder: "b" });
  const inspected = [];
  const acme = labelValues(facts, { created, pack: "acme" });
  const neutral = labelValues(facts, { created, pack: "neutral" });
  const base = {
    out: () => {},
    tags,
    dockerVersion: () => true,
    buildFacts: () => ({ facts, pack: "acme" }),
  };
  const errors = [];
  assert.equal(
    run({
      ...base,
      err: (m) => errors.push(m),
      inspectImage: (tag) => {
        inspected.push(tag);
        return JSON.stringify(inspectOf(tag === "b" ? neutral : acme));
      },
    }),
    0,
  );
  assert.deepEqual(inspected, ["m", "o", "r", "b"]);
  assert.deepEqual(errors, []);
  // a builder labelled with the host pack is wrong: it carries only neutral
  assert.equal(
    run({
      ...base,
      err: (m) => errors.push(m),
      inspectImage: () => JSON.stringify(inspectOf(acme)),
    }),
    1,
  );
  assert.ok(errors.some((m) => /^FAIL builder: org\.atlas\.pack/.test(m)));
  // an absent builder is NOT RUN, never a pass
  assert.equal(
    run({
      ...base,
      err: () => {},
      inspectImage: (tag) =>
        tag === "b" ? null : JSON.stringify(inspectOf(acme)),
    }),
    2,
  );
});

test("run maps the outcome to exit 0, 1 and 2 without docker", () => {
  const tags = () => ({ managed: "m", ops: "o", render: "r", builder: "b" });
  const buildFacts = () => ({ facts, pack: "neutral" });
  const quiet = { out: () => {}, tags, buildFacts, dockerVersion: () => true };
  const errors = [];
  const err = (m) => errors.push(m);
  const images = (labels) => () => JSON.stringify(inspectOf(labels));
  assert.equal(run({ ...quiet, err, inspectImage: images(good()) }), 0);
  const stale = { ...good(), "org.atlas.schema": "1" };
  assert.equal(run({ ...quiet, err, inspectImage: images(stale) }), 1);
  const missing = { ...good() };
  delete missing["org.atlas.pack"];
  assert.equal(run({ ...quiet, err, inspectImage: images(missing) }), 1);
  assert.equal(
    run({
      ...quiet,
      err,
      dockerVersion: () => false,
      inspectImage: images(good()),
    }),
    2,
  );
  assert.equal(run({ ...quiet, err, inspectImage: () => null }), 2);
  assert.equal(run({ ...quiet, err, inspectImage: () => "not json" }), 2);
  assert.equal(
    run({
      ...quiet,
      err,
      buildFacts: () => {
        throw new Error("no origin remote");
      },
      inspectImage: images(good()),
    }),
    2,
  );
  assert.ok(
    errors.some((m) =>
      /NOT RUN: release facts unavailable: no origin remote/.test(m),
    ),
  );
  // a label problem outranks an absent image: the failure is reported, not hidden
  let n = 0;
  assert.equal(
    run({
      ...quiet,
      err,
      inspectImage: () => (n++ === 0 ? images(stale)() : null),
    }),
    1,
  );
});
