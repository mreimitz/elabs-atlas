/**
 * DG-542: what a whiteboard export draws, decided once for the server and the page the render
 * service photographs (src/whiteboard/export/board-export-route.tsx).
 *
 * A PNG is one box of the board at a scale; a PDF is an ordered list of frames and steps, one per
 * A4 landscape page. The page reads exactly the version (revision or publication) the export
 * names, so a page is named by its position on that version: `f<n>` is the board's n-th frame
 * (board order, from 0), `s<n>` its n-th step. That keeps a 30-page address short whatever the
 * IDs, and it cannot point at another board's part. Pure.
 */
import { stepBox } from "./whiteboard-steps.mjs";

/** The most pages one PDF export holds (the render service's own limit). */
export const WHITEBOARD_EXPORT_MAX_PAGES = 30;
/** The longest side of an exported PNG, in pixels. */
export const WHITEBOARD_EXPORT_LONG_SIDE = 8192;
/** The scales a PNG is drawn at. */
export const WHITEBOARD_EXPORT_SCALES = Object.freeze([1, 2, 3]);
/** The colour schemes an export is drawn in. */
export const WHITEBOARD_EXPORT_THEMES = Object.freeze(["light", "dark"]);

const PAGE_TOKEN = /^([fs])(0|[1-9]\d{0,3})$/;

const frames = (board) =>
  board.objects.filter((object) => object.type === "frame");

/** The token naming `page` (`{ type: "frame" | "step", id }`) on `board`, or null. */
export function exportPageToken(board, page) {
  if (page?.type === "frame") {
    const at = frames(board).findIndex((frame) => frame.id === page.id);
    return at < 0 ? null : `f${at}`;
  }
  if (page?.type === "step") {
    const at = board.steps.findIndex((step) => step.id === page.id);
    return at < 0 ? null : `s${at}`;
  }
  return null;
}

/** The frame or step `token` names on `board`, or null. */
export function exportPageOfToken(board, token) {
  const match = PAGE_TOKEN.exec(String(token));
  if (!match) return null;
  const at = Number(match[2]);
  const found = match[1] === "f" ? frames(board)[at] : board.steps[at];
  return found
    ? { type: match[1] === "f" ? "frame" : "step", id: found.id }
    : null;
}

/** Board units carry at most two decimals in an export's address. */
const cents = (value) => Math.round(value * 100) / 100 || 0;

/** `box` as an export draws it: two decimals, at least one unit wide and high. */
export function exportBox(box) {
  return {
    x: cents(box.x),
    y: cents(box.y),
    w: Math.max(1, cents(box.w)),
    h: Math.max(1, cents(box.h)),
  };
}

/** Where a PDF page's frame or step is on `board`, or null when it names nothing there. */
export function exportPageBox(board, page) {
  if (page?.type === "frame") {
    const frame = frames(board).find((entry) => entry.id === page.id);
    return frame ? exportBox(frame.box) : null;
  }
  if (page?.type === "step") {
    const step = board.steps.find((entry) => entry.id === page.id);
    const box = step ? stepBox(board, step) : null;
    return box ? exportBox(box) : null;
  }
  return null;
}

/**
 * The pixel size of a PNG of `box` at `scale`: the box times the scale, made smaller as a whole
 * when the long side would pass `WHITEBOARD_EXPORT_LONG_SIDE`; never below one pixel.
 */
export function exportPngSize(box, scale) {
  const width = box.w * scale;
  const height = box.h * scale;
  const fit = Math.min(
    1,
    WHITEBOARD_EXPORT_LONG_SIDE / Math.max(width, height),
  );
  return {
    width: Math.max(
      1,
      Math.min(WHITEBOARD_EXPORT_LONG_SIDE, Math.round(width * fit)),
    ),
    height: Math.max(
      1,
      Math.min(WHITEBOARD_EXPORT_LONG_SIDE, Math.round(height * fit)),
    ),
  };
}

/** DG-593: said by an export of a board that holds a placed item, in the dialog and over MCP. */
export const WHITEBOARD_PLACED_NOTE =
  "Placed items are drawn as empty boxes. They are shown in Atlas itself.";

/** Whether `board` holds a placed document or a picture, which an export draws as a box. */
export function holdsPlacedItem(board) {
  return (board?.objects ?? []).some(
    (object) => object.type === "placement" || object.type === "image",
  );
}
