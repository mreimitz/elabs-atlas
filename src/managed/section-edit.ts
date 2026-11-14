/**
 * DG-254 (RS-20 contract §9): editing one section of a Markdown document. Pure: no React, no
 * Monaco, no I/O.
 *
 * A section is a heading through the line before the next heading of the same or higher level
 * in the same container, else to the end of that container, of the research bundle's topic or
 * part holding it, or of the text: DG-142's `sectionRange` rule, which `ws/<doc>#section:<id>`
 * links use too. A section edit starts with `openSection`, which runs `addHeadingIds` so that
 * every boundary has an id, and keeps the section as two ids (`SectionAnchor`): its own
 * heading's and the heading that ends it (none when it runs to the end of its container, part
 * or text). Where the section lies is computed from those ids each time it is needed
 * (`sectionSpan`), never kept as offsets: a save that gives an earlier heading its id, or a
 * newer revision of the text, moves every offset after it.
 *
 * Every settled change of the slice is written back by replacing exactly the section's stretch
 * (`writeSection`); every character before and after it stays as it was. The front matter is
 * never part of a slice, and a write that would make the slice into front matter (a slice at
 * the very top of a text without front matter that starts with `---`) is refused. A slice that
 * no longer starts with its heading, or whose ids no longer find it, is written back once and
 * then has no anchor: the caller returns to editing the whole document.
 */
import {
  addHeadingIds,
  documentBodyStart,
  parseDocumentBody,
  type ParsedDocumentBody,
} from "../../server/managed/document-references.mjs";

/** The two ids a section is found by. */
export interface SectionAnchor {
  /** The section heading's own id. */
  readonly id: string;
  /**
   * The id of the heading the section ends before: the next heading of the same or higher
   * level in the same container. Null when the section runs to the end of its container, its
   * research bundle part, or the text.
   */
  readonly until: string | null;
}

