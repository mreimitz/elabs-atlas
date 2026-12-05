/**
 * DG-375 (RS-33 contract 3 §3, decision D3): the outline rail's model, read from the section menu
 * that exists (`deriveWebMenu`): its groups are the chapters, numbered `01`, `02` in order (an
 * included document is a chapter, as in the menu), each with its sections. The document's title
 * (`menu.root`) is never an entry of the rail; the narrow Contents control alone names it.
 *
 * A stop is one place the outline goes: a chapter, then its sections, in reading order (the
 * order the menu lists them). Which stop is being read is the last listed heading above the
 * reading line, 140 px under the app header (the top of the reading pane); a heading the outline
 * does not list counts as the listed heading before it, which falls out of measuring the listed
 * headings only (`readingStop`). The open chapter is the one that holds that stop; only its
 * sections are shown. Cases: `tests/fixtures/document-reader/outline/outline.expected.json`.
 *
 * Every chapter carries a `changed` state, "changed since your last visit" (DG-379): the rail
 * draws one dot on a chapter that holds a change (`since-visit.tsx`, `changedChapters`).
 */
import { minutesLeft } from "./reading-time";
import type { MenuGroup, MenuSection, WebMenu } from "./web-menu";

/** The outline's strings, in one place (`conventions/i18n-strings`). */
export const OUTLINE_LABELS = {
  nav: "Contents",
  contents: "Contents",
  sections: "Sections",
  figures: "Figures",
  tabs: "Outline",
  editSection: "Edit this section",
  entryMenu: (title: string) => `Actions for ${title}`,
  read: (percent: number) => `${percent}% read`,
  left: (minutes: number) => `${minutes} min left`,
  done: "done",
} as const;

/** The reading line, below the top of the reading pane (contract 3 §3, "Current"). */
export const OUTLINE_READING_LINE = 140;

/** One place the outline goes: a chapter (`section` -1) or a section of chapter `group`. */
export interface Stop {
  group: number;
  section: number;
  entry: MenuGroup | MenuSection;
}

/** The menu's stops in reading order: each chapter, then its sections. */
export function stopsOf(menu: WebMenu): Stop[] {
  return menu.groups.flatMap((group, index) => [
    { group: index, section: -1, entry: group },
    ...group.sections.map((section, at) => ({
      group: index,
      section: at,
      entry: section,
    })),
  ]);
}

export interface OutlineSection {
  /** The stop this section is (`stopsOf`). */
  stop: number;
  title: string;
  id: string | null;
}

export interface OutlineChapter {
  /** `01`, `02` in order. */
  number: string;
  /** The menu group (`menu.groups`) and stop this chapter is. */
  group: number;
  stop: number;
  title: string;
  id: string | null;
  /** Present for a whole-document include. */
  include?: number;
  /**
   * DG-377 (M1): present for an include named by its host heading; the chapter is that heading's
   * (its title and id), and "Edit this section" edits the host's section, as the heading did.
   */
  host?: true;
  /** DG-379's seam: whether the chapter holds a change since the reader's last visit. */
  changed: boolean;
  sections: OutlineSection[];
}

/**
 * The rail's chapters of `menu`. `changed` names the heading ids that changed since the reader's
 * last visit (DG-379): a chapter is changed when it or one of its sections is.
 */
export function outlineOf(
  menu: WebMenu,
  changed: Iterable<string> = [],
): OutlineChapter[] {
  const touched = new Set(changed);
  let stop = 0;
  return menu.groups.map((group, index) => {
    const own = stop++;
    const sections = group.sections.map((section) => ({
      stop: stop++,
      title: section.title,
      id: section.id,
    }));
    const ids = [group.id, ...sections.map((section) => section.id)];
    return {
      number: String(index + 1).padStart(2, "0"),
      group: index,
      stop: own,
      title: group.title,
      id: group.id,
      ...(group.include !== undefined ? { include: group.include } : {}),
      ...(group.host ? { host: true as const } : {}),
      changed: ids.some((id) => id !== null && touched.has(id)),
      sections,
    };
  });
}

/** What the outline marks while stop `current` (-1: none) is read. */
export interface OutlineState {
  current: number;
  /** The open chapter's group, or -1. */
  open: number;
  /** The marked stops: the open chapter's, and the section being read. */
  marked: number[];
}

export function outlineState(
  stops: readonly Stop[],
  current: number,
): OutlineState {
  const stop = current >= 0 ? stops[current] : undefined;
  if (!stop) return { current: -1, open: -1, marked: [] };
  const chapter = stops.findIndex(
    (each) => each.group === stop.group && each.section === -1,
  );
  return {
    current,
    open: stop.group,
    marked: chapter === current ? [current] : [chapter, current],
  };
}

