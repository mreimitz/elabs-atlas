/**
 * DG-470 milestone 2: the 2:1 camera. `dimetric()` is the orthographic kit camera at azimuth 45
 * degrees with the sine of its elevation 0.5: screen x = (x - y) cos 45, screen y =
 * (x + y) sin 45 / 2 - z cos 30, so the ground axes fall at atan(1/2), about 26.57 degrees.
 * Covers the camera, face visibility and depth order for a box, a cylinder and a pipe, the
 * primitives and the renderer's sidecar for it, and the RS-15 line look spike subject drawn
 * with it, which the kit audit (unchanged) passes with no findings.
 *
 * The expectations are computed here from the formula above and a view vector built from the
 * angles, not read back from the camera.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import {
  DIMETRIC_ELEVATION,
  dimetric,
  iso,
  orthographic,
} from "../../src/illustration/kit/camera.mjs";
import {
  cylinder,
  part,
  pipe,
  slab,
} from "../../src/illustration/kit/primitives.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import {
  boxSolid,
  cylinderSolid,
  decal,
  drawSolids,
  facesViewer,
  orderSolids,
  orientation,
} from "../../src/illustration/kit/solid.mjs";
import { CELL, LEVEL } from "../../src/illustration/kit/tokens.mjs";

const C45 = Math.SQRT1_2;
const C30 = Math.cos(Math.PI / 6);

/** The 2:1 projection, written out. */
const P = ([x, y, z = 0]) => [(x - y) * C45, (x + y) * (C45 * 0.5) - z * C30];

/** The direction to the viewer at azimuth 45 and sine of elevation 0.5 (cos elevation √3/2). */
const VIEW = [C30 * C45, C30 * C45, 0.5];
const sees = (n) => n[0] * VIEW[0] + n[1] * VIEW[1] + n[2] * VIEW[2] > 1e-9;

/** The polygons of the filled paths among `nodes` (one per drawn face), as screen points. */
function drawnFaces(nodes) {
  const out = [];
  for (const n of nodes) {
    if (n.name !== "path" || n.attrs.fill === "none") continue;
    for (const sub of n.attrs.d.split("M").filter(Boolean))
      out.push(
        sub
          .replace(/Z$/, "")
          .split("L")
          .map((p) => p.trim().split(/\s+/).map(Number)),
      );
  }
  return out;
}

const samePolygon = (a, b) =>
  a.length === b.length &&
  a.every(
    (p, i) =>
      Math.abs(p[0] - b[i][0]) < 0.006 && Math.abs(p[1] - b[i][1]) < 0.006,
  );

/** The faces of `solid` the 2:1 viewer sees, projected by the written-out formula. */
const expectedFaces = (solid) =>
  solid.faces.filter((f) => sees(f.n)).map((f) => f.pts.map(P));

/** Every drawn face is an expected one and every expected one is drawn, once. */
function assertFaces(drawn, expected, what) {
  assert.equal(drawn.length, expected.length, `${what}: drawn face count`);
  const left = [...drawn];
  for (const e of expected) {
    const i = left.findIndex((d) => samePolygon(d, e));
    assert.ok(i >= 0, `${what}: a face the viewer sees is not drawn`);
    left.splice(i, 1);
  }
}

test("dimetric() is the orthographic camera at azimuth 45 and sine of elevation 0.5", () => {
  const cam = dimetric();
  assert.equal(cam.kind, "dimetric");
  assert.equal(cam.azimuth, 45);
  assert.equal(cam.elevation, DIMETRIC_ELEVATION);
  assert.equal(DIMETRIC_ELEVATION, 30);
  assert.equal(cam.scale, 1);
  assert.equal(cam.cell, CELL);
  assert.equal(cam.level, LEVEL);
  // Named and spelled-out cameras agree number for number.
  const spelled = orthographic({
    kind: "dimetric",
    azimuth: 45,
    elevation: 30,
  });
  assert.deepEqual(spelled.axes, cam.axes);
  assert.deepEqual([...spelled.view], [...cam.view]);
  assert.deepEqual(
    dimetric({ cell: 16, level: 8 }).place([1, 2, 3]),
    [16, 32, 24],
  );
});

