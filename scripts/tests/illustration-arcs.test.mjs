/**
 * DG-470 milestone 3: exact arcs as an option of the solid drawing. With `arcs: true`,
 * `drawSolids` (and `decalNodes`) write circular footprints, rounded corners and circular face
 * details as SVG elliptical arc commands, and the silhouette lines of a curved side meet the
 * arcs at their tangent points. Off by default, so every existing drawing keeps its bytes (the
 * fixtures' byte identity is checked by the kit's fixture test).
 *
 * The RS-15 line look spike subject (iso, as the spike draws it) is the reference figure. Its
 * byte count with the option off was 50,256 and with it on 18,066 when this test was written.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import { checkSvgText } from "../../server/managed/svg-contract.mjs";
import {
  dimetric,
  iso,
  orthographic,
} from "../../src/illustration/kit/camera.mjs";
import { part } from "../../src/illustration/kit/primitives.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import {
  boxSolid,
  cylinderSolid,
  decal,
  decalNodes,
  drawSolids,
  faceFrame,
  frustumSolid,
} from "../../src/illustration/kit/solid.mjs";

// ------------------------------------------------------------------ path reading

/** Absolute commands of a kit path: `[{ c, n: numbers }]`. */
function commands(d) {
  return [...d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)].map((m) => ({
    c: m[1],
    n: m[2].trim()
      ? m[2]
          .trim()
          .split(/[\s,]+/)
          .map(Number)
      : [],
  }));
}

/** The centre form of an SVG arc (SVG 1.1, appendix F.6.5), sampled every `step` radians. */
function arcSamples(p0, [rx, ry, phiDeg, large, sweep, x, y], step = 0.002) {
  const phi = (phiDeg * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const dx = (p0[0] - x) / 2;
  const dy = (p0[1] - y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0[0] + x) / 2;
  const cy = sin * cx1 + cos * cy1 + (p0[1] + y) / 2;
  const ang = (ux, uy, vx, vy) =>
    Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang(
    (x1 - cx1) / rx,
    (y1 - cy1) / ry,
    (-x1 - cx1) / rx,
    (-y1 - cy1) / ry,
  );
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(dt) / step));
  const out = [];
  for (let s = 1; s <= n; s += 1) {
    const t = t1 + (dt * s) / n;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    out.push([cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
  }
  return out;
}

/** Points along every drawn segment of a path (lines every 0.25 px, arcs densely). */
function drawnPoints(d) {
  const out = [];
  let cur = null;
  let start = null;
  const line = (a, b) => {
    const n = Math.max(
      1,
      Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25),
    );
    for (let s = 1; s <= n; s += 1)
      out.push([
        a[0] + ((b[0] - a[0]) * s) / n,
        a[1] + ((b[1] - a[1]) * s) / n,
      ]);
  };
  for (const { c, n } of commands(d)) {
    if (c === "M") {
      cur = start = [n[0], n[1]];
      out.push(cur);
    } else if (c === "L") {
      for (let i = 0; i < n.length; i += 2) {
        line(cur, [n[i], n[i + 1]]);
        cur = [n[i], n[i + 1]];
      }
    } else if (c === "A") {
      out.push(...arcSamples(cur, n));
      cur = [n[5], n[6]];
    } else if (c === "Z") {
      line(cur, start);
      cur = start;
    } else throw new Error(`unexpected command ${c}`);
  }
  return out;
}

/** The largest distance from the points to the polyline `truth` (dense, so it is the curve). */
function deviation(points, truth) {
  let worst = 0;
  for (const p of points) {
    let best = Infinity;
    for (let i = 0; i + 1 < truth.length; i += 1) {
      const [a, b] = [truth[i], truth[i + 1]];
      const [vx, vy] = [b[0] - a[0], b[1] - a[1]];
      const l2 = vx * vx + vy * vy || 1;
      const t = Math.max(
        0,
        Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2),
      );
      best = Math.min(
        best,
        Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy),
      );
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

/** A world circle (centre, radius, in-plane unit axes) projected and sampled densely. */
function trueCircle(cam, centre, r, u, v, n = 4000) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    return cam.project(
      [0, 1, 2].map(
        (k) => centre[k] + r * (Math.cos(t) * u[k] + Math.sin(t) * v[k]),
      ),
    );
  });
}

