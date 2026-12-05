/**
 * DG-208 (owner decision 2026-10-27, 1) — where a document comment sits in the read view
 * (View mode, a reader's only view), the counterpart of the visual editor's
 * `document-editor/engine/comment-marks.ts` for the rendered Markdown. React-free; it reads the
 * rendered DOM and the document's text and never writes either.
 *
 * - A section is a heading's `{#id}` section, as the server counts it (`documentAnchorsOf`):
 *   from the heading to the next drawn heading, or to the end; the text before the first heading
 *   is the opening section (`OPENING_BLOCK_ID`) while the server counts it (words, a chart or a
 *   figure). A drawn heading is paired
 *   with the text's heading of the same words, in order (a heading the text does not hold, as a
 *   masked part head, is skipped).
 * - A quote is found by its words as the server finds it (`normalizeQuote`: letters and digits,
 *   lower-cased, every other run one space); the prefix and suffix break ties.
 * - The paged view lays the text out in one fragment per page (`proseParts`); only the text
 *   inside the fragments is the reader's (a page's running head and number are not).
 * - A chart's or a figure's text is not a reader's words (the server leaves a chart's CSV out of
 *   them), so the text inside a drawn picture (`svg`) is never indexed.
 * - DG-378: the Web reader draws what the text does not hold twice or at all: a footnote's copy
 *   in the lane beside its paragraph (`data-web-footnote-copy`; the note itself is the end list's)
 *   and the end matter (`data-web-end`: the assets, the folder's neighbours, the colophon). Their
 *   words are never indexed, so no anchor attaches to them.
 */
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import {
  documentAnchorsOf,
  normalizeQuote,
  OPENING_BLOCK_ID,
} from "../../server/managed/document-sections.mjs";
import {
  COMMENT_ANCHOR_LIMITS,
  OPENING_SECTION_LABEL,
} from "../document-editor/engine/comment-marks";
import {
  DOCUMENT_TARGET_LABELS,
  selectionLabel,
  shortText,
} from "../interaction/document-targets";
import type { DocumentAnchor } from "./model";

export interface PreviewSection {
  /** The heading's `{#id}`, or `OPENING_BLOCK_ID`. */
  id: string;
  /** The heading's words ("" for the opening section). */
  title: string;
  /** The drawn heading; null for the opening section. */
  heading: Element | null;
  /** The next drawn heading (it ends the section); null at the end of the text. */
  next: Element | null;
}

const HEADINGS = "h1, h2, h3, h4, h5, h6";
const PROSE = '[data-slot="documentation-prose"]';
/** Reader furniture is not authored text, including metadata beneath a promoted title. */
const NOT_TEXT = [
  "svg",
  "[data-web-footnote-copy]",
  "[data-web-end]",
  "[data-web-heading-anchor]",
  "[data-web-heading-status]",
  '[data-slot="atlas-web-hero"][data-variant="masthead"] :is([data-part="eyebrow"], [data-part="subtitle"], [data-part="strip"], [data-part="since"])',
].join(", ");

/**
 * The rendered text's fragments under `root`, in reading order: `root` itself when it is the
 * text (the web and continuous views), else the text's fragments inside it (the paged view's
 * sheets, one per page), else `root`.
 */
export function proseParts(root: Element): Element[] {
  if (root.matches(PROSE)) return [root];
  const parts = Array.from(root.querySelectorAll(PROSE)).filter(
    (part) => !part.parentElement?.closest(PROSE),
  );
  return parts.length > 0 ? parts : [root];
}
/** The elements a reader's text is laid out in: their text is apart from the next one's. */
const BLOCKS =
  "p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, figcaption, dt, dd, div, section";

interface SourceHeading {
  range: [number, number];
  id?: string | null;
  text?: string;
}

