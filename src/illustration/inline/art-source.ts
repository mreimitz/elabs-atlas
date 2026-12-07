/**
 * RS-15 / DG-172: where an `art:` reference is drawn from. `design/<slug>` is the design piece's
 * current picture (`resolveArtSource`: a bundled drawing under `/icons/design/`, or the tenant's
 * replaced or added picture, DG-178; a retired piece draws nothing); `catalog/illustration-primitives/<slug>` a drawing of the catalog's
 * Illustration Primitives folder (DG-171), under `/icons/illustration-primitives/`; `ws/<id>` is an
 * uploaded workspace asset (the same asset route a `::image` uses). Anything else is null: nothing
 * is fetched.
 */
import {
  resolveArtSource,
  type OwnArtwork,
} from "../../managed/document-export/designs/page-art";
import { documentAssetUrl } from "../../managed/document-assets";
import { ART_CATALOG_FOLDER, isArtReference } from "../../spec/dialect/art";

export { ART_PATTERN, isArtReference } from "../../spec/dialect/art";

const CATALOG_PREFIX = `catalog/${ART_CATALOG_FOLDER}/`;

/**
 * The URL an art reference is drawn from, or null when it is malformed. DG-569: `own`, the
 * content's own design artwork, is tried first for a `design/<slug>`.
 */
export function artUrl(
  value: string | null | undefined,
  own?: OwnArtwork,
): string | null {
  if (!isArtReference(value)) return null;
  if (value.startsWith("design/")) return resolveArtSource(value, own);
  if (value.startsWith(CATALOG_PREFIX))
    return `/icons/${ART_CATALOG_FOLDER}/${value.slice(CATALOG_PREFIX.length)}.svg`;
  return documentAssetUrl(value.slice("ws/".length));
}