/**
 * Runs of a polyline curve: three or more consecutive vertices of straight segments that turn
 * the same way by a small angle (0.5 to 45 degrees), the facets a sampled circle shows. A move
 * to the current point continues the line (the kit's outline writes each edge as its own
 * subpath); any other move, and any arc, breaks it.
 */
function facetRuns(d) {
  const pts = [];
  let start = null;
  for (const { c, n } of commands(d)) {
    const last = pts.at(-1);
    if (c === "M") {
      const p = [n[0], n[1]];
      const joins = last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.02;
      if (!joins) pts.push(null, p);
      start = joins ? start : p;
    } else if (c === "L") pts.push([n[0], n[1]]);
    else if (c === "Z") pts.push(start);
    else pts.push(null, [n.at(-2), n.at(-1)]); // an arc breaks the polyline
  }
  let runs = 0;
  let streak = 0;
  let sign = 0;
  for (let i = 1; i + 1 < pts.length; i += 1) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    if (!a || !b || !c) {
      streak = 0;
      continue;
    }
    const u = [b[0] - a[0], b[1] - a[1]];
    const w = [c[0] - b[0], c[1] - b[1]];
    if (Math.hypot(...u) < 0.02 || Math.hypot(...w) < 0.02) continue;
    const turn =
      (Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]) * 180) /
      Math.PI;
    const small = Math.abs(turn) >= 0.5 && Math.abs(turn) <= 45;
    if (small && (streak === 0 || Math.sign(turn) === sign)) {
      streak += 1;
      if (streak === 2) runs += 1; // three vertices: two small turns the same way
    } else streak = small ? 1 : 0;
    sign = Math.sign(turn);
  }
  return runs;
}

const paths = (svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);

// ------------------------------------------------------- the RS-15 line look spike subject

const S = 2.4; // world pixels per model unit
const THIN = 0.75;
const PLATE = { top: "paper", left: "paper", right: "paper" };

