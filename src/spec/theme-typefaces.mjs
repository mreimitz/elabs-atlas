/**
 * DG-549 part 2: how a theme's own font files reach a content surface. Pure and React free.
 *
 * A role (display, body) whose family has files under the theme's `typefaces` is drawn through a
 * private name, never the family's own: `atlas-face-` and the first 16 hex digits of the family's
 * first file hash. The page registers the files under that name (src/design/theme-typefaces-
 * client.ts), and the content root carries it as `--atlas-typeface-<role>` (src/spec/theme-css.mjs).
 * So a theme can never replace a font the application draws (a family named like an application
 * font stays the theme's), and two themes whose families share a name but not their files draw
 * side by side. A surface writes `font-family: var(--atlas-typeface-body, <today>), <today>`: a
 * theme without typefaces draws exactly as before, and a file that does not load falls through to
 * the surface's own font.
 *
 * Exports
 * - `TYPEFACE_ROLES` the font roles a typeface can draw.
 * - `typefaceProperty(role)` `--atlas-typeface-<role>`.
 * - `TYPEFACE_NAME` the grammar of a private name.
 * - `typefaceName(face)` the private name of one typeface entry, or null.
 * - `roleTypefaces(effective)` `[[role, name]]` of the roles whose family has files.
 * - `typefaceFaces(typefaces)` every file to register: `{ name, family, file, hash, weight, style }`.
 * - `typefaceHashes(typefaces)` the bare file hashes, unique and sorted.
 */

export const TYPEFACE_ROLES = Object.freeze(["display", "body"]);
export const TYPEFACE_NAME = /^atlas-face-[a-f0-9]{16}$/;
const FILE = /^sha256:([a-f0-9]{64})$/;
const WEIGHTS = new Set([100, 200, 300, 400, 500, 600, 700, 800, 900]);
const STYLES = new Set(["normal", "italic"]);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** `--atlas-typeface-<role>`. */
export const typefaceProperty = (role) => `--atlas-typeface-${role}`;

const filesOf = (face) =>
  (isObject(face) && Array.isArray(face.files) ? face.files : []).filter(
    (file) =>
      isObject(file) &&
      typeof file.file === "string" &&
      FILE.test(file.file) &&
      WEIGHTS.has(file.weight) &&
      STYLES.has(file.style),
  );

/** The private name of a typeface entry (`atlas-face-<16 hex>`), or null when it has no file. */
export function typefaceName(face) {
  const first = filesOf(face)[0];
  return first ? `atlas-face-${FILE.exec(first.file)[1].slice(0, 16)}` : null;
}

/**
 * `[[role, name]]` for each font role of `effective` whose family has files in its `typefaces`,
 * in `TYPEFACE_ROLES` order.
 */
export function roleTypefaces(effective) {
  const typefaces = isObject(effective?.typefaces) ? effective.typefaces : {};
  const out = [];
  for (const role of TYPEFACE_ROLES) {
    const family = effective?.fonts?.[role];
    if (typeof family !== "string" || !Object.hasOwn(typefaces, family))
      continue;
    const name = typefaceName(typefaces[family]);
    if (name) out.push([role, name]);
  }
  return out;
}

/** Every file of `typefaces` to register, each under its family's private name. */
export function typefaceFaces(typefaces) {
  if (!isObject(typefaces)) return [];
  const out = [];
  for (const [family, face] of Object.entries(typefaces)) {
    const name = typefaceName(face);
    if (!name) continue;
    for (const file of filesOf(face))
      out.push({
        name,
        family,
        file: file.file,
        hash: FILE.exec(file.file)[1],
        weight: file.weight,
        style: file.style,
      });
  }
  return out;
}

/** The bare hashes of every file of `typefaces`, unique and sorted. */
export function typefaceHashes(typefaces) {
  return [...new Set(typefaceFaces(typefaces).map((face) => face.hash))].sort();
}
