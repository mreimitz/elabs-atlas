/**
 * DG-329: a short scroller (Create's "Slides follow" list, the Properties window's body) marks
 * itself `data-more-below` while more of it is below its edge, and that mark fades its last 16 px
 * to the surface under it (`MORE_BELOW_FADE`): so the edge never shows a row cut through, only a row
 * fading out, which says the list goes on. Scrolled to its end, nothing fades. No motion: the
 * mark is set or not. Modelled on the reading views' table edge (`documentation/table-scroll.tsx`).
 */
import { useCallback } from "react";
import { useAttachRef } from "../shell/attach-ref";
import { drawn } from "../shell/drawn";

/** Whether a vertical scroller has more below its edge (1 px of slack). */
export function moreBelow(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
): boolean {
  return scrollTop + clientHeight < scrollHeight - 1;
}

/**
 * The fade, for the scroller's class: opaque down to 16 px above the edge, gone 4 px above it, so
 * the last pixels of a cut row show nothing at all.
 */
export const MORE_BELOW_FADE =
  "data-more-below:[mask-image:linear-gradient(to_bottom,var(--foreground)_calc(100%-1rem),transparent_calc(100%-0.25rem))]";

/**
 * A ref for the scroller: it keeps `data-more-below` true to what is below, as it scrolls and grows.
 * P41: what it listens to goes with the node, even through a component that drops a ref's cleanup.
 */
export function useMoreBelow<T extends HTMLElement>() {
  const attach = useCallback((region: T) => {
    const update = () =>
      region.toggleAttribute(
        "data-more-below",
        moreBelow(region.scrollTop, region.clientHeight, region.scrollHeight),
      );
    update();
    region.addEventListener("scroll", update, { passive: true });
    const sizes = new ResizeObserver(update);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(region);
      for (const child of region.children) sizes.observe(child);
    };
    watch();
    // A part that comes or goes (the cards when they are read) changes what is below.
    const parts = new MutationObserver(() => {
      watch();
      update();
    });
    parts.observe(region, { childList: true });
    return () => {
      region.removeEventListener("scroll", update);
      sizes.disconnect();
      parts.disconnect();
    };
  }, []);
  return useAttachRef(attach);
}

/** A row of a list whose edge should land in words, in the list's own measure from its top. */
export interface EdgeRow {
  /** The bottom of the row. */
  bottom: number;
  /** The bottom of the row's name. */
  nameBottom: number;
  /** The lines of its description, top to bottom. */
  lines: readonly { top: number; bottom: number }[];
}

/**
 * DG-329 P28, P33: where a list held to `room` px should end so the fade at its edge falls on a
 * row's description, with the row's name clear above it and the edge inside the row, never in the
 * gap after it. The fade's middle is 10 px above the edge (`MORE_BELOW_FADE`: opaque 16 px above
 * it, clear 4 px above it). The room itself is kept whenever that middle lands on a description
 * line above the foot of its glyphs: the line is then read fading, as at 1280 px. Otherwise the
 * list ends short, with the middle in a line's glyphs (the middle half of its line box, not the
 * leading around them), so the line visibly fades: on the latest such line, or mid-row on a line
 * that is not the row's last when that ends the list as close (within 4 px of its room). `null`
 * when the list fits, or no line can hold the fade (the list then keeps its room).
 */
export function edgeInWords(
  room: number,
  rows: readonly EdgeRow[],
  contentHeight: number,
): number | null {
  if (contentHeight <= room + 1) return null;
  const roomMiddle = room - FADE_MIDDLE;
  const roomOnWords = rows.some(
    (row) =>
      room <= row.bottom &&
      roomMiddle >= row.nameBottom &&
      // From the line's top to the foot of its glyphs: a middle in the leading under them would
      // leave the glyphs whole above the fade.
      row.lines.some(
        (line) =>
          line.top <= roomMiddle &&
          roomMiddle <= line.bottom - (line.bottom - line.top) / 4,
      ),
  );
  if (roomOnWords) return room;
  let midRow: number | null = null;
  let latest: number | null = null;
  for (const row of rows)
    for (const [index, line] of row.lines.entries()) {
      const quarter = (line.bottom - line.top) / 4;
      const edge = Math.min(
        room,
        line.bottom - quarter + FADE_MIDDLE,
        row.bottom,
      );
      const middle = edge - FADE_MIDDLE;
      if (middle < line.top + quarter || middle < row.nameBottom) continue;
      if (latest === null || edge > latest) latest = edge;
      const runsOn = index < row.lines.length - 1;
      if (runsOn && (midRow === null || edge > midRow)) midRow = edge;
    }
  return midRow !== null && midRow >= room - NEAR_ROOM ? midRow : latest;
}

/** The middle of `MORE_BELOW_FADE`, up from the edge: between its opaque start and its clear end. */
const FADE_MIDDLE = 10;
/** How far short of its room a list may end mid-row rather than on a later line. */
const NEAR_ROOM = 4;
/**
 * How far short of its room a body may end to land in words: the furthest two labels stand apart
 * where a phone stacks two controls (40 px each, 8 px between them), from glyphs to glyphs, or a
 * design's picture on a phone stands between the heading above it and the line under it (DG-611:
 * the cards above it push the picture under the fold of a short phone).
 */
const BODY_SHORT_MOST = 60;

/**
 * What a scroller's edge lands in. `rows`: its rows' descriptions, each row one of its children,
 * with the part marked `data-edge-name` its name and those marked `data-edge-words` its words (the
 * Create list). `text`: any line of text it shows, anywhere in it (DG-329 P35, the Properties
 * body, whose parts are blocks, controls and notes rather than rows).
 */
export type EdgeWords = "rows" | "text";