/** Slack (px) so a heading scrolled exactly to the reading line counts as reached. */
const TOLERANCE = 2;

/**
 * The stop being read, given the tops of the stops' headings (in reading order) and the reading
 * `line`: the last one whose top has reached the line, the last of all once the reader is at the
 * end (a short last section never reaches the line), and -1 above the first.
 */
export function readingStop(
  tops: readonly number[],
  line: number,
  atEnd: boolean,
): number {
  if (tops.length === 0) return -1;
  if (atEnd) return tops.length - 1;
  let current = -1;
  tops.forEach((top, index) => {
    if (top <= line + TOLERANCE) current = index;
  });
  return current;
}

/**
 * Where `[` (-1) and `]` (+1) go from stop `current` among `count`: the previous or next listed
 * heading; `[` from the first goes to the top (-1). Null: nowhere to go.
 */
export function stepStop(
  current: number,
  count: number,
  direction: -1 | 1,
): number | null {
  if (count === 0) return null;
  const next = Math.max(-1, Math.min(count - 1, current + direction));
  return next === current ? null : next;
}

/** The entry Up, Down, Home and End move to from entry `index` of `count`; null: no move. */
export function entryKey(
  key: string,
  index: number,
  count: number,
): number | null {
  if (count === 0) return null;
  const to =
    key === "ArrowDown"
      ? Math.min(count - 1, index + 1)
      : key === "ArrowUp"
        ? Math.max(0, index - 1)
        : key === "Home"
          ? 0
          : key === "End"
            ? count - 1
            : null;
  return to === null || to === index ? null : to;
}

/** The share of `scroller` read: its scroll position over its scrollable height, 0 to 1. */
export function readProgress({
  scrollTop,
  scrollHeight,
  clientHeight,
}: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}): number {
  const range = scrollHeight - clientHeight;
  return range > 0 ? Math.min(1, Math.max(0, scrollTop / range)) : 0;
}

/** The rail's foot: "N% read", a middle dot, then "M min left" (`minutesLeft`) or "done". */
export function railFoot(
  words: number,
  progress: number,
): { percent: number; left: number; text: string } {
  const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const left = minutesLeft(words, progress);
  return {
    percent,
    left,
    text: `${OUTLINE_LABELS.read(percent)} · ${
      left > 0 ? OUTLINE_LABELS.left(left) : OUTLINE_LABELS.done
    }`,
  };
}

/**
 * One numbered figure of the drawn document, for the figures tab. The figure system (DG-374)
 * marks a numbered figure's block with `data-figure-number` (its number as the caption line
 * says it: `1`, `2`, `3a`) and may name its caption in `data-figure-caption`; without that the
 * caption is the block's first `figcaption`, its "Figure N ·" lead taken off.
 */
export interface OutlineFigure {
  number: string;
  caption: string;
  element: HTMLElement;
}

export const FIGURE_NUMBER = "data-figure-number";
export const FIGURE_CAPTION = "data-figure-caption";

const CAPTION_LEAD = /^\s*Figures?\s+[^·]*·\s*/;

/** The numbered figures drawn in `root`, in document order (none: an empty list). */
export function figuresIn(root: ParentNode | null): OutlineFigure[] {
  if (!root) return [];
  const found: OutlineFigure[] = [];
  for (const element of Array.from(
    root.querySelectorAll<HTMLElement>(`[${FIGURE_NUMBER}]`),
  )) {
    const number = element.getAttribute(FIGURE_NUMBER)?.trim() ?? "";
    if (!number) continue;
    // A figure inside another numbered figure (a gallery's item) is listed with it.
    if (element.parentElement?.closest(`[${FIGURE_NUMBER}]`)) continue;
    const named = element.getAttribute(FIGURE_CAPTION)?.trim();
    const caption =
      named ||
      (element.querySelector("figcaption")?.textContent ?? "")
        .replace(/\s+/g, " ")
        .replace(CAPTION_LEAD, "")
        .trim();
    found.push({ number, caption, element });
  }
  return found;
}

/** Whether two figure lists name the same figures with the same words. */
export function sameFigures(
  a: readonly OutlineFigure[],
  b: readonly OutlineFigure[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (figure, index) =>
        figure.element === b[index]!.element &&
        figure.number === b[index]!.number &&
        figure.caption === b[index]!.caption,
    )
  );
}

/** Whether a key pressed at `target` is typing (a field, an editor), not reading. */
export function isTyping(target: EventTarget | null): boolean {
  const element =
    target && (target as Node).nodeType === 1 ? (target as Element) : null;
  if (!element) return false;
  return Boolean(
    element.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="menu"], [role="listbox"], .monaco-editor',
    ),
  );
}
