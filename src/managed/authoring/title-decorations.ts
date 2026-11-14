/**
 * DG-139 step 3: the titles shown beside reference ids in the Markdown source, as a pure model
 * (no Monaco, no React). From the current source text, the saved revision's resolved references
 * and the titles the picker inserted since that save, it lists one decoration per embed
 * directive that has something to show. Titles belong to targets, so a resolved embed is matched
 * to a directive by its reference string alone: the text may have moved since the save.
 *
 * - `restricted` shows the word "restricted", never a title, even one the picker inserted.
 * - `published`, `draft` and `withdrawn` with a target show that target's title.
 * - A reference the resolver did not answer shows the picker's title, if it inserted it.
 * - Every other status shows nothing.
 */
import {
  EMBED_DIRECTIVES,
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import type { DocumentReferences } from "../document-embeds";

export const RESTRICTED_TEXT = "restricted";
export const TITLE_LIMIT = 80;

export interface TitleDecoration {
  /** 1-based line and column of the spot just after the reference value. */
  line: number;
  column: number;
  text: string;
}

/** Plain, single-line, bounded text; null when nothing is left to show. */
export function plainTitle(raw: string): string | null {
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return null;
  const chars = [...clean];
  return chars.length > TITLE_LIMIT
    ? `${chars.slice(0, TITLE_LIMIT - 1).join("")}…`
    : clean;
}

/** 1-based line and column of an offset (a line ends at \r\n, \n or a lone \r, as Monaco's). */
function positionOf(text: string, offset: number): [number, number] {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    const c = text.charCodeAt(i);
    if (c === 13 && text.charCodeAt(i + 1) === 10) continue;
    if (c === 10 || c === 13) {
      line++;
      lineStart = i + 1;
    }
  }
  return [line, offset - lineStart + 1];
}

/** What the resolver said about each top-level reference of the saved revision. */
function answered(references: DocumentReferences | null) {
  const out = new Map<string, string | null>();
  for (const embed of references?.embeds ?? []) {
    if (embed.status === "restricted") {
      out.set(embed.reference, RESTRICTED_TEXT);
    } else if (
      (embed.status === "published" ||
        embed.status === "draft" ||
        embed.status === "withdrawn") &&
      embed.target
    ) {
      // A restricted answer for the same reference wins; otherwise the first title does.
      if (out.get(embed.reference) == null)
        out.set(embed.reference, plainTitle(embed.target.title));
    } else if (!out.has(embed.reference)) {
      out.set(embed.reference, null);
    }
  }
  return out;
}

export function titleDecorations(input: {
  text: string;
  references: DocumentReferences | null;
  /** Reference string to title, for items the picker inserted since the last save. */
  inserted: ReadonlyMap<string, string>;
}): TitleDecoration[] {
  const { text, references, inserted } = input;
  const known = answered(references);
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const out: TitleDecoration[] = [];
  for (const directive of parsed.directives) {
    if (!(EMBED_DIRECTIVES as readonly string[]).includes(directive.name))
      continue;
    const range = directive.attributeRanges?.ref?.value as
      [number, number] | undefined;
    const reference = directive.attributes?.ref;
    if (!directive.ref || !range || typeof reference !== "string") continue;
    let shown: string | null;
    if (known.has(reference)) shown = known.get(reference) ?? null;
    else {
      const title = inserted.get(reference);
      shown = title === undefined ? null : plainTitle(title);
    }
    if (!shown) continue;
    // A quoted value's range stops before its closing quote.
    const end = text[range[1]] === '"' ? range[1] + 1 : range[1];
    const [line, column] = positionOf(text, end);
    out.push({ line, column, text: shown });
  }
  return out;
}

/**
 * The titles the picker inserted since the last save. When a new saved revision arrives the
 * resolver's answer takes over for the references it covers.
 */
export interface InsertionRecord {
  note(reference: string, title: string): void;
  /**
   * Tell the record which saved answer is current. When it is a new revision, the picker
   * titles for the references that answer covers are dropped (the resolver speaks for them);
   * titles for references it does not cover, such as one inserted after that save began, stay.
   */
  sync(references: DocumentReferences | null): void;
  titles(): ReadonlyMap<string, string>;
}

export function createInsertionRecord(): InsertionRecord {
  let titles = new Map<string, string>();
  let revision: string | undefined;
  return {
    note(reference, title) {
      titles = new Map(titles).set(reference, title);
    },
    sync(references) {
      if (!references || references.revisionId === revision) return;
      revision = references.revisionId;
      const next = new Map(titles);
      for (const embed of references.embeds) next.delete(embed.reference);
      titles = next;
    },
    titles: () => titles,
  };
}
