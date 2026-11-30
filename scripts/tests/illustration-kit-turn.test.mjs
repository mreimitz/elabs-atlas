/**
 * DG-472 milestone 4: a built solid turned about a line parallel to x, y or z (`turnSolid`, the
 * figure model's `turn`). Its points are checked against rotations computed here another way
 * (the axis-angle formula), its exact curves against the ellipses the turned circles project to,
 * and its drawing for the faces seen, the depth order, the crease and both audits. A turn of 0
 * degrees draws byte for byte as the unturned solid.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { dimetric, iso } from "../../src/illustration/kit/camera.mjs";
import { part } from "../../src/illustration/kit/primitives.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import {
  boxSolid,
  cylinderSolid,
  decal,
  drawSolids,
  extrudeSolid,
  facesViewer,
  roundRectProfile,
  turnSolid,
} from "../../src/illustration/kit/solid.mjs";
import { auditIllustration } from "../../src/illustration/authoring/audit-v1.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";

const cam = dimetric();
const LINE = "atlas-line/1";
const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** `p` turned `degrees` about the line through `about` along unit `k` (the axis-angle formula). */
function rotated(p, k, about, degrees) {
  const t = (degrees * Math.PI) / 180;
  const v = p.map((x, i) => x - about[i]);
  const kv = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const cross = [
    k[1] * v[2] - k[2] * v[1],
    k[2] * v[0] - k[0] * v[2],
    k[0] * v[1] - k[1] * v[0],
  ];
  return v.map(
    (x, i) =>
      x * Math.cos(t) +
      cross[i] * Math.sin(t) +
      k[i] * kv * (1 - Math.cos(t)) +
      about[i],
  );
}

const close = (a, b, tol, what) =>
  a.forEach((x, i) =>
    assert.ok(Math.abs(x - b[i]) < tol, `${what}: ${a} is not ${b}`),
  );

/** The end point of every path command (M, L, A) in `d`, and the radii and angle of each A. */
function commands(d) {
  const out = [];
  for (const [, c, args] of d.matchAll(/([MLAZ])([^MLAZ]*)/g)) {
    if (c === "Z") continue;
    const n = args
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    out.push(
      c === "A"
        ? { c, rx: n[0], ry: n[1], phi: n[2], at: [n[5], n[6]] }
        : { c, at: [n[0], n[1]] },
    );
  }
  return out;
}
const pathsOf = (els) =>
  els.map((e) => e.attrs.d).filter((d) => typeof d === "string");
const count = (els, c) =>
  pathsOf(els).reduce(
    (n, d) => n + (d.match(new RegExp(c, "g")) ?? []).length,
    0,
  );

test("a turned box's points, normals and drawn corners are the rotation computed another way", () => {
  const box = boxSolid([10, -20, 0, 90, 40, 30]);
  const before = JSON.stringify(box);
  for (const [axis, about, degrees] of [
    ["x", [0, -20, 30], 105],
    ["y", [50, 0, 15], -40],
    ["z", [7, 3, 0], 63],
  ]) {
    const turned = turnSolid(box, { axis, about, degrees });
    assert.equal(turned.faces.length, box.faces.length);
    const want = new Set();
    turned.faces.forEach((f, i) => {
      f.pts.forEach((p, j) => {
        const r = rotated(box.faces[i].pts[j], AXES[axis], about, degrees);
        close(p, r, 1e-9, `${axis} ${degrees} point`);
        close(cam.project(p), cam.project(r), 1e-9, "projected point");
        const [x, y] = cam.project(r);
        want.add(`${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`);
      });
      close(
        f.n,
        rotated(box.faces[i].n, AXES[axis], [0, 0, 0], degrees),
        1e-9,
        "normal",
      );
      assert.equal(f.smooth, box.faces[i].smooth);
    });
    // The box is the turned points' own box.
    const xs = turned.faces.flatMap((f) => f.pts.map((p) => p[0]));
    assert.equal(turned.box[0], Math.min(...xs));
    assert.equal(turned.box[3], Math.max(...xs));
    // Drawn as polylines, every corner it draws is a projected rotated corner.
    const drawn = pathsOf(drawSolids(cam, [turned]));
    assert.ok(drawn.length > 0);
    for (const d of drawn)
      for (const { c, at } of commands(d)) {
        assert.notEqual(c, "A");
        assert.ok(want.has(`${at[0]} ${at[1]}`), `${at} is not a corner`);
      }
    // The faces drawn are the ones whose rotated normal faces the viewer.
    // Computed independently: each face's normal is the rest normal rotated by the formula above,
    // and the filled faces are exactly the ones that normal turns toward the camera.
    const toward = (n) => {
      const v = cam.view;
      return n[0] * v[0] + n[1] * v[1] + n[2] * v[2] > 0;
    };
    const wantSeen = box.faces
      .map((f, i) => i)
      .filter((i) =>
        toward(rotated(box.faces[i].n, AXES[axis], [0, 0, 0], degrees)),
      );
    const seen = turned.faces
      .map((f, i) => i)
      .filter((i) => facesViewer(turned.faces[i].n, cam));
    assert.deepEqual(seen, wantSeen, `${axis} ${degrees}: faces seen`);
    const fills = drawSolids(cam, [turned]).filter(
      (e) => e.attrs.fill !== "none",
    );
    assert.equal(fills.length, wantSeen.length, `${axis} ${degrees}: fills`);
    // A rest-normal answer would pick other faces: the turn moved the viewer's side.
    const rest = box.faces
      .map((f, i) => i)
      .filter((i) => toward(box.faces[i].n));
    if (degrees === 105 || degrees === 63)
      assert.notDeepEqual(wantSeen, rest, `${axis} ${degrees}: turn matters`);
  }
  assert.equal(JSON.stringify(box), before, "the solid itself is untouched");
});

