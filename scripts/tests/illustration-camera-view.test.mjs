/**
 * DG-470 milestone 1: face visibility, screen side and depth order follow the camera's view.
 * Split out of `illustration-camera.test.mjs` (milestone 1 review): these tests use only names
 * the kit exported before the change and pass plain `{ view, right }` cameras or plain view
 * arrays, so against the old kit they fail on their assertions, not on a missing import.
 * `illustration-camera.test.mjs` checks that the plain back camera here is the orthographic
 * camera at azimuth 135 and the iso elevation.
 *
 * The one case that builds cameras by angle (milestone 2 review) is the exception: against the
 * kit before milestone 1 it fails because `orthographic` does not exist yet, not on its
 * assertion. With the head camera module and the old `solid.mjs` and `scene.mjs`, or with the
 * 2:1 camera built at the iso elevation, it fails on its assertion (checked by hand in review).
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as camera from "../../src/illustration/kit/camera.mjs";
import { iso } from "../../src/illustration/kit/camera.mjs";
import {
  behind,
  depthSort,
  render,
} from "../../src/illustration/kit/scene.mjs";
import {
  boxSolid,
  drawSolids,
  facesViewer,
  orderSolids,
  orientation,
} from "../../src/illustration/kit/solid.mjs";

const ISO_ELEVATION_DEGREES = (Math.atan(Math.SQRT1_2) * 180) / Math.PI;
const BACK_VIEW = [-1, 1, 1];

/**
 * The view from the -x, +y side at the iso elevation: iso turned a quarter about z, so the
 * point (x, y, z) is drawn where iso draws (y, -x, z).
 */
function backCamera() {
  const front = iso();
  const project = (p) => front.project([p[1], -p[0], p[2]]);
  return {
    kind: "orthographic",
    view: BACK_VIEW,
    right: [1, 1, 0],
    axes: {
      x: project([1, 0, 0]),
      y: project([0, 1, 0]),
      z: project([0, 0, 1]),
    },
    azimuth: 135,
    elevation: ISO_ELEVATION_DEGREES,
    scale: front.scale,
    cell: front.cell,
    level: front.level,
    project,
  };
}

test("face visibility and screen side come from the camera, not a fixed vector", () => {
  // Default (no camera): the iso view, as before.
  assert.equal(facesViewer([1, 0, 0]), true);
  assert.equal(facesViewer([-1, 0, 0]), false);
  assert.equal(orientation([0, 1, 0]), "left");
  assert.equal(orientation([1, 0, 0]), "right");
  // A viewer on the -x, +y side sees the -x face, not the +x face.
  const back = { view: BACK_VIEW, right: [1, 1, 0] };
  assert.equal(facesViewer([-1, 0, 0], back), true);
  assert.equal(facesViewer([1, 0, 0], back), false);
  assert.equal(facesViewer([0, 1, 0], back), true);
  assert.equal(facesViewer([0, 0, 1], back), true);
  // There the +y face turns screen right and the -x face screen left.
  assert.equal(orientation([0, 1, 0], back), "right");
  assert.equal(orientation([-1, 0, 0], back), "left");
  assert.equal(orientation([0, 0, 1], back), "top");
});

test("solid depth order follows the camera's view", () => {
  const low = boxSolid([0, 0, 0, 16, 16, 16]);
  const high = boxSolid([32, 0, 0, 48, 16, 16]);
  assert.deepEqual(orderSolids([high, low]), [low, high]);
  assert.deepEqual(orderSolids([high, low], iso()), [low, high]);
  const back = { view: BACK_VIEW, right: [1, 1, 0] };
  assert.deepEqual(orderSolids([low, high], back), [high, low]);
  assert.deepEqual(orderSolids([high, low], back), [high, low]);
  // Another view draws the faces it sees: three tones for a plain box, not the faces iso sees.
  const nodes = drawSolids(backCamera(), [boxSolid([0, 0, 0, 32, 32, 16])]);
  assert.equal(nodes.filter((n) => n.attrs.fill !== "none").length, 3);
  const front = drawSolids(iso(), [boxSolid([0, 0, 0, 32, 32, 16])]);
  assert.notDeepEqual(
    nodes.filter((n) => n.attrs.fill !== "none").map((n) => n.attrs.d),
    front.filter((n) => n.attrs.fill !== "none").map((n) => n.attrs.d),
  );
});

