/**
 * DG-532 study (candidate A), extras part 2: the geometry of three board commands, pure and
 * React free, so the unit tests reach the same code the editor runs.
 *
 * - Add connected item (DG-545): a new object 48 units from the source in the pressed direction,
 *   same type and size, and a connector bound between the facing sides; one edit.
 * - Paste as stickies (DG-536): one sticky per line, or per cell of tab-separated text, at most
 *   100, laid out as a grid with the table's columns (5 for plain lines), 16 units apart.
 * - Tidy selection (DG-545): Row, Column or Grid with a gap (default 16); the boxes are the
 *   preview's ghosts and the applied result alike, so applied equals previewed.
 *
 * Every number has at most two decimals and IDs come from `allocateId` (DG-533 invariants 1, 2).
 */
import { objectBounds } from "./ink";
import {
  addObject,
  allocateId,
  frameOfMember,
  objectById,
  round2,
  translateObjects,
  type WbAnchor,
  type WbBox,
  type WbObject,
  type WbPoint,
  type Whiteboard,
} from "./model";

// ---- Add connected item --------------------------------------------------------------------

/** DG-545 proposed default: the new object sits this far from the source, board units. */
export const CONNECTED_GAP = 48;
/** DG-545: "typing replaces the placeholder Label". */
export const CONNECTED_PLACEHOLDER = "Label";

export type ConnectDirection = "up" | "right" | "down" | "left";

const SIDE: Record<ConnectDirection, { from: WbAnchor; to: WbAnchor }> = {
  up: { from: "top", to: "bottom" },
  right: { from: "right", to: "left" },
  down: { from: "bottom", to: "top" },
  left: { from: "left", to: "right" },
};

/** The arrow key a direction answers to (Mod+Alt+arrow). */
export const ARROW_DIRECTION: Readonly<Record<string, ConnectDirection>> = {
  ArrowUp: "up",
  ArrowRight: "right",
  ArrowDown: "down",
  ArrowLeft: "left",
};

/** Objects Add connected item starts from: the ones with a label to type into. */
export function canAddConnected(object: WbObject | undefined): boolean {
  return (
    object?.type === "shape" ||
    object?.type === "sticky" ||
    object?.type === "text"
  );
}

/** The box of the new object: the source's size, `CONNECTED_GAP` away on that side. */
export function connectedBox(
  source: WbBox,
  direction: ConnectDirection,
): WbBox {
  const { x, y, w, h } = source;
  const at =
    direction === "right"
      ? { x: x + w + CONNECTED_GAP, y }
      : direction === "left"
        ? { x: x - CONNECTED_GAP - w, y }
        : direction === "down"
          ? { x, y: y + h + CONNECTED_GAP }
          : { x, y: y - CONNECTED_GAP - h };
  return { x: round2(at.x), y: round2(at.y), w, h };
}

/**
 * Adds the connected object and its connector in one board edit, or null when the source cannot
 * start one. The object goes on top of the z-order, the connector above it (invariant 3).
 */
export function addConnected(
  board: Whiteboard,
  retired: ReadonlySet<string>,
  sourceId: string,
  direction: ConnectDirection,
): { board: Whiteboard; objectId: string; connectorId: string } | null {
  const source = objectById(board, sourceId);
  if (!source || !canAddConnected(source) || !("box" in source)) return null;
  const box = connectedBox(source.box, direction);
  const objectId = allocateId(board, retired, source.id.replace(/\d+$/, ""));
  let object: WbObject;
  if (source.type === "shape")
    object = {
      id: objectId,
      type: "shape",
      shape: source.shape,
      box,
      label: CONNECTED_PLACEHOLDER,
      ...(source.color ? { color: source.color } : {}),
      ...(source.line ? { line: source.line } : {}),
      ...(source.pattern ? { pattern: source.pattern } : {}),
    };
  else if (source.type === "sticky")
    object = {
      id: objectId,
      type: "sticky",
      box,
      text: CONNECTED_PLACEHOLDER,
      ...(source.color ? { color: source.color } : {}),
    };
  else
    object = {
      id: objectId,
      type: "text",
      box,
      text: CONNECTED_PLACEHOLDER,
      ...(source.type === "text" && source.color
        ? { color: source.color }
        : {}),
    };
  const withObject = addObject(board, object);
  const connectorId = allocateId(withObject, retired, "c");
  const side = SIDE[direction];
  return {
    board: addObject(withObject, {
      id: connectorId,
      type: "connector",
      from: { object: sourceId, anchor: side.from },
      to: { object: objectId, anchor: side.to },
    }),
    objectId,
    connectorId,
  };
}

