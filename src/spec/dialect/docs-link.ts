/**
 * DG-147: a `docs` value that links to one section of a hosted document.
 *
 * The two forms are `ws/<document id>#section:<heading id>` and
 * `ws/<document id>#part:<part path>/section:<heading id>`, read with the
 * hosted document-link grammar (`parseDocumentLink`, RS-10 §2), so the
 * dialect, the card and the server agree on one parser. Any other value
 * under `ws/` (a whole document, a part only, another fragment, an old
 * `ws/components/…` path) is no section link: the dialect warns, never
 * errors, so diagrams saved before this rule still save and load.
 */
import { parseDocumentLink } from "../../../server/managed/research-bundle.mjs";

export interface DocsSectionLink {
  documentId: string;
  /** The research-document part that holds the section, when named. */
  part?: string;
  section: string;
}

/** True for a `docs` value in the hosted workspace namespace (`ws/…`). */
export function isWorkspaceDocs(value: unknown): value is `ws/${string}` {
  return typeof value === "string" && value.startsWith("ws/");
}

/** The section link a `docs` value names, or null for any other value. */
export function docsSectionLink(value: unknown): DocsSectionLink | null {
  const link = parseDocumentLink(value);
  if (!link || link.section === undefined) return null;
  return link.part === undefined
    ? { documentId: link.documentId, section: link.section }
    : {
        documentId: link.documentId,
        part: link.part,
        section: link.section,
      };
}