function spikeSubject(cam, arcs) {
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
      box: [0, 1, 2, 3, 4, 5].map((k) =>
        (k < 3 ? Math.min : Math.max)(...solids.map((s) => s.box[k])),
      ),
      elements: drawSolids(cam, solids, arcs ? { arcs } : undefined),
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

const drawSpike = (cam, arcs) =>
  render(spikeSubject(cam, arcs), {
    camera: cam,
    title: "A store beside a compute block",
    family: "line-look-spike",
    source: "RS-15 line look spike, 2026-11-29",
  });

// ------------------------------------------------------------------------ tests

test("the arc option is off by default and on only when asked", () => {
  const cam = iso();
  const solids = () => {
    const box = boxSolid([0, 0, 0, 96, 64, 24], { radius: 12 });
    decal(box, "top", [
      { circle: [48, 32, 14] },
      { rect: [8, 8, 30, 20], r: 4 },
    ]);
    return [box, cylinderSolid([150, 30], 28, 0, 40)];
  };
  const plain = drawSolids(cam, solids());
  assert.deepEqual(drawSolids(cam, solids(), {}), plain);
  assert.deepEqual(drawSolids(cam, solids(), { arcs: false }), plain);
  assert.ok(
    plain.every((n) => !/A/.test(n.attrs.d ?? "")),
    "no arc without the option",
  );
  const exact = drawSolids(cam, solids(), { arcs: true });
  assert.notDeepEqual(exact, plain);
  assert.ok(
    exact.some((n) => /A/.test(n.attrs.d ?? "")),
    "arcs with the option",
  );
  // The same lines in the same order and tokens: each solid's outline, then its details. The
  // fills use the same paints; with arcs a curved side's tone regions are whole paths, so
  // there are fewer of them.
  const lines = (nodes) =>
    nodes
      .filter((n) => n.attrs.fill === "none")
      .map((n) => `${n.name} ${n.attrs.stroke} ${n.attrs["stroke-width"]}`);
  assert.deepEqual(lines(exact), lines(plain));
  const paints = (nodes) =>
    [
      ...new Set(
        nodes.filter((n) => n.attrs.fill !== "none").map((n) => n.attrs.fill),
      ),
    ].sort();
  assert.deepEqual(paints(exact), paints(plain));
});

test("the spike subject with arcs on: smaller, accepted by the SVG contract, no audit finding", async (t) => {
  const cam = iso();
  const off = drawSpike(cam, false);
  const on = drawSpike(cam, true);
  const [offBytes, onBytes] = [
    Buffer.byteLength(off.svg),
    Buffer.byteLength(on.svg),
  ];
  t.diagnostic(`spike subject bytes: arcs off ${offBytes}, arcs on ${onBytes}`);
  assert.ok(onBytes < offBytes / 2, `${onBytes} bytes on, ${offBytes} off`);
  // The sidecar and the parts do not change with the option.
  assert.deepEqual(on.meta, off.meta);
  for (const figure of [true, false]) {
    const verdict = checkSvgText(on.svg, { figure });
    assert.deepEqual(verdict, {
      ok: true,
      parts: ["base", "compute", "feed", "store", "lid"],
    });
  }
  const report = await audit(on.svg, { meta: on.meta });
  assert.deepEqual(
    (report.findings ?? report).map((f) => `${f.rule} ${f.part}: ${f.message}`),
    [],
  );
  // Every arc command the serialiser wrote is whole: seven numbers, flags 0 or 1, under a
  // quarter turn (the large-arc flag is never set).
  let arcs = 0;
  for (const d of paths(on.svg))
    for (const { c, n } of commands(d))
      if (c === "A") {
        arcs += 1;
        assert.equal(n.length, 7, d);
        assert.ok(n.every(Number.isFinite), d);
        assert.equal(n[3], 0);
        assert.ok(n[4] === 0 || n[4] === 1);
      }
  assert.ok(arcs > 100, `${arcs} arc commands`);
});

test("no facet at 4 times: the spike subject's curves are arcs, not polylines", (t) => {
  const cam = iso();
  const off = paths(drawSpike(cam, false).svg);
  const on = paths(drawSpike(cam, true).svg);
  // The check sees the facets of the sampled curves: every path of the figure has some ...
  assert.equal(off.length, on.length);
  assert.deepEqual(
    off.flatMap((d, i) => (facetRuns(d) ? [] : [i])),
    [],
  );
  // ... and with arcs on there is none left anywhere in the figure.
  assert.deepEqual(
    on
      .map(facetRuns)
      .flatMap((runs, i) => (runs ? [`${runs} in ${on[i].slice(0, 60)}`] : [])),
    [],
  );
  // Measured against the true curves, at 4 times a drawn line stays within half a pixel.
  const lid = cylinderSolid([42 * S, -6 * S], 26 * S, 39 * S, 49 * S, {
    segments: 72,
  });
  decal(lid, "top", [{ circle: [26 * S, 26 * S, 23.4 * S], weight: THIN }]);
  const crease = trueCircle(
    cam,
    [42 * S, -6 * S, 49 * S],
    23.4 * S,
    [1, 0, 0],
    [0, 1, 0],
  );
  const rim = trueCircle(
    cam,
    [42 * S, -6 * S, 49 * S],
    26 * S,
    [1, 0, 0],
    [0, 1, 0],
  );
  const draw = (arcs) => drawSolids(cam, [lid], arcs ? { arcs } : undefined);
  const detail = (nodes) => drawnPoints(nodes.at(-1).attrs.d);
  // The outline (the first line node) closes the top rim as its last subpath.
  const topRing = (nodes) =>
    drawnPoints(
      nodes
        .find((n) => n.attrs.fill === "none")
        .attrs.d.split(/(?=M)/)
        .at(-1),
    );
  assert.ok(
    deviation(detail(draw(false)), crease) * 4 > 1,
    "the sampled crease ring shows facets",
  );
  assert.ok(deviation(detail(draw(true)), crease) * 4 < 0.5);
  assert.ok(deviation(topRing(draw(true)), rim) * 4 < 0.5);
  // A rounded corner of a face detail: the base plate's crease ring.
  const plate = boxSolid([0, 0, -20, 374.4, 249.6, 0], { radius: 33.6 });
  decal(plate, "top", [
    { rect: [5.28, 5.28, 363.84, 239.04], r: 28.32, weight: THIN },
  ]);
  const corner = trueCircle(
    cam,
    [5.28 + 28.32, 5.28 + 28.32, 0],
    28.32,
    [1, 0, 0],
    [0, 1, 0],
  ).filter((_, i) => i >= 2000 && i <= 3000); // the corner nearest the origin, 180 to 270 degrees
  // Each point of the true corner, to the nearest drawn point (the drawing is sampled densely).
  const cornerGap = (arcs) => {
    const drawn = drawnPoints(
      drawSolids(cam, [plate], arcs ? { arcs } : undefined).at(-1).attrs.d,
    );
    return Math.max(
      ...corner.map((p) =>
        Math.min(...drawn.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))),
      ),
    );
  };
  t.diagnostic(
    `corner gap at 4 times: off ${cornerGap(false) * 4}, on ${cornerGap(true) * 4}`,
  );
  assert.ok(cornerGap(false) * 4 > 1, "the sampled corner shows facets");
  assert.ok(cornerGap(true) * 4 < 0.5);
});

