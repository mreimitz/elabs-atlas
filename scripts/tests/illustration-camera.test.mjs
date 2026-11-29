/**
 * DG-470 milestone 1: the view direction is a property of the camera (azimuth, elevation), not a
 * constant in the solid module, and `iso()` is a fixed case of the orthographic camera. Covers
 * `src/illustration/kit/camera.mjs` and the camera-driven visibility, side and depth order in
 * `solid.mjs` and `scene.mjs`. The fixtures' byte identity is checked by the kit's fixture test.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  ISO_ELEVATION,
  iso,
  orthographic,
} from "../../src/illustration/kit/camera.mjs";
import {
  boxSolid,
  drawSolids,
  facesViewer,
  orderSolids,
  orientation,
} from "../../src/illustration/kit/solid.mjs";
import {
  behind,
  depthSort,
  render,
} from "../../src/illustration/kit/scene.mjs";

const C30 = Math.cos(Math.PI / 6);
const DATA = ["kind", "cell", "level", "azimuth", "elevation", "scale"];
const data = (cam) => Object.fromEntries(DATA.map((k) => [k, cam[k]]));
const ISO_PARAMS = {
  kind: "iso",
  azimuth: 45,
  elevation: ISO_ELEVATION,
  scale: Math.sqrt(1.5),
};

/** Points on the half-cell grid and off it, in world pixels. */
function samples() {
  const out = [];
  for (let x = -40; x <= 40; x += 12.5)
    for (let y = -36; y <= 36; y += 9.25)
      for (const z of [-17, -4, 0, 3.5, 12, 30.125]) out.push([x, y, z]);
  return out;
}

test("iso() carries its view as azimuth 45 and elevation atan(1/√2)", () => {
  const cam = iso();
  assert.equal(cam.kind, "iso");
  assert.equal(cam.azimuth, 45);
  assert.equal(cam.elevation, (Math.atan(Math.SQRT1_2) * 180) / Math.PI);
  assert.ok(Math.abs(cam.elevation - 35.2643896828) < 1e-9);
  assert.equal(cam.scale, Math.sqrt(1.5));
  // The viewer looks along (-1, -1, -1): the +x, +y and +z faces are seen.
  assert.deepEqual([...cam.view], [1, 1, 1]);
  assert.deepEqual([...cam.right], [1, -1, 0]);
  assert.deepEqual([...cam.axes.x], [C30, 0.5]);
  assert.deepEqual([...cam.axes.y], [-C30, 0.5]);
  assert.deepEqual([...cam.axes.z], [0, -1]);
  assert.ok(Object.isFrozen(cam) && Object.isFrozen(cam.view));
});

test("iso() is the orthographic camera at the iso parameters, number for number", () => {
  const cam = iso();
  const same = orthographic(ISO_PARAMS);
  assert.deepEqual(data(same), data(cam));
  assert.deepEqual([...same.view], [...cam.view]);
  assert.deepEqual([...same.right], [...cam.right]);
  assert.deepEqual(same.axes, cam.axes);
  for (const p of samples()) {
    const got = cam.project(p);
    assert.deepEqual(same.project(p), got);
    // The closed form the kit has always drawn with, bit for bit.
    assert.ok(Object.is(got[0], (p[0] - p[1]) * C30), `x of ${p}`);
    assert.ok(Object.is(got[1], (p[0] + p[1]) * 0.5 - p[2]), `y of ${p}`);
    for (const face of ["top", "left", "right"])
      assert.deepEqual(same.planeMatrix(face, p), cam.planeMatrix(face, p));
  }
  const o = [8, 16, 4];
  const [e, f] = cam.project(o);
  assert.deepEqual(cam.planeMatrix("top", o), [C30, 0.5, -C30, 0.5, e, f]);
  assert.deepEqual(cam.planeMatrix("left", o), [C30, 0.5, 0, 1, e, f]);
  assert.deepEqual(cam.planeMatrix("right", o), [C30, -0.5, 0, 1, e, f]);
  // Cell and level options pass through.
  assert.deepEqual(
    data(iso({ cell: 24, level: 12 })),
    data(orthographic({ ...ISO_PARAMS, cell: 24, level: 12 })),
  );
});

