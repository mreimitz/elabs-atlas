/**
 * DG-534: where a board's words sit, in board units, for the drawing (`whiteboard-view.tsx`) and
 * for the field they are typed in (`editor/text-field.tsx`): one size, weight, padding and line
 * breaking for both, so nothing moves when the field opens.
 *
 * Line breaks are the browser's own: a hidden block set like the field is filled and read back
 * (`browserLines`). No rule written here could follow a browser at every dash, no-break space,
 * ideograph or Thai word. A text that fits on one line, as most do, needs only its width, which is
 * measured on a canvas and remembered. A late web font changes both, so whoever lays text out
 * reads `useFontsVersion`. Without a browser's layout (Node, jsdom) a character counts as 0.55 of
 * the type size and lines break at spaces.
 */
import { useSyncExternalStore } from "react";
import { TITLE_BAND } from "../spec/whiteboard-geometry.mjs";
import type { Point, Rect } from "../spec/whiteboard-source.mjs";
import type { SceneItem } from "./scene";

export const LINE_HEIGHT = 1.3;
/**
 * Letters as wide as the font says at every zoom, never rounded to the screen's pixels: set alike
 * where words are drawn, typed and measured.
 */
export const TEXT_RENDERING = "geometricPrecision";
/** Notes, text and shapes. */
export const BODY = { size: 16, weight: 400, pad: 12 } as const;
/** A frame's title, in the title band at the top of its box: the place a click selects it. */
export const TITLE = { size: 14, weight: 600, pad: 12 } as const;
/** A connector's label, above the middle of its line. */
export const LABEL = { size: 14, weight: 400, pad: 6, gap: 8 } as const;

/** Lines drawn at least, even where they reach past the box. */
const MIN_LINES = 8;
/** Rounding slack, in board units. */
const SLACK = 0.01;
/** The page sets a line up to this much wider than the canvas measures it. */
const EDGE = 0.05;

/** What was measured, by its text: emptied when full, so typing in a long text cannot pile up. */
class Remembered<Value> {
  private static readonly ROOM = 2_000_000;
  private readonly values = new Map<string, Value>();
  private used = 0;

  get(key: string): Value | undefined {
    return this.values.get(key);
  }

  set(key: string, value: Value) {
    // Its characters, and about what an entry takes besides them.
    const size = key.length + 50;
    if (this.used + size > Remembered.ROOM) this.clear();
    this.values.set(key, value);
    this.used += size;
  }

  clear() {
    this.values.clear();
    this.used = 0;
  }
}

// ── Widths ───────────────────────────────────────────────────────────────────

type Measure = (text: string, size: number, weight: number) => number;

const estimate: Measure = (text, size) => text.length * size * 0.55;

const widths = new Remembered<number>();
const listeners = new Set<() => void>();
let version = 0;
let measure: Measure | null = null;

function fontsChanged() {
  widths.clear();
  broken.clear();
  measure = null;
  version += 1;
  for (const listener of listeners) listener();
}

function canvasMeasure(): Measure {
  if (typeof OffscreenCanvas === "undefined" || typeof document === "undefined")
    return estimate;
  const context = new OffscreenCanvas(1, 1).getContext("2d");
  if (!context) return estimate;
  // For as long as the page lives: what is remembered must not outlast a font, drawn or not.
  document.fonts?.addEventListener?.("loadingdone", fontsChanged);
  context.textRendering = TEXT_RENDERING;
  const family = getComputedStyle(document.body).fontFamily;
  return (text, size, weight) => {
    const key = `${weight} ${size} ${text}`;
    const known = widths.get(key);
    if (known !== undefined) return known;
    context.font = `${weight} ${size}px ${family}`;
    const width = context.measureText(text).width;
    widths.set(key, width);
    return width;
  };
}

/** The width of one line of `text`, in board units. */
export function textWidth(
  text: string,
  size: number = BODY.size,
  weight: number = BODY.weight,
): number {
  measure ??= canvasMeasure();
  return measure(text, size, weight);
}

