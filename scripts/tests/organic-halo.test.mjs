/**
 * The pages desk's paper halo (`ground/organic-halo.ts`): full on a sheet, gone beyond the
 * reach, and a reach that wanders around the sheet instead of tracing it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { organicPlan, organicAlpha, valueNoise, ORGANIC_REACH } = (
  await runnerImport(`${root}src/ground/organic-halo.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const sheet = { x: 0, y: 0, width: 400, height: 560 };

test("the plan covers the sheet and the widest reach around it", () => {
  const plan = organicPlan([sheet]);
  assert.ok(plan.x < -ORGANIC_REACH && plan.y < -ORGANIC_REACH);
  assert.ok(plan.width * plan.unit > 400 + 2 * ORGANIC_REACH);
  assert.equal(organicPlan([]), null);
});

test("a whiteboard's mask takes a coarser pixel over the same area (DG-534)", () => {
  const fine = organicPlan([sheet]);
  const coarse = organicPlan([sheet], { unit: 8 });
  assert.equal(fine.unit, 4);
  assert.equal(coarse.unit, 8);
  assert.deepEqual([coarse.x, coarse.y], [fine.x, fine.y]);
  assert.ok(coarse.width * coarse.unit >= fine.width * fine.unit - 8);
  assert.ok(coarse.width * coarse.height * 3 < fine.width * fine.height);
  // The same halo, sampled coarser: full on the sheet, gone past every reach.
  const alpha = organicAlpha([sheet], coarse);
  const at = (x, y) =>
    alpha[
      Math.floor((y - coarse.y) / coarse.unit) * coarse.width +
        Math.floor((x - coarse.x) / coarse.unit)
    ];
  assert.equal(at(200, 280), 255);
  assert.equal(at(200, 560 + ORGANIC_REACH * 1.62), 0);
});

test("full on the sheet, gone far away, wandering in between", () => {
  const plan = organicPlan([sheet]);
  const alpha = organicAlpha([sheet], plan);
  const at = (x, y) =>
    alpha[
      Math.floor((y - plan.y) / plan.unit) * plan.width +
        Math.floor((x - plan.x) / plan.unit)
    ];
  assert.equal(at(200, 280), 255, "inside the sheet");
  assert.equal(at(200, 560 + ORGANIC_REACH * 1.62), 0, "beyond every reach");
  // Along the sheet's bottom edge, at the average reach's middle, the alpha differs from
  // place to place: the fade is not one band around the outline.
  const samples = [40, 120, 200, 280, 360].map((x) =>
    at(x, 560 + ORGANIC_REACH * 0.5),
  );
  assert.ok(new Set(samples).size >= 3, `varied: ${samples.join(",")}`);
  assert.ok(
    samples.every((v) => v > 0 && v < 255),
    `in between: ${samples}`,
  );
});

test("the noise is smooth, bounded and fixed per position", () => {
  assert.equal(valueNoise(10, 20), valueNoise(10, 20));
  for (let i = 0; i < 50; i++) {
    const v = valueNoise(i * 37.3, i * 11.1);
    assert.ok(v >= 0 && v <= 1);
  }
  assert.ok(Math.abs(valueNoise(100, 100) - valueNoise(101, 100)) < 0.05);
});

/**
 * The mask as `organicAlpha` drew it before its row-culling rewrite (9a803440e, review r4): for
 * every pixel the distance to every sheet, and the noise at every pixel off a sheet. It stands
 * here as the reference the faster one has to match byte for byte.
 */
function bruteForceAlpha(rects, plan, seed = 1, noiseAt = (x, y) => [x, y]) {
  const alpha = new Uint8ClampedArray(plan.width * plan.height);
  const distance = (x, y) => {
    let best = Infinity;
    for (const r of rects) {
      const dx = Math.max(r.x - x, 0, x - (r.x + r.width));
      const dy = Math.max(r.y - y, 0, y - (r.y + r.height));
      const d = Math.hypot(dx, dy);
      if (d < best) best = d;
      if (best === 0) return 0;
    }
    return best;
  };
  for (let r = 0; r < plan.height; r++) {
    const y = plan.y + (r + 0.5) * plan.unit;
    const offset = r * plan.width;
    for (let c = 0; c < plan.width; c++) {
      const x = plan.x + (c + 0.5) * plan.unit;
      const d = distance(x, y);
      if (d === 0) {
        alpha[offset + c] = 255;
        continue;
      }
      const [nx, ny] = noiseAt(x, y);
      const wander = (valueNoise(nx, ny, seed) * 2 - 1) * 0.6;
      const reach = ORGANIC_REACH * (1 + wander);
      if (d >= reach) continue;
      const t = d / reach;
      alpha[offset + c] = Math.round(255 * (1 - t * t * (3 - 2 * t)));
    }
  }
  return alpha;
}

