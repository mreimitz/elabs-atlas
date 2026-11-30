/**
 * Fixture (DG-471): a container with a lid under the line profile `atlas-line/1`, at the 2:1
 * camera: a rounded crate on four feet, two latches and a side grip, its lid and the lid's handle
 * the hero, drawn as the dark line. Ten solids. The lid carries the one crease, inset 2.6 model
 * units (2.06 % of the 126-unit object); the body's label plate is a flat mark. The latches and
 * the feet are repeats and carry none (the dense rule).
 */
import { boxSolid, decal, dimetric, part, render } from "../kit/index.mjs";

const S = 2.4; // world pixels per model unit
const box = ([x0, y0, z0, x1, y1, z1], o = {}) =>
  boxSolid([x0 * S, y0 * S, z0 * S, x1 * S, y1 * S, z1 * S], {
    ...o,
    ...(o.radius ? { radius: o.radius * S } : {}),
    ...(o.crease ? { crease: o.crease * S } : {}),
  });

/** The crate's parts for camera `cam`. */
export function crate(cam) {
  const solidPart = (id, solids, extra = {}) =>
    part(cam, {
      id,
      role: "prop",
      hover: "none",
      solids,
      arcs: true,
      ...extra,
    });
  const body = box([-60, -40, 0, 60, 40, 48], { radius: 6 });
  // A label plate on the front (+y) face: a flat mark, drawn thin in `ink-mark`.
  decal(body, "left", [{ rect: [36 * S, 14 * S, 48 * S, 18 * S], r: 2 * S }]);
  const feet = [
    [-56, -36],
    [44, -36],
    [-56, 26],
    [44, 26],
  ].map(([x, y]) => box([x, y, -5, x + 12, y + 10, 0], { radius: 2 }));
  return [
    solidPart("feet", feet),
    solidPart("body", [body]),
    solidPart(
      "latches",
      [-44, 32].map((x) => box([x, 40, 30, x + 12, 43, 44], { radius: 1 })),
    ),
    solidPart("grip", [box([60, -14, 30, 63, 14, 38], { radius: 1 })]),
    solidPart(
      "lid",
      [
        box([-63, -43, 48, 63, 43, 57], { radius: 7, crease: 2.6 }),
        box([-22, -5, 57, 22, 5, 62], { radius: 4 }),
      ],
      { hover: "lift", slot: "accent" },
    ),
  ];
}

/** The fixture; `plateWidth` draws its plate that many pixels wide (the contact sheet). */
export function build({ plateWidth } = {}) {
  const cam = dimetric();
  return render(crate(cam), {
    camera: cam,
    title: "A crate with a lid",
    family: "fixture",
    source: "fixtures/line-crate.mjs",
    profile: "atlas-line/1",
    hero: "dark-line",
    plateWidth,
  });
}
