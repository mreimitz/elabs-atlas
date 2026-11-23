/**
 * Re-emit an icon of the illustration set (the organization pack's icon set
 * marked `illustration`, pack/<id>/icons/<set>/<name>.svg) under the
 * illustration contract. The conversion itself is pure and lives with
 * the app's drawing code (`src/illustration/kit/icon-core.mjs`, DG-174);
 * this module only reads the file.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, sep } from "node:path";
import { loadOrganizationPack } from "../../../../server/organization-pack.mjs";
import { drawingPalette } from "../../../../src/themes/drawing-palette.mjs";
import {
  iconElementFrom,
  iconFromText,
} from "../../../../src/illustration/kit/icon-core.mjs";

export {
  ICON_COLOURS,
  colourToken,
} from "../../../../src/illustration/kit/icon-core.mjs";

const pack = loadOrganizationPack({
  root: fileURLToPath(new URL("../../../../", import.meta.url)),
});
const illustrationSet = pack.manifest.icons?.sets?.find(
  (set) => set.illustration,
);

/** The active pack's illustration icon folder, or null when the pack has none. */
export const ICON_DIR = illustrationSet
  ? join(pack.directory, "icons", illustrationSet.name) + sep
  : null;

/**
 * Read an icon and return `{ viewBox: [x, y, w, h], children }`: contract
 * elements (the node shape `{ name, attrs, children, text }`) in the icon's
 * own coordinates. `weight` is the stroke weight for every stroked shape.
 */
export function loadIcon(nameOrPath, options = {}) {
  if (!nameOrPath.endsWith(".svg") && !ICON_DIR)
    throw new Error(
      `Icon ${nameOrPath}: the organization pack has no illustration icon set.`,
    );
  const file = nameOrPath.endsWith(".svg")
    ? nameOrPath
    : join(ICON_DIR, `${nameOrPath}.svg`);
  // DG-358: the pack's icon set was drawn in the pack's palette.
  return iconFromText(readFileSync(file, "utf8"), nameOrPath, {
    palette: drawingPalette(),
    ...options,
  });
}

/**
 * An icon as one `g` element: `matrix` maps the unit square onto the
 * destination (a 1 x 1 icon at the origin), so callers scale and shear it
 * onto any plane.
 */
export function iconElement(nameOrPath, matrix, options) {
  return iconElementFrom(loadIcon(nameOrPath, options), matrix);
}
