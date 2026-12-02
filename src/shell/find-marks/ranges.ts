/**
 * DG-484 step 6 (RS-38 contract 4 section 6a): the text ranges a destination marks. Pure: for
 * a root element and the question's folded words, every stretch of text whose folded form
 * (`normalizeText`, the search's own folding) holds a word, in document order. Neighbouring
 * marks that only whitespace separates join into one, as the modal's marks do (contract 4
 * section 5). Nothing is written into the DOM: the ranges are only read, and drawn by the CSS
 * Custom Highlight API (`use-find-marks.ts`), so an editor's content, its undo and saving are
 * untouched. A word is matched inside one text node; one split across elements is not found.
 *
 * DG-520: an open shadow root (a story's slide draws its scene there, `slide-view.tsx`) is part
 * of the asset: its text is marked at its host's place, before the host's own children.
 */
import { normalizeText } from "../../spec/search-fields";

/**
 * Parts never marked: fields and editors' own text areas, code that is not text, the asset bar
 * (the asset's name is not a finding), Monaco (its lines are redrawn as it scrolls), and any
 * part marked `data-find-skip`.
 */
export const FIND_SKIP =
  "script, style, noscript, template, textarea, input, select, [hidden], [data-find-skip], [data-asset-bar], .monaco-editor";

/** `NodeFilter.SHOW_TEXT`, `FILTER_ACCEPT`, `FILTER_REJECT` (no DOM globals needed). */
const SHOW_TEXT = 0x4;
const SHOW_ELEMENT = 0x1;
const ACCEPT = 1;
const REJECT = 2;
const SKIP = 3;

interface Span {
  start: number;
  end: number;
}

/**
 * The folded text of `text`, with, for each folded code unit, the original span it came from: a
 * character whose folding is longer or shorter than itself maps back as a whole.
 */
function foldWithMap(text: string): { folded: string; from: Span[] } {
  let folded = "";
  const from: Span[] = [];
  let at = 0;
  for (const char of text) {
    const end = at + char.length;
    const part = normalizeText(char);
    for (let i = 0; i < part.length; i++) from.push({ start: at, end });
    folded += part;
    at = end;
  }
  return { folded, from };
}

/** The spans of `text` (original offsets) whose folded form holds one of `words`. */
function spansOf(text: string, words: readonly string[]): Span[] {
  const { folded, from } = foldWithMap(text);
  const spans: Span[] = [];
  for (const word of words) {
    if (word === "") continue;
    let index = folded.indexOf(word);
    while (index >= 0) {
      const first = from[index];
      const last = from[index + word.length - 1];
      if (first && last) spans.push({ start: first.start, end: last.end });
      index = folded.indexOf(word, index + word.length);
    }
  }
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  const joined: Span[] = [];
  for (const span of spans) {
    const previous = joined.at(-1);
    if (
      previous &&
      (span.start <= previous.end ||
        /^\s*$/.test(text.slice(previous.end, span.start)))
    )
      previous.end = Math.max(previous.end, span.end);
    else joined.push({ ...span });
  }
  return joined;
}

/** The element above `element`, across a shadow root's boundary to its host (DG-520). */
export function parentAcross(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const parent = element.parentNode as (Node & { host?: Element }) | null;
  return parent?.host ?? null;
}

/** Every open shadow root under `root`, nested ones included (DG-520). */
export function openShadowRoots(root: Element): ShadowRoot[] {
  const found: ShadowRoot[] = [];
  const visit = (scope: Element | ShadowRoot) => {
    for (const element of scope.querySelectorAll("*"))
      if (element.shadowRoot) {
        found.push(element.shadowRoot);
        visit(element.shadowRoot);
      }
  };
  if (root.shadowRoot) {
    found.push(root.shadowRoot);
    visit(root.shadowRoot);
  }
  visit(root);
  return found;
}

/**
 * Whether `range` sits inside a part of `root` hidden with `visibility: hidden`, even where an
 * element below shows itself again (a diagram keeps a hidden canvas that measures its nodes, and
 * those nodes set `visibility: visible` on themselves; nobody sees them). `cache` keeps each
 * element's answer for one pass over the ranges.
 */
