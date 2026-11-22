/**
 * DG-284 (RS-24 §4, "Reader anchors"): the place a person reads, kept when the document's view
 * changes between Web and Pages and when its tab is left and opened again.
 *
 * The anchor is taken from the first readable block that reaches below the view's sticky chrome
 * (`anchorAt`): which block it is (its kind, its first words and how many blocks before it read
 * the same, inside which include), how far into it the reading line is (`fractionalOffset`), and
 * the headings before it. The views draw no heading ids (DG-137), so a heading is known the same
 * way, by its words and occurrence; `headingId` is that identity. After the other view has laid
 * itself out (Pages: once the pagination is ready, before it paints, so the cover never shows
 * first) the same block is brought to the reading line (`placeOf`). When the block is gone, the
 * nearest heading before it that is still drawn is used; when none is, the document's start
 * (Overview), announced once.
 *
 * In memory only (owner decision Q11): nothing is stored in the account or written into the
 * document by reading it. An explicit deep link (the address names a section) wins over a kept
 * place.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { READER_SCROLLS, READING_LINE, SETTLE_MS } from "./document-contents";

/** One readable block of a drawn view, its box relative to the top of the scrolled area. */
export interface Landmark {
  /** "h" for a heading, "b" for any other readable block. */
  kind: "h" | "b";
  /** The block's identity in the drawn text (`landmarkKey`), the same in Web and Pages. */
  key: string;
  top: number;
  height: number;
}

export interface ReadingAnchor {
  documentId: string;
  revisionId: string | null;
  /** The include the block is drawn in (its directive's offset), or null for the text's own. */
  includeInstance: string | null;
  /** The nearest heading at or before the block (its identity, see the module comment). */
  headingId: string | null;
  blockKey: string;
  /** How far into the block the reading line was, 0 (its top) to 1 (its bottom). */
  fractionalOffset: number;
  /** The headings before the block, nearest first: where to go when the block is gone. */
  before: string[];
  /** The section the address named when the place was taken (a deep link). */
  section?: string;
}

export const READING_ANCHOR_LABELS = {
  overview:
    "The place you were reading is no longer in this document. Showing it from the start.",
} as const;

/** A block's identity: its include, kind, first words and occurrence among the same. */
export function landmarkKey(
  include: string | null,
  kind: "h" | "b",
  text: string,
  nth: number,
): string {
  return `${include ?? ""}|${kind}|${text}|${nth}`;
}

const includeOf = (key: string): string | null => {
  const include = key.slice(0, key.indexOf("|"));
  return include === "" ? null : include;
};

/**
 * The anchor of a view whose blocks are `marks` (in reading order) with its reading line at
 * `line` px below the top of the scrolled area: the first block whose bottom reaches below the
 * line. Null without blocks.
 */
export function anchorAt(
  marks: readonly Landmark[],
  line: number,
): Omit<ReadingAnchor, "documentId" | "revisionId" | "section"> | null {
  if (marks.length === 0) return null;
  let at = marks.findIndex((mark) => mark.top + mark.height > line);
  if (at < 0) at = marks.length - 1;
  const block = marks[at]!;
  const before = marks
    .slice(0, at + 1)
    .filter((mark) => mark.kind === "h")
    .map((mark) => mark.key)
    .reverse();
  const fraction = block.height > 0 ? (line - block.top) / block.height : 0;
  return {
    includeInstance: includeOf(block.key),
    headingId: before[0] ?? null,
    blockKey: block.key,
    fractionalOffset: Math.min(1, Math.max(0, fraction)),
    before,
  };
}

/**
 * Where `anchor` is among `marks`: the px (from the top of the scrolled area) to bring to the
 * reading line, and how it was found. `overview`: neither the block nor any heading before it
 * is drawn, so the view goes to its start.
 */
export function placeOf(
  anchor: Pick<ReadingAnchor, "blockKey" | "fractionalOffset" | "before">,
  marks: readonly Landmark[],
): { top: number | null; found: "block" | "heading" | "overview" } {
  const block = marks.find((mark) => mark.key === anchor.blockKey);
  if (block)
    return {
      top: block.top + anchor.fractionalOffset * block.height,
      found: "block",
    };
  for (const key of anchor.before) {
    const heading = marks.find((mark) => mark.kind === "h" && mark.key === key);
    if (heading) return { top: heading.top, found: "heading" };
  }
  return { top: null, found: "overview" };
}

const READABLE =
  "h1, h2, h3, h4, h5, h6, p, li, pre, table, figure, blockquote";
const HEADING = /^H[1-6]$/;
/**
 * Never a reading place: the Web menu and (DG-375) the outline rail, text only for screen
 * readers, notices, the cover.
 */
const NOT_READABLE = [
  '[data-slot="web-section-menu"]',
  '[data-slot="web-outline"]',
  ".sr-only",
  '[aria-hidden="true"]',
  '[role="status"]',
  '[role="alert"]',
  '[data-slot="document-print-cover"]',
  '[data-slot="document-print-contents"]',
].join(", ");