test("the 2:1 ground axes fall at 26.57 degrees, two across for one down", () => {
  const { x, y, z } = dimetric().axes;
  // Exactly 2 : 1: the sine of the elevation is 0.5, not 0.49999999999999994.
  assert.equal(x[0], 2 * x[1]);
  assert.equal(-y[0], 2 * y[1]);
  assert.deepEqual([...x], [C45, C45 * 0.5]);
  assert.deepEqual([...y], [-C45, C45 * 0.5]);
  assert.deepEqual([...z], [0, -C30]);
  const deg = (v) => (Math.atan2(v[1], Math.abs(v[0])) * 180) / Math.PI;
  assert.equal(Number(deg(x).toFixed(2)), 26.57);
  assert.equal(Number(deg(y).toFixed(2)), 26.57);
  assert.ok(Math.abs(deg(x) - (Math.atan(0.5) * 180) / Math.PI) < 1e-12);
  // The iso axes stay at 30 degrees.
  assert.equal(Number(deg(iso().axes.x).toFixed(6)), 30);
});

test("the 2:1 camera projects by the written-out formula, number for number", () => {
  const cam = dimetric();
  for (let x = -40; x <= 40; x += 12.5)
    for (let y = -36; y <= 36; y += 9.25)
      for (const z of [-17, 0, 3.5, 30.125])
        assert.deepEqual(
          cam.project([x, y, z]),
          P([x, y, z]),
          `${x} ${y} ${z}`,
        );
  // The view runs along the angles: the viewer's direction projects onto one point.
  const v = cam.view;
  assert.deepEqual([...v], [1, 1, VIEW[2] / VIEW[0]]);
  const [a, b] = [cam.project([0, 0, 0]), cam.project(v.map((c) => c * 40))];
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9);
});

test("2:1 face visibility and screen side: +x, +y and +z are seen, +y left, +x right", () => {
  const cam = dimetric();
  for (const n of [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [-1, 0, 0],
    [0, -1, 0],
    [0, 0, -1],
  ])
    assert.equal(facesViewer(n, cam), sees(n), n.join(","));
  assert.equal(orientation([0, 1, 0], cam), "left");
  assert.equal(orientation([1, 0, 0], cam), "right");
  assert.equal(orientation([0, 0, 1], cam), "top");
  // A normal tipped 48.75 degrees below the ground in the y-z plane is seen at 2:1 (elevation
  // 30) but not in iso (elevation 35.26); one 131.25 degrees round is seen in iso only.
  const below = [0, Math.cos(-0.8508480103), Math.sin(-0.8508480103)];
  const over = [0, Math.cos(2.2907446432), Math.sin(2.2907446432)];
  assert.equal(facesViewer(below, cam), true);
  assert.equal(facesViewer(below, iso()), false);
  assert.equal(facesViewer(over, cam), false);
  assert.equal(facesViewer(over, iso()), true);
});

test("a box drawn at 2:1 shows its top, +y and +x faces where the formula puts them", () => {
  const cam = dimetric();
  const box = boxSolid([0, 0, 0, 32, 24, 16]);
  const nodes = drawSolids(cam, [box]);
  const faces = drawnFaces(nodes);
  assertFaces(faces, expectedFaces(box), "box");
  assert.equal(faces.length, 3);
  // The top face is the parallelogram of the four top corners.
  assert.ok(
    faces.some((f) =>
      samePolygon(
        f,
        [
          [0, 0, 16],
          [32, 0, 16],
          [32, 24, 16],
          [0, 24, 16],
        ].map(P),
      ),
    ),
  );
  // Three faces, three tones (top, left, right), then one outline path.
  const fills = nodes.filter((n) => n.attrs.fill !== "none");
  assert.equal(new Set(fills.map((n) => n.attrs.fill)).size, 3);
  assert.equal(nodes.at(-1).attrs.fill, "none");
});

test("an upright cylinder drawn at 2:1 shows its top and the half of its side that faces the viewer", () => {
  const cam = dimetric();
  const drum = cylinderSolid([10, 6], 12, 0, 20, { segments: 48 });
  const faces = drawnFaces(drawSolids(cam, [drum]));
  assertFaces(faces, expectedFaces(drum), "cylinder");
  // Top plus 24 of the 48 side faces; the bottom is hidden.
  assert.equal(faces.length, 25);
});

test("a pipe along x drawn at 2:1 shows the side faces the 2:1 viewer sees, not the iso ones", () => {
  const cam = dimetric();
  const tube = () =>
    cylinderSolid([12, 15.8], 10.8, -14.4, 37.92, { axis: "x", segments: 48 });
  const solid = tube();
  const faces = drawnFaces(drawSolids(cam, [solid]));
  assertFaces(faces, expectedFaces(solid), "pipe");
  // The side face whose normal points 48.75 degrees below the ground (seen at 2:1 only) is
  // drawn, and the one at 131.25 degrees (seen in iso only) is not.
  const sideAt = (deg) =>
    solid.faces.find(
      (f) =>
        Math.abs(f.n[0]) < 1e-9 &&
        Math.abs(Math.atan2(f.n[2], f.n[1]) * (180 / Math.PI) - deg) < 1e-6,
    );
  const below = sideAt(-48.75);
  const over = sideAt(131.25);
  assert.ok(below && over);
  assert.ok(faces.some((f) => samePolygon(f, below.pts.map(P))));
  assert.ok(!faces.some((f) => samePolygon(f, over.pts.map(P))));
  // In iso the same pipe draws a different set of side faces.
  const isoSet = drawSolids(iso(), [tube()]);
  assert.equal(drawnFaces(isoSet).length, faces.length);
  assert.notDeepEqual(drawnFaces(isoSet), faces);
});

