import test from "node:test";
import assert from "node:assert/strict";
import { iso } from "../../src/illustration/kit/camera.mjs";
import { discStack } from "../../src/illustration/kit/primitives.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import { parseSvg, geometry } from "../../src/illustration/kit/svg.mjs";

test("opt-in storage indicator lies entirely inside the top circular face at its actual height", () => {
  for (const radius of [0.5, 1, 2])
    for (const count of [1, 4])
      for (const at of [
        [0, 0, 0],
        [-2, 3, 1.5],
      ]) {
        const camera = iso(),
          [cx, cy, z0] = camera.place(at),
          r = camera.span(radius);
        const result = render(
          [
            discStack(camera, {
              id: "storage",
              at,
              radius,
              count,
              thickness: 0.5,
              gap: 0.25,
              emphasis: true,
              indicatorFace: "top",
            }),
          ],
          { camera, title: "Mounted storage" },
        );
        const led = geometry(parseSvg(result.svg)).shapes.filter((s) =>
          s.node.attrs.fill?.startsWith("var(--accent,"),
        );
        assert.equal(led.length, 1);
        const z = z0 + (count - 1) * 12 + 8;
        const pts = led[0].subpaths[0].pts;
        for (const [sx, sy] of pts) {
          const x = (sx / Math.cos(Math.PI / 6) + 2 * (sy + z)) / 2;
          const y = (2 * (sy + z) - sx / Math.cos(Math.PI / 6)) / 2;
          assert.ok(
            Math.hypot(x - cx, y - cy) < r - 0.5,
            "every LED vertex must be inside the top disc, not on a bounding-box wall",
          );
        }
        const [sx, sy] = camera.project([cx, cy, z]);
        const xs = pts.map((p) => p[0]),
          ys = pts.map((p) => p[1]);
        assert.ok(
          Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - sx) < 0.02,
        );
        assert.ok(
          Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - sy) < 0.02,
        );
      }
});

import { buildIllustration } from "../../src/illustration/authoring/index.mjs";
import { sampleInput } from "../../src/illustration/authoring/samples.mjs";
test("storage v2 opts in explicitly, remains deterministic and rejects unsupported versions", () => {
  const input = sampleInput("storage");
  for (const themeProfile of ["atlas-legacy/1", "atlas-brand/1"]) {
    input.themeProfile = themeProfile;
    const built = buildIllustration(input);
    assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
    assert.deepEqual(built.diagnostics, []);
    assert.equal(
      built.normalizedInput.parts.find((p) => p.id === "storage").version,
      2,
    );
    assert.deepEqual(buildIllustration(built.normalizedInput), built);
    const old = structuredClone(input);
    old.parts.find((p) => p.id === "storage").version = 1;
    assert.notEqual(buildIllustration(old).svg, built.svg);
    const bad = structuredClone(input);
    bad.parts.find((p) => p.id === "storage").version = 3;
    assert.equal(buildIllustration(bad).ok, false);
  }
});