/** Calls `listener` after each font that loads late. */
export function subscribeFonts(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Changes when a font finished loading: text laid out before then is laid out again. */
export function useFontsVersion(): number {
  return useSyncExternalStore(
    subscribeFonts,
    () => version,
    () => 0,
  );
}

// ── Lines ────────────────────────────────────────────────────────────────────

/** Lines by size, width, most lines and text. */
const broken = new Remembered<readonly string[]>();

/** A title or a label on its one line, also when its source has line breaks. */
export function oneLine(text: string): string {
  const [first = "", ...rest] = text.split(/[\r\n]+/);
  const last = rest.pop();
  if (last === undefined) return text;
  const between = rest.map((part) => part.trim()).filter(Boolean);
  return [first.trimEnd(), ...between, last.trimStart()].join(" ");
}

/** `text` with the line breaks a text field keeps. */
export function fieldBreaks(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** The characters as read: a joined emoji or an accented letter is one. */
function characters(text: string): string[] {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

/** `text` on one line of `width`, its end cut with an ellipsis where it does not fit. */
export function cutLine(
  text: string,
  width: number,
  size: number = BODY.size,
  weight: number = BODY.weight,
): string {
  if (textWidth(text, size, weight) <= width + SLACK) return text;
  return withEllipsis(text, width, size, weight);
}

function withEllipsis(
  text: string,
  width: number,
  size: number,
  weight: number,
): string {
  const all = characters(text);
  const cut = (count: number) => `${all.slice(0, count).join("").trimEnd()}…`;
  // The most characters that fit, and at least one.
  let fits = 1;
  let over = all.length + 1;
  while (over - fits > 1) {
    const middle = (fits + over) >> 1;
    if (textWidth(cut(middle), size, weight) <= width + SLACK) fits = middle;
    else over = middle;
  }
  return cut(fits);
}

/** The spaces at a line's end that the browser lets hang past it: they move no centred line. */
const hanging = / +$/;
/** A pasted tab is as wide as a space, in the field as in the drawing. */
export const TAB_SIZE = 1;

/** A line that wrapped, as it is drawn: without its last spaces, and a soft hyphen showing. */
const wrapped = (line: string) =>
  line.replace(hanging, "").replace(/\u00ad$/, "\u2010");

/** Line height of the ruler over its type size: far enough apart to tell lines by their tops. */
const RULER_LINE = 2;
let ruler: HTMLElement | null = null;

/** The hidden block that breaks lines as the text field does. */
function rulerBlock(): HTMLElement {
  if (ruler?.isConnected) return ruler;
  ruler = document.createElement("div");
  ruler.setAttribute("aria-hidden", "true");
  ruler.dataset.slot = "whiteboard-text-ruler";
  Object.assign(ruler.style, {
    position: "fixed",
    top: "0",
    left: "0",
    height: "0",
    overflow: "hidden",
    visibility: "hidden",
    pointerEvents: "none",
    contain: "strict",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    fontWeight: String(BODY.weight),
    lineHeight: String(RULER_LINE),
    tabSize: String(TAB_SIZE),
    textRendering: TEXT_RENDERING,
    // Reduced motion gives every element a short transition of all its properties (index.css,
    // DG-361): read at once, the block would still have the size and width of the text before.
    transitionProperty: "none",
  });
  document.body.append(ruler);
  return ruler;
}

/**
 * One paragraph as the browser breaks it, at most `max` lines and one more; null where there is no
 * layout to read.
 */
function browserLines(
  paragraph: string,
  width: number,
  size: number,
  max: number,
): string[] | null {
  if (measure === estimate || typeof Range === "undefined") return null;
  if (!("getClientRects" in Range.prototype)) return null;
  const block = rulerBlock();
  block.style.width = `${width}px`;
  block.style.fontSize = `${size}px`;
  block.textContent = paragraph;
  const node = block.firstChild;
  if (!node) return null;
  const range = document.createRange();
  const topOf = (offset: number) => {
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    const rects = range.getClientRects();
    return rects[rects.length - 1]?.top;
  };
  const first = topOf(0);
  if (first === undefined) return null;
  const lineOf = (offset: number) =>
    Math.round(((topOf(offset) ?? first) - first) / (size * RULER_LINE));
  const lines: string[] = [];
  let start = 0;
  const count = lineOf(paragraph.length - 1) + 1;
  for (let line = 0; line < count && lines.length <= max; line += 1) {
    // The first character past this line.
    let here = start;
    let past = paragraph.length;
    if (line < count - 1)
      while (past - here > 1) {
        const middle = (here + past) >> 1;
        if (lineOf(middle) > line) past = middle;
        else here = middle;
      }
    lines.push(paragraph.slice(start, past));
    start = past;
  }
  block.textContent = "";
  return lines;
}

/** One paragraph broken at its spaces, and inside a word that alone is too long. */
function estimatedLines(
  paragraph: string,
  width: number,
  size: number,
): string[] {
  const fits = (line: string) =>
    textWidth(line.replace(hanging, ""), size) <= width + SLACK;
  const lines: string[] = [];
  let line = "";
  // Each word with the spaces after it.
  for (const word of paragraph.split(/(?<= )(?=[^ ])/)) {
    if (fits(line + word)) {
      line += word;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const character of fits(word) ? [word] : characters(word)) {
      if (line && !fits(line + character)) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  return [...lines, line];
}

/**
 * `text` broken into lines that fit `width` board units at `size`, as the text field breaks it,
 * with its spaces kept. At most `max` lines, the last cut with an ellipsis.
 */
export function wrapLines(
  text: string,
  width: number,
  size: number = BODY.size,
  max = MIN_LINES,
): readonly string[] {
  const plain = !/[\r\n]/.test(text);
  // Clearly narrower: so close to the edge that the page may break it, the page is asked.
  const fits = (line: string) => textWidth(line, size) <= width - EDGE;
  if (plain && fits(text)) return [text];
  const key = `${size} ${width} ${max} ${text}`;
  const known = broken.get(key);
  if (known) return known;
  const lines: string[] = [];
  for (const paragraph of text.split(/\r\n?|\n/)) {
    if (lines.length > max) break;
    if (!paragraph || fits(paragraph)) {
      lines.push(paragraph);
      continue;
    }
    const parts =
      browserLines(paragraph, width, size, max) ??
      estimatedLines(paragraph, width, size);
    // Spaces hang where a line wraps; before a line break they count, as far as they fit.
    const last = parts.pop() ?? "";
    lines.push(
      ...parts.map(wrapped),
      textWidth(last, size) > width + SLACK ? last.replace(hanging, "") : last,
    );
  }
  const result =
    lines.length <= max
      ? lines
      : [
          ...lines.slice(0, max - 1),
          withEllipsis(lines[max - 1] ?? "", width, size, BODY.weight),
        ];
  broken.set(key, result);
  return result;
}

/**
 * How far right of the middle the last of `max` centred lines is drawn: its ellipsis hangs after
 * its words, which stay where the field has them.
 */
export function ellipsisShift(
  text: string,
  width: number,
  size: number,
  max: number,
): number {
  const cut = wrapLines(text, width, size, max)[max - 1];
  if (cut === undefined) return 0;
  // With room for one line more, this one is whole.
  const whole = wrapLines(text, width, size, max + 1)[max - 1] ?? cut;
  return whole === cut
    ? 0
    : (textWidth(cut, size) - textWidth(whole, size)) / 2;
}

/** Left and right of the words in `box`: a box too narrow for both gives its words the room. */
export function textPad(box: Rect): number {
  return Math.min(BODY.pad, Math.max(0, (box.w - BODY.pad * 2) / 2));
}

/** The most lines drawn in `box`: as many as it holds, and never fewer than eight. */
export function linesIn(box: Rect, size: number): number {
  return Math.max(
    MIN_LINES,
    Math.floor((box.h - BODY.pad * 2) / (size * LINE_HEIGHT)),
  );
}

/** The top of the first of `count` lines in `box`: centred, or below the padding. */
export function textTop(
  box: Rect,
  count: number,
  size: number,
  centred: boolean,
): number {
  return centred
    ? box.y + (box.h - count * size * LINE_HEIGHT) / 2
    : box.y + BODY.pad;
}

/** The top of a frame's title: the middle of the title band. */
export function titleTop(box: Rect): number {
  return box.y + (TITLE_BAND - TITLE.size * LINE_HEIGHT) / 2;
}

/** The room a frame's title has, in board units. */
export function titleWidth(box: Rect): number {
  return Math.max(box.w - TITLE.pad * 2, TITLE.size);
}

/** The baseline of a connector's label over the middle of its line. */
export function labelBaseline(middle: number): number {
  return middle - LABEL.gap;
}

/** Where a connector's label is drawn: a click there is a click on the connector. */
export function labelBox(label: string, from: Point, to: Point): Rect {
  const w = textWidth(oneLine(label), LABEL.size, LABEL.weight);
  return {
    x: (from.x + to.x) / 2 - w / 2,
    y: labelBaseline((from.y + to.y) / 2) - LABEL.size,
    w,
    h: LABEL.size * LINE_HEIGHT,
  };
}

// ── The field ────────────────────────────────────────────────────────────────

/** The field laid over an item's words, in board units. */
export interface FieldLayout {
  readonly box: Rect;
  readonly size: number;
  readonly weight: number;
  readonly padX: number;
  /** From the field's top to its first line. */
  readonly padTop: number;
  readonly centred: boolean;
  /** One line that never wraps: a frame's title, a connector's label. */
  readonly single: boolean;
  /** It reaches past the object, or over a line: the canvas colour goes behind it. */
  readonly ground: boolean;
  readonly color: string;
}

/** The narrowest title or label field, so an empty one can be seen and hit. */
const MIN_FIELD = 120;
/** Room for the caret after the last letter, so a one-line field never scrolls. */
const CARET = 4;

/**
 * Where the field for `item` sits while it holds `text`: its lines lie where the board draws them,
 * and it grows with them past the object's box. Null for an item without words.
 */
export function fieldLayout(item: SceneItem, text: string): FieldLayout | null {
  switch (item.kind) {
    case "sticky":
    case "text":
    case "shape": {
      const { box } = item;
      const { size, weight, pad } = BODY;
      const padX = textPad(box);
      const centred = item.kind === "shape";
      const count = wrapLines(text, box.w - padX * 2, size, Infinity).length;
      const height = count * size * LINE_HEIGHT;
      // A shape too small for its words shows the first of them: the field starts there too.
      const shown = Math.min(count, linesIn(box, size));
      const top = textTop(box, shown, size, centred);
      const y = Math.min(box.y, top);
      const end = Math.max(box.y + box.h, top + height + (centred ? 0 : pad));
      return {
        box: { x: box.x, y, w: box.w, h: end - y },
        size,
        weight,
        padX,
        padTop: top - y,
        centred,
        single: false,
        ground: false,
        color: item.kind === "text" ? item.color : "var(--foreground-1)",
      };
    }
    case "frame":
    case "layout": {
      // A title cut at the frame's edge is typed in full, past that edge.
      const full = textWidth(oneLine(text), TITLE.size, TITLE.weight) + CARET;
      const w = Math.max(item.box.w, MIN_FIELD, full + TITLE.pad * 2);
      return {
        box: { x: item.box.x, y: item.box.y, w, h: TITLE_BAND },
        size: TITLE.size,
        weight: TITLE.weight,
        padX: TITLE.pad,
        padTop: titleTop(item.box) - item.box.y,
        centred: false,
        single: true,
        ground: w > item.box.w,
        color: "var(--muted-foreground)",
      };
    }
    case "connector": {
      const { size, weight, pad } = LABEL;
      const drawn = labelBox(text, item.from, item.to);
      const w = Math.max(drawn.w + pad * 4, MIN_FIELD);
      return {
        box: {
          x: drawn.x + (drawn.w - w) / 2,
          y: drawn.y - 4,
          w,
          h: drawn.h + 8,
        },
        size,
        weight,
        padX: pad,
        padTop: 4,
        centred: true,
        single: true,
        // The line may run behind it, as it does behind the drawn label's outline.
        ground: true,
        color: "var(--foreground-2)",
      };
    }
    default:
      return null;
  }
}
