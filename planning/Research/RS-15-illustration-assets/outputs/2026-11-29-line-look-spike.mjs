/**
 * RS-15 spike (2026-11-29): how much of the line-figure look the current kit reaches with no
 * change to the kit, the tokens or the SVG contract. One object (a compute block, a three-disc
 * store with a lid, a pipe between them, on a base plate), drawn with:
 *  - every face filled with `paper` (the ground), so depth comes from occlusion alone;
 *  - one outline weight (1 px) for every solid, `ink-faint` for ordinary parts, `ink` for the hero;
 *  - one crease ring inset from each top edge, as a thin face detail (0.75 px, or THIN=0.5);
 *  - no floor grid, no float, no label, no floating card.
 * Run from the repository root:
 *   node planning/Research/RS-15-illustration-assets/outputs/2026-11-29-line-look-spike.mjs
 * It writes 2026-11-29-line-look-spike.svg beside this file and prints the kit audit's findings.
 * With THIN=0.5 in the environment it draws the thin lines at 0.5 px (the owner's decision of
 * 2026-11-29) and writes 2026-11-29-line-look-spike-0.5.svg; the audit then reports its weight rule,
 * which is the contract change that decision needs.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { iso } from "../../../../src/illustration/kit/camera.mjs";
import { part } from "../../../../src/illustration/kit/primitives.mjs";
import { render } from "../../../../src/illustration/kit/scene.mjs";
import {
  boxSolid,
  cylinderSolid,
  decal,
  drawSolids,
} from "../../../../src/illustration/kit/solid.mjs";
import { audit } from "../../../../.claude/skills/atlas-illustration/kit/audit.mjs";

const S = 2.4; // world pixels per model unit
const THIN = Number(process.env.THIN ?? 0.75);
const NAME = THIN === 0.75 ? "2026-11-29-line-look-spike.svg" : `2026-11-29-line-look-spike-${THIN}.svg`;
const PLATE = { top: "paper", left: "paper", right: "paper" };
const cam = iso();

/** A rounded box in model units with its crease ring. */
function rbox([x0, y0, z0, x1, y1, z1], r, { tone = "ink-faint", inset = 2.2, crease = true } = {}) {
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
}

/** An upright disc in model units with its crease ring. */
function disc([cx, cy], r, z0, z1, { tone = "ink-faint", inset = 2 } = {}) {
  const s = cylinderSolid([cx * S, cy * S], r * S, z0 * S, z1 * S, {
    faces: PLATE,
    stroke: tone,
    weight: 1,
    segments: 72,
  });
  decal(s, "top", [
    { circle: [r * S, r * S, (r - inset) * S], stroke: "ink-faint", weight: THIN },
  ]);
  return s;
}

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

const base = solidPart("base", [rbox([-78, -52, -8, 78, 52, 0], 14)]);
const compute = solidPart("compute", [
  rbox([-66, -30, 0, -6, 40, 46], 7, { crease: false }),
  rbox([-58, -22, 46, -14, 32, 50], 5, { inset: 1.4 }),
  ...[0, 1, 2, 3].map((i) =>
    rbox([-52 + i * 9, -14, 50, -47 + i * 9, 24, 52], 1.5, { crease: false }),
  ),
]);
const pipe = solidPart("feed", [
  cylinderSolid([-6 * S, 12 * S], 4.5 * S, -6 * S, 15.8 * S, {
    axis: "x",
    faces: PLATE,
    stroke: "ink-faint",
    weight: 1,
    segments: 48,
  }),
]);
const store = solidPart(
  "store",
  [0, 1, 2].map((i) => disc([42, -6], 26, i * 13, i * 13 + 10)),
);
const lid = solidPart("lid", [disc([42, -6], 26, 39, 49, { tone: "ink", inset: 2.6 })], {
  hover: "lift",
  slot: "accent",
});

const result = render([base, compute, pipe, store, lid], {
  camera: cam,
  title: "A store beside a compute block",
  family: "line-look-spike",
  source: "RS-15 line look spike, 2026-11-29",
});
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(join(here, NAME), result.svg);
const report = await audit(result.svg, { meta: result.meta });
console.log(
  JSON.stringify(
    {
      bytes: result.svg.length,
      parts: result.meta.parts.map((p) => p.id),
      thin: THIN,
      findings: (report.findings ?? report).reduce((m, f) => ((m[f.rule] = (m[f.rule] ?? 0) + 1), m), {}),
    },
    null,
    1,
  ),
);