test("a cylinder turned off its axis is drawn with exact elliptical arcs on the rotated circles", () => {
  const [cx, cz, r, y0, y1] = [40, 25, 24, 0, 30];
  const cyl = cylinderSolid([cx, cz], r, y0, y1, { axis: "y", segments: 72 });
  const about = [0, 10, 5];
  for (const degrees of [30, 90, 105]) {
    const turned = turnSolid(cyl, { axis: "x", about, degrees });
    turned.faces.forEach((f, i) =>
      f.pts.forEach((p, j) =>
        close(
          p,
          rotated(cyl.faces[i].pts[j], AXES.x, about, degrees),
          1e-9,
          "cylinder point",
        ),
      ),
    );
    // Each cap circle, rotated and projected: centre C, conjugate half axes A and B.
    const ellipses = [y0, y1].map((y) => {
      const C = cam.project(rotated([cx, y, cz], AXES.x, about, degrees));
      const A = cam.project(rotated([cx + r, y, cz], AXES.x, about, degrees));
      const B = cam.project(rotated([cx, y, cz + r], AXES.x, about, degrees));
      return {
        C,
        A: [A[0] - C[0], A[1] - C[1]],
        B: [B[0] - C[0], B[1] - C[1]],
      };
    });
    const onEllipse = ([x, y], { C, A, B }) => {
      const det = A[0] * B[1] - A[1] * B[0];
      const u = ((x - C[0]) * B[1] - (y - C[1]) * B[0]) / det;
      const v = (A[0] * (y - C[1]) - A[1] * (x - C[0])) / det;
      return Math.abs(Math.hypot(u, v) - 1) < 0.002;
    };
    // The principal radii of a projected circle (from its conjugate half axes).
    const radii = ({ A, B }) => {
      const qxx = A[0] ** 2 + B[0] ** 2;
      const qyy = A[1] ** 2 + B[1] ** 2;
      const qxy = A[0] * A[1] + B[0] * B[1];
      const m = (qxx + qyy) / 2;
      const s = Math.hypot((qxx - qyy) / 2, qxy);
      return [Math.sqrt(m + s), Math.sqrt(m - s)];
    };
    const want = radii(ellipses[0]);
    const els = drawSolids(cam, [turned], { arcs: true });
    let arcs = 0;
    for (const d of pathsOf(els))
      for (const cmd of commands(d)) {
        assert.ok(
          ellipses.some((e) => onEllipse(cmd.at, e)),
          `${degrees}: ${cmd.c} ${cmd.at} lies on neither turned circle`,
        );
        if (cmd.c !== "A") continue;
        arcs += 1;
        close([cmd.rx, cmd.ry], want, 0.006, `${degrees}: arc radii`);
      }
    assert.ok(arcs >= 4, `${degrees}: ${arcs} arc commands`);
    // No facets: the side's 72 strips would draw dozens of line commands.
    assert.ok(count(els, "L") <= 6, `${degrees}: ${count(els, "L")} lines`);
  }
});