/**
 * Sets `list`'s edge once, as `useEdgeInWords` does each time its parts or the screen change: its
 * room, the lines it shows, and an inline `max-height` where those put the edge. P40: it asks
 * whether a line is drawn through `drawn`, so it measures, and never throws, where the browser
 * has no `checkVisibility`.
 */
export function holdEdgeInWords(list: HTMLElement, words: EdgeWords = "rows") {
  const view = list.ownerDocument.defaultView;
  if (!view) return;
  const scrolled = list.scrollTop;
  list.style.maxHeight = "";
  const style = view.getComputedStyle(list);
  const held = parseFloat(style.maxHeight);
  const room = Number.isFinite(held) ? held : list.clientHeight;
  const width = parseFloat(style.width);
  const box = list.getBoundingClientRect();
  if (!Number.isFinite(room) || !(width > 0) || box.width === 0) return;
  // In layout pixels from the content's top: an opening zoom may still scale what is drawn.
  const scale = box.width / width;
  const at = (client: number) => (client - box.top) / scale + list.scrollTop;
  const found: { top: number; bottom: number }[] = [];
  const range = list.ownerDocument.createRange();
  const keep = (rect: DOMRect) => {
    // A visually hidden label is a pixel tall: it shows nothing to fade.
    if (rect.width < 1 || rect.height < 4) return;
    const line = { top: at(rect.top), bottom: at(rect.bottom) };
    // One line may come as several boxes: keep one per line.
    if (!found.some((seen) => Math.abs(seen.top - line.top) < 1))
      found.push(line);
  };
  const lines = (part: Node) => {
    found.length = 0;
    range.selectNodeContents(part);
    for (const rect of range.getClientRects()) keep(rect);
    return [...found].sort((a, b) => a.top - b.top);
  };
  const shownText = () => {
    found.length = 0;
    const walker = list.ownerDocument.createTreeWalker(
      list,
      view.NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (
        !node.textContent?.trim() ||
        !parent ||
        !drawn(parent, { within: list, opacity: true })
      )
        continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) keep(rect);
    }
    // A loading shape's bars stand where its words will: they are its lines. A bar over the real
    // thing, unseen (`data-edge-stand-in`), leaves that to the thing's own words: a button's bar is
    // taller than its label, and would hold an edge the button then does not.
    for (const bar of list.querySelectorAll("[data-slot=skeleton]")) {
      if (!drawn(bar, { within: list })) continue;
      const thing = bar.closest("[data-edge-stand-in]");
      const words: DOMRect[] = [];
      if (thing) {
        const texts = list.ownerDocument.createTreeWalker(
          thing,
          view.NodeFilter.SHOW_TEXT,
        );
        for (let node = texts.nextNode(); node; node = texts.nextNode()) {
          if (!node.textContent?.trim()) continue;
          range.selectNodeContents(node);
          words.push(...range.getClientRects());
        }
      }
      if (words.length > 0) for (const word of words) keep(word);
      else keep(bar.getBoundingClientRect());
    }
    return [...found].sort((a, b) => a.top - b.top);
  };
  const rows =
    words === "text"
      ? [{ bottom: list.scrollHeight, nameBottom: 0, lines: shownText() }]
      : [...list.children].map((row) => {
          const name = row.querySelector("[data-edge-name]");
          return {
            bottom: at(row.getBoundingClientRect().bottom),
            nameBottom: name ? at(name.getBoundingClientRect().bottom) : 0,
            lines: [...row.querySelectorAll("[data-edge-words]")].flatMap(
              lines,
            ),
          };
        });
  const inWords = edgeInWords(room, rows, list.scrollHeight);
  // A body's parts may hold no line near its foot (a picture, a field): it then keeps its
  // room, rather than end far short of it.
  const edge =
    words === "text" && inWords !== null && inWords < room - BODY_SHORT_MOST
      ? null
      : inWords;
  if (edge !== null && edge < room - 0.5) list.style.maxHeight = `${edge}px`;
  // Its height held, the scroller shows what it showed: the press that unfolded a list
  // leaves the list where it was.
  list.scrollTop = scrolled;
}

/**
 * A ref for a scroller whose edge should land in words: it lowers the scroller's height (an inline
 * `max-height`) to the edge `edgeInWords` finds, as parts come, go and rewrap and as the screen
 * changes size. Its room is its CSS `max-height` when it has one (the Create list), else the
 * height its window leaves it (the Properties body). Where it is scrolled to is kept. P41: what it
 * listens to goes with the node, even through a component that drops a ref's cleanup.
 */
export function useEdgeInWords<T extends HTMLElement>(
  words: EdgeWords = "rows",
) {
  const attach = useCallback(
    (list: T) => {
      const view = list.ownerDocument.defaultView;
      if (!view) return undefined;
      const measure = () => holdEdgeInWords(list, words);
      measure();
      // Parts rewrap as the width changes and the fonts come; parts come and go (the kinds with
      // the design, a list unfolding); the room changes with the screen.
      const sizes = new ResizeObserver(measure);
      const watch = () => {
        sizes.disconnect();
        for (const child of list.children) sizes.observe(child);
      };
      watch();
      const parts = new MutationObserver(() => {
        watch();
        measure();
      });
      // A body's parts change inside without changing size: a panel's loading shape gives way
      // to its block, a picture draws its words.
      parts.observe(
        list,
        words === "text"
          ? { childList: true, subtree: true, characterData: true }
          : { childList: true },
      );
      view.addEventListener("resize", measure);
      return () => {
        sizes.disconnect();
        parts.disconnect();
        view.removeEventListener("resize", measure);
        list.style.maxHeight = "";
      };
    },
    [words],
  );
  return useAttachRef(attach);
}
