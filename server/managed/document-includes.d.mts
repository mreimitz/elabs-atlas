/** Types of document-includes.mjs: Atlas's own include expansion (DG-142; parts of a research bundle, DG-146). */

import type { Directive, ParsedDocumentBody } from "./document-references.mjs";

/** The section of a heading: offsets into the text, the heading's own level and internal flag. */
export interface SectionRange {
  start: number;
  end: number;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  /** The heading stands in internal text (an `:::internal` container or an `internal=true` one). */
  internal: boolean;
}

/**
 * A resolved embed as the resolver returns it (document-resolution.mjs): `directive` is an index
 * into the parsed directives of the whole text holding it. Only the fields the expansion reads are
 * typed; everything else is carried through unchanged.
 */
export interface IncludeEmbed {
  directive: number;
  name: string;
  reference: string;
  status: string;
  target?: IncludeTarget;
  embeds?: IncludeEmbed[];
}
export interface IncludeTarget {
  documentId: string;
  kind: string;
  title: string;
  revisionId: string;
  publicationId: string | null;
  /** The included document's owner (DG-142 provenance; only on a readable `doc` include). */
  owner?: IncludeOwner;
  publicationNumber?: number;
}
export interface IncludeOwner {
  id: string;
  displayName: string;
}

export interface IncludedPart<E extends IncludeEmbed = IncludeEmbed> {
  markdown: string;
  /** The embeds whose directive lies in the stretch, re-indexed to `markdown`'s own directives. */
  embeds: E[];
  /** The level the stretch's top heading got: `under + 1`, at most 6. */
  level: number;
  /** A section of internal text: `markdown` is wrapped in an `:::internal` container. */
  internal: boolean;
}

export type IncludeNoteStatus =
  | "restricted"
  | "cycle"
  | "too-deep"
  | "over-budget"
  | "missing-section"
  | "missing-part"
  | "unreadable"
  | "unbalanced"
  | "unresolved";
export const INCLUDE_NOTES: Readonly<Record<IncludeNoteStatus, string>>;

/** The ids the part reader gets: exactly the resolver's, never anything from the text. */
export interface IncludeReadTarget {
  documentId: string;
  revisionId: string;
  publicationId: string | null;
}

export interface IncludeEmbedContext<E extends IncludeEmbed = IncludeEmbed> {
  /** The parsed directive; its offsets are into the text of the document holding it. */
  directive: Directive;
  entry: E | null;
  under: number;
  /** The depth of the document holding the directive (the root is 0). */
  depth: number;
  /** That document's resolved target; null in the root. */
  source: IncludeTarget | null;
}

export interface IncludePlaceholder {
  status: IncludeNoteStatus;
  /** Directive indices from the root, each into the whole text of the document holding it. */
  path: number[];
  /** The note's offsets in the expanded Markdown. */
  start: number;
  end: number;
}

export interface IncludeSource {
  /** The included stretch's offsets in the expanded Markdown. */
  start: number;
  end: number;
  documentId: string;
  kind: string;
  title: string;
  revisionId: string;
  publicationId: string | null;
  section?: string;
  /** DG-146: the `part=` the include wrote (a part path of a research bundle). */
  part?: string;
  /** The stretch is internal text: its include or an enclosing one is internal, or it is an internal section. */
  internal: boolean;
  owner?: IncludeOwner;
  publicationNumber?: number;
  /** The included document's depth: 1 for an include of the root. */
  depth: number;
}

export interface ExpandedIncludes {
  markdown: string;
  placeholders: IncludePlaceholder[];
  sources: IncludeSource[];
}

/**
 * The parse the functions accept to avoid a second parse: exactly `text`'s own
 * `parseDocumentBody(text, documentBodyStart(text))`. DG-146 reads its `parts`: in a research
 * bundle a section ends no later than the end of the topic or part holding its heading.
 */
export type IncludeParse = Pick<
  ParsedDocumentBody,
  "headings" | "directives" | "parts"
