import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
const root = fileURLToPath(new URL("../../", import.meta.url));
const { haloRects, haloPlan, haloAlpha, HALO_REACH } = (
  await runnerImport(`${root}src/ground/dot-halo.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** The mask's alpha (0-255) under one flow point. */
function alphaAt(plan, alpha, x, y) {
  const column = Math.floor((x - plan.x) / plan.unit);
  const row = Math.floor((y - plan.y) / plan.unit);
  if (column < 0 || row < 0 || column >= plan.width || row >= plan.height)
    return 0;
  return alpha[row * plan.width + column];
}

const placed = (id, x, y, width, height, extra = {}) => ({
  id,
  internals: { positionAbsolute: { x, y } },
  measured: { width, height },
  ...extra,
});

test("the halo hugs top-level, shown, measured boxes only", () => {
  const rects = haloRects([
    placed("zone", 0, 0, 400, 300),
    placed("child", 40, 40, 100, 60, { parentId: "zone" }),
    placed("hidden", 900, 0, 100, 60, { hidden: true }),
    {
      id: "unmeasured",
      internals: { positionAbsolute: { x: 0, y: 0 } },
      measured: {},
    },
    placed("box", 600, 100, 120, 80),
  ]);
  assert.deepEqual(rects, [
    { x: 0, y: 0, width: 400, height: 300 },
    { x: 600, y: 100, width: 120, height: 80 },
  ]);
});

test("no boxes, no halo", () => {
  assert.equal(haloPlan([]), null);
});

test("the mask covers every box plus the full reach, at a bounded resolution", () => {
  const rects = [
    { x: 0, y: 0, width: 400, height: 300 },
    { x: 600, y: 100, width: 120, height: 80 },
  ];
  const plan = haloPlan(rects);
  assert.ok(plan.x <= -HALO_REACH && plan.y <= -HALO_REACH);
  assert.ok(plan.x + plan.width * plan.unit >= 720 + HALO_REACH);
  assert.ok(plan.y + plan.height * plan.unit >= 300 + HALO_REACH);
  const huge = haloPlan([{ x: 0, y: 0, width: 40_000, height: 2_000 }]);
  assert.ok(Math.max(huge.width, huge.height) <= 1024);
  assert.ok(huge.x + huge.width * huge.unit >= 40_000 + HALO_REACH);
});

test("dots are full at a box's edge and gone one reach beyond it", () => {
  const rects = [{ x: 0, y: 0, width: 400, height: 300 }];
  const plan = haloPlan(rects);
  const alpha = haloAlpha(rects, plan);
  assert.equal(alpha.length, plan.width * plan.height);
  assert.equal(alphaAt(plan, alpha, 200, 150), 255);
  assert.ok(alphaAt(plan, alpha, 402, 150) >= 245, "full at the edge");
  const half = alphaAt(plan, alpha, 400 + HALO_REACH / 2, 150);
  assert.ok(half > 60 && half < 230, `fading half way out: ${half}`);
  assert.ok(alphaAt(plan, alpha, 400 + HALO_REACH, 150) <= 3, "gone at reach");
  // Falls off monotonically on the way out.
  let previous = 256;
  for (let d = 0; d <= HALO_REACH; d += 4) {
    const a = alphaAt(plan, alpha, 400 + d, 150);
    assert.ok(a <= previous, `monotonic at ${d}`);
    previous = a;
  }
});

test("the outer shape survives: corners round off and the gap between far boxes stays empty", () => {
  const rects = [
    { x: 0, y: 0, width: 200, height: 200 },
    { x: 800, y: 0, width: 200, height: 200 },
  ];
  const plan = haloPlan(rects);
  const alpha = haloAlpha(rects, plan);
  const d = HALO_REACH / 2;
  const side = alphaAt(plan, alpha, 200 + d, 100);
  const corner = alphaAt(plan, alpha, 200 + d, 200 + d);
  assert.ok(corner < side, `corner ${corner} < side ${side}`);
  assert.equal(alphaAt(plan, alpha, 500, 100), 0, "empty between the boxes");
  assert.equal(alphaAt(plan, alpha, 900, 100), 255, "second box carries dots");
});

test("a whiteboard hugs every shown node, frame members outside their frame too (DG-534 G1)", () => {
  const nodes = [
    placed("frame", 0, 0, 400, 300),
    // A member the author left outside its frame's box: absolute place, not relative.
    placed("member", 900, 40, 120, 80, { parentId: "frame" }),
    placed("inside", 40, 40, 100, 60, { parentId: "frame" }),
    // A connector's free end: a one-unit point node.
    placed("connector:to", -300, 500, 1, 1),
    placed("hidden", 900, 900, 100, 60, { hidden: true }),
  ];
  assert.deepEqual(haloRects(nodes, { nested: true }), [
    { x: 0, y: 0, width: 400, height: 300 },
    { x: 900, y: 40, width: 120, height: 80 },
    { x: 40, y: 40, width: 100, height: 60 },
    { x: -300, y: 500, width: 1, height: 1 },
  ]);
  // Diagrams keep top-level boxes only.
  assert.deepEqual(haloRects(nodes), [
    { x: 0, y: 0, width: 400, height: 300 },
    { x: -300, y: 500, width: 1, height: 1 },
  ]);
});
