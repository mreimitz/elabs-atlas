import test from "node:test";
import assert from "node:assert/strict";
import {
  buildIllustration,
  BUILD_LIMITS,
} from "../../src/illustration/authoring/index.mjs";
import {
  sampleInput,
  SAMPLE_NAMES,
} from "../../src/illustration/authoring/samples.mjs";
const worst = () => {
  const x = sampleInput("analytical-engine");
  x.title = "Bounded 80-solid stress assembly";
  x.parts = [
    ["processor", [-16, -16, 0]],
    ["processor", [-10, -16, 0]],
    ["cartridge", [-4, -16, 0]],
    ["storage", [0, -14, 0]],
    ["storage", [4, -14, 0]],
    ["carrier", [8, 8, 0]],
  ].map(([recipe, at], i) => ({
    id: `stress-${i}`,
    recipe,
    version: 1,
    at,
    radius: 8,
  }));
  return x;
};

test("representative and maximum-cost benchmark observations (no latency assertions)", (t) => {
  const legacyInputs = [...SAMPLE_NAMES.map(sampleInput), worst()];
  const inputs = [
    ...legacyInputs,
    ...legacyInputs.map((input) => ({
      ...input,
      themeProfile: "atlas-brand/1",
    })),
  ];
  for (const input of inputs) {
    const observations = [];
    let result;
    for (let i = 0; i < 8; i++) {
      const start = performance.now();
      result = buildIllustration(input);
      observations.push(performance.now() - start);
      assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    }
    const svgBytes = Buffer.byteLength(result.svg);
    assert.ok(svgBytes <= BUILD_LIMITS.svgBytes);
    const sorted = observations.slice(1).sort((a, b) => a - b);
    t.diagnostic(
      JSON.stringify({
        title: input.title,
        profile: input.themeProfile,
        firstMs: +observations[0].toFixed(2),
        warmMedianMs: +sorted[3].toFixed(2),
        warmMaxMs: +sorted.at(-1).toFixed(2),
        svgBytes,
        elements: (result.svg.match(/<[a-z]/g) || []).length,
        heapUsedMiB: +(process.memoryUsage().heapUsed / 1048576).toFixed(1),
        node: process.version,
        platform: process.platform,
        arch: process.arch,
      }),
    );
  }
});