/** Where a section lies in a text: `text.slice(start, end)` is its slice. */
export interface SectionSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Which heading a section edit opens: by its id, or by where it starts in the text (the section
 * menu's `offset`, or the start of its line).
 */
export type SectionTarget = { id: string } | { offset: number };

/**
 * How a section edit gives every heading its id: the text as its next save sends it (the page's
 * `prepareMarkdownForSave`), which adds ids and changes nothing else.
 */
export type PrepareIds = (text: string) => string;

type Parsed = Pick<ParsedDocumentBody, "headings" | "directives" | "parts">;
type ParsedHeading = Parsed["headings"][number];

const lineStartOf = (text: string, at: number) =>
  at <= 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;

function parse(text: string): Parsed {
  return parseDocumentBody(text, documentBodyStart(text));
}

/** The one heading of `parsed` whose id is `id`; null when none has it or more than one does. */
function onlyHeading(parsed: Parsed, id: string): ParsedHeading | null {
  let found: ParsedHeading | null = null;
  for (const heading of parsed.headings) {
    if (heading.id !== id) continue;
    if (found) return null;
    found = heading;
  }
  return found;
}

/**
 * Where the stretch holding `heading` ends: its container's closing line, else the end of the
 * research bundle's topic or part that holds it (DG-146), else the end of the text.
 */
function stretchEnd(text: string, parsed: Parsed, heading: ParsedHeading) {
  let end =
    heading.parent === undefined
      ? text.length
      : (parsed.directives[heading.parent]?.bodyRange?.[1] ?? text.length);
  const parts = parsed.parts ?? [];
  if (parts.length > 0) {
    const at = heading.range[0];
    let holder = -1;
    for (let k = 0; k < parts.length && parts[k]!.start <= at; k++) holder = k;
    end = Math.min(end, holder === -1 ? parts[0]!.start : parts[holder]!.end);
  }
  return end;
}

/**
 * The span of the section `anchor` names in `text`, computed from its ids; null when either id
 * is missing or written more than once, or the closing heading is not after the section's own
 * heading in the same container.
 */
export function sectionSpan(
  text: string,
  anchor: SectionAnchor,
  parsed: Parsed = parse(text),
): SectionSpan | null {
  const heading = onlyHeading(parsed, anchor.id);
  if (!heading) return null;
  const start = Math.max(
    documentBodyStart(text),
    lineStartOf(text, heading.range[0]),
  );
  const limit = stretchEnd(text, parsed, heading);
  if (anchor.until === null) return { start, end: limit };
  const until = onlyHeading(parsed, anchor.until);
  if (
    !until ||
    until.parent !== heading.parent ||
    until.range[0] <= heading.range[0] ||
    until.range[0] >= limit
  )
    return null;
  return { start, end: lineStartOf(text, until.range[0]) };
}

/**
 * The anchor of the section that starts with `heading`, as DG-142's rule cuts it; null when the
 * heading or the heading that ends the section has no id written once.
 */
function anchorOf(
  text: string,
  parsed: Parsed,
  heading: ParsedHeading,
): SectionAnchor | null {
  if (heading.id === null || onlyHeading(parsed, heading.id) !== heading)
    return null;
  const limit = stretchEnd(text, parsed, heading);
  const from = parsed.headings.indexOf(heading);
  for (const next of parsed.headings.slice(from + 1)) {
    if (next.range[0] >= limit) break;
    if (next.parent === heading.parent && next.level <= heading.level) {
      if (next.id === null || onlyHeading(parsed, next.id) !== next)
        return null;
      return { id: heading.id, until: next.id };
    }
  }
  return { id: heading.id, until: null };
}

/** A section edit as it starts: the text with every heading's id, and the section's anchor. */
export interface OpenedSection {
  /** The text after `addHeadingIds`: every character as before, ids added to headings. */
  readonly text: string;
  readonly anchor: SectionAnchor;
}

/**
 * Starts a section edit of `target` in `text`: gives every heading without one an id (`prepare`,
 * `addHeadingIds` by default), then names the section by its heading's and its closing
 * heading's ids. Null when `text` has no such heading, the ids changed which headings the text
 * has, or an id is written twice.
 */
export function openSection(
  text: string,
  target: SectionTarget,
  prepare: PrepareIds = (plain) => addHeadingIds(plain).text,
): OpenedSection | null {
  const before = parse(text);
  const index =
    "id" in target
      ? before.headings.findIndex((heading) => heading.id === target.id)
      : before.headings.findIndex(
          (heading) =>
            heading.range[0] === target.offset ||
            lineStartOf(text, heading.range[0]) === target.offset,
        );
  if (index === -1) return null;
  // Ids are added and nothing else: the headings stay the same, in the same order.
  const prepared = prepare(text);
  const parsed = parse(prepared);
  const heading = parsed.headings[index];
  if (
    !heading ||
    parsed.headings.length !== before.headings.length ||
    heading.level !== before.headings[index]!.level
  )
    return null;
  const anchor = anchorOf(prepared, parsed, heading);
  return anchor ? { text: prepared, anchor } : null;
}

/** The slice of the section `anchor` names, or null when its ids no longer find it. */
export function sectionText(
  text: string,
  anchor: SectionAnchor,
): string | null {
  const span = sectionSpan(text, anchor);
  return span ? text.slice(span.start, span.end) : null;
}

/** The line ending `text` uses right before `at` (LF when none). */
function lineEndingBefore(text: string, at: number): string {
  return at >= 2 && text.slice(at - 2, at) === "\r\n" ? "\r\n" : "\n";
}

/** What a write-back gives. */
export type SectionWrite =
  /**
   * Written: `text` is the whole text with the slice in place of the section, and `anchor` names
   * the section in it (null: the slice no longer starts with a heading its ids find; edit the
   * whole document from now on).
   */
  | {
      readonly kind: "written";
      readonly text: string;
      readonly anchor: SectionAnchor | null;
    }
  /** The section's ids no longer find it in `text`: nothing was written. */
  | { readonly kind: "lost" }
  /** The slice would have changed the front matter: nothing was written. */
  | { readonly kind: "front-matter" };

/**
 * Writes `slice` back over the section `anchor` names in `text`, where its ids find it now. Every
 * character before and after the section stays as it was. A slice followed by more text always
 * ends with a line break (the one the section had), so the heading after it stays a heading.
 */
export function writeSection(
  text: string,
  anchor: SectionAnchor,
  slice: string,
): SectionWrite {
  const span = sectionSpan(text, anchor);
  if (!span) return { kind: "lost" };
  let written = slice;
  if (span.end < text.length && written !== "" && !written.endsWith("\n"))
    written += lineEndingBefore(text, span.end);
  const next = text.slice(0, span.start) + written + text.slice(span.end);
  // Front matter is read-only: the text before the body stays exactly as it was.
  const bodyStart = documentBodyStart(text);
  if (
    documentBodyStart(next) !== bodyStart ||
    next.slice(0, bodyStart) !== text.slice(0, bodyStart)
  )
    return { kind: "front-matter" };
  // The section's ids, read again from the new text: its heading's may have been retyped.
  const parsed = parse(next);
  const end = span.start + written.length;
  const heading = parsed.headings.find(
    (candidate) => candidate.range[0] >= span.start,
  );
  const fresh =
    heading &&
    heading.range[0] < end &&
    lineStartOf(next, heading.range[0]) === span.start &&
    heading.id !== null
      ? { id: heading.id, until: anchor.until }
      : null;
  const found = fresh ? sectionSpan(next, fresh, parsed) : null;
  const kept =
    found !== null && found.start === span.start && found.end === end;
  return { kind: "written", text: next, anchor: kept ? fresh : null };
}

/** What one change of the editor's whole text did to the section being edited. */
export type SectionChange =
  /**
   * Only the slice changed: `anchor` names the section in the new text (null: the slice no longer
   * starts with a heading its ids find; edit the whole document from now on).
   */
  | { readonly kind: "inside"; readonly anchor: SectionAnchor | null }
  /** Text before or after the slice changed, or the front matter would have: to be taken back. */
  | { readonly kind: "outside" }
  /** The section's ids no longer find it in the text before the change. */
  | { readonly kind: "lost" };

/**
 * Whether the change from `before` to `after` (the whole text, as the editor holds it) replaced
 * only the slice of the section `anchor` names: exactly what `writeSection` writes for the new
 * slice, every character before and after the section as it was.
 */
export function sectionChange(
  before: string,
  anchor: SectionAnchor,
  after: string,
): SectionChange {
  const span = sectionSpan(before, anchor);
  if (!span) return { kind: "lost" };
  const tail = before.length - span.end;
  if (
    after.length < span.start + tail ||
    after.slice(0, span.start) !== before.slice(0, span.start) ||
    after.slice(after.length - tail) !== before.slice(span.end)
  )
    return { kind: "outside" };
  const written = writeSection(
    before,
    anchor,
    after.slice(span.start, after.length - tail),
  );
  if (written.kind !== "written" || written.text !== after)
    return { kind: "outside" };
  return { kind: "inside", anchor: written.anchor };
}

/** One step of the editor's breadcrumb. */
export interface SectionCrumb {
  /** The heading's words, or the document's name for the first step. */
  readonly title: string;
  /** The heading's id; null for the document. */
  readonly id: string | null;
}

/**
 * The breadcrumb of the section `anchor` names (*Document › Chapter › Section*): the document,
 * then each heading that holds the section's heading in the text (the nearest heading above it
 * of each lower level, in the same container, down to `fromLevel`: a document's title heading is
 * the document itself), then the section's own heading. Empty when the anchor no longer finds the
 * section.
 */
export function sectionTrail(
  text: string,
  anchor: SectionAnchor,
  documentName: string,
  fromLevel = 1,
  titleOf: (heading: ParsedHeading) => string = (heading) => heading.text,
): SectionCrumb[] {
  const parsed = parse(text);
  const heading = onlyHeading(parsed, anchor.id);
  if (!heading) return [];
  const holders: ParsedHeading[] = [];
  let level = heading.level;
  const from = parsed.headings.indexOf(heading);
  for (let k = from - 1; k >= 0 && level > 1; k--) {
    const above = parsed.headings[k]!;
    if (above.parent !== heading.parent || above.level >= level) continue;
    if (above.level < fromLevel) break;
    holders.unshift(above);
    level = above.level;
  }
  return [
    { title: documentName, id: null },
    ...[...holders, heading].map((h) => ({ title: titleOf(h), id: h.id })),
  ];
}