/** The sections of the rendered text `prose`, drawn from `text`, in reading order. */
export function previewSections(
  prose: Element,
  text: string,
): PreviewSection[] {
  let headings: SourceHeading[];
  try {
    const parsed = parseDocumentBody(text, documentBodyStart(text)) as {
      headings: SourceHeading[];
    };
    headings = [...parsed.headings].sort((a, b) => a.range[0] - b.range[0]);
  } catch {
    return [];
  }
  const paired: { element: Element; id: string | null; title: string }[] = [];
  let at = 0;
  const drawn = proseParts(prose).flatMap((part) =>
    Array.from(part.querySelectorAll(HEADINGS)),
  );
  for (const element of drawn) {
    const words = normalizeQuote(element.textContent ?? "");
    let k = at;
    while (
      k < headings.length &&
      normalizeQuote(headings[k]!.text ?? "") !== words
    )
      k++;
    if (k === headings.length) continue;
    const heading = headings[k]!;
    paired.push({
      element,
      id:
        typeof heading.id === "string" && heading.id !== "" ? heading.id : null,
      title: heading.text ?? element.textContent ?? "",
    });
    at = k + 1;
  }
  const sections: PreviewSection[] = [];
  const opening: PreviewSection = {
    id: OPENING_BLOCK_ID,
    title: "",
    heading: null,
    next: paired[0]?.element ?? null,
  };
  if (documentAnchorsOf(text).has(OPENING_BLOCK_ID)) sections.push(opening);
  const seen = new Set<string>();
  paired.forEach((heading, index) => {
    if (heading.id === null || seen.has(heading.id)) return;
    seen.add(heading.id);
    sections.push({
      id: heading.id,
      title: heading.title,
      heading: heading.element,
      next: paired[index + 1]?.element ?? null,
    });
  });
  return sections;
}

/** A section's extent in the rendered text. */
export function sectionRange(prose: Element, section: PreviewSection): Range {
  const parts = proseParts(prose);
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  const range = prose.ownerDocument.createRange();
  if (section.heading) range.setStartBefore(section.heading);
  else range.setStart(first, 0);
  if (section.next) range.setEndBefore(section.next);
  else range.setEnd(last, last.childNodes.length);
  return range;
}

/** A block thread's header, as the visual editor names it (`sectionLabel`). */
export function previewSectionLabel(section: PreviewSection): string {
  if (section.id === OPENING_BLOCK_ID) return OPENING_SECTION_LABEL;
  const text = shortText(section.title);
  return text ? `Section${DOCUMENT_TARGET_LABELS.separator}${text}` : "Section";
}

/**
 * The text nodes a reader reads inside `range` (none inside a drawn picture, a lane copy of a
 * footnote or the end matter).
 */
function textNodes(prose: Element, range: Range): Text[] {
  const found: Text[] = [];
  for (const part of proseParts(prose)) {
    const walker = prose.ownerDocument.createTreeWalker(
      part,
      4 /* SHOW_TEXT */,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      if (text.parentElement?.closest(NOT_TEXT)) continue;
      if (!range.intersectsNode(text)) continue;
      found.push(text);
    }
  }
  return found;
}

/** Where `range` starts and ends inside one of its text nodes. */
function bounds(range: Range, node: Text): [number, number] {
  const start = node === range.startContainer ? range.startOffset : 0;
  const end = node === range.endContainer ? range.endOffset : node.data.length;
  return [start, end];
}

const blockOf = (node: Text) => node.parentElement?.closest(BLOCKS) ?? null;

/** The text of `range` as a reader reads it: blocks apart by a space. */
export function readRange(prose: Element, range: Range): string {
  let out = "";
  let block: Element | null | undefined;
  for (const node of textNodes(prose, range)) {
    const own = blockOf(node);
    if (block !== undefined && own !== block) out += " ";
    block = own;
    const [start, end] = bounds(range, node);
    out += node.data.slice(start, end);
  }
  return out;
}

interface Index {
  text: string;
  at: { node: Text; start: number; end: number }[];
}

/** The normalized words of `range`, with the place in the DOM each character came from. */
function textIndex(prose: Element, range: Range): Index {
  let text = "";
  const at: Index["at"] = [];
  let last: Index["at"][number] | null = null;
  const space = () => {
    if (text === "" || text.endsWith(" ") || !last) return;
    text += " ";
    at.push(last);
  };
  let block: Element | null | undefined;
  for (const node of textNodes(prose, range)) {
    const own = blockOf(node);
    if (block !== undefined && own !== block) space();
    block = own;
    const [start, end] = bounds(range, node);
    let offset = start;
    for (const char of node.data.slice(start, end)) {
      const next = offset + char.length;
      const place = { node, start: offset, end: next };
      if (/[\p{L}\p{N}]/u.test(char)) {
        const lower = char.normalize("NFC").toLowerCase();
        text += lower;
        for (let unit = 0; unit < lower.length; unit += 1) at.push(place);
      } else {
        last = place;
        space();
      }
      last = place;
      offset = next;
    }
  }
  return { text, at };
}