test("the pipe, cylinder and slab primitives draw with the 2:1 camera", () => {
  const cam = dimetric();
  // A pipe with an elbow: a leg along x, then one along y.
  const p = pipe(cam, {
    id: "feed",
    path: [
      [0, 0, 1],
      [3, 0, 1],
      [3, 2, 1],
    ],
    radius: 4,
  });
  assert.equal(p.axis, "z");
  const legs = [
    cylinderSolid([0, 16], 4, -4, 100, { axis: "x", segments: 24 }),
    cylinderSolid([96, 16], 4, -4, 68, { axis: "y", segments: 24 }),
  ];
  assertFaces(
    drawnFaces(p.elements),
    legs.flatMap(expectedFaces),
    "pipe primitive",
  );
  const c = cylinder(cam, { id: "drum", at: [0, 0, 0], radius: 1, height: 2 });
  assertFaces(
    drawnFaces(c.elements),
    expectedFaces(cylinderSolid([0, 0], 32, 0, 32)),
    "cylinder primitive",
  );
  const s = slab(cam, { id: "plate", at: [0, 0, 0], size: [2, 1] });
  assert.deepEqual(s.box.slice(0, 5), [0, 0, 0, 64, 32]);
  assert.equal(drawnFaces(s.elements).length, 3);
  // A part that lifts moves along z in a 3D camera.
  assert.equal(
    part(cam, {
      id: "lid",
      role: "prop",
      hover: "lift",
      box: [0, 0, 0, 1, 1, 1],
    }).axis,
    "z",
  );
  // A camera that does not see the +x, +y and +z faces is refused by name, not misdrawn.
  assert.throws(
    () =>
      pipe(orthographic({ azimuth: 135, elevation: 30 }), {
        id: "feed",
        path: [
          [0, 0, 1],
          [3, 0, 1],
        ],
      }),
    /pipe draws the \+x, \+y and \+z faces/,
  );
});

test("2:1 depth order: a solid wholly lower on x, y or z is drawn first", () => {
  const cam = dimetric();
  const a = boxSolid([0, 0, 0, 16, 16, 16]);
  for (const [k, d] of [
    [0, [32, 0, 0, 48, 16, 16]],
    [1, [0, 32, 0, 16, 48, 16]],
    [2, [0, 0, 32, 16, 16, 48]],
  ]) {
    const b = boxSolid(d);
    assert.deepEqual(orderSolids([b, a], cam), [a, b], `axis ${k}`);
  }
  // A pipe in front of a box (larger y) is drawn after it; a box in front of a pipe, before.
  const box = boxSolid([0, 0, 0, 32, 32, 32]);
  const tube = cylinderSolid([48, 8], 6, -8, 40, { axis: "x" });
  assert.deepEqual(orderSolids([tube, box], cam), [box, tube]);
  const behind = cylinderSolid([-16, 8], 6, -8, 40, { axis: "x" });
  assert.deepEqual(orderSolids([box, behind], cam), [behind, box]);
});

test("the sidecar records the 2:1 camera; iso keeps its record", () => {
  const square = {
    name: "path",
    attrs: { d: "M0 0L20 0L20 20L0 20Z", fill: "none", stroke: "var(--ink)" },
    children: [],
    text: "",
  };
  const parts = [
    { id: "one", role: "prop", box: [0, 0, 0, 8, 8, 8], elements: [square] },
  ];
  const two = render(parts, { camera: dimetric(), title: "Two to one" }).meta;
  // The parts live in the 3D world of cells and levels (projection `iso`, the value the dialect
  // and the audit know); the camera record names the 2:1 camera.
  assert.equal(two.projection, "iso");
  assert.deepEqual(two.camera, {
    kind: "dimetric",
    cell: CELL,
    level: LEVEL,
    angle: 26.57,
    azimuth: 45,
    elevation: 30,
  });
  const one = render(parts, { camera: iso(), title: "Iso" }).meta;
  assert.equal(one.projection, "iso");
  assert.deepEqual(one.camera, {
    kind: "iso",
    cell: CELL,
    level: LEVEL,
    angle: 30,
  });
});

