/**
 * DG-471 milestone 3: the crease ring of the line profile (RS-15 line look, rule 4). A solid
 * built with `crease: <inset px>` carries its top outline inset by that distance, drawn by the
 * kit at the thin weight in `ink-mid`, with the solid and in its depth order, and only under the
 * line profile. The inset is 1 to 2.5 % of the object's width and under half the solid's
 * shorter top side; repeated solids (the dense rule) and thin solids (a shorter top side drawn
 * under 4 px) carry none. A crease that breaks a rule is refused.
 *
 * These tests use only names the kit exported before the change: the crease is an option on
 * the existing solid builders, `drawSolids` and the primitives, so against the kit before it
 * they fail on their assertions (no ring is drawn, nothing is refused), not on a missing import.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { dimetric, flat, iso } from "../../src/illustration/kit/camera.mjs";
import {
  block,
  card,
  cube,
  cylinder,
  discStack,
  dottedSurface,
  hexagon,
  pipe,
  screen,
  slab,
  stack,
} from "../../src/illustration/kit/primitives.mjs";
import {
  boxSolid,
  cylinderSolid,
  decal,
  drawSolids,
  extrudeSolid,
  frustumSolid,
} from "../../src/illustration/kit/solid.mjs";
import {
  LINE_PROFILE,
  THIN_STROKE,
  paint,
} from "../../src/illustration/kit/tokens.mjs";

const LINE = { profile: LINE_PROFILE };
const isCrease = (n) =>
  n.attrs["stroke-width"] === THIN_STROKE &&
  n.attrs.stroke === paint("ink-mid");
const creases = (nodes) => nodes.filter(isCrease);
const r2 = (v) => Math.round(v * 100) / 100;
const pt = ([x, y]) => `${r2(x)} ${r2(y)}`;
/** A plain top-down camera: screen points are world (x, y), so a path shows the ring itself. */
const TOP = {
  kind: "top",
  view: [0, 0, 1],
  right: [1, 0, 0],
  project: ([x, y]) => [x, y],
};

test("a creased box draws one ink-mid ring at 0.5 px on its top, inset by the crease, after its own faces", () => {
  const cam = iso();
  const box = [0, 0, 0, 100, 60, 20];
  const object = [0, 0, 0, 200, 120, 20];
  const plain = drawSolids(cam, [boxSolid(box)], { ...LINE, object });
  const nodes = drawSolids(cam, [boxSolid(box, { crease: 4 })], {
    ...LINE,
    object,
  });
  assert.equal(nodes.length, plain.length + 1);
  // The solid itself draws exactly as without the crease; the ring comes after it.
  assert.deepEqual(nodes.slice(0, -1), plain);
  const ring = nodes.at(-1);
  assert.equal(isCrease(ring), true);
  assert.equal(ring.attrs.fill, "none");
  assert.equal(ring.attrs["vector-effect"], "non-scaling-stroke");
  const corners = [
    [4, 4],
    [96, 4],
    [96, 56],
    [4, 56],
  ].map(([x, y]) => pt(cam.project([x, y, 20])));
  assert.equal(ring.attrs.d, `M${corners.join("L")}Z`);
});

test("the inset is refused under 1 % and over 2.5 % of the object's width, and drawn at both limits", () => {
  const cam = iso();
  const box = [0, 0, 0, 100, 100, 20];
  const object = [0, 0, 0, 400, 300, 40]; // width: the larger ground extent, 400
  const draw = (crease) =>
    drawSolids(cam, [boxSolid(box, { crease })], { ...LINE, object });
  assert.throws(
    () => draw(3.9),
    /crease 3.9 is 0.98 % of the object's width \(400 px\); it must be 1 to 2\.5 %/,
  );
  assert.throws(() => draw(10.1), {
    message:
      "crease 10.1 is 2.53 % of the object's width (400 px); it must be 1 to 2.5 %: 4 to 10",
  });
  assert.equal(creases(draw(4)).length, 1);
  assert.equal(creases(draw(10)).length, 1);
});

