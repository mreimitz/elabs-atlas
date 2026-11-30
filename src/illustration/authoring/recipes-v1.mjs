/** Version 1 snapshot of reviewed technical-parts recipes (base e8043ba).
 * Geometry review: seated fins, mounted contacts and actual socket walls.
 * Bounds and native-output equivalence are covered by authoring tests.
 * Technical object recipes. Native solids, one semantic part per assembly.
 * No new SVG dialect, palette, animation controller or renderer is introduced.
 */
import { part, unionBox } from "../kit/primitives.mjs";
import { boxSolid, drawSolids } from "../kit/solid.mjs";
import { LINE_PROFILE } from "../kit/tokens.mjs";

function assembly(cam, o, build) {
  if (cam.kind !== "iso")
    throw new Error("technical parts require an iso camera");
  const radius = o.radius ?? 4;
  if (!Number.isFinite(radius) || radius < 0)
    throw new Error("radius must be finite and nonnegative");
  const origin = cam.place(o.at);
  const solids = [];
  const add = (x, y, z, w, d, h, round = radius) => {
    const [a, b, c] = origin;
    const shape = boxSolid(
      [a + x, b + y, c + z, a + x + w, b + y + d, c + z + h],
      {
        radius: Math.min(round, w / 2, d / 2),
        stroke: o.emphasis ? "accent" : "ink",
        weight: 0.75,
      },
    );
    solids.push(shape);
  };
  build(add);
  // DG-471: under the line profile the part keeps its solids, so `render` draws it again in the
  // line look, and the emphasised recipe is the hero (the accent slot). The shaded profiles draw
  // it here, as they always have.
  if (o.profile === LINE_PROFILE)
    return part(cam, {
      id: o.id,
      role: "prop",
      hover: o.hover ?? "none",
      motion: o.motion,
      slot: o.slot,
      solids,
    });
  return part(cam, {
    id: o.id,
    role: "prop",
    hover: o.hover ?? "none",
    motion: o.motion,
    box: unionBox(solids.map((s) => s.box)),
    elements: drawSolids(cam, solids),
  });
}

/** 112 × 64 × 28 world-pixel processor assembly, including seated cooling fins. */
export function computeModule(cam, o) {
  return assembly(cam, o, (add) => {
    add(0, 0, 0, 112, 64, 4);
    add(20, 10, 4, 72, 44, 5);
    add(24, 14, 9, 64, 36, 4);
    for (let i = 0; i < 9; i++) add(26 + i * 7, 16, 13, 3, 32, 15, 0.5);
    for (let i = 0; i < 8; i++) {
      add(11, 11 + i * 5.5, 4, 9, 2, 2, 0);
      add(92, 11 + i * 5.5, 4, 9, 2, 2, 0);
    }
  });
}

/** 40 × 144 × 12 world-pixel cartridge with mounted blocks and edge contacts. */
export function columnCartridge(cam, o) {
  return assembly(cam, o, (add) => {
    add(0, 0, 0, 40, 144, 4);
    add(4, 4, 4, 32, 128, 2);
    for (let i = 0; i < 7; i++) add(8, 10 + i * 17, 6, 24, 12, 6, 1);
    for (let i = 0; i < 6; i++) add(5 + i * 5, 134, 4, 3, 8, 1, 0);
  });
}

/** 128 × 32 × 16 world-pixel bank; open sockets made from walls, not painted holes. */
export function portBank(cam, o) {
  return assembly(cam, o, (add) => {
    add(0, 0, 0, 128, 32, 4);
    for (let i = 0; i < 4; i++) {
      const x = 5 + i * 31;
      add(x, 4, 4, 25, 3, 12, 0.5);
      add(x, 25, 4, 25, 3, 12, 0.5);
      add(x, 7, 4, 3, 18, 12, 0.5);
      add(x + 22, 7, 4, 3, 18, 12, 0.5);
      for (let j = 0; j < 4; j++) add(x + 5 + j * 4, 10, 4, 2, 12, 2, 0);
    }
  });
}

// Additional fixed recipes compose native primitives; no projection or geometry engine here.
import { block, panel, discStack } from "../kit/primitives.mjs";
export const RECIPE_COST = Object.freeze({
  processor: 28,
  cartridge: 15,
  "socket-bank": 33,
  dashboard: 1,
  storage: 4,
  carrier: 1,
});
export function recipeV1(cam, item, themeProfile = "atlas-legacy/1") {
  const o = {
    id: item.id,
    at: item.at,
    radius: item.radius,
    emphasis: item.emphasis,
    hover: item.hover,
    ...(item.motion ? { motion: item.motion } : {}),
    // DG-471: under the line profile emphasis names the hero (the accent slot) and paints
    // nothing itself: the hero drawing chooses its tones.
    ...(themeProfile === LINE_PROFILE
      ? {
          profile: LINE_PROFILE,
          emphasis: false,
          ...(item.emphasis ? { slot: "accent" } : {}),
        }
      : {}),
  };
  switch (item.recipe) {
    case "processor":
      return computeModule(cam, o);
    case "cartridge":
      return columnCartridge(cam, o);
    case "socket-bank":
      return portBank(cam, o);
    case "carrier":
      return block(cam, { ...o, size: [8, 6], height: 0.5 });
    case "storage":
      return discStack(cam, {
        ...o,
        radius: 1,
        count: 4,
        ...(item.version === 2 ? { indicatorFace: "top" } : {}),
        thickness: 0.5,
        gap: 0.25,
      });
    case "dashboard":
      return panel(cam, {
        ...o,
        size: [5, 6],
        details: [
          { text: [8, 8, 80], lines: 2 },
          {
            bars: [8, 28, 64, 52],
            values: item.values,
            ...(item.emphasis ? { accent: 2 } : {}),
          },
          {
            spark: [88, 28, 60, 52],
            values: item.values,
            ...(themeProfile === "atlas-brand/1" && item.emphasis
              ? { stroke: "accent-2" }
              : {}),
          },
        ],
      });
    default:
      throw new Error("unvalidated recipe");
  }
}
