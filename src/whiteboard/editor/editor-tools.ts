/**
 * DG-534: the editor's tools and what a creation gesture makes, as pure functions over the board.
 * The controller calls these; the tool row and the keyboard name the same tools by the same
 * letters (`TOOLS`), so the two paths cannot drift.
 *
 * Product calls (Whiteboards product owner, 2026-12-06, this deliverable):
 * - A creation tool makes one object and hands back the Select tool (no sticky mode yet: a held
 *   modifier would collide with Shift's aspect and Alt's touching rule).
 * - A click places a default-size object centred on the pointer; a drag draws its box (a drag
 *   smaller than the geometry module's minimum size counts as a click).
 * - A new object whose box lies inside an unlocked frame joins that frame, as a drop would.
 * - Sticky, Text and Frame open for typing at once (the frame for its name); a shape and a
 *   connector stay selected.
 * - Enter with a creation tool on places the object without a pointer: at the view's centre
 *   (`freeBox` steps past an object already there), a frame around the selection (`frameAround`),
 *   a connector between the selected objects.
 */
import {
  MIN_SIZE,
  TITLE_BAND,
  topmostAt,
} from "../../spec/whiteboard-geometry.mjs";
import type {
  Point,
  Rect,
  ShapeKind,
  WhiteboardBoard,
  WhiteboardObject,
} from "../../spec/whiteboard-source.mjs";

import { layoutOfCell } from "../../spec/whiteboard-geometry.mjs";
import {
  LAYOUT_SIZE,
  cellAt,
  cellBounds,
} from "../../spec/whiteboard-layout.mjs";
import { labelBox } from "../board-text";

/** A layout as the normalized board holds it. */
export type LayoutObject = Extract<WhiteboardObject, { type: "layout" }>;

export type EditorTool =
  | "select"
  | "hand"
  | "sticky"
  | "text"
  | "shape"
  | "connector"
  | "pen"
  | "eraser"
  | "frame"
  | "layout";

/** DG-535: freehand ink; both stay on after a stroke. */
export type InkTool = "pen" | "eraser";

/** The tools that make one object and hand back Select. */
export type CreationTool = Exclude<EditorTool, "select" | "hand" | InkTool>;

export const isInkTool = (tool: EditorTool): tool is InkTool =>
  tool === "pen" || tool === "eraser";

export const isCreationTool = (tool: EditorTool): tool is CreationTool =>
  tool !== "select" && tool !== "hand" && !isInkTool(tool);

/** The tool row, left to right, with each tool's letter (the keyboard map). */
export const TOOLS: readonly { tool: EditorTool; key: string }[] = [
  { tool: "select", key: "V" },
  { tool: "hand", key: "H" },
  { tool: "sticky", key: "N" },
  { tool: "text", key: "T" },
  { tool: "shape", key: "R" },
  { tool: "connector", key: "C" },
  { tool: "frame", key: "F" },
  { tool: "layout", key: "G" },
  { tool: "pen", key: "D" },
  { tool: "eraser", key: "X" },
];

/** The shape set, in the Shape menu's order (item "Proposed defaults"). */
export const SHAPE_KINDS: readonly ShapeKind[] = [
  "rect",
  "rounded",
  "ellipse",
  "diamond",
  "triangle",
  "cylinder",
];

/** The size a click places, in board units. */
export const DEFAULT_SIZE: Readonly<
  Record<CreationTool, { w: number; h: number }>
> = {
  sticky: { w: 160, h: 160 },
  text: { w: 240, h: 48 },
  shape: { w: 200, h: 120 },
  // A connector drawn by a click runs this far to the right.
  connector: { w: 160, h: 0 },
  frame: { w: 480, h: 320 },
  layout: { ...LAYOUT_SIZE },
};

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;

/** The box a creation gesture makes: the drag's rectangle, or the default size around `start`. */
export function creationBox(
  tool: CreationTool,
  start: Point,
  end: Point | null,
): Rect {
  if (end) {
    const w = Math.abs(end.x - start.x);
    const h = Math.abs(end.y - start.y);
    if (w >= MIN_SIZE && h >= MIN_SIZE)
      return {
        x: round2(Math.min(start.x, end.x)),
        y: round2(Math.min(start.y, end.y)),
        w: round2(w),
        h: round2(h),
      };
  }
  const size = DEFAULT_SIZE[tool];
  return {
    x: round2(start.x - size.w / 2),
    y: round2(start.y - size.h / 2),
    w: size.w,
    h: size.h,
  };
}

