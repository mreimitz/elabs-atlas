/**
 * DG-541: one spot on a board, as "Copy link here" writes it in an address, a comment anchors on
 * it and an opened link brings it into view. The scopes are the address's own
 * (`src/routes/use-hash.ts` `WhiteboardScope`); the server resolves the same ones
 * (`server/managed/whiteboard-scope.mjs`). Pure, so it is tested without a browser.
 */
import type { WhiteboardAnchor } from "../comments/model";
import type { WhiteboardScope } from "../routes/use-hash";
import { boundsOf, unitBounds } from "../spec/whiteboard-geometry.mjs";
import type {
  Point,
  Rect,
  WhiteboardBoard,
} from "../spec/whiteboard-source.mjs";
import type { ViewTransform } from "./view-transform";

/** Board units have at most two decimals. */
const cents = (value: number) => Math.round(value * 100) / 100 || 0;

/** `rect` as the board writes it, at least one unit wide and high so an address can carry it. */
export function boardRect(rect: Rect): Rect {
  return {
    x: cents(rect.x),
    y: cents(rect.y),
    w: Math.max(1, cents(rect.w)),
    h: Math.max(1, cents(rect.h)),
  };
}

const holds = (rect: Rect, point: Point) =>
  point.x >= rect.x &&
  point.y >= rect.y &&
  point.x <= rect.x + rect.w &&
  point.y <= rect.y + rect.h;

/** Where `scope` is on `board`, or null when it names nothing there (any more). */
export function scopeBox(
  board: WhiteboardBoard,
  scope: WhiteboardScope,
): Rect | null {
  if (scope.type === "rect") return scope.rect;
  if (scope.type === "area")
    return board.areas.find((area) => area.name === scope.name)?.rect ?? null;
  if (scope.type === "step") {
    const view = board.steps.find((step) => step.id === scope.id)?.view;
    if (!view) return null;
    if ("rect" in view) return view.rect;
    if ("objects" in view) return boundsOf(board, view.objects);
    if ("area" in view)
      return board.areas.find((area) => area.id === view.area)?.rect ?? null;
    return unitBounds(board, "frame" in view ? view.frame : view.layout);
  }
  const object = board.objects.find((entry) => entry.id === scope.id);
  if (!object || (scope.type !== "object" && object.type !== scope.type))
    return null;
  return unitBounds(board, scope.id);
}

/** What a person pointed at: these units, or (none) the empty board at `point`. */
export interface BoardPick {
  ids: readonly string[];
  point: Point;
}

/**
 * The address of a pick: the object, frame or layout itself; the area around several objects. On
 * the empty board it is the smallest named area there, else what the screen shows (`visible`).
 */
export function scopeOfPick(
  board: WhiteboardBoard,
  pick: BoardPick,
  visible: Rect,
): WhiteboardScope {
  const [id] = pick.ids;
  if (id !== undefined && pick.ids.length === 1) {
    const type = board.objects.find((object) => object.id === id)?.type;
    return {
      type: type === "frame" || type === "layout" ? type : "object",
      id,
    };
  }
  const around = boundsOf(board, pick.ids);
  if (around) return { type: "rect", rect: boardRect(around) };
  const [area] = board.areas
    .filter((entry) => holds(entry.rect, pick.point))
    .sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h);
  return area
    ? { type: "area", name: area.name }
    : { type: "rect", rect: boardRect(visible) };
}

/** What a comment on a pick anchors on; the empty board gives the spot itself. */
export function anchorOfPick(
  board: WhiteboardBoard,
  pick: BoardPick,
): WhiteboardAnchor {
  const [id] = pick.ids;
  if (id !== undefined && pick.ids.length === 1)
    return board.objects.find((object) => object.id === id)?.type === "frame"
      ? { kind: "whiteboard", frame: id }
      : { kind: "whiteboard", object: id };
  const around = boundsOf(board, pick.ids);
  return {
    kind: "whiteboard",
    rect: boardRect(around ?? { ...pick.point, w: 1, h: 1 }),
  };
}

/** Where a comment is shown on `board`: its target's place, else the last one it had. */
export function anchorPlace(
  board: WhiteboardBoard | null,
  anchor: WhiteboardAnchor,
): { box: Rect; gone: boolean } | null {
  if ("rect" in anchor) return { box: anchor.rect, gone: false };
  const id = "frame" in anchor ? anchor.frame : anchor.object;
  const object = board?.objects.find((entry) => entry.id === id);
  if (board && object && (!("frame" in anchor) || object.type === "frame")) {
    const box = unitBounds(board, id) ?? anchor.box;
    return box ? { box, gone: false } : null;
  }
  return anchor.box ? { box: anchor.box, gone: true } : null;
}

/** The board rectangle a `width` by `height` canvas shows at `camera`. */
export function visibleRect(
  camera: ViewTransform,
  width: number,
  height: number,
): Rect {
  return {
    x: -camera.x / camera.k,
    y: -camera.y / camera.k,
    w: width / camera.k,
    h: height / camera.k,
  };
}