test("a turned cylinder fills exactly the caps whose turned normal faces the viewer", () => {
  const [cx, cz, r, y0, y1] = [40, 25, 24, 0, 30];
  const cyl = cylinderSolid([cx, cz], r, y0, y1, { axis: "y", segments: 72 });
  const about = [0, 10, 5];
  const wantDrawn = [];
  const restSeen = [y0, y1].map((y, k) => facesViewer([0, k ? 1 : -1, 0], cam));
  for (const degrees of [0, 30, 105, 150, 200]) {
    const turned = turnSolid(cyl, { axis: "x", about, degrees });
    // The caps' normals, rotated here by the formula (not read from the solid).
    const want = [y0, y1].map((y, k) => {
      const n = rotated([0, k ? 1 : -1, 0], AXES.x, [0, 0, 0], degrees);
      return (
        n[0] * cam.view[0] + n[1] * cam.view[1] + n[2] * cam.view[2] > 1e-9
      );
    });
    const circle = (y) => {
      const C = cam.project(rotated([cx, y, cz], AXES.x, about, degrees));
      const A = cam.project(rotated([cx + r, y, cz], AXES.x, about, degrees));
      const B = cam.project(rotated([cx, y, cz + r], AXES.x, about, degrees));
      const a = [A[0] - C[0], A[1] - C[1]];
      const b = [B[0] - C[0], B[1] - C[1]];
      return ([x, yy]) => {
        const det = a[0] * b[1] - a[1] * b[0];
        const u = ((x - C[0]) * b[1] - (yy - C[1]) * b[0]) / det;
        const v = (a[0] * (yy - C[1]) - a[1] * (x - C[0])) / det;
        return Math.abs(Math.hypot(u, v) - 1) < 0.002;
      };
    };
    const circles = [y0, y1].map(circle);
    // A cap fill is a closed path of arcs alone, wholly on one cap's circle.
    const drawn = [false, false];
    for (const e of drawSolids(cam, [turned], { arcs: true })) {
      const d = e.attrs.d;
      if (e.attrs.fill === "none" || !d.endsWith("Z") || d.includes("L"))
        continue;
      const cmds = commands(d);
      circles.forEach((on, k) => {
        if (cmds.every(({ at }) => on(at))) drawn[k] = true;
      });
    }
    assert.deepEqual(drawn, want, `${degrees}: caps drawn`);
    wantDrawn.push(want.join());
  }
  // The turn matters: some angle shows a cap set the unturned normals would not.
  assert.ok(
    wantDrawn.some((w) => w !== restSeen.join()),
    "an angle turns a cap toward or away from the viewer",
  );
});

test("a turn of 0 degrees, or of whole turns, draws byte for byte as the unturned solid", () => {
  const solids = () => [
    boxSolid([0, 0, 0, 80, 60, 20], { radius: 6, crease: 2 }),
    cylinderSolid([20, 10], 8, 0, 14, { axis: "y", segments: 72 }),
    decal(boxSolid([0, 0, 20, 40, 30, 30]), "top", [{ circle: [10, 10, 4] }]),
  ];
  for (const c of [cam, iso()])
    for (const arcs of [false, true])
      for (const degrees of [0, 360, -720]) {
        const options = {
          arcs,
          profile: LINE,
          object: [0, 0, 0, 80, 60, 30],
        };
        const plain = JSON.stringify(drawSolids(c, solids(), options));
        const turned = JSON.stringify(
          drawSolids(
            c,
            solids().map((s) =>
              turnSolid(s, { axis: "x", about: [5, 6, 7], degrees }),
            ),
            options,
          ),
        );
        assert.equal(turned, plain, `${c.kind} arcs ${arcs} ${degrees}`);
      }
});

test("turns compose: two turns about one line are the sum turn", () => {
  const s = boxSolid([0, 0, 0, 30, 20, 10], { radius: 3 });
  const t = (degrees) => ({ axis: "x", about: [0, -2, 9], degrees });
  const once = turnSolid(s, t(105));
  const twice = turnSolid(turnSolid(s, t(30)), t(75));
  once.faces.forEach((f, i) =>
    f.pts.forEach((p, j) => close(p, twice.faces[i].pts[j], 1e-9, "point")),
  );
  close(twice.turned.m, once.turned.m, 1e-12, "matrix");
  close(twice.turned.t, once.turned.t, 1e-9, "offset");
  assert.equal(
    JSON.stringify(drawSolids(cam, [twice], { arcs: true })),
    JSON.stringify(drawSolids(cam, [once], { arcs: true })),
  );
});