test("a curved side's silhouette lines meet its rims at the tangent points", () => {
  // A view whose tangent points fall between the 40 samples of a default cylinder.
  for (const cam of [
    orthographic({ azimuth: 30, elevation: 40 }),
    dimetric(),
    iso(),
  ]) {
    const r = 40;
    const nodes = drawSolids(cam, [cylinderSolid([0, 0], r, 0, 60)], {
      arcs: true,
    });
    const outline = nodes.find((n) => n.attrs.fill === "none").attrs.d;
    const ax = cam.axes.x[0];
    const bx = cam.axes.y[0];
    const reach = r * Math.hypot(ax, bx);
    // The straight segments of the outline that are longer than a rim facet: the silhouettes.
    const lines = [];
    let cur = null;
    for (const { c, n } of commands(outline)) {
      const end = c === "A" ? [n[5], n[6]] : [n[0], n[1]];
      if (c === "L" && Math.hypot(end[0] - cur[0], end[1] - cur[1]) > 20) {
        assert.ok(
          Math.abs(end[0] - cur[0]) < 0.011,
          `a silhouette is vertical: ${outline}`,
        );
        lines.push(end[0]);
      }
      cur = end;
    }
    assert.equal(lines.length, 2, outline);
    assert.deepEqual(
      lines.map((x) => Math.round(Math.abs(x) * 100) / 100),
      [Math.round(reach * 100) / 100, Math.round(reach * 100) / 100],
    );
    // The silhouettes touch the bottom rim's arc: no part of the outline reaches past them.
    const xs = drawnPoints(outline).map((p) => Math.abs(p[0]));
    assert.ok(
      Math.max(...xs) <= reach + 0.011,
      `${Math.max(...xs)} > ${reach}`,
    );
  }
});

test("pipes, cones and face details draw with arcs too", async () => {
  const cam = dimetric();
  const pipe = cylinderSolid([20, 20], 12, 0, 120, { axis: "x" });
  const cone = frustumSolid(200, 40, 0, 50, 30, 0);
  const frustum = frustumSolid(300, 40, 0, 40, 30, 18);
  const box = boxSolid([0, 80, 0, 120, 160, 30], { radius: 10 });
  decal(box, "top", [
    { screen: [10, 10, 60, 40] },
    { ports: [80, 20], count: 3 },
    { led: [100, 50] },
    { text: [10, 60, 50], lines: 2 },
    { bars: [80, 30, 30, 20], values: [0.5, 1] },
  ]);
  const all = [pipe, cone, frustum, box];
  const parts = all.map((s, i) =>
    part(cam, {
      id: `p${i}`,
      role: "prop",
      hover: "none",
      box: s.box,
      elements: drawSolids(cam, [s], { arcs: true }),
    }),
  );
  const { svg, meta } = render(parts, { camera: cam, title: "Arcs" });
  assert.equal(checkSvgText(svg, { figure: true }).ok, true);
  const report = await audit(svg, { meta });
  assert.deepEqual(
    (report.findings ?? report).map((f) => f.rule),
    [],
  );
  for (const d of paths(svg)) assert.equal(facetRuns(d), 0, d.slice(0, 80));
  for (const id of ["p0", "p1", "p2", "p3"]) {
    const group = svg.slice(svg.indexOf(`data-part="${id}"`)).split("</g>")[0];
    assert.match(group, / d="[^"]*A/, id);
  }
  // decalNodes takes the option directly: a circle detail is one closed path of arcs.
  const [circle] = decalNodes(
    cam,
    faceFrame(box.box, "top"),
    [{ circle: [40, 40, 12] }],
    null,
    {
      arcs: true,
    },
  );
  assert.match(circle.attrs.d, /^M[^A-Z]+(A[^A-Z]+){4}Z$/);
  const [plain] = decalNodes(cam, faceFrame(box.box, "top"), [
    { circle: [40, 40, 12] },
  ]);
  assert.doesNotMatch(plain.attrs.d, /A/);
});
