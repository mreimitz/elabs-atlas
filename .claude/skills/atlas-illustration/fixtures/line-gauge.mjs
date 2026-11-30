/**
 * Fixture (DG-471): an instrument with a pointer under the line profile `atlas-line/1`, at the
 * 2:1 camera: a round gauge on a base plate, its face marked with ticks inside the crease, two
 * knobs, a terminal block and a mounting lug; the pointer and its hub are the hero, drawn as the
 * solid accent part. Eight solids. The base plate and the housing carry creases, inset 2.6 model
 * units (2.17 % of the 120-unit object); the housing's crease rings its face, so the face needs no
 * solid of its own (a dial one unit thick drew its two edges as a doubled ring at 320 px). The
 * knobs are repeats and carry none (the dense rule).
 */
import {
  boxSolid,
  cylinderSolid,
  decal,
  dimetric,
  extrudeSolid,
  part,
  render,
} from "../kit/index.mjs";

const S = 2.4; // world pixels per model unit
const CENTRE = [8, -4];
const HOUSING = 38;

/** The pointer's footprint: a slim kite from behind the hub to its tip, along `angle` degrees. */
function needle(angle) {
  const a = (angle * Math.PI) / 180;
  const d = [Math.cos(a), Math.sin(a)];
  const n = [-d[1], d[0]];
  const at = (along, across) => [
    (CENTRE[0] + d[0] * along + n[0] * across) * S,
    (CENTRE[1] + d[1] * along + n[1] * across) * S,
  ];
  return [at(-7, 0), at(0, -2.6), at(27, 0), at(0, 2.6)];
}

/** The gauge's parts for camera `cam`. */
export function gauge(cam) {
  const solidPart = (id, solids, extra = {}) =>
    part(cam, {
      id,
      role: "prop",
      hover: "none",
      solids,
      arcs: true,
      ...extra,
    });
  const disc = (r, z0, z1, o = {}) =>
    cylinderSolid([CENTRE[0] * S, CENTRE[1] * S], r * S, z0 * S, z1 * S, {
      segments: 72,
      ...o,
    });
  const housing = disc(HOUSING, 0, 14, { crease: 2.6 * S });
  // Eleven ticks inside the crease round the face's far arc: flat marks, drawn thin in `ink-mark`.
  const ticks = [];
  for (let i = 0; i <= 10; i += 1) {
    const a = ((200 + i * 14) * Math.PI) / 180;
    const ring = (r) => [
      (HOUSING + Math.cos(a) * r) * S,
      (HOUSING + Math.sin(a) * r) * S,
    ];
    ticks.push({ line: [ring(32), ring(i % 5 ? 28 : 25)] });
  }
  decal(housing, "top", ticks);
  return [
    solidPart("base", [
      boxSolid([-60 * S, -50 * S, -6 * S, 60 * S, 50 * S, 0], {
        radius: 10 * S,
        crease: 2.6 * S,
      }),
    ]),
    solidPart("terminal", [
      boxSolid([-52 * S, -44 * S, 0, -30 * S, -34 * S, 9 * S], {
        radius: 1.5 * S,
      }),
    ]),
    solidPart("lug", [
      boxSolid([47 * S, -10 * S, 0, 57 * S, 6 * S, 5 * S], { radius: 2 * S }),
    ]),
    solidPart(
      "knobs",
      [-50, -37].map((x) =>
        cylinderSolid([x * S, 40 * S], 5 * S, 0, 7 * S, { segments: 48 }),
      ),
    ),
    solidPart("housing", [housing]),
    solidPart(
      "pointer",
      [extrudeSolid(needle(-35), "z", 14 * S, 15.5 * S), disc(3.5, 14, 17.5)],
      { hover: "lift", slot: "accent" },
    ),
  ];
}

/** The fixture; `plateWidth` draws its plate that many pixels wide (the contact sheet). */
export function build({ plateWidth } = {}) {
  const cam = dimetric();
  return render(gauge(cam), {
    camera: cam,
    title: "A gauge with a pointer",
    family: "fixture",
    source: "fixtures/line-gauge.mjs",
    profile: "atlas-line/1",
    hero: "solid-accent",
    plateWidth,
  });
}
