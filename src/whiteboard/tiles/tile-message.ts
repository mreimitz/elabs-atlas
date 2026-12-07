/**
 * DG-537: the sentence of a tile without content (restricted, missing, or a preview that failed)
 * and where it stands. The tile draws it in board units (`board-tile.tsx`); "Try again" and "Remove"
 * keep their size on screen (`tile-overlay.tsx`), so they are placed from where the sentence ends.
 *
 * A low tile's words stand as low as they can, so the row of buttons at its top is above them. The
 * name is there only at a zoom where that row does not reach it.
 */
import { cutLine, LINE_HEIGHT, oneLine, wrapLines } from "../board-text";
import { TILE_LABELS, tileTitle, type TileView } from "./tile-model";

export const MESSAGE = { size: 14, icon: 22, gap: 8, weight: 600 } as const;
/** Between the tile's edge and its words. */
const PAD = 12;
const INSET = 8;
/** Room under a sentence for its button, the gap included; a finger's button is 44 px high. */
export const BUTTON_ROOM = 52;

/** Between the tile's edge and the row of buttons at its top, on screen. */
export const ROW_GAP = 8;
/** Where that row ends on screen; a finger's button is 44 px high. */
const ROW_END = ROW_GAP + 44;
/** From a line's foot to the top of its letters. */
const LETTERS = MESSAGE.size * 0.75;
/** The top at which the first line is clear of that row at zoom 1. */
const CLEAR_TOP = ROW_END + LETTERS - MESSAGE.icon - MESSAGE.gap - MESSAGE.size;

export interface TileMessage {
  readonly text: string;
  /** The source's name, above the sentence where a line is left for it. */
  readonly title: string;
  /** Always has a button under it, so the two stand in the middle together. */
  readonly button: boolean;
}

/** What a tile without content says. */
export function tileMessage(
  view: Extract<TileView, { status: "restricted" | "missing" | "error" }>,
  own: boolean,
): TileMessage {
  if (view.status === "restricted")
    return { text: TILE_LABELS.restricted, title: "", button: false };
  if (view.status === "missing")
    return { text: TILE_LABELS.missing, title: "", button: false };
  return {
    text: TILE_LABELS.failed,
    title: own ? "" : oneLine(tileTitle(view) ?? ""),
    button: true,
  };
}

export interface MessageLayout {
  readonly top: number;
  /** The first line's foot: the name's, or the sentence's without one. */
  readonly first: number;
  readonly line: number;
  readonly name: string;
  readonly lines: readonly string[];
  readonly end: number;
}

/** Whether the words of `layout` are below the row of buttons at the tile's top, at zoom `k`. */
export const wordsClear = ({ first }: MessageLayout, k: number) =>
  (first - LETTERS) * k >= ROW_END;

/**
 * The layout of a tile of `w` by `h` at each zoom: with the name while it is clear of the buttons,
 * else without. Equal answers are the same object.
 */
export function messageLayouts(w: number, h: number, message: TileMessage) {
  const named = messageLayout(w, h, message);
  const plain = named.name
    ? messageLayout(w, h, { ...message, title: "" })
    : named;
  return (k: number): MessageLayout => (wordsClear(named, k) ? named : plain);
}

/** The icon, the name and the sentence in a tile of `w` by `h`, in its own units. */
function messageLayout(
  w: number,
  h: number,
  message: TileMessage,
): MessageLayout {
  const line = MESSAGE.size * LINE_HEIGHT;
  const room = Math.max(1, w - 2 * PAD);
  const max = Math.max(
    1,
    Math.floor((h - MESSAGE.icon - MESSAGE.gap - INSET) / line),
  );
  // The sentence goes first: the name is there only where a line is left for it.
  const lines = wrapLines(message.text, room, MESSAGE.size, max);
  const name =
    message.title && lines.length < max && room >= MESSAGE.size * 2
      ? cutLine(message.title, room, MESSAGE.size, MESSAGE.weight)
      : "";
  const count = lines.length + (name ? 1 : 0);
  const high = MESSAGE.icon + MESSAGE.gap + count * line;
  const below = message.button ? BUTTON_ROOM : 0;
  const lowest = h - high - Math.max(below, INSET / 2);
  const top = Math.max(
    INSET / 2,
    (h - high - below) / 2,
    Math.min(CLEAR_TOP, lowest),
  );
  const first = top + MESSAGE.icon + MESSAGE.gap + MESSAGE.size;
  return { top, first, line, name, lines, end: top + high };
}