test("the inset is refused at half the solid's shorter top side and drawn just under it", () => {
  const cam = iso();
  const object = [0, 0, 0, 400, 400, 20];
  const draw = (crease) =>
    drawSolids(cam, [boxSolid([0, 0, 0, 60, 16, 10], { crease })], {
      ...LINE,
      object,
    });
  // 8 is 2 % of 400, inside the width bound, but it is half of the shorter side (16).
  assert.throws(() => draw(8), {
    message:
      "crease 8 must be under half the solid's shorter top side (16 px): under 8",
  });
  assert.equal(creases(draw(7.9)).length, 1);
  // A round top: the diameter is the side.
  assert.throws(() => cylinderSolid([0, 0], 4, 0, 10, { crease: 4 }), {
    message:
      "crease 4 must be under half the solid's shorter top side (8 px): under 4",
  });
});

test("a crease must be a positive number of pixels", () => {
  for (const crease of [0, -1, Number.NaN, "2"])
    assert.throws(
      () => boxSolid([0, 0, 0, 40, 40, 10], { crease }),
      /crease must be a positive inset/,
    );
});

test("the dense rule: a repeated solid, and every disc of a disc stack, is refused a crease", () => {
  assert.throws(
    () => boxSolid([0, 0, 0, 40, 40, 10], { crease: 2, repeated: true }),
    {
      message:
        "a repeated solid carries no crease (the dense rule: keys, slats and fins keep their top outline alone)",
    },
  );
  assert.throws(
    () =>
      cylinderSolid([0, 0], 20, 0, 10, {
        crease: 2,
        repeated: true,
      }),
    {
      message:
        "a repeated solid carries no crease (the dense rule: keys, slats and fins keep their top outline alone)",
    },
  );
  assert.throws(
    () =>
      discStack(iso(), {
        id: "store",
        at: [0, 0, 0],
        radius: 2,
        crease: 1,
        profile: LINE_PROFILE,
        object: [0, 0, 0, 100, 100, 40],
      }),
    {
      message:
        "a repeated solid carries no crease (the dense rule: keys, slats and fins keep their top outline alone)",
    },
  );
});

test("the thin rule: a solid whose shorter top side is drawn under 4 px is refused, measured by the camera", () => {
  const object = [0, 0, 0, 50, 50, 10];
  const draw = (cam, w) =>
    drawSolids(cam, [boxSolid([0, 0, 0, w, 30, 10], { crease: 1 })], {
      ...LINE,
      object,
    });
  // iso draws a ground length at its world length: 3.9 is thin, 4 is not.
  assert.throws(() => draw(iso(), 3.9), /thin solid carries no crease/);
  assert.equal(creases(draw(iso(), 4)).length, 1);
  assert.equal(creases(draw(iso(), 4.5)).length, 1);
  // The 2:1 camera draws the same 4.5 px side at about 3.56 px: thin there.
  assert.throws(
    () => draw(dimetric(), 4.5),
    /thin solid carries no crease: its shorter top side is drawn 3\.56 px/,
  );
});

test("a crease is refused outside the line profile and without the object box, and a primitive passes it through under the profile", () => {
  const cam = iso();
  const object = [0, 0, 0, 200, 200, 20];
  const solid = () => boxSolid([0, 0, 0, 100, 100, 20], { crease: 3 });
  assert.throws(
    () => drawSolids(cam, [solid()], { object }),
    /a crease is drawn only under the line profile/,
  );
  assert.throws(
    () => drawSolids(cam, [solid()], { object, profile: "atlas-shaded/1" }),
    /only under the line profile: pass profile "atlas-line\/1", not "atlas-shaded\/1"/,
  );
  assert.throws(
    () =>
      cube(cam, {
        id: "box",
        at: [0, 0, 0],
        size: 3,
        crease: 2,
        object: [0, 0, 0, 96, 96, 96],
      }),
    /only under the line profile/,
  );
  // Without the object's box the width bound cannot be checked: refused, not guessed.
  assert.throws(
    () => drawSolids(cam, [solid()], LINE),
    /needs the object's world box/,
  );
  // Under the line profile a primitive passes its crease through.
  const part = block(cam, {
    id: "box",
    at: [0, 0, 0],
    size: [3, 3],
    crease: 2,
    profile: LINE_PROFILE,
    object: [0, 0, 0, 96, 96, 16],
  });
  assert.equal(creases(part.elements).length, 1);
});

