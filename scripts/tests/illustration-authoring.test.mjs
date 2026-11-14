import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import {
  buildIllustration,
  validateBuildInput,
  BUILD_SCHEMA,
  BUILD_LIMITS,
} from "../../src/illustration/authoring/index.mjs";
import { schemaDiagnostics } from "../../src/illustration/authoring/validation.mjs";
import { sha256 } from "../../src/illustration/authoring/hash.mjs";
import {
  sampleInput,
  SAMPLE_NAMES,
} from "../../src/illustration/authoring/samples.mjs";
const example = () => sampleInput("analytical-engine");
const clone = (value) => JSON.parse(JSON.stringify(value));

test("portable SHA256: empty, abc, multiblock, Unicode and padding boundaries match Node crypto", () => {
  for (const text of [
    "",
    "abc",
    "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
    "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
    "Atlas — 数据 🧪",
    ...[55, 56, 63, 64, 65, 127, 128, 1024].map((n) => "x".repeat(n)),
  ])
    assert.equal(sha256(text), createHash("sha256").update(text).digest("hex"));
  assert.equal(
    sha256("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("samples are deterministic, normalized, immutable and insensitive to assembly reorder", () => {
  for (const name of SAMPLE_NAMES) {
    const input = sampleInput(name),
      before = clone(input),
      first = buildIllustration(input);
    assert.equal(first.ok, true, JSON.stringify(first.diagnostics));
    assert.deepEqual(input, before);
    assert.deepEqual(buildIllustration(input), first);
    assert.deepEqual(buildIllustration(first.normalizedInput), first);
    input.parts.reverse();
    assert.deepEqual(buildIllustration(input), first);
    assert.equal(
      first.sidecar.authoring.sourceHash,
      `sha256:${sha256(JSON.stringify(first.normalizedInput))}`,
    );
    assert.equal(
      first.sidecar.authoring.svgHash,
      `sha256:${sha256(first.svg)}`,
    );
    assert.deepEqual(
      first.sidecar.parts.map((p) => p.id).sort(),
      before.parts.map((p) => p.id).sort(),
    );
  }
});

test("nested groups keep semantic references; reorder leaves and groups does not change bytes", () => {
  const input = example();
  input.parts = [{ id: "assembly", children: input.parts }];
  const a = buildIllustration(input);
  assert.equal(a.ok, true);
  input.parts[0].children.reverse();
  assert.deepEqual(buildIllustration(input), a);
  assert.equal(
    a.sidecar.parts.find((p) => p.id === "processor").parent,
    "assembly",
  );
  assert.equal(
    (a.svg.match(/data-part=/g) || []).length,
    5,
    "fins and contacts must not be semantic keyboard targets",
  );
});

test("closed schema JSON and portable evaluator agree with Ajv", () => {
  assert.deepEqual(
    JSON.parse(
      readFileSync(
        new URL("../../schema/illustration-build.v1.json", import.meta.url),
      ),
    ),
    BUILD_SCHEMA,
  );
  const ajv = new Ajv({ strict: true }).compile(BUILD_SCHEMA);
  const cases = [null, [], {}, example(), ...SAMPLE_NAMES.map(sampleInput)];
  for (const key of Object.keys(example())) {
    const x = example();
    delete x[key];
    cases.push(x);
  }
  for (const key of [
    "schemaVersion",
    "toolkitVersion",
    "themeProfile",
    "title",
    "source",
    "parts",
  ])
    for (const value of [null, [], {}, false, 42, "", "x", "😀".repeat(161)]) {
      const x = example();
      x[key] = value;
      cases.push(x);
    }
  for (const key of [
    "id",
    "recipe",
    "version",
    "at",
    "radius",
    "emphasis",
    "hover",
    "motion",
    "values",
    "unexpected",
  ])
    for (const value of [
      null,
      [],
      {},
      false,
      42,
      "",
      "x",
      "chart-1",
      -1,
      8,
      9,
      [0, 0, 0],
      [0.25, 0, 0],
      [17, 0, 0],
    ]) {
      const x = example();
      x.parts[0][key] = value;
      cases.push(x);
    }
  for (const value of [[], [0], [0, 1], [-1, 1], [0, 2], Array(9).fill(0)]) {
    const x = sampleInput("dashboard");
    x.parts[0].values = value;
    cases.push(x);
  }
  for (const x of cases)
    assert.equal(schemaDiagnostics(x).length === 0, ajv(x), JSON.stringify(x));
});

test("unsupported versions/profiles/recipes and executable or color extensions fail closed", () => {
  for (const [key, value] of [
    ["schemaVersion", "atlas-illustration-build/2"],
    ["toolkitVersion", "2.0.0"],
    ["themeProfile", "brand-ui-chart/1"],
  ]) {
    const x = example();
    x[key] = value;
    const r = buildIllustration(x);
    assert.equal(r.ok, false);
    assert.equal(r.diagnostics[0].code, "unsupported-version");
    assert.equal(r.svg, null);
  }
  for (const change of [
    { recipe: "custom" },
    { version: 2 },
    { fill: "chart-1" },
    { script: "alert(1)" },
    { radius: Infinity },
    { at: [0.25, 0, 0] },
    { hover: "tint" },
  ]) {
    const x = example();
    Object.assign(x.parts[0], change);
    assert.equal(buildIllustration(x).ok, false);
  }
});

test("preflight refuses cycles, getters, prototypes, sparse arrays and non-JSON values without evaluation", () => {
  let called = false;
  const getter = {
    get title() {
      called = true;
      return "bad";
    },
  };
  const cycle = {};
  cycle.self = cycle;
  for (const x of [
    cycle,
    getter,
    new Date(),
    () => {},
    undefined,
    1n,
    { a: NaN },
    { a: Symbol() },
    Array(2),
    JSON.parse('{"__proto__":{}}'),
    { a: "\ud800" },
  ])
    assert.equal(buildIllustration(x).ok, false);
  assert.equal(called, false);
  const x = example();
  x.title = "a".repeat(BUILD_LIMITS.inputBytes + 1);
  assert.equal(buildIllustration(x).diagnostics[0].code, "invalid-input");
});

test("bounds reject before output; IDs, leaf collisions and emphasis cannot hide inside groups", () => {
  const duplicate = example();
  duplicate.parts[1].id = duplicate.parts[0].id;
  assert.equal(
    buildIllustration(duplicate).diagnostics[0].code,
    "duplicate-id",
  );
  const overlap = example();
  overlap.parts[1].at = overlap.parts[0].at;
  overlap.parts = [{ id: "group", children: overlap.parts }];
  assert.equal(buildIllustration(overlap).diagnostics[0].code, "overlap");
  const depth = example();
  for (let i = 0; i < 3; i++)
    depth.parts = [{ id: `g${i}`, children: depth.parts }];
  assert.equal(buildIllustration(depth).ok, false);
  const many = example();
  many.parts = Array.from({ length: 3 }, (_, i) => ({
    id: `bank${i}`,
    recipe: "socket-bank",
    version: 1,
    at: [0, i * 3, 0],
  }));
  assert.equal(
    validateBuildInput(many).diagnostics[0].code,
    "complexity-limit",
  );
  const emphasis = example();
  emphasis.parts[0].emphasis = true;
  assert.equal(
    buildIllustration(emphasis).diagnostics[0].code,
    "emphasis-limit",
  );
});

test("version-one saved SVG baseline cannot silently change on a later toolkit upgrade", () => {
  const pinned = {
    "analytical-engine":
      "sha256:9d57c8d2e9ce0ede4eda89e79bcfe44ba5fb5589e5ca11e2eb997b480bdd03aa",
    dashboard:
      "sha256:0affdf6e0e5b0f62469823b2f6aa94ebde6148aed46e94e8a0da972df4c9a296",
    storage:
      "sha256:3513153c488bc75202f2f0116a55a9d3a0377ee71e1c8ab4728113e058036daa",
  };
  for (const [name, hash] of Object.entries(pinned)) {
    const savedV1 = sampleInput(name);
    for (const part of savedV1.parts) part.version = 1;
    assert.equal(
      buildIllustration(savedV1).sidecar.authoring.svgHash,
      hash,
      "Retain v1 bytes or introduce an explicit new version.",
    );
  }
});
