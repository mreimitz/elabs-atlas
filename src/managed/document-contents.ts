/**
 * DG-184: what the reading view's contents panel lists and which entry it marks. Pure DOM
 * reading: unlike the PDF's contents (`printHeadings`), nothing here changes the page.
 */
import {
  plainWords,
  type MenuGroup,
  type WebMenu,
} from "./document-web/web-menu";

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/**
 * Sent (bubbling, cancelable) on a heading the contents panel goes to. A view that shows the
 * heading in its own way cancels it and does so: the pages view brings the heading to the top of
 * its desk at the zoom the reader chose (GitHub #15). Uncancelled, the panel scrolls the heading to the top itself.
 */
export const CONTENTS_GO_EVENT = "atlas:document-contents-go";

/**
 * Headings that are not the document's chapters: a heading only for screen readers (the
 * preview's own), a card's or figure's title, an embed's loading or error notice (the design
 * system's `StatePanel` draws its title as a heading), the paged view's cover and contents
 * page, and the Web view's document title (DG-372, RS-33 contract 3: an `h1` in the main hero,
 * which would otherwise rank above the chapters).
 */
const NOT_CONTENTS = [
  ".sr-only",
  "[data-card]",
  "figure",
  '[role="status"]',
  '[role="alert"]',
  '[data-slot="document-print-cover"]',
  '[data-slot="document-print-contents"]',
  '[data-slot="atlas-web-hero"] [data-part="title"]',
].join(", ");

export interface ContentsHeading {
  element: HTMLElement;
  /** 1 for a chapter, 2 for a section under it. */
  level: 1 | 2;
  text: string;
}

/**
 * The chapters and sections under `root`, in reading order: the headings of the two highest
 * levels the document uses (a document that starts at `##` lists `##` and `###`), each with its
 * words. Left out: the headings `NOT_CONTENTS` names and a heading with no text.
 */
export function contentsHeadings(root: ParentNode): ContentsHeading[] {
  const found: { element: HTMLElement; rank: number; text: string }[] = [];
  for (const element of Array.from(
    root.querySelectorAll<HTMLElement>(HEADINGS),
  )) {
    if (element.closest(NOT_CONTENTS)) continue;
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    found.push({ element, rank: Number(element.tagName.slice(1)), text });
  }
  const ranks = [...new Set(found.map((heading) => heading.rank))].sort(
    (a, b) => a - b,
  );
  const [top, next] = ranks;
  return found
    .filter((heading) => heading.rank === top || heading.rank === next)
    .map(({ element, rank, text }) => ({
      element,
      level: rank === top ? 1 : 2,
      text,
    }));
}

/** A chapter group's heading words (an include's group has none: its title is used). */
const wordsOf = (group: MenuGroup) => group.words ?? group.title;

/**
 * DG-284 (RS-24 §4, "Canonical heading index"): the contents of `root` as the document's own
 * heading index (`deriveWebMenu`, the one the Web section menu reads) lists them, so Contents
 * and the Web menu name the same chapters and sections at the same levels: a heading inside
 * columns or a band at its true level, a faq, hero, quote, callout, feature, internal or
 * guidance heading never, the title heading never, `::menu` renames and hides honoured, and a
 * whole-document include one chapter (its drawn passage, in every piece the pages split it
 * into) with its own chapters under it, never flattened. Each entry is the next drawn heading with its words, in order; an entry not drawn
 * (yet) is left out.
 */
export function indexedContents(
  root: ParentNode,
  menu: Pick<WebMenu, "groups">,
): ContentsHeading[] {
  const drawn = Array.from(root.querySelectorAll<HTMLElement>(HEADINGS)).filter(
    (element) => !element.closest(NOT_CONTENTS),
  );
  const passageOf = (element: Element) =>
    element.parentElement?.closest("[data-embed-offset]") ?? null;
  const own = drawn.filter((element) => passageOf(element) === null);
  const same = (element: Element, words: string) =>
    plainWords(element.textContent ?? "").toLowerCase() === words.toLowerCase();
  const found: ContentsHeading[] = [];
  let cursor = 0;
  /** The next own heading with `words`, from the cursor on. */
  const next = (words: string) => {
    for (let at = cursor; at < own.length; at++)
      if (same(own[at]!, words)) {
        cursor = at + 1;
        return own[at]!;
      }
    return null;
  };
  for (const group of menu.groups) {
    if (group.include !== undefined) {
      // The pages split a passage that runs over a page break into one piece per page, each
      // with the passage's offset: its chapters are in any of them, not only in the first.
      const pieces = Array.from(
        root.querySelectorAll<HTMLElement>(
          `[data-embed-offset="${group.offset}"]`,
        ),
      ).filter((element) => passageOf(element) === null);
      const passage = pieces[0];
      if (!passage) continue;
      found.push({ element: passage, level: 1, text: group.title });
      const inside = drawn.filter((element) => {
        const piece = passageOf(element);
        return piece !== null && pieces.includes(piece as HTMLElement);
      });
      let from = 0;
      for (const section of group.sections) {
        const at = inside.findIndex(
          (element, index) => index >= from && same(element, section.words),
        );
        if (at < 0) continue;
        from = at + 1;
        found.push({ element: inside[at]!, level: 2, text: section.title });
      }
      continue;
    }
    const chapter = next(wordsOf(group));
    if (chapter) found.push({ element: chapter, level: 1, text: group.title });
    for (const section of group.sections) {
      const heading = next(section.words);
      if (heading)
        found.push({ element: heading, level: 2, text: section.title });
    }
  }
  return found;
}

/** The reading line, below the top of the scrolled area (DG-248: below the section menu). */
export const READING_LINE = 24;

/** Where a clicked heading comes to rest, below the top of the scrolled area. */
export const HEADING_GAP = 16;

/** How long a clicked heading is held in place while the content above it settles. */
export const SETTLE_MS = 2500;

/** What the reader does to scroll the page: each ends a click's hold. */
export const READER_SCROLLS = ["wheel", "touchstart", "keydown", "pointerdown"];

/** Slack (px) so a heading scrolled exactly to the reading line counts as reached. */
const TOLERANCE = 2;

/**
 * The entry being read: the last heading whose top (`tops`, in reading order) has reached the
 * reading `line`, the first before any has, and the last once the reader is at the end (a short
 * last section never reaches the line). -1 without headings.
 */
export function currentHeading(
  tops: readonly number[],
  line: number,
  atEnd: boolean,
): number {
  if (tops.length === 0) return -1;
  if (atEnd) return tops.length - 1;
  let current = 0;
  tops.forEach((top, index) => {
    if (top <= line + TOLERANCE) current = index;
  });
  return current;
}

/** Whether `scroller` can scroll and is scrolled to its end. */
export function scrolledToEnd(scroller: Element): boolean {
  const { scrollTop, clientHeight, scrollHeight } = scroller;
  return (
    scrollHeight > clientHeight + TOLERANCE &&
    scrollTop + clientHeight >= scrollHeight - TOLERANCE
  );
}

/** Whether two heading lists name the same elements with the same words and levels. */
export function sameContents(
  a: readonly ContentsHeading[],
  b: readonly ContentsHeading[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (heading, index) =>
        heading.element === b[index]!.element &&
        heading.level === b[index]!.level &&
        heading.text === b[index]!.text,
    )
  );
}