/** How far an object placed by Enter steps right and down from one already there. */
export const PLACE_STEP = 16;

/** The default-size box around `centre`, stepped until no object has its top-left corner. */
export function freeBox(
  board: WhiteboardBoard,
  tool: CreationTool,
  centre: Point,
): Rect {
  const taken = new Set<string>();
  for (const object of board.objects)
    if ("box" in object) taken.add(`${object.box.x} ${object.box.y}`);
  const box = creationBox(tool, centre, null);
  // Each step reaches a new corner, so as many steps as there are corners always suffice.
  for (let n = taken.size; n > 0 && taken.has(`${box.x} ${box.y}`); n--) {
    box.x = round2(box.x + PLACE_STEP);
    box.y = round2(box.y + PLACE_STEP);
  }
  return box;
}

/** The space a frame placed by Enter leaves around the selection, below its title band too. */
export const FRAME_PADDING = 16;

/** The frame's box around `bounds`, with room for its title band above them. */
export function frameAround(bounds: Rect): Rect {
  return {
    x: round2(bounds.x - FRAME_PADDING),
    y: round2(bounds.y - FRAME_PADDING - TITLE_BAND),
    w: round2(bounds.w + 2 * FRAME_PADDING),
    h: round2(bounds.h + 2 * FRAME_PADDING + TITLE_BAND),
  };
}

const inside = (box: Rect, p: Point) =>
  p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;

/** Objects a connector end binds to: anything with its own box but a container. */
const BINDABLE = new Set(["sticky", "text", "shape", "image", "placement"]);

/** The box of object `id` when a connector end can bind to it, else null. */
export function connectableBox(
  board: WhiteboardBoard,
  id: string,
): Rect | null {
  const object = board.objects.find((o) => o.id === id);
  if (object)
    return BINDABLE.has(object.type) && "box" in object ? object.box : null;
  const layout = layoutOfCell(board, id);
  return layout ? cellBounds(layout, id) : null;
}

/**
 * The topmost object a connector end at `point` binds to; null over empty canvas. DG-538: an empty
 * place in a layout binds to its cell, and a cell's content wins over the cell.
 */
export function bindTargetAt(
  board: WhiteboardBoard,
  point: Point,
): string | null {
  for (let i = board.objects.length - 1; i >= 0; i--) {
    const object = board.objects[i]!;
    if (object.type === "layout" && inside(object.box, point))
      return contentAt(board, object, point) ?? cellAt(object, point);
    if (
      BINDABLE.has(object.type) &&
      "box" in object &&
      inside(object.box, point)
    )
      return object.id;
  }
  return null;
}

/** The content of `layout` a connector end at `point` binds to, wherever it is in the z order. */
function contentAt(
  board: WhiteboardBoard,
  layout: LayoutObject,
  point: Point,
): string | null {
  const members = new Set(layout.cells.flatMap((cell) => cell.members));
  for (const object of board.objects)
    if (
      members.has(object.id) &&
      BINDABLE.has(object.type) &&
      "box" in object &&
      inside(object.box, point)
    )
      return object.id;
  return null;
}

export { frameFor } from "../../spec/whiteboard-precision-edit.mjs";

/** The one text an object carries and its key: a sticky's and a text's text, a label, a title. */
export type TextField = "text" | "label" | "title";

export function textFieldOf(
  object: WhiteboardObject | undefined,
): TextField | null {
  switch (object?.type) {
    case "sticky":
    case "text":
      return "text";
    case "shape":
    case "connector":
      return "label";
    case "frame":
      return "title";
    case "layout":
      // Only a card shows its title on the board.
      return object.layout === "card" ? "title" : null;
    default:
      return null;
  }
}

/**
 * The object whose text a double-click at `point` edits, itself and not its group: the topmost one
 * there, as a click finds it, if it has a text. What lies on top of a text keeps it closed.
 */
export function textObjectAt(
  board: WhiteboardBoard,
  point: Point,
): string | null {
  const id = topmostAt(board, point, { labelBox });
  const object = board.objects.find((o) => o.id === id);
  return object && textFieldOf(object) ? object.id : null;
}
