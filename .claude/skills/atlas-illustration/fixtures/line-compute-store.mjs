/**
 * Fixture (DG-471): the RS-15 line look spike's subject under the line profile `atlas-line/1`:
 * a compute block, a three-disc store with a lid, a pipe between them, on a base plate, at the
 * 2:1 camera. Twelve solids; the lid is the hero, drawn as the accent line (the default).
 *
 * `subject(cam, { look })` builds the parts. `look: "line"` (the default) is this fixture: creases
 * are the kit's crease option, inset 2.6 model units (1.67 % of the 156-unit object; the spike's
 * 1.4 was 0.90 %, under the rule's 1 % floor), and the three store discs, congruent, carry none
 * (the dense rule). `look: "spike"` is the spike's own drawing, kept for the 2:1 camera test:
 * creases as thin face details (0.75 px) in `ink-faint`, insets 2.2, 1.4, 2 and 2.6, no profile.
 */
import {
  boxSolid,
  cylinderSolid,
  decal,
  dimetric,
  drawSolids,
  part,
  render,
} from "../kit/index.mjs";

const S = 2.4; // world pixels per model unit
const PLATE = { top: "paper", left: "paper", right: "paper" };
/** The line fixture's crease inset in model units: 1.67 % of the object's 156 units. */
export const CREASE_INSET = 2.6;

const LOOKS = ["line", "spike"];

/** The subject's parts for camera `cam`, in the line look or the spike's own (see above). */
export function subject(cam, { look = "line" } = {}) {
  if (!LOOKS.includes(look))
    throw new Error(`subject: look must be "line" or "spike", not "${look}"`);
  const spike = look === "spike";
  const THIN = 0.75;
  const rbox = (
    [x0, y0, z0, x1, y1, z1],
    r,
    { tone = "ink-faint", inset = 2.2, crease = true } = {},
  ) => {
    const world = [x0 * S, y0 * S, z0 * S, x1 * S, y1 * S, z1 * S];
    if (!spike)
      return boxSolid(world, {
        radius: r * S,
        ...(crease ? { crease: CREASE_INSET * S } : {}),
      });
    const s = boxSolid(world, {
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
    { tone = "ink-faint", inset = 2, crease = true } = {},
  ) => {
    if (!spike)
      return cylinderSolid([cx * S, cy * S], r * S, z0 * S, z1 * S, {
        segments: 72,
        ...(crease ? { crease: CREASE_INSET * S } : {}),
      });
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
    spike
      ? part(cam, {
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
        })
      : part(cam, {
          id,
          role: "prop",
          hover: "none",
          solids,
          arcs: true,
          ...extra,
        });
  const pipe = spike
    ? {
        faces: PLATE,
        stroke: "ink-faint",
        weight: 1,
        segments: 48,
      }
    : { segments: 48 };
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
        ...pipe,
      }),
    ]),
    solidPart(
      "store",
      [0, 1, 2].map((i) =>
        disc([42, -6], 26, i * 13, i * 13 + 10, { crease: spike }),
      ),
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

/** The fixture; `plateWidth` draws its plate that many pixels wide (the contact sheet). */
export function build({ plateWidth } = {}) {
  const cam = dimetric();
  return render(subject(cam), {
    camera: cam,
    title: "A store beside a compute block",
    family: "fixture",
    source: "fixtures/line-compute-store.mjs",
    profile: "atlas-line/1",
    plateWidth,
  });
}