test("an orthographic camera projects its own view direction onto one point", () => {
  for (const [azimuth, elevation] of [
    [45, 30],
    [20, 50],
    [135, ISO_ELEVATION],
    [-60, 80],
  ]) {
    const cam = orthographic({ azimuth, elevation });
    assert.equal(cam.kind, "orthographic");
    assert.equal(cam.azimuth, azimuth);
    assert.equal(cam.elevation, elevation);
    const [a, b] = cam.project(cam.view);
    assert.ok(
      Math.abs(a) < 1e-9 && Math.abs(b) < 1e-9,
      `${azimuth}/${elevation}`,
    );
    assert.ok(Math.max(...cam.view.map(Math.abs)) === 1);
    // The screen-right ground direction is level and across the view.
    assert.equal(cam.right[2], 0);
    const across = cam.right[0] * cam.view[0] + cam.right[1] * cam.view[1];
    assert.ok(Math.abs(across) < 1e-9);
  }
});

test("the camera refuses angles it cannot draw", () => {
  assert.throws(() => orthographic({ azimuth: 45, elevation: 0 }), /elevation/);
  assert.throws(
    () => orthographic({ azimuth: 45, elevation: 91 }),
    /elevation/,
  );
  assert.throws(
    () => orthographic({ azimuth: Number.NaN, elevation: 30 }),
    /azimuth/,
  );
  assert.throws(
    () => orthographic({ azimuth: 45, elevation: 30, scale: 0 }),
    /scale/,
  );
});

test("iso() and the orthographic camera at the iso parameters draw a solid identically", () => {
  const box = () => [boxSolid([0, 0, 0, 32, 24, 16], { radius: 4 })];
  assert.deepEqual(
    drawSolids(orthographic(ISO_PARAMS), box()),
    drawSolids(iso(), box()),
  );
});

test("the back view of the camera view tests is the orthographic camera at azimuth 135", () => {
  // illustration-camera-view.test.mjs uses a plain camera for the view from the -x, +y side
  // (iso turned a quarter about z, at iso's scale), so it runs against the kit from before the
  // camera change.
  const back = orthographic({
    ...ISO_PARAMS,
    kind: "orthographic",
    azimuth: 135,
  });
  assert.equal(back.kind, "orthographic");
  assert.deepEqual([...back.view], [-1, 1, 1]);
  assert.deepEqual(
    [...back.right].map((v) => Math.round(v * 1e9) / 1e9),
    [1, 1, 0],
  );
  const front = iso();
  for (const p of samples()) {
    const want = front.project([p[1], -p[0], p[2]]);
    const got = back.project(p);
    assert.ok(
      Math.abs(got[0] - want[0]) < 1e-9 && Math.abs(got[1] - want[1]) < 1e-9,
      `${p}: ${got} against ${want}`,
    );
  }
  // And it sees and orders as the plain camera does.
  assert.equal(facesViewer([-1, 0, 0], back), true);
  assert.equal(facesViewer([1, 0, 0], back), false);
  assert.equal(orientation([0, 1, 0], back), "right");
  const low = boxSolid([0, 0, 0, 16, 16, 16]);
  const high = boxSolid([32, 0, 0, 48, 16, 16]);
  assert.deepEqual(orderSolids([low, high], back), [high, low]);
  const a = [0, 0, 0, 16, 16, 16];
  const b = [32, 0, 0, 48, 16, 16];
  assert.equal(behind(b, a, back.view), true);
  const rect = { x0: 0, y0: 0, x1: 10, y1: 10 };
  assert.deepEqual(
    depthSort(
      [
        { name: "a", box: a, rect },
        { name: "b", box: b, rect },
      ],
      back.view,
    ).map((i) => i.name),
    ["b", "a"],
  );
  const square = {
    name: "path",
    attrs: { d: "M0 0L20 0L20 20L0 20Z", fill: "none" },
    children: [],
    text: "",
  };
  const parts = [
    { id: "near-x", role: "prop", box: b, elements: [square] },
    { id: "far-x", role: "prop", box: a, elements: [square] },
  ];
  assert.deepEqual(
    [
      ...render(parts, { camera: back, title: "Order" }).svg.matchAll(
        /data-part="([^"]+)"/g,
      ),
    ].map((m) => m[1]),
    ["near-x", "far-x"],
  );
  const nodes = drawSolids(back, [boxSolid([0, 0, 0, 32, 32, 16])]);
  assert.equal(nodes.filter((n) => n.attrs.fill !== "none").length, 3);
});
