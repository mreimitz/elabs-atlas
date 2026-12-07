/**
 * DG-534: what the editor's gestures mean, as pure functions over the shared geometry module
 * (`whiteboard-geometry.mjs`) and the shared edit commands (`whiteboard-edit.mjs`). The pointer,
 * the keyboard and (later) the menus call these, never the geometry or the commands directly, so
 * every path answers the same membership and writes the same geometry as MCP does.
 */
import {
  boundsOf,
  defaultAspectLocked,
  expandForMove,
  resizeBox,
  scaleObjects,
  selectAll,
  selectAt,
  selectRect,
  type GeometryPatch,
  type MarqueeMode,
  type ResizeHandle,
  type SelectionResult,
} from "../../spec/whiteboard-geometry.mjs";
import {
  duplicate,
  removeObjects,
  translate,
  updateObjects,
  type EditOptions,
  type EditResult,
} from "../../spec/whiteboard-edit.mjs";
import type { DocumentKind } from "../../managed/guards";
import { labelBox } from "../board-text";
import { keepsAspect } from "./placement";
import { outlineOrder } from "../outline-tree";
import type {
  Point,
  Rect,
  WhiteboardBoard,
  WhiteboardObject,
} from "../../spec/whiteboard-source.mjs";

/** Board units an arrow key moves the selection; with Shift, `ARROW_FINE`. */
export const ARROW_STEP = 8;
export const ARROW_FINE = 1;
/** Screen pixels a pointer travels before a press becomes a drag (mouse and pen). */
export const DRAG_THRESHOLD = 4;
/** The same on touch, where a finger wobbles more than a mouse (item "Feedback"). */
export const TOUCH_DRAG_THRESHOLD = 8;
/** How long a finger rests without moving before the context menu opens. */
export const LONG_PRESS_MS = 500;

// ── Selection: the three UI paths (E1) ─────────────────────────────────────

/** A click at `point`: the topmost unit there. */
export function clickSelection(
  board: WhiteboardBoard,
  point: Point,
): SelectionResult {
  return selectAt(board, point, { labelBox });
}

/** A marquee over `rect` (any direction) by the touching or enclosing rule. */
export function marqueeSelection(
  board: WhiteboardBoard,
  rect: Rect,
  mode: MarqueeMode,
): SelectionResult {
  return selectRect(board, rect, mode);
}

/** Select all (Mod+A): every eligible unit. */
export function allSelection(board: WhiteboardBoard): SelectionResult {
  return selectAll(board);
}

/** The marquee rule a drag uses: enclosing by default, touching while Alt is held. */
export function marqueeMode(alt: boolean): MarqueeMode {
  return alt ? "touching" : "enclosing";
}

/** The rectangle from a drag's start to its current point, with positive width and height. */
export function dragRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

/**
 * Units in outline order (the Outline panel's order, `outline-tree.ts`: depth first, members
 * beneath their frame, each level in z order): what Tab and Shift+Tab walk. Only selectable units
 * count (a group's members and locked units are skipped, as Select all skips them).
 */
export function outlineUnits(board: WhiteboardBoard): string[] {
  const units = new Set(selectAll(board).ids);
  return outlineOrder(board).filter((id) => units.has(id));
}

// ── Move ───────────────────────────────────────────────────────────────────

const byIdOf = (board: WhiteboardBoard) => {
  const map = new Map<string, WhiteboardObject>();
  for (const object of board.objects) map.set(object.id, object);
  return map;
};

/** Every object a unit carries (itself, group, frame and cell members), recursively. */
function carried(
  byId: ReadonlyMap<string, WhiteboardObject>,
  id: string,
  out = new Set<string>(),
): Set<string> {
  if (out.has(id)) return out;
  const object = byId.get(id);
  if (!object) return out;
  out.add(id);
  if (object.type === "group" || object.type === "frame")
    for (const member of object.members) carried(byId, member, out);
  if (object.type === "layout")
    for (const cell of object.cells)
      for (const member of cell.members) carried(byId, member, out);
  return out;
}