// ---- Paste as stickies -----------------------------------------------------------------------

/** DG-536 proposed defaults. */
export const STICKY_PASTE_LIMIT = 100;
export const STICKY_PASTE_COLUMNS = 5;
export const STICKY_PASTE_GAP = 16;
export const STICKY_PASTE_SIZE = { w: 160, h: 160 } as const;

export interface StickyCell {
  text: string;
  row: number;
  col: number;
}

export type StickySplit =
  | { ok: true; cells: StickyCell[]; columns: number }
  | { ok: false; reason: "limit"; count: number }
  | { ok: false; reason: "empty" };

/**
 * Splits pasted text into sticky texts. Tab-separated text keeps its table: a cell's row and
 * column are its place in the table (an empty cell leaves its place empty). Plain lines fill rows
 * of five. Empty lines are skipped; more than `STICKY_PASTE_LIMIT` notes are refused whole.
 */
export function splitStickies(text: string): StickySplit {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim() !== "");
  const table = lines.some((line) => line.includes("\t"));
  const cells: StickyCell[] = [];
  let columns = STICKY_PASTE_COLUMNS;
  if (table) {
    columns = 0;
    lines.forEach((line, row) => {
      const parts = line.split("\t");
      columns = Math.max(columns, parts.length);
      parts.forEach((part, col) => {
        const cell = part.trim();
        if (cell) cells.push({ text: cell, row, col });
      });
    });
  } else
    lines.forEach((line, i) =>
      cells.push({
        text: line.trim(),
        row: Math.floor(i / STICKY_PASTE_COLUMNS),
        col: i % STICKY_PASTE_COLUMNS,
      }),
    );
  if (cells.length === 0) return { ok: false, reason: "empty" };
  if (cells.length > STICKY_PASTE_LIMIT)
    return { ok: false, reason: "limit", count: cells.length };
  return { ok: true, cells, columns };
}

/**
 * The final boxes of pasted stickies: a grid centred on `centre`, its top-left on the 16-unit
 * grid, `STICKY_PASTE_GAP` between notes. The preview's ghosts and the placed notes share them.
 */
export function stickyBoxes(
  cells: readonly StickyCell[],
  columns: number,
  centre: WbPoint,
  grid = 16,
): WbBox[] {
  const { w, h } = STICKY_PASTE_SIZE;
  const rows = Math.max(...cells.map((cell) => cell.row)) + 1;
  const width = columns * w + (columns - 1) * STICKY_PASTE_GAP;
  const height = rows * h + (rows - 1) * STICKY_PASTE_GAP;
  const left = Math.round((centre.x - width / 2) / grid) * grid;
  const top = Math.round((centre.y - height / 2) / grid) * grid;
  return cells.map((cell) => ({
    x: round2(left + cell.col * (w + STICKY_PASTE_GAP)),
    y: round2(top + cell.row * (h + STICKY_PASTE_GAP)),
    w,
    h,
  }));
}

/** Places the stickies in one edit, in cell order (row by row), each on top of the z-order. */
export function placeStickies(
  board: Whiteboard,
  retired: ReadonlySet<string>,
  cells: readonly StickyCell[],
  boxes: readonly WbBox[],
): { board: Whiteboard; ids: string[] } {
  let next = board;
  const ids: string[] = [];
  cells.forEach((cell, i) => {
    const id = allocateId(next, retired, "n");
    next = addObject(next, {
      id,
      type: "sticky",
      box: boxes[i]!,
      text: cell.text,
      color: "note-1",
    });
    ids.push(id);
  });
  return { board: next, ids };
}