export function hiddenInside(
  range: Range,
  root: Element,
  view: { getComputedStyle(element: Element): { visibility: string } },
  cache: Map<Element, boolean>,
): boolean {
  const node = range.startContainer;
  const start = node.nodeType === 1 ? (node as Element) : node.parentElement;
  const walked: Element[] = [];
  let hidden = false;
  for (let element = start; element && element !== root;) {
    const known = cache.get(element);
    if (known !== undefined) {
      hidden = known;
      break;
    }
    walked.push(element);
    if (view.getComputedStyle(element).visibility === "hidden") {
      hidden = true;
      break;
    }
    element = parentAcross(element);
  }
  for (const element of walked) cache.set(element, hidden);
  return hidden;
}

/**
 * The ranges under `root` whose folded text holds one of `words`, in document order; an open
 * shadow root's text comes at its host's place (DG-520).
 */
export function findRanges(
  root: Element,
  words: readonly string[],
  skip: string = FIND_SKIP,
): Range[] {
  const wanted = words.filter((word) => word !== "");
  const doc = root.ownerDocument;
  if (wanted.length === 0 || !doc) return [];
  const ranges: Range[] = [];
  const walk = (scope: Element | ShadowRoot) => {
    const walker = doc.createTreeWalker(scope, SHOW_TEXT | SHOW_ELEMENT, {
      acceptNode(node) {
        if (node.nodeType !== 1) return ACCEPT;
        if ((node as Element).matches(skip)) return REJECT;
        // A shadow host is handed to the loop, which walks its shadow root.
        return (node as Element).shadowRoot ? ACCEPT : SKIP;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === 1) {
        const shadow = (node as Element).shadowRoot;
        if (shadow) walk(shadow);
        continue;
      }
      const text = node.nodeValue ?? "";
      if (text.trim() === "") continue;
      // Most text holds none of the words: pass it over before its offset map is built.
      const folded = normalizeText(text);
      if (!wanted.some((word) => folded.includes(word))) continue;
      for (const span of spansOf(text, wanted)) {
        const range = doc.createRange();
        range.setStart(node, span.start);
        range.setEnd(node, span.end);
        ranges.push(range);
      }
    }
  };
  if (root.shadowRoot) walk(root.shadowRoot);
  walk(root);
  return ranges;
}

/**
 * The part of the asset a route names: a section (its drawn heading, in `root`), or a focused
 * element (its drawn nodes).
 */
export type FindTarget =
  { heading: Element; root: Element } | { elements: readonly Element[] };

/** `Node.DOCUMENT_POSITION_PRECEDING` and `_FOLLOWING` (no DOM globals needed). */
const PRECEDING = 0x2;
const FOLLOWING = 0x4;

/** A heading's level (1 to 6), or null for any other element. */
function headingLevel(element: Element): number | null {
  const match = /^H([1-6])$/.exec(element.tagName.toUpperCase());
  return match ? Number(match[1]) : null;
}

/**
 * The heading that ends `heading`'s section: the next heading of its level or above, after it
 * in `root`; null when the section runs to the end.
 */
function sectionEnd(heading: Element, root: Element): Element | null {
  const level = headingLevel(heading) ?? 6;
  for (const next of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (
      next === heading ||
      !(heading.compareDocumentPosition(next) & FOLLOWING)
    )
      continue;
    if (heading.contains(next)) continue;
    if ((headingLevel(next) ?? 6) <= level) return next;
  }
  return null;
}

/** Whether `range` starts inside `target`: in a section's span, or in one of the element's nodes. */
export function inTarget(range: Range, target: FindTarget): boolean {
  const node = range.startContainer;
  if ("elements" in target)
    return target.elements.some((element) => element.contains(node));
  const { heading, root } = target;
  if (heading !== node && !(heading.compareDocumentPosition(node) & FOLLOWING))
    return false;
  const end = sectionEnd(heading, root);
  return end === null || Boolean(end.compareDocumentPosition(node) & PRECEDING);
}

/**
 * The finding a landing makes current (contract 4 section 6a, "the first finding is the part the
 * row shows"): the first inside the route's target, else the first in view, else the first.
 */
export function landingIndex(
  ranges: readonly Range[],
  target: FindTarget | null,
  inView: (range: Range) => boolean,
): number {
  if (target) {
    const inside = ranges.findIndex((range) => inTarget(range, target));
    if (inside >= 0) return inside;
  }
  const shown = ranges.findIndex(inView);
  return shown >= 0 ? shown : 0;
}
