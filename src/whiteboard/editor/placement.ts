/**
 * DG-537: what an Atlas asset placed on a whiteboard looks like before anything is drawn: its
 * default size by kind, where a row of them goes, and whether a resize keeps its shape. Pure, so
 * the drag's outline and the insert path (`EditorController.placeAssets`) read the same boxes.
 *
 * An illustration is stored as a diagram and a single scene as its story with a `part`, so
 * neither has a kind of its own here.
 */
import type { PictureSize } from "../../managed/authoring/images";
import type { DocumentKind } from "../../managed/guards";
import type {
  Point,
  Rect,
  WhiteboardBoard,
} from "../../spec/whiteboard-source.mjs";
import { BODY, LINE_HEIGHT, textWidth, wrapLines } from "../board-text";
import { DEFAULT_SIZE, PLACE_STEP } from "./editor-tools";

/** One asset to place; `kind` is null when nobody knows it (it then gets a card's size). */
export interface PlacedAsset {
  readonly assetId: string;
  readonly kind: DocumentKind | null;
  /** A story's scene, by its stable key; null or absent for the whole asset. */
  readonly part?: string | null;
}

/** The space between two tiles of one drop, in board units. */
export const TILE_GAP = 16;

interface Size {
  readonly w: number;
  readonly h: number;
}

/** Every kind not named here is a typed card. */
const TILE_SIZES: Partial<Record<DocumentKind, Size>> = {
  diagram: { w: 480, h: 320 },
  // A combined chart's labels need the room.
  chart: { w: 720, h: 480 },
  doc: { w: 360, h: 240 },
  story: { w: 320, h: 200 },
};
const CARD_SIZE: Size = { w: 280, h: 96 };
/** An image fits inside this box at its own aspect. */
const IMAGE_WITHIN: Size = { w: 480, h: 360 };

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;

/**
 * The default size of a placed asset. `aspect` (width over height) is an image's, when its
 * picture has been read; without it an image takes the whole box, and keeps it.
 */
export function tileSize(
  kind: DocumentKind | null,
  aspect: number | null = null,
): Size {
  if (kind !== "image") return (kind && TILE_SIZES[kind]) || CARD_SIZE;
  if (aspect === null || !Number.isFinite(aspect) || aspect <= 0)
    return IMAGE_WITHIN;
  const w = Math.min(IMAGE_WITHIN.w, IMAGE_WITHIN.h * aspect);
  // A very long or tall picture still gets a tile a person can take hold of.
  return {
    w: round2(Math.max(w, MIN_TILE)),
    h: round2(Math.max(w / aspect, MIN_TILE)),
  };
}
const MIN_TILE = 16;

/**
 * DG-536: the size of an image file put on the board: its own, made smaller to fit the image box and
 * never larger, except a tiny one to a tile a person can take hold of. A file that could not be
 * measured takes the whole box.
 */
export function fileSize(size: PictureSize | null): Size {
  if (!size || !(size.width > 0) || !(size.height > 0)) return IMAGE_WITHIN;
  const { width, height } = size;
  const scale = Math.min(
    IMAGE_WITHIN.w / width,
    IMAGE_WITHIN.h / height,
    Math.max(1, MIN_TILE / width, MIN_TILE / height),
  );
  return {
    w: round2(Math.max(width * scale, MIN_TILE)),
    h: round2(Math.max(height * scale, MIN_TILE)),
  };
}

/** The widest pasted text, so a long line stays readable; it wraps there. */
const TEXT_WIDEST = 480;
/**
 * The most lines a pasted text is made high for, about 10,000 units: a whole log file is then still
 * placed and drawn at once. Its words are all there; a higher box shows more of them.
 */
const TEXT_LINES = 500;

/**
 * DG-536: the size of a text pasted on the board: as wide as its longest line, from the Text tool's
 * own width to `TEXT_WIDEST`, and as high as its lines, up to `TEXT_LINES`.
 */
export function pastedTextSize(text: string): Size {
  const { size, pad } = BODY;
  let longest = 0;
  for (const line of text.split("\n")) {
    // So many characters are wider than the widest text, whatever they are.
    longest = Math.max(longest, textWidth(line.slice(0, TEXT_WIDEST)));
    if (longest >= TEXT_WIDEST) break;
  }
  const w = Math.min(
    TEXT_WIDEST,
    Math.max(DEFAULT_SIZE.text.w, Math.ceil(longest) + 1 + pad * 2),
  );
  const lines = wrapLines(text, w - pad * 2, size, TEXT_LINES).length;
  return {
    w,
    h: Math.max(
      DEFAULT_SIZE.text.h,
      Math.ceil(lines * size * LINE_HEIGHT) + pad * 2,
    ),
  };
}

/**
 * Whether a resize keeps the tile's shape. A document and a typed card reflow, so they are free;
 * everything that is a picture keeps it, and so does a tile whose kind is not known.
 */
export function keepsAspect(kind: DocumentKind | null): boolean {
  return (
    kind === null || kind === "image" || (kind !== "doc" && kind in TILE_SIZES)
  );
}

/** Boxes of `sizes` side by side with `TILE_GAP` between them, the whole row centred on `at`. */
export function tileRow(sizes: readonly Size[], at: Point): Rect[] {
  const width =
    sizes.reduce((sum, size) => sum + size.w, 0) +
    TILE_GAP * Math.max(0, sizes.length - 1);
  let x = at.x - width / 2;
  return sizes.map((size) => {
    const box = {
      x: round2(x),
      y: round2(at.y - size.h / 2),
      w: size.w,
      h: size.h,
    };
    x += size.w + TILE_GAP;
    return box;
  });
}

/**
 * `at`, stepped right and down until nothing on the board, and none of `others`, has the top-left
 * corner of a tile of the row of `sizes`.
 */
export function freePoint(
  board: WhiteboardBoard,
  sizes: readonly Size[],
  at: Point,
  others: readonly Rect[] = [],
): Point {
  const corner = (box: Rect) => `${box.x} ${box.y}`;
  const taken = new Set(others.map(corner));
  for (const object of board.objects)
    if ("box" in object) taken.add(corner(object.box));
  let point = at;
  for (let n = taken.size; n > 0; n--) {
    if (!tileRow(sizes, point).some((box) => taken.has(corner(box)))) break;
    point = { x: point.x + PLACE_STEP, y: point.y + PLACE_STEP };
  }
  return point;
}

/** The box around `boxes`. */
export function spanOfBoxes(boxes: readonly Rect[]): Rect {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
}