// ------------------------------------------------- the RS-15 line look spike subject at 2:1

const S = 2.4; // world pixels per model unit
const THIN = 0.75;
const PLATE = { top: "paper", left: "paper", right: "paper" };

/** The spike subject (a compute block, a three-disc store with a lid, a pipe, a base plate). */
function spikeSubject(cam) {
  const rbox = (
    [x0, y0, z0, x1, y1, z1],
    r,
    { tone = "ink-faint", inset = 2.2, crease = true } = {},
  ) => {
    const s = boxSolid([x0 * S, y0 * S, z0 * S, x1 * S, y1 * S, z1 * S], {
      radius: r * S,
      faces: PLATE,
      stroke: tone,
      weight: 1,
    });
    if (crease) {
      const i = inset * S;
      decal(s, "top", [
        {
          rect: [i, i, (x1 - x0) * S - 2 * i, (y1 - y0) * S - 2 * i],
          r: Math.max(0.5, r * S - i),
          stroke: "ink-faint",
          weight: THIN,
        },
      ]);
    }
    return s;
  };
  const disc = (
    [cx, cy],
    r,
    z0,
    z1,
    { tone = "ink-faint", inset = 2 } = {},
  ) => {
    const s = cylinderSolid([cx * S, cy * S], r * S, z0 * S, z1 * S, {
      faces: PLATE,
      stroke: tone,
      weight: 1,
      segments: 72,
    });
    decal(s, "top", [
      {
        circle: [r * S, r * S, (r - inset) * S],
        stroke: "ink-faint",
        weight: THIN,
      },
    ]);
    return s;
  };
  const solidPart = (id, solids, extra = {}) =>
    part(cam, {
      id,
      role: "prop",
      hover: "none",
      box: [
        Math.min(...solids.map((s) => s.box[0])),
        Math.min(...solids.map((s) => s.box[1])),
        Math.min(...solids.map((s) => s.box[2])),
        Math.max(...solids.map((s) => s.box[3])),
        Math.max(...solids.map((s) => s.box[4])),
        Math.max(...solids.map((s) => s.box[5])),
      ],
      elements: drawSolids(cam, solids),
      ...extra,
    });
  return [
    solidPart("base", [rbox([-78, -52, -8, 78, 52, 0], 14)]),
    solidPart("compute", [
      rbox([-66, -30, 0, -6, 40, 46], 7, { crease: false }),
      rbox([-58, -22, 46, -14, 32, 50], 5, { inset: 1.4 }),
      ...[0, 1, 2, 3].map((i) =>
        rbox([-52 + i * 9, -14, 50, -47 + i * 9, 24, 52], 1.5, {
          crease: false,
        }),
      ),
    ]),
    solidPart("feed", [
      cylinderSolid([-6 * S, 12 * S], 4.5 * S, -6 * S, 15.8 * S, {
        axis: "x",
        faces: PLATE,
        stroke: "ink-faint",
        weight: 1,
        segments: 48,
      }),
    ]),
    solidPart(
      "store",
      [0, 1, 2].map((i) => disc([42, -6], 26, i * 13, i * 13 + 10)),
    ),
    solidPart(
      "lid",
      [disc([42, -6], 26, 39, 49, { tone: "ink", inset: 2.6 })],
      {
        hover: "lift",
        slot: "accent",
      },
    ),
  ];
}

test("the RS-15 line look spike subject drawn at 2:1 has zero audit findings", async () => {
  const cam = dimetric();
  const result = render(spikeSubject(cam), {
    camera: cam,
    title: "A store beside a compute block",
    family: "line-look-spike",
    source: "RS-15 line look spike, 2026-11-29",
  });
  assert.equal(result.meta.projection, "iso");
  assert.equal(result.meta.camera.kind, "dimetric");
  const report = await audit(result.svg, { meta: result.meta });
  const findings = report.findings ?? report;
  assert.deepEqual(
    findings.map((f) => `${f.rule} ${f.part}: ${f.message}`),
    [],
  );
  // Back to front along the 2:1 view: the plate, the block, the pipe, the store, its lid.
  assert.deepEqual(
    [...result.svg.matchAll(/<g[^>]*data-part="([^"]+)"/g)].map((m) => m[1]),
    ["base", "compute", "feed", "store", "lid"],
  );
  // The lid lifts along z.
  assert.match(result.svg, /data-part="lid"[^>]*data-axis="z"/);
});
