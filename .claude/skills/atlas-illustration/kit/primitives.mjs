/**
 * The kit's primitives live with the app's drawing code (DG-174): one source
 * of truth for the look. The app passes each icon it fetched (`o.icons`);
 * here every primitive that can draw an icon (`screen`, `icon`, and an
 * `icon` face detail on a solid) reads it from the organization pack's illustration icon set.
 */
import {
  block as drawBlock,
  cube as drawCube,
  cylinder as drawCylinder,
  extrusion as drawExtrusion,
  hexagon as drawHexagon,
  icon as drawIcon,
  panel as drawPanel,
  plinth as drawPlinth,
  screen as drawScreen,
  slab as drawSlab,
} from "../../../../src/illustration/kit/primitives.mjs";
import { loadIcon } from "./icon.mjs";

export * from "../../../../src/illustration/kit/primitives.mjs";

/** A screen whose `icon` is read from the illustration icon set. */
export function screen(cam, o) {
  return drawScreen(cam, { icons: loadIcon, ...o });
}

/** An illustration-set icon read from its folder. */
export function icon(cam, o) {
  return drawIcon(cam, { icons: loadIcon, ...o });
}

const withIcons = (draw) => (cam, o) => draw(cam, { icons: loadIcon, ...o });

/** Solids whose face details may name an illustration-set icon (DG-182). */
export const block = withIcons(drawBlock);
export const cube = withIcons(drawCube);
export const cylinder = withIcons(drawCylinder);
export const extrusion = withIcons(drawExtrusion);
export const hexagon = withIcons(drawHexagon);
export const panel = withIcons(drawPanel);
export const plinth = withIcons(drawPlinth);
export const slab = withIcons(drawSlab);