// ---- Tidy selection --------------------------------------------------------------------------

export type TidyLayout = "row" | "column" | "grid";
export const TIDY_LAYOUTS: readonly TidyLayout[] = ["row", "column", "grid"];
/** DG-545 proposed default. */
export const TIDY_GAP = 16;

export interface TidyItem {
  id: string;
  box: WbBox;
}

/**
 * The selected objects Tidy moves: every one with a drawn box (ink by its bounds), except
 * connectors (they follow their ends) and members of a frame that is itself selected (the frame
 * carries them). In list order.
 */
export function tidyItems(
  board: Whiteboard,
  selection: readonly string[],
): TidyItem[] {
  const chosen = new Set(selection);
  const parentOf = frameOfMember(board);
  const carried = (id: string) => {
    const seen = new Set<string>();
    for (let p = parentOf.get(id); p && !seen.has(p); p = parentOf.get(p)) {
      if (chosen.has(p)) return true;
      seen.add(p);
    }
    return false;
  };
  const items: TidyItem[] = [];
  for (const object of board.objects) {
    if (!chosen.has(object.id) || object.type === "connector") continue;
    if (object.type === "group" || carried(object.id)) continue;
    const box = objectBounds(board, object.id);
    if (box) items.push({ id: object.id, box });
  }
  return items;
}

/**
 * Where each item goes. The arrangement starts at the selection's top-left corner. Row keeps the
 * left-to-right order and aligns tops; Column keeps the top-to-bottom order and aligns lefts;
 * Grid keeps reading order (top, then left) in `columns` columns (default the square root,
 * rounded up), each column as wide as its widest item and each row as tall as its tallest.
 */
export function tidyBoxes(
  items: readonly TidyItem[],
  layout: TidyLayout,
  gap: number,
  columns?: number,
): Map<string, WbBox> {
  const out = new Map<string, WbBox>();
  if (items.length === 0) return out;
  const left = Math.min(...items.map((item) => item.box.x));
  const top = Math.min(...items.map((item) => item.box.y));
  const byX = (a: TidyItem, b: TidyItem) =>
    a.box.x - b.box.x || a.box.y - b.box.y;
  const byY = (a: TidyItem, b: TidyItem) =>
    a.box.y - b.box.y || a.box.x - b.box.x;
  const place = (item: TidyItem, x: number, y: number) =>
    out.set(item.id, { ...item.box, x: round2(x), y: round2(y) });
  if (layout === "row") {
    let x = left;
    for (const item of [...items].sort(byX)) {
      place(item, x, top);
      x += item.box.w + gap;
    }
    return out;
  }
  if (layout === "column") {
    let y = top;
    for (const item of [...items].sort(byY)) {
      place(item, left, y);
      y += item.box.h + gap;
    }
    return out;
  }
  const cols = Math.max(
    1,
    Math.min(items.length, columns ?? Math.ceil(Math.sqrt(items.length))),
  );
  const ordered = [...items].sort(byY);
  const widths: number[] = Array(cols).fill(0);
  const heights: number[] = [];
  ordered.forEach((item, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    widths[c] = Math.max(widths[c]!, item.box.w);
    heights[r] = Math.max(heights[r] ?? 0, item.box.h);
  });
  ordered.forEach((item, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    let x = left;
    for (let k = 0; k < c; k++) x += widths[k]! + gap;
    let y = top;
    for (let k = 0; k < r; k++) y += heights[k]! + gap;
    place(item, x, y);
  });
  return out;
}

/** Moves every item to its tidy box in one edit; a frame takes its members along. */
export function applyTidy(
  board: Whiteboard,
  items: readonly TidyItem[],
  boxes: ReadonlyMap<string, WbBox>,
): Whiteboard {
  let next = board;
  for (const item of items) {
    const to = boxes.get(item.id);
    if (!to) continue;
    next = translateObjects(
      next,
      [item.id],
      round2(to.x - item.box.x),
      round2(to.y - item.box.y),
    );
  }
  return next;
}

/** A typed gap: a finite number of at least zero, two decimals; null otherwise. */
export function parseGap(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? round2(value) : null;
}