test("a primitive that cannot ring its top refuses a crease instead of dropping it", () => {
  const cam = iso();
  assert.throws(
    () =>
      cylinderSolid([0, 0], 10, 0, 40, {
        axis: "x",
        crease: 1,
      }),
    /only an upright \(z\) solid has a top/,
  );
  assert.throws(
    () => frustumSolid(0, 0, 0, 20, 10, 0, { crease: 1 }),
    /a cone has no top/,
  );
  // The pipe primitive's legs carry no crease: asked for one, it says so.
  assert.throws(
    () =>
      pipe(cam, {
        id: "feed",
        path: [
          [0, 0, 1],
          [3, 0, 1],
        ],
        crease: 1,
        profile: LINE_PROFILE,
        object: [0, 0, 0, 96, 96, 32],
      }),
    /part feed: this primitive draws no crease/,
  );
});

test("a convex polygon top is moved in by the crease on every side", () => {
  const r = 40;
  const hex = Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
  const d = 2;
  const nodes = drawSolids(
    TOP,
    [extrudeSolid(hex, "z", 0, 10, { crease: d })],
    { ...LINE, object: [-r, -r, 0, r, r, 10] },
  );
  const [ring] = creases(nodes);
  assert.ok(ring);
  const pts = ring.attrs.d
    .replace(/^M|Z$/g, "")
    .split("L")
    .map((p) => p.split(" ").map(Number));
  assert.equal(pts.length, 6);
  // Each new corner lies d inside both sides that meet at its old corner.
  const inradius = r * Math.cos(Math.PI / 6);
  for (const [x, y] of pts)
    assert.ok(
      Math.abs(Math.hypot(x, y) - (r * (inradius - d)) / inradius) < 0.01,
    );
  // The solid's own outline is unchanged by its crease.
  const plain = drawSolids(TOP, [extrudeSolid(hex, "z", 0, 10)]);
  assert.deepEqual(
    nodes.filter((n) => !isCrease(n)),
    plain,
  );
});

test("with exact arcs, in iso and 2:1, a round crease is the same arc a hand-drawn top circle makes, and the solid is unchanged", () => {
  for (const cam of [iso(), dimetric()]) {
    const object = [0, 0, 0, 160, 160, 20];
    const make = (o) =>
      cylinderSolid([80, 80], 60, 0, 20, { segments: 72, ...o });
    const nodes = drawSolids(cam, [make({ crease: 3 })], {
      ...LINE,
      object,
      arcs: true,
    });
    const [ring] = creases(nodes);
    assert.ok(ring, cam.kind);
    assert.match(ring.attrs.d, /A/);
    const hand = drawSolids(
      cam,
      [
        decal(make(), "top", [
          { circle: [60, 60, 57], stroke: "ink-mid", weight: 0.75 },
        ]),
      ],
      { arcs: true },
    );
    assert.equal(ring.attrs.d, hand.at(-1).attrs.d, cam.kind);
    const plain = drawSolids(cam, [make()], { arcs: true });
    assert.deepEqual(nodes.slice(0, -1), plain, cam.kind);
    // A rounded box keeps its exact corners in its crease.
    const rounded = drawSolids(
      cam,
      [boxSolid([0, 0, 0, 120, 80, 10], { radius: 12, crease: 2 })],
      { ...LINE, object, arcs: true },
    );
    assert.match(creases(rounded)[0].attrs.d, /A/);
  }
});

test("the crease is painted in its solid's depth order, so a nearer solid hides it, whatever the list order", () => {
  // Overlapping on every axis: no axis separates the pair, so the order comes from the view.
  // In 2:1 the raised box `a` is farther (drawn first, its crease under `b`); in iso it is
  // nearer (drawn last, its crease over `b`).
  const a = [-4.5, -4.5, 10, 15.5, 15.5, 30];
  const b = [0, 0, 0, 20, 20, 20];
  const object = [-4.5, -4.5, 0, 20, 20, 30];
  const solids = () => [boxSolid(b), boxSolid(a, { crease: 0.5 })];
  const count = (cam) => drawSolids(cam, [boxSolid(b)]).length;
  for (const list of [solids(), solids().reverse()]) {
    const far = drawSolids(dimetric(), list, { ...LINE, object });
    const index = far.findIndex(isCrease);
    assert.equal(creases(far).length, 1);
    // `a` first, its crease last of its own nodes, then all of `b`.
    assert.equal(index, far.length - count(dimetric()) - 1);
    const near = drawSolids(iso(), list, { ...LINE, object });
    assert.equal(near.findIndex(isCrease), near.length - 1);
  }
});