/**
 * Splits the units a move would carry into those that can move and those left because a locked
 * object rides in them (a locked member of a frame keeps the whole frame in place).
 */
export function movePlan(
  board: WhiteboardBoard,
  units: readonly string[],
): { movable: string[]; locked: string[] } {
  const byId = byIdOf(board);
  const movable: string[] = [];
  const locked: string[] = [];
  for (const unit of units) {
    const ids = carried(byId, unit);
    if ([...ids].some((id) => byId.get(id)?.locked === true)) locked.push(unit);
    else movable.push(unit);
  }
  return { movable, locked };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The geometry a move of `units` by (dx, dy) shows, as the edit command `translate` writes it. */
export function movePatches(
  board: WhiteboardBoard,
  units: readonly string[],
  dx: number,
  dy: number,
): Map<string, GeometryPatch> {
  const byId = byIdOf(board);
  const shift = (p: Point) => ({ x: r2(p.x + dx), y: r2(p.y + dy) });
  const patches = new Map<string, GeometryPatch>();
  for (const id of expandForMove(board, units)) {
    const object = byId.get(id);
    if (!object) continue;
    if ("box" in object)
      patches.set(id, { box: { ...object.box, ...shift(object.box) } });
    else if (object.type === "ink")
      patches.set(id, { at: shift(object.at), points: object.points });
    else if (object.type === "connector") {
      const patch: { from?: { point: Point }; to?: { point: Point } } = {};
      if ("point" in object.from)
        patch.from = { point: shift(object.from.point) };
      if ("point" in object.to) patch.to = { point: shift(object.to.point) };
      patches.set(id, patch);
    }
  }
  return patches;
}

/** The one edit command a finished move writes. */
export function moveCommand(
  text: string,
  units: readonly string[],
  dx: number,
  dy: number,
  options?: EditOptions,
): EditResult {
  return translate(text, units, r2(dx), r2(dy), options);
}

// ── Resize (E2) ────────────────────────────────────────────────────────────

/**
 * Whether a resize keeps the aspect ratio: the object's default, inverted while Shift is held. An
 * Atlas asset's default is its kind's (`keepsAspect`; `kindOf` answers null while it is not known).
 */
export function aspectFor(
  board: WhiteboardBoard,
  units: readonly string[],
  shift: boolean,
  kindOf?: (object: WhiteboardObject) => DocumentKind | null,
): boolean {
  const single =
    units.length === 1 ? board.objects.find((o) => o.id === units[0]) : null;
  if (single?.type === "placement" && kindOf)
    return keepsAspect(kindOf(single)) !== shift;
  return defaultAspectLocked(single) !== shift;
}

export interface ResizePlan {
  from: Rect;
  to: Rect;
  patches: Map<string, GeometryPatch>;
}

/** The boxes a drag of `handle` by `delta` (board units) makes of the selection. */
export function resizePlan(
  board: WhiteboardBoard,
  units: readonly string[],
  handle: ResizeHandle,
  delta: Point,
  aspect: boolean,
): ResizePlan | null {
  const from = boundsOf(board, units);
  if (!from) return null;
  const to = resizeBox(from, handle, delta, { aspect });
  return { from, to, patches: scaleObjects(board, units, from, to) };
}

/** The one edit command a finished resize writes: each patch as an object update. */
export function resizeCommand(
  text: string,
  patches: ReadonlyMap<string, GeometryPatch>,
  options?: EditOptions,
): EditResult {
  const updates = [...patches].map(([id, patch]) => ({
    id,
    set: patch as Record<string, unknown>,
  }));
  if (updates.length === 0) return { ok: true, text, changed: false, ids: [] };
  return updateObjects(text, updates, options);
}

// ── Delete and duplicate ───────────────────────────────────────────────────

export function removeCommand(
  text: string,
  units: readonly string[],
  options?: EditOptions,
): EditResult {
  return removeObjects(text, units, options);
}

export function duplicateCommand(
  text: string,
  units: readonly string[],
  options?: EditOptions,
): EditResult<{ copies?: Record<string, string> }> {
  return duplicate(text, units, options);
}