const LAYOUTS = {
  "one sheet": [sheet],
  "apart, rows with no sheet in reach between them": [
    { x: 0, y: 0, width: 200, height: 120 },
    { x: 60, y: 1200, width: 200, height: 120 },
  ],
  "overlapping, as cards on a glide": [
    { x: 0, y: 0, width: 300, height: 200 },
    { x: 150, y: 120, width: 300, height: 200 },
    { x: 200, y: 150, width: 40, height: 40 },
  ],
  "touching and identical": [
    { x: 0, y: 0, width: 200, height: 120 },
    { x: 200, y: 0, width: 200, height: 120 },
    { x: 200, y: 0, width: 200, height: 120 },
  ],
  // DG-534: a whiteboard keeps many objects in every row, so the mask also culls columns.
  "a busy board: rows of stickies, a wide frame, connector ends": [
    { x: -40, y: -40, width: 1400, height: 60 },
    ...Array.from({ length: 48 }, (_, i) => ({
      x: (i % 8) * 170 + (i % 3) * 7,
      y: Math.floor(i / 8) * 150 + (i % 5) * 3,
      width: 120 + (i % 4) * 10,
      height: 90,
    })),
    { x: 1700, y: 300, width: 1, height: 1 },
    { x: -500, y: 990, width: 1, height: 1 },
  ],
  "off-grid places": [
    { x: -313.25, y: 77.5, width: 256.75, height: 141.125 },
    { x: 41.5, y: -29.75, width: 256.75, height: 141.125 },
  ],
};

for (const [name, rects] of Object.entries(LAYOUTS))
  test(`the row-culled mask is byte for byte the brute-force one: ${name} (review r6 NB3)`, () => {
    const plan = organicPlan(rects);
    const zoomed = (x, y) => [x * 0.7 + 3, y * 0.7 - 5];
    for (const seed of [1, 7]) {
      const plain = organicAlpha(rects, plan, seed);
      assert.deepEqual(
        Buffer.from(plain),
        Buffer.from(bruteForceAlpha(rects, plan, seed)),
        `without noiseAt, seed ${seed}`,
      );
      const moved = organicAlpha(rects, plan, seed, zoomed);
      assert.deepEqual(
        Buffer.from(moved),
        Buffer.from(bruteForceAlpha(rects, plan, seed, zoomed)),
        `with noiseAt, seed ${seed}`,
      );
      // The check can tell: the mask has its fade, and the noise position changes it.
      assert.ok(plain.some((a) => a > 0 && a < 255));
      assert.ok(moved.some((a, i) => a !== plain[i]));
    }
  });

test("a clear box has no dot behind it and the same dots around it (DG-537)", () => {
  const other = { x: 330, y: 200, width: 240, height: 90 };
  for (const unit of [4, 8]) {
    const plan = organicPlan([sheet, other], { unit });
    const full = organicAlpha([sheet, other], plan);
    // Also where another object lies over it, before or after it in the list.
    for (const rects of [
      [{ ...sheet, clear: true }, other],
      [other, { ...sheet, clear: true }],
    ]) {
      const alpha = organicAlpha(rects, plan);
      let behind = 0;
      for (let i = 0; i < alpha.length; i++) {
        const x = plan.x + ((i % plan.width) + 0.5) * plan.unit;
        const y = plan.y + (Math.floor(i / plan.width) + 0.5) * plan.unit;
        const inside = x >= 0 && x <= 400 && y >= 0 && y <= 560;
        if (inside) behind += 1;
        if (alpha[i] !== (inside ? 0 : full[i]))
          assert.fail(`${alpha[i]} at ${x}, ${y} with a pixel of ${unit}`);
      }
      assert.ok(behind > 1000);
    }
  }
});
