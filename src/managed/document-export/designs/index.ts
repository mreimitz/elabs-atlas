/**
 * DG-166: the document designs. A document names one in its front matter (`design:`); without
 * it, its kind's export style chooses (`EXPORT_STYLE_DESIGNS`: `customer-brochure` prints as a
 * whitepaper, every other style plain), and a document without a kind is plain. The choice and
 * the diagnostic of an unknown name live with the kinds, in the shared registry
 * (`server/managed/document-kinds.mjs`), so the server and the editor check the same names;
 * this module holds each design's look. Its ids are exactly `DOCUMENT_DESIGN_IDS`.
 */
import type { DocumentDesignId } from "../../../../server/managed/document-kinds.mjs";
import { PLAIN_DESIGN } from "./plain";
import type { DocumentDesign } from "./types";
import { WHITEPAPER_DESIGN } from "./whitepaper";

export type { DocumentDesign } from "./types";

export const DOCUMENT_DESIGNS: Readonly<
  Record<DocumentDesignId, DocumentDesign>
> = Object.freeze({
  plain: PLAIN_DESIGN,
  whitepaper: WHITEPAPER_DESIGN,
});

/** The design named `id`; plain for anything that names none. */
export function documentDesign(id: unknown): DocumentDesign {
  return typeof id === "string" && Object.hasOwn(DOCUMENT_DESIGNS, id)
    ? DOCUMENT_DESIGNS[id as DocumentDesignId]
    : PLAIN_DESIGN;
}

export { PLAIN_DESIGN, WHITEPAPER_DESIGN };