>;

/**
 * The section of the heading whose id is `id`, or null. In a research bundle (DG-146) it ends no
 * later than the end of the topic or part holding the heading.
 */
export function sectionRange(
  text: string,
  id: string,
  parsed?: IncludeParse,
): SectionRange | null;
export function relevel(markdown: string, by: number): string;
/**
 * DG-146: the `[start, end]` stretches of `text` that `includedPart` cuts for `section`, `part` or
 * the whole document (a bundle: topic body, then every non-blank part body in reading order), in
 * the order it places them; null when the section or part is not there (or both are given). The
 * resolver counts exactly these bytes plus `INCLUDE_JOIN` between two stretches.
 */
/** DG-146: what joins two pieces of a whole bundle in `includedPart`; the resolver counts it too. */
export const INCLUDE_JOIN: "\n\n";
export function includedStretches(
  text: string,
  names?: { section?: string | null; part?: string | null },
  parsed?: IncludeParse,
): Array<[number, number]> | null;
/**
 * The cut an include shows; null when the named section or part is not there, both are given, or
 * (DG-146) no closer can close the cut, which `expandIncludes` shows as the `unbalanced` note.
 */
export function includedPart<E extends IncludeEmbed = IncludeEmbed>(
  text: string,
  options?: {
    /** A heading id: the section `sectionRange` names. */
    section?: string | null;
    /**
     * DG-146: a part path of a research bundle (`notes/...`, `outputs/...`, `sources/...`): that
     * part's body only, without its marker and front matter, re-levelled as a whole document.
     * Null when the text has no such part. Giving both `section` and `part` gives null.
     * Without either, a bundle gives its topic body and every part body in reading order.
     */
    part?: string | null;
    under?: number;
    embeds?: readonly E[];
    /**
     * DG-185: the title a whole document (no `section`, no `part`) is placed under, at level
     * `under + 1`, its own headings one level further down; null or blank: no title heading.
     * `includeTitle` gives it. Ignored for a section or a part.
     */
    title?: string | null;
    /**
     * DG-377 M1, the Web view only (never the expansion, so never the Pages view, the PDF or the
     * MCP read): a whole document placed with no title (`title` null) whose opening heading is
     * its title (as DG-185 reads it, against one of these words) does not draw that heading; its
     * remaining top headings stand at `under + 1`. Ignored with a title, a section or a part.
     */
    droppedTitles?: readonly string[] | null;
    /**
     * `text`'s own `parseDocumentBody(text, documentBodyStart(text))` when the caller has it (it
     * must be the parse of exactly this text), so the whole text is not parsed again.
     */
    parsed?: IncludeParse;
  },
): IncludedPart<E> | null;
/**
 * DG-377 M1, the Web view only: the opening heading of whole document `text` that `includedPart`
 * leaves out with these `droppedTitles`, or null when it leaves out none.
 */
export function droppedOpener(
  text: string,
  droppedTitles: readonly (string | null | undefined)[] | null | undefined,
  parsed?: IncludeParse,
): ParsedDocumentBody["headings"][number] | null;
/**
 * DG-185: the title a whole-document include is placed under: the include's own `title` (decoded)
 * when written, else `documentTitle`; null with `heading` false (or `"false"` as written).
 */
export function includeTitle(
  written: { title?: string; heading?: boolean | string },
  documentTitle: string | null | undefined,
): string | null;
export function expandIncludes<E extends IncludeEmbed = IncludeEmbed>(options: {
  text: string;
  embeds?: readonly E[];
  readPart: (
    target: IncludeReadTarget,
  ) => Promise<string | null> | string | null;
  under?: number;
  embed?:
    | ((
        context: IncludeEmbedContext<E>,
      ) => Promise<string | null> | string | null)
    | null;
  /** The root's own id, when known: an include of it anywhere below is a cycle. */
  documentId?: string | null;
}): Promise<ExpandedIncludes>;