test("depth order without a separating axis falls back to the view, so 2:1 is not iso", () => {
  // Overlapping on every axis: no axis separates the pair, so the order comes from how near
  // each box's centre is along the view. Seen from elevation 30 (view (1, 1, 0.8165)), the
  // raised, shifted box `a` is farther and drawn first; at the iso elevation (view (1, 1, 1))
  // it is nearer and drawn last.
  const a = [-4.5, -4.5, 10, 15.5, 15.5, 30];
  const b = [0, 0, 0, 20, 20, 20];
  assert.equal(behind(a, b), null);
  const low = camera.orthographic({ azimuth: 45, elevation: 30 });
  const high = camera.orthographic({
    azimuth: 45,
    elevation: ISO_ELEVATION_DEGREES,
  });
  const solids = () => [boxSolid(b), boxSolid(a)];
  const order = (cam, list) =>
    orderSolids(list, cam).map((s) => (s.box[2] === 10 ? "a" : "b"));
  for (const list of [solids(), solids().reverse()]) {
    assert.deepEqual(order(low, list), ["a", "b"]);
    assert.deepEqual(order(camera.dimetric(), list), ["a", "b"]);
    assert.deepEqual(order(high, list), ["b", "a"]);
    assert.deepEqual(order(iso(), list), ["b", "a"]);
  }
  // The renderer's sort agrees, with the cameras' own views.
  const rect = { x0: 0, y0: 0, x1: 10, y1: 10 };
  for (const items of [
    [
      { name: "a", box: a, rect },
      { name: "b", box: b, rect },
    ],
    [
      { name: "b", box: b, rect },
      { name: "a", box: a, rect },
    ],
  ]) {
    assert.deepEqual(
      depthSort(items, low.view).map((i) => i.name),
      ["a", "b"],
    );
    assert.deepEqual(
      depthSort(items, high.view).map((i) => i.name),
      ["b", "a"],
    );
  }
});

test("the renderer's depth sort follows the camera's view", () => {
  const a = [0, 0, 0, 16, 16, 16];
  const b = [32, 0, 0, 48, 16, 16];
  assert.equal(behind(a, b), true);
  assert.equal(behind(a, b, BACK_VIEW), false);
  assert.equal(behind(b, a, BACK_VIEW), true);
  assert.equal(behind(a, b, [0, 1, 1]), null);
  const rect = { x0: 0, y0: 0, x1: 10, y1: 10 };
  const items = [
    { name: "b", box: b, rect },
    { name: "a", box: a, rect },
  ];
  assert.deepEqual(
    depthSort(items).map((i) => i.name),
    ["a", "b"],
  );
  assert.deepEqual(
    depthSort(items, BACK_VIEW).map((i) => i.name),
    ["b", "a"],
  );
  assert.deepEqual(
    depthSort([...items].reverse(), BACK_VIEW).map((i) => i.name),
    ["b", "a"],
  );
  // render: two overlapping boxed parts come out back to front for the camera given, whichever
  // order they are passed in.
  const square = {
    name: "path",
    attrs: { d: "M0 0L20 0L20 20L0 20Z", fill: "none" },
    children: [],
    text: "",
  };
  const near = { id: "near-x", role: "prop", box: b, elements: [square] };
  const far = { id: "far-x", role: "prop", box: a, elements: [square] };
  const order = (cam, parts) =>
    [
      ...render(parts, { camera: cam, title: "Order" }).svg.matchAll(
        /data-part="([^"]+)"/g,
      ),
    ].map((m) => m[1]);
  for (const parts of [
    [near, far],
    [far, near],
  ]) {
    assert.deepEqual(order(iso(), parts), ["far-x", "near-x"]);
    assert.deepEqual(order(backCamera(), parts), ["near-x", "far-x"]);
  }
});