test("a creased solid must lie inside the object's box, so a larger box cannot widen the inset bound", () => {
  const cam = iso();
  const draw = (object) =>
    drawSolids(cam, [boxSolid([0, 0, 0, 100, 100, 20], { crease: 2 })], {
      ...LINE,
      object,
    });
  assert.throws(() => draw([0, 0, 0, 90, 200, 20]), {
    message:
      "a creased solid must lie inside its object's box: box [0, 0, 0, 100, 100, 20] is not inside object [0, 0, 0, 90, 200, 20]",
  });
  assert.throws(() => draw([0, 0, 0, 200, 200, 19.5]), {
    message:
      "a creased solid must lie inside its object's box: box [0, 0, 0, 100, 100, 20] is not inside object [0, 0, 0, 200, 200, 19.5]",
  });
  // A box that only touches the object's faces lies inside it.
  assert.equal(creases(draw([0, 0, 0, 100, 100, 20])).length, 1);
});

test("a primitive drawn by the flat camera refuses a crease, since the flat camera draws no solid", () => {
  const cam = flat();
  const line = { crease: 2, ...LINE, object: [0, 0, 0, 400, 400, 40] };
  const parts = [
    () => slab(cam, { id: "deck", at: [0, 0], size: [4, 3], ...line }),
    () => screen(cam, { id: "deck", at: [0, 0], size: [4, 3], ...line }),
    () => cube(cam, { id: "deck", at: [0, 0], size: 3, ...line }),
    () =>
      cylinder(cam, {
        id: "deck",
        at: [40, 40],
        radius: 20,
        height: 30,
        ...line,
      }),
    () => discStack(cam, { id: "deck", at: [40, 40], radius: 20, ...line }),
    () => hexagon(cam, { id: "deck", at: [40, 40], radius: 20, ...line }),
  ];
  for (const draw of parts)
    assert.throws(draw, {
      message:
        "part deck: a flat camera draws no solid, so this part carries no crease",
    });
});

test("a stack refuses a crease on itself or on a layer, in iso and flat, since its layers are repeated parts", () => {
  const message =
    "part tiers: a stack's layers are repeated parts, so they carry no crease (the dense rule)";
  const extra = { ...LINE, object: [0, 0, 0, 400, 400, 80] };
  for (const cam of [iso(), flat()]) {
    const at = cam.kind === "flat" ? [0, 200] : [0, 0, 0];
    const layers = [{ id: "low" }, { id: "high" }];
    assert.throws(
      () =>
        stack(cam, {
          id: "tiers",
          at,
          size: [4, 4],
          layers,
          crease: 2,
          ...extra,
        }),
      { message },
    );
    assert.throws(
      () =>
        stack(cam, {
          id: "tiers",
          at,
          size: [4, 4],
          layers: [{ id: "low", crease: 2, ...extra }, { id: "high" }],
          ...extra,
        }),
      { message },
    );
  }
});

test("a card and a dotted surface have no top to ring, so they refuse a crease in iso and flat", () => {
  const extra = { crease: 2, ...LINE, object: [0, 0, 0, 400, 400, 40] };
  for (const cam of [iso(), flat()]) {
    const at = cam.kind === "flat" ? [0, 0] : [0, 0, 0];
    assert.throws(() => card(cam, { id: "note", at, size: [4, 3], ...extra }), {
      message: "part note: this primitive draws no crease",
    });
    assert.throws(
      () => dottedSurface(cam, { id: "floor", at, size: [4, 3], ...extra }),
      { message: "part floor: this primitive draws no crease" },
    );
  }
});