test("turnSolid refuses a malformed turn by name", () => {
  const s = boxSolid([0, 0, 0, 10, 10, 10]);
  assert.throws(() => turnSolid(s, null), /turnSolid: give the turn/);
  assert.throws(
    () => turnSolid(s, { axis: "w", about: [0, 0, 0], degrees: 5 }),
    /turnSolid: axis must be x, y or z/,
  );
  assert.throws(
    () => turnSolid(s, { axis: "x", about: [0, 0], degrees: 5 }),
    /turnSolid: about must be a point/,
  );
  assert.throws(
    () => turnSolid(s, { axis: "x", about: [0, 0, 0], degrees: "5" }),
    /turnSolid: degrees must be a finite number/,
  );
  assert.throws(
    () => turnSolid(s, { axis: "x", about: [0, 0, 0], degrees: Infinity }),
    /turnSolid: degrees must be a finite number/,
  );
});

// The hinged-lid case of the figure models (hinged-lid-case.figure.yaml), at 2.4 px per unit.
const K = 2.4;
const rrect = (u0, v0, u1, v1, r, a0, a1, o = {}, axis = "z") =>
  extrudeSolid(
    roundRectProfile(u0 * K, v0 * K, (u1 - u0) * K, (v1 - v0) * K, r * K),
    axis,
    a0 * K,
    a1 * K,
    { ...o, smooth: r > 0 },
  );
const hinge = (degrees) => ({
  axis: "x",
  about: [0, -38.5 * K, 31.5 * K],
  degrees,
});
const caseParts = (degrees) => [
  part(cam, {
    id: "body",
    role: "prop",
    solids: [rrect(-56, -36, 56, 36, 5, 0, 34)],
    arcs: true,
  }),
  part(cam, {
    id: "lid",
    role: "prop",
    slot: "accent",
    solids: [
      rrect(-58, -38, 58, 38, 6, 34, 44, { crease: 2.6 * K }),
      rrect(-20, -4, 20, 4, 3, 44, 48),
      rrect(-6, 38, 6, 40.5, 1, 34, 41),
    ].map((s) => turnSolid(s, hinge(degrees))),
    arcs: true,
  }),
];
const drawCase = (degrees) =>
  render(caseParts(degrees), {
    camera: cam,
    title: "A case with a hinged lid",
    profile: LINE,
  });
const order = (svg) => [...svg.matchAll(/data-part="(\w+)"/g)].map((m) => m[1]);
const creases = (svg) =>
  [
    ...svg.matchAll(
      /<path d="([^"]*)"[^>]*stroke="var\(--ink-mid[^"]*"[^>]*stroke-width="0.5"/g,
    ),
  ].map((m) => m[1]);

test("the hinged lid opened 105 degrees is drawn behind the body, with zero findings in both audits", async () => {
  const open = drawCase(105);
  for (const degrees of [0, 14, 105]) {
    const { svg, meta } = drawCase(degrees);
    assert.deepEqual(
      auditIllustration(svg, { meta }).findings,
      [],
      `${degrees}`,
    );
    assert.deepEqual((await audit(svg, { meta })).findings, [], `${degrees}`);
    assert.ok(count([{ attrs: { d: svg } }], "A") > 0, "arcs drawn");
  }
  // At rest the lid lies on the body and paints after it; opened it stands behind the hinge
  // line, wholly behind the body along y, and paints first.
  assert.deepEqual(order(drawCase(0).svg), ["body", "lid"]);
  assert.deepEqual(order(open.svg), ["lid", "body"]);
  // Its top, and the crease that rings it, turn away from the camera when it is open.
  assert.equal(creases(drawCase(0).svg).length, 1);
  assert.equal(creases(drawCase(14).svg).length, 1);
  assert.equal(creases(open.svg).length, 0);
});