const words = (element: Element) =>
  (element.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 80);

/**
 * The readable blocks drawn in `scroller`, in reading order. A block inside another readable
 * block counts as that block (a list item's paragraph), headings always count on their own,
 * and a block Paged.js continued from the page before (`data-split-from`) is the same block.
 */
export function landmarksOf(scroller: HTMLElement): Landmark[] {
  const box = scroller.getBoundingClientRect();
  const counts = new Map<string, number>();
  const marks: Landmark[] = [];
  for (const element of Array.from(
    scroller.querySelectorAll<HTMLElement>(READABLE),
  )) {
    const heading = HEADING.test(element.tagName);
    if (element.closest(NOT_READABLE)) continue;
    if (element.hasAttribute("data-split-from")) continue;
    if (!heading && element.parentElement?.closest(READABLE)) continue;
    const rect = element.getBoundingClientRect();
    if (rect.height === 0 && rect.width === 0) continue;
    const text = words(element);
    if (!text) continue;
    const include =
      element
        .closest("[data-embed-offset]")
        ?.getAttribute("data-embed-offset") ?? null;
    const kind = heading ? "h" : "b";
    const base = `${include ?? ""}|${kind}|${text}`;
    const nth = counts.get(base) ?? 0;
    counts.set(base, nth + 1);
    marks.push({
      kind,
      key: landmarkKey(include, kind, text, nth),
      top: rect.top - box.top,
      height: rect.height,
    });
  }
  return marks;
}

/** The kept places, by document id (memory only, Q11). */
const anchors = new Map<string, ReadingAnchor>();

/** For tests and sign-out: forget every kept place. */
export function forgetReadingAnchors(): void {
  anchors.clear();
}

/** The reading line of `scroller`: below its sticky Web section menu, if it has one. */
function readingLine(scroller: HTMLElement): number {
  const menu = scroller.querySelector<HTMLElement>(
    '[data-slot="web-section-menu"]',
  );
  const chrome = menu
    ? menu.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top
    : 0;
  return Math.max(0, chrome) + READING_LINE;
}

/**
 * Keeps the reading place of the view scrolled in `scroller` for `documentId`, and brings a
 * kept place back once the view is `ready` (laid out). Returns the announcement to show in a
 * polite live region ("" when there is none).
 */
export function useReadingAnchor(
  scroller: RefObject<HTMLElement | null>,
  {
    documentId,
    revisionId,
    ready,
    section,
  }: {
    documentId: string | null;
    revisionId: string | null;
    ready: boolean;
    /** The section an address names (a deep link), if any. */
    section?: string;
  },
): string {
  const [announcement, setAnnouncement] = useState("");
  // While a kept place is being brought back (and held while the view settles), the view's own
  // scrolling is not the reader's: nothing is taken from it.
  const holding = useRef(false);
  const current = useRef({ documentId, revisionId, section, ready });
  current.current = { documentId, revisionId, section, ready };

  /** Takes the place of the view as it is drawn now, for `id` (the document it shows). */
  const take = (id: string) => {
    const element = scroller.current;
    // A view not laid out yet (Pages paginating) is not where the reader is.
    if (!element || holding.current || !current.current.ready) return;
    const found = anchorAt(landmarksOf(element), readingLine(element));
    const { revisionId: revision, section: named } = current.current;
    if (found)
      anchors.set(id, {
        ...found,
        documentId: id,
        revisionId: revision,
        ...(named !== undefined ? { section: named } : {}),
      });
  };

  // Taken as the reader scrolls (once a frame) and once more as the view goes.
  useEffect(() => {
    const element = scroller.current;
    if (!element || !documentId) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        take(documentId);
      });
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
    // `take` reads the latest options from a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, documentId]);
  useLayoutEffect(() => {
    if (!documentId) return;
    // Leaving (or showing another document): the view is still drawn here, so its place is
    // taken as it is now, for the document it showed.
    return () => take(documentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  // Brought back before the laid-out view paints, then held while it settles (pictures and
  // includes arriving move the text) until the reader scrolls.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !documentId || !ready) return;
    const kept = anchors.get(documentId);
    if (!kept) return;
    if (section !== undefined && section !== kept.section) return;
    const place = () => {
      const found = placeOf(kept, landmarksOf(element));
      if (found.top === null) element.scrollTop = 0;
      else element.scrollTop += found.top - readingLine(element);
      return found.found;
    };
    holding.current = true;
    const found = place();
    if (found === "overview") setAnnouncement(READING_ANCHOR_LABELS.overview);
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      holding.current = false;
      observer.disconnect();
      clearTimeout(timer);
      for (const name of READER_SCROLLS) element.removeEventListener(name, end);
    };
    const observer = new ResizeObserver(() => {
      if (!done) place();
    });
    for (const child of Array.from(element.children)) observer.observe(child);
    const timer = setTimeout(end, SETTLE_MS);
    for (const name of READER_SCROLLS)
      element.addEventListener(name, end, { passive: true });
    return end;
    // `section` is read when the view becomes ready, not followed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, documentId, ready]);

  return announcement;
}
