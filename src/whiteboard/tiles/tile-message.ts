/**
 * DG-537: the sentence of a tile without content (restricted, missing, or a preview that failed)
 * and where it stands. The tile draws it in board units (`board-tile.tsx`); "Try again" and "Remove"
 * keep their size on screen (`tile-overlay.tsx`), so they are placed from where the sentence ends.
 */
import { cutLine, LINE_HEIGHT, oneLine, wrapLines } from "../board-text";
import { TILE_LABELS, tileTitle, type TileView } from "./tile-model";

export const MESSAGE = { size: 14, icon: 22, gap: 8, weight: 600 } as const;
/** Between the tile's edge and its words. */
const PAD = 12;
const INSET = 8;
/** Room under a sentence for its button, the gap included; a finger's button is 44 px high. */
export const BUTTON_ROOM = 52;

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

/** The icon, the name and the sentence in a tile of `w` by `h`, in its own units. */
export function messageLayout(w: number, h: number, message: TileMessage) {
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
  const top = Math.max(INSET / 2, (h - high - below) / 2);
  const first = top + MESSAGE.icon + MESSAGE.gap + MESSAGE.size;
  return { top, first, line, name, lines, end: top + high };
}
