/**
 * DG-168 — the catalog's Design family as the release ships it: `catalog/design.yaml` as its
 * exact text and read (`server/managed/design-catalog.mjs`). The browser draws decorations and
 * the catalog page's Design shelf from it; the managed content engine exports the text, which
 * the hosted catalog API (`/api/catalog/all` `design`) and the MCP catalog tools read.
 */
import designText from "../../catalog/design.yaml?raw";
import {
  decorationMarker,
  parseDesignCatalog,
  type DecorationMarkerValues,
  type DesignEntry,
} from "../../server/managed/design-catalog.mjs";

export type DesignPiece = DesignEntry;
export type DecorationMarker = DecorationMarkerValues;

export const DESIGN_CATALOG_TEXT: string = designText;

/**
 * The reserved catalog vendor name of the design pieces (no catalog vendor may use it). The Home
 * browser's former Document artwork folder (`vendor=design`) now opens Design › Artwork.
 */
export const DESIGN_VENDOR = "design";

const read = parseDesignCatalog(designText);

/** The release's pieces, as `catalog/design.yaml` ships them. */
export const DESIGN_PIECES: readonly DesignPiece[] = Object.freeze(read.entries);
export const DESIGN_PROBLEMS: readonly string[] = Object.freeze(read.problems);

/**
 * DG-178: the tenant's current pieces (the release's without the retired ones, then the ones an
 * administrator added), installed by the hosted design changes (`design-overrides.ts`). Until
 * they load, and without a session, the release's.
 */
let current: readonly DesignPiece[] = DESIGN_PIECES;

/** Installs the tenant's current pieces (`design-overrides.ts`; null: the release's again). */
export function setDesignPieces(pieces: readonly DesignPiece[] | null): void {
  current = pieces ? Object.freeze([...pieces]) : DESIGN_PIECES;
}

/** The current pieces: what the shelf, the Insert menu and a document's decorations use. */
export function designPieces(): readonly DesignPiece[] {
  return current;
}

/** The current piece a `design/<slug>` reference names, or undefined (none, or retired). */
export function designPiece(ref: string | undefined): DesignPiece | undefined {
  return current.find((piece) => piece.name === ref);
}

/**
 * The marker of a `::decoration` written with `attributes`, or null when it names no current
 * piece (a retired one draws nothing).
 */
export function decorationMarkerOf(
  attributes: Readonly<Record<string, string | undefined>>,
): DecorationMarker | null {
  return decorationMarker(attributes, current);
}
