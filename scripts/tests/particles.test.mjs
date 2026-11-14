import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (name) =>
  (
    await runnerImport(`${root}src/particles/${name}.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const {
  beamPlan,
  BEAM_STRIDE,
  MAX_BEAMS_PER_TRACK,
  PULSE_INTERVAL_MS,
  TRAVEL_MS,
} = await load("profiles");
const { samplePath, pointAt, inViewport } = await load("path-sampler");
// DG-243 (owner decision 2026-10-25): the per-kind sprites, the on-demand cadence and the
// burst clock are gone; a flow draws beams (flow-animation.test.mjs holds the schedule mapping,
// the resolved motion per kind and the draw plan). The bounds below carry over to beams.
test("real path sampling caches endpoints, tangent and finite bounds in caller-owned buffers", () => {
  const path = samplePath({
    getAttribute: () => "M0 0L100 0",
    getTotalLength: () => 100,
    getPointAtLength: (l) => ({ x: l, y: 0 }),
  });
  const out = new Float32Array(3);
  pointAt(path, 0, out);
  assert.equal(out[0], 0);
  pointAt(path, 1, out);
  assert.equal(out[0], 100);
  pointAt(path, 0.5, out);
  assert.equal(out[0], 50);
  assert.equal(out[2], 0);
  assert.deepEqual(path.bounds, { x: 0, y: 0, width: 100, height: 0 });
  assert.equal(
    samplePath({ getAttribute: () => "", getTotalLength: () => 0 }),
    null,
  );
  assert.equal(
    samplePath({
      getAttribute: () => "",
      getTotalLength: () => {
        throw Error("detached");
      },
    }),
    null,
  );
});
test("viewport culling handles zoom/pan and paths crossing the view with offscreen endpoints", () => {
  const path = { bounds: { x: -200, y: 10, width: 500, height: 20 } };
  assert.equal(inViewport(path, 0, 0, 1, 100, 100), true);
  assert.equal(inViewport(path, 1000, 0, 1, 100, 100), false);
  assert.equal(inViewport(path, 0, 0, 0.1, 100, 100), true);
});
test("long paths adapt within a strict cache budget", () => {
  const path = samplePath({
    getAttribute: () => "long",
    getTotalLength: () => 100000,
    getPointAtLength: (l) => ({ x: l, y: 0 }),
  });
  assert.equal(path.points.length, 1024);
});

test("every beam plan stays inside its bounded buffer, for every style, frequency and direction", () => {
  const out = new Float32Array(MAX_BEAMS_PER_TRACK * BEAM_STRIDE);
  for (const animation of ["pulse", "continuous"])
    for (const frequency of ["slow", "medium", "fast"])
      for (const direction of ["forward", "back", "both"])
        for (const length of [1, 100, 100000])
          for (let time = 0; time < 8000; time += 113) {
            const count = beamPlan(
              { animation, frequency, direction, length, offset: 0 },
              time,
              out,
            );
            assert.ok(count >= 0 && count <= MAX_BEAMS_PER_TRACK);
            for (let i = 0; i < count * BEAM_STRIDE; i++)
              assert.ok(Number.isFinite(out[i]));
          }
});
test("every pulse reaches the end of its flow before the next one leaves", () => {
  for (const frequency of ["slow", "medium", "fast"])
    assert.ok(TRAVEL_MS[frequency] < PULSE_INTERVAL_MS[frequency], frequency);
});
