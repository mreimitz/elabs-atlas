/**
 * DG-168: a document's `::decoration` directives in the body renderer. Each leaf decoration is
 * drawn as the marker every body surface shares, with the piece's defaults filled:
 * `<span data-slot="atlas-decoration" data-src="design/<slug>" data-at="<anchor>"
 * data-size="<0.05-1>" data-bleed="true|false" [data-x data-y] aria-hidden="true"></span>`.
 * The marker draws nothing on screen; the print layout places the artwork from it, drawing the
 * piece's current picture (DG-178: a replaced one included). `data-offset` is the directive's
 * start in the text, for the paged view's edit layer to move or remove it. A reference that
 * names no piece draws nothing at all (inspection reports it as a warning).
 */
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import { decorationMarkerAttributes } from "../../../server/managed/design-catalog.mjs";
import {
  decorationMarkerOf,
  type DecorationMarker,
} from "../../catalog/design-catalog";

/**
 * The decorations of a document text, keyed by each directive's start offset (as the Atlas
 * parser counts it): the marker, or null when the reference names no piece.
 */
export function documentDecorations(
  text: string,
): Map<number, DecorationMarker | null> {
  const out = new Map<number, DecorationMarker | null>();
  if (!text.includes("::decoration")) return out;
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  for (const directive of parsed.directives)
    if (directive.name === "decoration" && !directive.container)
      out.set(directive.range[0], decorationMarkerOf(directive.attributes));
  return out;
}

/** The decoration marker: an empty, hidden span carrying the placement. */
export function DecorationMarkerView({
  marker,
  offset,
}: {
  marker: DecorationMarker | null;
  offset?: number;
}) {
  return marker ? (
    <span
      {...decorationMarkerAttributes(marker)}
      data-offset={offset === undefined ? undefined : String(offset)}
    />
  ) : null;
}
