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
import {
  BRAND_LIGHT,
  BRAND_PROFILE,
  THEMES,
} from "../../src/illustration/kit/file-palette.mjs";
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

test("DG-358: an input naming toolkit 1.0.0 still builds, recorded as the running toolkit", () => {
  const current = buildIllustration(example());
  const saved = example();
  saved.toolkitVersion = "1.0.0";
  const built = buildIllustration(saved);
  assert.equal(built.ok, true);
  assert.equal(built.svg, current.svg);
  assert.equal(built.normalizedInput.toolkitVersion, "1.1.0");
  assert.equal(built.sidecar.authoring.toolkitVersion, "1.1.0");
  assert.deepEqual(built.sidecar.authoring.palette, THEMES.light);
});

test("DG-358: a palette that is not exactly the seven roles as #RRGGBB fails closed", () => {
  const good = { ...THEMES.light };
  const { accent: _dropped, ...six } = good;
  for (const palette of [
    six,
    { ...good, extra: "#000000" },
    { ...good, accent: "#4f5a00" },
    { ...good, accent: "var(--accent)" },
    { ...good, accent: "#FFF" },
    { ...good, accent: 0x4f5a00 },
    [],
    "#000000",
  ]) {
    const r = buildIllustration(example(), { palette });
    assert.equal(r.ok, false, JSON.stringify(palette));
    assert.equal(r.diagnostics[0].code, "invalid-palette");
    assert.equal(r.svg, null);
    assert.equal(r.sidecar, null);
  }
  assert.equal(buildIllustration(example(), { palette: good }).ok, true);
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
  // DG-358, toolkit 1.1.0: the default backup colours became the neutral theme's, so the default
  // bytes changed under an explicit new version. Passing the 1.0.0 palette reproduces the 1.0.0
  // baselines (9d57c8d2, 0affdf6e, 3513153c) byte for byte; that palette is an organization's, so
  // it is checked once (DG-358 log), not here, and the test below proves the palette changes
  // nothing but the backup colours.
  const pinned = {
    "analytical-engine":
      "sha256:cdce4ccd39052c491d185f9d61a1343b8a6e801a2ac62e04183ecdda376ea3b1",
    dashboard:
      "sha256:daf50aec6e10a6ffd18f839e317c87fc92b218468463afb540009bdd524e0bd5",
    storage:
      "sha256:762c8c94cb2d674e32a109c0abe321ce7dc84c9ebdb5c0d735353668a795f35a",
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

test("DG-358: with the backup colours blanked, version-one files keep their 1.0.0 bytes", () => {
  // Every `var(--role, #RRGGBB)` written as `var(--role, X)`: the SHA-256 of that text, recorded
  // from toolkit 1.0.0 (88afb9b8) and unchanged in 1.1.0. Only the backup colours moved, so a
  // caller passing the 1.0.0 palette gets the 1.0.0 files; no colour is held here.
  const blanked = {
    "analytical-engine atlas-legacy/1":
      "e5b46495a7471e2a5a9779f0103bf33d558c19b00fed81069024bc552ba22eb6",
    "analytical-engine atlas-brand/1":
      "a6c9b103db2aeec702c31f9e51bf2e133d3eb6549eb94a3f6880ce0fed626553",
    "dashboard atlas-legacy/1":
      "306a4c43bdbbef27c8490df53ad4eac0c84f9a81b748d4760303a95cf23c1dc2",
    "dashboard atlas-brand/1":
      "47f02e545b7613c8741c8104cca4a88ce32caa7e3d992ba78407b2623ded3767",
    "storage atlas-legacy/1":
      "68976637b2931f9f6eccec0f09208d3086b68f0a8a3c284226683c438e55ceda",
    "storage atlas-brand/1":
      "f169f90869d076f0d8c3e663820e6c36816bbb79e0f844f92d4250ec72cf7d20",
  };
  for (const [key, hash] of Object.entries(blanked)) {
    const [name, profile] = key.split(" ");
    const input = sampleInput(name);
    input.themeProfile = profile;
    for (const part of input.parts) part.version = 1;
    const svg = buildIllustration(input).svg.replace(
      /var\((--[a-z0-9-]+), #[0-9A-F]{6}\)/g,
      "var($1, X)",
    );
    assert.doesNotMatch(
      svg,
      /#[0-9A-Fa-f]{6}/,
      `${key}: a colour outside a backup`,
    );
    assert.equal(createHash("sha256").update(svg).digest("hex"), hash, key);
  }
});

test("DG-358: a passed palette changes only the backup colours, so a pack keeps its own bytes", () => {
  // Seven colours no drawing writes otherwise. Replacing each `var(--role, X)` with the default
  // gives back the default build byte for byte, so the 1.0.0 palette yields the 1.0.0 bytes.
  const marked = {
    ink: "#010101",
    "ink-faint": "#020202",
    paper: "#030303",
    wash: "#040404",
    shade: "#050505",
    accent: "#060606",
    "accent-2": "#070707",
  };
  for (const [name, defaults, profile] of [
    ...SAMPLE_NAMES.map((n) => [n, THEMES.light, undefined]),
    ["analytical-engine", BRAND_LIGHT, BRAND_PROFILE],
  ]) {
    const input = sampleInput(name);
    if (profile) input.themeProfile = profile;
    const plain = buildIllustration(clone(input));
    const painted = buildIllustration(clone(input), { palette: marked });
    assert.ok(plain.ok && painted.ok, name);
    assert.notEqual(
      painted.svg,
      plain.svg,
      `${name}: the palette must reach the file`,
    );
    let back = painted.svg;
    for (const [role, hex] of Object.entries(marked))
      back = back
        .split(`var(--${role}, ${hex})`)
        .join(`var(--${role}, ${defaults[role]})`);
    assert.doesNotMatch(
      back,
      /#0[1-7]0[1-7]0[1-7]/,
      `${name}: every marked colour is a backup`,
    );
    assert.equal(back, plain.svg, `${name}: only the backup colours differ`);
    assert.deepEqual(painted.sidecar.authoring.palette, marked);
  }
});
