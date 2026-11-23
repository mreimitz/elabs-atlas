/**
 * Tests for the illustration kit: camera maths, the renderer's contract,
 * the audits (each catches a bad file), and every fixture (the upload
 * validator accepts it, the audits find nothing, and the committed files
 * equal a fresh build).
 *
 *   node --test .claude/skills/atlas-illustration/tests/
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateImageUpload } from "../../../../server/managed/asset-validation.mjs";
import {
  audit,
  behind,
  card,
  colourToken,
  connector,
  depthSort,
  fit,
  flat,
  iso,
  leader,
  loadIcon,
  metaJson,
  paint,
  render,
  slab,
  THEMES,
} from "../kit/index.mjs";
import { FIXTURES, FIXTURE_DIR, buildFixture } from "../fixtures/build-all.mjs";

const close = (a, b, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const accepted = (svg) =>
  validateImageUpload({
    bytes: new TextEncoder().encode(svg),
    declaredType: "image/svg+xml",
  });
const rules = (result) => result.findings.map((f) => f.rule);

// ---------------------------------------------------------------- camera

test("iso projects cells with 30 degree axes and stacks levels upward", () => {
  const cam = iso();
  assert.deepEqual(cam.place([1, 0, 0]), [32, 0, 0]);
  const [x, y] = cam.project(cam.place([1, 0, 0]));
  close(x, 32 * Math.cos(Math.PI / 6));
  close(y, 16);
  const [, up] = cam.project(cam.place([0, 0, 1]));
  close(up, -16);
  assert.throws(() => cam.place([0.25, 0, 0]), /0.5 step/);
});

test("flat places on the 8 px grid and fit centres points", () => {
  const cam = flat();
  assert.deepEqual(cam.place([8, 16]), [8, 16, 0]);
  assert.throws(() => cam.place([3, 0]), /8 step/);
  const f = fit(
    [
      [0, 0],
      [10, 5],
    ],
    100,
    100,
    10,
  );
  close(f.scale, 8);
  assert.deepEqual(f.offset, [10, 30]);
});

test("depth sort draws the farther box first", () => {
  assert.equal(behind([0, 0, 0, 1, 1, 1], [1, 0, 0, 2, 1, 1]), true);
  assert.equal(behind([0, 0, 1, 1, 1, 2], [0, 0, 0, 1, 1, 1]), false);
  const rect = { x0: 0, y0: 0, x1: 10, y1: 10 };
  const near = { name: "near", box: [32, 32, 0, 64, 64, 8], rect };
  const far = { name: "far", box: [0, 0, 0, 32, 32, 8], rect };
  assert.deepEqual(
    depthSort([near, far]).map((i) => i.name),
    ["far", "near"],
  );
});

// ---------------------------------------------------------------- tokens

test("colours are only token references with hex fallbacks", () => {
  assert.equal(paint("ink"), `var(--ink, ${THEMES.light.ink})`);
  assert.throws(() => paint("red"), /unknown colour token/);
  // DG-358: an icon colour maps to the role whose backup it is (neutral defaults since 1.1.0).
  assert.equal(colourToken(THEMES.light.ink), "ink");
  assert.equal(colourToken(THEMES.light.accent), "accent");
  assert.deepEqual(THEMES.print, THEMES.light);
});

test("icons re-emit under the contract and refuse text", () => {
  const icon = loadIcon("analytics-dashboard");
  const svg = JSON.stringify(icon.children);
  assert.ok(
    !/#[0-9A-Fa-f]{6}"/.test(
      svg.replace(/var\(--[a-z-]+, #[0-9A-F]{6}\)/g, ""),
    ),
  );
  assert.ok(svg.includes("non-scaling-stroke"));
});

// -------------------------------------------------------------- renderer

test("render wraps every part in a g with the contract attributes", async () => {
  const cam = iso();
  const { svg, meta } = render(
    [slab(cam, { id: "s", at: [0, 0, 0], size: [2, 2] })],
    { camera: cam, title: "One slab" },
  );
  assert.match(
    svg,
    /<g data-part="s" data-role="slab" data-hover="lift" data-axis="z">/,
  );
  assert.match(svg, /fill="none"/);
  assert.doesNotMatch(
    svg,
    /<(script|style|image|metadata|linearGradient|animate)/,
  );
  assert.equal(meta.contract, "atlas-illustration/1");
  assert.deepEqual(meta.parts[0].box, [0, 0, 0, 64, 64, 8]);
  assert.equal(accepted(svg).ok, true);
  assert.deepEqual((await audit(svg, { meta })).findings, []);
});

test("render refuses duplicate part ids and missing titles", () => {
  const cam = flat();
  const a = card(cam, { id: "x", at: [0, 0], size: [32, 32] });
  assert.throws(
    () => render([a, a], { camera: cam, title: "t" }),
    /duplicate part id/,
  );
  assert.throws(() => render([a], { camera: cam }), /title/);
});

test("meta JSON keeps objects expanded and short arrays inline", () => {
  assert.equal(
    metaJson({ a: [1, 2], b: { c: true } }),
    '{\n  "a": [1, 2],\n  "b": {\n    "c": true\n  }\n}\n',
  );
});

// ----------------------------------------------------------------- audit

async function good() {
  const cam = flat();
  return render(
    [
      card(cam, { id: "a", at: [0, 0], size: [64, 48] }),
      card(cam, { id: "b", at: [128, 0], size: [64, 48] }),
      connector(cam, { id: "ab", from: [64, 24], to: [128, 24] }),
      leader(cam, {
        id: "la",
        from: [32, 24],
        to: [32, 80],
        text: "Card",
        side: "right",
        for: "a",
      }),
    ],
    { camera: cam, title: "Two cards" },
  );
}

test("the audit accepts a clean drawing", async () => {
  const { svg, meta } = await good();
  assert.deepEqual((await audit(svg, { meta })).findings, []);
});

test("the audit catches a raw colour", async () => {
  const { svg, meta } = await good();
  const bad = svg.replace(/fill="var\(--paper, #FFFFFF\)"/, 'fill="#FF0000"');
  assert.ok(
    rules(await audit(bad, { meta, validate: false })).includes("colour"),
  );
});

test("the audit catches a stroke weight outside 1 and 1.5", async () => {
  const { svg, meta } = await good();
  const bad = svg.replace('stroke-width="1"', 'stroke-width="2"');
  assert.ok(rules(await audit(bad, { meta })).includes("stroke-weight"));
});

test("the audit catches a missing part wrapper and a sidecar mismatch", async () => {
  const { svg, meta } = await good();
  const bad = svg.replace(
    '<g data-part="b" data-role="prop" data-hover="tint">',
    "<g>",
  );
  const found = rules(await audit(bad, { meta }));
  assert.ok(found.includes("part"));
  assert.ok(found.includes("meta"));
  assert.ok(rules(await audit(svg, { meta: null })).includes("meta"));
});

test("the audit catches a loose line end", async () => {
  const cam = flat();
  const { svg, meta } = render(
    [
      card(cam, { id: "a", at: [0, 0], size: [64, 48] }),
      connector(cam, { id: "c", from: [64, 24], to: [120, 24] }),
    ],
    { camera: cam, title: "Dangling" },
  );
  assert.ok(rules(await audit(svg, { meta })).includes("loose-end"));
});

test("the audit catches overlapping and crowded parts", async () => {
  const cam = flat();
  const overlap = render(
    [
      card(cam, { id: "a", at: [0, 0], size: [64, 48] }),
      card(cam, { id: "b", at: [32, 16], size: [64, 48] }),
    ],
    { camera: cam, title: "Overlap" },
  );
  assert.ok(
    rules(await audit(overlap.svg, { meta: overlap.meta })).includes("overlap"),
  );
  const crowd = render(
    [
      card(cam, { id: "a", at: [0, 0], size: [64, 48] }),
      card(cam, { id: "b", at: [64, 0], size: [64, 48] }),
    ],
    { camera: cam, title: "Crowded" },
  );
  assert.ok(
    rules(await audit(crowd.svg, { meta: crowd.meta })).includes("clearance"),
  );
  const isoCam = iso();
  const stacked = render(
    [
      slab(isoCam, { id: "a", at: [0, 0, 0], size: [2, 2] }),
      slab(isoCam, { id: "b", at: [1, 1, 0], size: [2, 2] }),
    ],
    { camera: isoCam, title: "Iso overlap" },
  );
  assert.ok(
    rules(await audit(stacked.svg, { meta: stacked.meta })).includes("overlap"),
  );
});

test("the audit catches a label crossing another part", async () => {
  const cam = flat();
  const { svg, meta } = render(
    [
      card(cam, { id: "a", at: [0, 0], size: [64, 48] }),
      card(cam, { id: "b", at: [72, 0], size: [64, 48] }),
      leader(cam, {
        id: "l",
        from: [32, 24],
        to: [56, 24],
        text: "A long label",
        for: "a",
      }),
    ],
    { camera: cam, title: "Crossing" },
  );
  assert.ok(rules(await audit(svg, { meta })).includes("label-clearance"));
});

// -------------------------------------------------------------- fixtures

for (const name of FIXTURES) {
  test(`fixture ${name}: accepted, audited to zero, committed copy is current`, async () => {
    const { svg, meta } = await buildFixture(name);
    const result = accepted(svg);
    assert.equal(result.ok, true, result.message);
    assert.deepEqual((await audit(svg, { meta })).findings, []);
    assert.equal(
      readFileSync(`${FIXTURE_DIR}/${name}.svg`, "utf8"),
      svg,
      "rerun node fixtures/build-all.mjs",
    );
    assert.equal(
      readFileSync(`${FIXTURE_DIR}/${name}.meta.json`, "utf8"),
      metaJson(meta),
      "rerun node fixtures/build-all.mjs",
    );
    assert.ok(meta.parts.length >= 1 && meta.parts.length <= 30);
  });
}

test("layer-pile layers lift along z and their leaders fill the label slot", async () => {
  const { meta } = await buildFixture("layer-pile");
  for (let i = 1; i <= 5; i += 1) {
    const layer = meta.parts.find((p) => p.id === `layer-${i}`);
    assert.equal(layer.hover, "lift");
    assert.equal(layer.axis, "z");
    const label = meta.parts.find((p) => p.for === `layer-${i}`);
    assert.equal(label.slot, "label");
  }
});