/** Where a text anchor's quote is in its section now, or null when it is not there. */
export function locatePreviewQuote(
  prose: Element,
  section: PreviewSection,
  anchor: { quote: string; prefix?: string; suffix?: string },
): Range | null {
  const wanted = normalizeQuote(anchor.quote);
  if (wanted === "") return null;
  const index = textIndex(prose, sectionRange(prose, section));
  const before = anchor.prefix ? normalizeQuote(anchor.prefix) : "";
  const after = anchor.suffix ? normalizeQuote(anchor.suffix) : "";
  let best: { at: number; score: number } | null = null;
  for (
    let at = index.text.indexOf(wanted);
    at >= 0;
    at = index.text.indexOf(wanted, at + 1)
  ) {
    const score =
      (before !== "" && index.text.slice(0, at).trimEnd().endsWith(before)
        ? 1
        : 0) +
      (after !== "" &&
      index.text
        .slice(at + wanted.length)
        .trimStart()
        .startsWith(after)
        ? 1
        : 0);
    if (!best || score > best.score) best = { at, score };
  }
  if (!best) return null;
  const first = index.at[best.at]!;
  const last = index.at[best.at + wanted.length - 1]!;
  const range = prose.ownerDocument.createRange();
  range.setStart(first.node, first.start);
  range.setEnd(last.node, last.end);
  return range;
}

/** The section a DOM point is in, or null outside every section. */
export function previewSectionAt(
  prose: Element,
  sections: readonly PreviewSection[],
  node: Node,
  offset = 0,
): PreviewSection | null {
  if (!prose.contains(node)) return null;
  for (const section of sections) {
    try {
      if (sectionRange(prose, section).comparePoint(node, offset) === 0)
        return section;
    } catch {
      // A point the range cannot compare (another tree): not in this section.
    }
  }
  return null;
}

const lastChars = (text: string, count: number) =>
  [...text].slice(-count).join("");
const firstChars = (text: string, count: number) =>
  [...text].slice(0, count).join("");

/**
 * The text anchor of a selection in the read view: the passage inside the section it starts in
 * (cut at the section's end), with up to 64 characters of the text around it, as the visual
 * editor makes it (`anchorOfSelection`). Null outside every section or without words.
 */
export function previewAnchorOfSelection(
  prose: Element,
  text: string,
  selection: Range,
): { anchor: DocumentAnchor; label: string } | null {
  if (selection.collapsed) return null;
  const sections = previewSections(prose, text);
  const section =
    previewSectionAt(
      prose,
      sections,
      selection.startContainer,
      selection.startOffset,
    ) ??
    sections.find((s) => {
      const range = sectionRange(prose, s);
      return (
        selection.compareBoundaryPoints(Range.START_TO_START, range) <= 0 &&
        selection.compareBoundaryPoints(Range.END_TO_START, range) > 0
      );
    }) ??
    null;
  if (!section) return null;
  const whole = sectionRange(prose, section);
  const clipped = selection.cloneRange();
  if (clipped.compareBoundaryPoints(Range.START_TO_START, whole) < 0)
    clipped.setStart(whole.startContainer, whole.startOffset);
  if (clipped.compareBoundaryPoints(Range.END_TO_END, whole) > 0)
    clipped.setEnd(whole.endContainer, whole.endOffset);
  if (clipped.collapsed) return null;
  const read = readRange(prose, clipped);
  const quote = firstChars(read.trim(), COMMENT_ANCHOR_LIMITS.quoteChars);
  if (normalizeQuote(quote) === "") return null;
  const head = whole.cloneRange();
  head.setEnd(clipped.startContainer, clipped.startOffset);
  const tail = whole.cloneRange();
  tail.setStart(clipped.endContainer, clipped.endOffset);
  const prefix = lastChars(
    readRange(prose, head).replace(/\s+$/u, " "),
    COMMENT_ANCHOR_LIMITS.contextChars,
  ).replace(/\0/g, "");
  const suffix = firstChars(
    readRange(prose, tail).replace(/^\s+/u, " "),
    COMMENT_ANCHOR_LIMITS.contextChars,
  ).replace(/\0/g, "");
  return {
    anchor: {
      kind: "text",
      blockId: section.id,
      quote: quote.replace(/\0/g, ""),
      ...(prefix.trim() ? { prefix } : {}),
      ...(suffix.trim() ? { suffix } : {}),
    },
    label: selectionLabel(read),
  };
}
