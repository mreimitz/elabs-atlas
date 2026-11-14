/**
 * DG-172: an `art:` reference on a marketecture tile or an architecture node. `design/<slug>` is a
 * bundled illustration; `catalog/illustration-primitives/<slug>` one of the catalog's Illustration
 * Primitives (DG-171, the kit's ready-made drawings); `ws/<id>` an uploaded workspace Image asset.
 * Other catalog folders are not art: their entries are icons (`icon:`). Pure: the dialect checks
 * the shape, the client (`src/illustration/inline/art-source.ts`) turns it into a URL.
 */
export const ART_PATTERN =
  /^(?:design\/[a-z0-9]+(?:-[a-z0-9]+)*|catalog\/illustration-primitives\/[a-z0-9]+(?:-[a-z0-9]+)*|ws\/[A-Za-z0-9][A-Za-z0-9_-]{0,63})$/;

/** DG-171: the catalog folder whose drawings `art:` may name, as `catalog/<folder>/<slug>`. */
export const ART_CATALOG_FOLDER = "illustration-primitives";

/** Whether `value` is a well-formed art reference. */
export function isArtReference(value: unknown): value is string {
  return typeof value === "string" && ART_PATTERN.test(value);
}