test("a crease turns with its solid: its drawn ring is the inset top ring, rotated", () => {
  const top = rrect(-58, -38, 58, 38, 6, 34, 44, { crease: 2.6 * K });
  const d = 2.6 * K;
  // The inset ring at rest: the top's rounded rectangle moved in by the crease, 6 points a corner.
  const inset = roundRectProfile(
    -58 * K + d,
    -38 * K + d,
    116 * K - 2 * d,
    76 * K - 2 * d,
    6 * K - d,
    6,
  );
  const text = ([x, y]) =>
    `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
  // (At 40 degrees and past, this camera no longer sees the lid's top, so no crease is drawn.)
  for (const degrees of [14, 30]) {
    const turned = turnSolid(top, hinge(degrees));
    const els = drawSolids(cam, [turned], {
      profile: LINE,
      object: turned.box,
    });
    const ring = els.at(-1);
    assert.equal(ring.attrs["stroke-width"], 0.5);
    const want = inset.map(([x, y]) =>
      text(
        cam.project(
          rotated([x, y, 44 * K], AXES.x, hinge(degrees).about, degrees),
        ),
      ),
    );
    const drawn = commands(ring.attrs.d).map(({ at }) => text(at));
    assert.deepEqual(drawn, want, `${degrees}`);
  }
  // At rest it is the unturned ring.
  const rest = drawSolids(cam, [top], { profile: LINE, object: top.box }).at(
    -1,
  );
  assert.deepEqual(
    commands(rest.attrs.d).map(({ at }) => text(at)),
    inset.map(([x, y]) => text(cam.project([x, y, 44 * K]))),
  );
});

test("the knob's grip turned in its own plane keeps its exact arcs, line for line", () => {
  const grip = () =>
    extrudeSolid(
      roundRectProfile(24 * K, 7 * K, 4 * K, 16 * K, 1.5 * K),
      "y",
      41 * K,
      44 * K,
      { smooth: true },
    );
  const disc = () =>
    cylinderSolid([26 * K, 15 * K], 10 * K, 34 * K, 41 * K, {
      axis: "y",
      segments: 72,
    });
  const about = [26 * K, 34 * K, 15 * K];
  for (const make of [grip, disc]) {
    const rest = drawSolids(cam, [make()], { arcs: true });
    const faceted = drawSolids(cam, [make()]);
    for (const degrees of [-45, -135]) {
      const turned = drawSolids(
        cam,
        [turnSolid(make(), { axis: "y", about, degrees })],
        { arcs: true },
      );
      // The same straight pieces and silhouettes as at rest, and arcs for every curve.
      assert.equal(count(turned, "L"), count(rest, "L"), `${degrees} lines`);
      assert.ok(count(turned, "A") >= 4, `${degrees} arcs`);
      assert.ok(count(faceted, "L") > 4 * count(turned, "L"), "facets differ");
      // A turn in its own plane keeps each corner's radius: every arc's radii are the rest ones.
      const radii = (els) =>
        new Set(
          pathsOf(els).flatMap((d) =>
            commands(d)
              .filter((c) => c.c === "A")
              .map((c) => `${c.rx} ${c.ry}`),
          ),
        );
      assert.deepEqual([...radii(turned)].sort(), [...radii(rest)].sort());
      // Every point it draws lies on the outline turned: the rest profile, finely sampled at both
      // levels, rotated and projected.
      if (make !== grip) continue;
      const fine = roundRectProfile(24 * K, 7 * K, 4 * K, 16 * K, 1.5 * K, 200);
      const outline = [41 * K, 44 * K].flatMap((y) =>
        fine.map(([x, z]) =>
          cam.project(rotated([x, y, z], AXES.y, about, degrees)),
        ),
      );
      for (const d of pathsOf(turned))
        for (const { at } of commands(d))
          assert.ok(
            outline.some((q) => Math.hypot(q[0] - at[0], q[1] - at[1]) < 0.05),
            `${degrees}: ${at} is off the turned grip`,
          );
    }
  }
});

test("a face detail turns with its solid, and is not drawn on a face turned away", () => {
  const box = () =>
    decal(boxSolid([0, 0, 0, 60, 40, 20]), "top", [{ circle: [30, 20, 8] }]);
  const about = [0, 0, 20];
  const detail = (degrees, arcs) =>
    drawSolids(cam, [turnSolid(box(), { axis: "x", about, degrees })], {
      arcs,
    }).at(-1);
  for (const degrees of [20, -25]) {
    // Drawn as a polyline, its points are the circle's (24 points) on the top, rotated.
    const ring = Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      return [30 + 8 * Math.cos(a), 20 + 8 * Math.sin(a), 20];
    }).map((p) => cam.project(rotated(p, AXES.x, about, degrees)));
    const drawn = commands(detail(degrees, false).attrs.d).map((c) => c.at);
    assert.equal(drawn.length, 24);
    drawn.forEach((at, i) =>
      close(at, ring[i], 0.006, `${degrees}: detail point ${i}`),
    );
    // With the arc option, exact arcs on the same rotated circle.
    const arcs = commands(detail(degrees, true).attrs.d);
    assert.ok(arcs.filter((c) => c.c === "A").length >= 4);
  }
  // Turned 120 degrees the top faces away from this camera: no detail, only the solid.
  const away = drawSolids(cam, [
    turnSolid(box(), { axis: "x", about, degrees: 120 }),
  ]);
  const plain = drawSolids(cam, [
    turnSolid(boxSolid([0, 0, 0, 60, 40, 20]), {
      axis: "x",
      about,
      degrees: 120,
    }),
  ]);
  assert.equal(JSON.stringify(away), JSON.stringify(plain));
});
