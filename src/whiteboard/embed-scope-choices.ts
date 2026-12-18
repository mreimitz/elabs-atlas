/**
 * DG-540: the choices of the reference picker's whiteboard scope ("Show in document"): which of
 * "Whole board", "Walkthrough excerpt" and "Selected area" a scope is, the scope each choice
 * starts from, the areas the "Area" select offers (frames, then named areas), the excerpt's
 * ticked steps in walkthrough order, and the selected rectangle as it is dragged, resized and
 * moved with the arrow keys. Pure, so the picker's rules are tested without a browser.
 */
import type { BoardScope } from "../spec/whiteboard-embed-scope.mjs";
import type {
  Point,
  Rect,
  WhiteboardBoard,
} from "../spec/whiteboard-source.mjs";
import { embedCrop } from "./embed-crop";
import { pickLabel } from "./pick-label";

export type ScopeMode = "whole" | "steps" | "area";

/** The "Show in document" choice a scope belongs to. */
export function scopeMode(scope: BoardScope | null | undefined): ScopeMode {
  if (!scope) return "whole";
  return scope.type === "steps" ? "steps" : "area";
}

export interface AreaChoice {
  /** The select's value: `frame:<id>` or `area:<name>`. */
  readonly value: string;
  readonly label: string;
  readonly scope: BoardScope;
}

/** The "Area" select's value for a custom rectangle. */
export const CUSTOM_AREA = "custom";

/** The board's frames, then its named areas, as the "Area" select lists them. */
export function areaChoices(board: WhiteboardBoard): AreaChoice[] {
  const frames: AreaChoice[] = board.objects
    .filter((object) => object.type === "frame")
    .map((frame) => ({
      value: `frame:${frame.id}`,
      label: pickLabel(board, [frame.id]),
      scope: { type: "frame", id: frame.id },
    }));
  const areas: AreaChoice[] = board.areas
    .filter((area) => area.name)
    .map((area) => ({
      value: `area:${area.name}`,
      label: area.name,
      scope: { type: "area", name: area.name },
    }));
  return [...frames, ...areas];
}

/** The "Area" select's value for an area-mode scope. */
export function areaChoiceValue(scope: BoardScope): string {
  if (scope.type === "frame") return `frame:${scope.id}`;
  if (scope.type === "area") return `area:${scope.name}`;
  return CUSTOM_AREA;
}

/** A rectangle in whole board units, at least one unit wide and high. */
export function roundRect(rect: Rect): Rect {
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  return {
    x,
    y,
    w: Math.max(1, Math.round(rect.x + rect.w) - x),
    h: Math.max(1, Math.round(rect.y + rect.h) - y),
  };
}

/** The rectangle a board with nothing drawn starts from. */
const EMPTY_BOARD_RECT: Rect = { x: 0, y: 0, w: 800, h: 450 };

/** The scope a "Show in document" choice starts from; undefined: the whole board. */
export function defaultScope(
  mode: ScopeMode,
  board: WhiteboardBoard,
  home: Rect | null,
): BoardScope | undefined {
  if (mode === "whole") return undefined;
  if (mode === "steps") {
    const first = board.steps[0];
    return first ? { type: "steps", ids: [first.id] } : undefined;
  }
  const [choice] = areaChoices(board);
  if (choice) return choice.scope;
  return { type: "rect", rect: roundRect(home ?? EMPTY_BOARD_RECT) };
}

/**
 * The excerpt's steps after `id` is ticked or unticked, in walkthrough order. The last ticked
 * step stays: an excerpt has at least one.
 */
export function tickStep(
  board: WhiteboardBoard,
  ids: readonly string[],
  id: string,
  ticked: boolean,
): string[] {
  const chosen = new Set(ids);
  if (ticked) chosen.add(id);
  else if (chosen.size > 1) chosen.delete(id);
  return board.steps.map((step) => step.id).filter((each) => chosen.has(each));
}

/** Whether `rect` is a rectangle a scope can name. */
export function validRect(rect: Rect | undefined): rect is Rect {
  return (
    !!rect &&
    [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) &&
    rect.w > 0 &&
    rect.h > 0
  );
}

/** The part of the board an area-mode scope shows (a frame with its margin); null when none. */
export function selectionBox(
  board: WhiteboardBoard,
  home: Rect | null,
  scope: BoardScope | null | undefined,
): Rect | null {
  if (!scope || scope.type === "steps") return null;
  if (scope.type === "rect") return validRect(scope.rect) ? scope.rect : null;
  const crop = embedCrop(board, home, scope);
  return crop.removed ? null : crop.box;
}

/** The smallest rectangle holding both; either may be absent. */
export function unionBox(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

/** What a pointer drag on the preview takes hold of: a new rectangle, its body, or a handle. */
export type DragHold =
  "new" | "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;

/**
 * The rectangle after a drag from `from` to `to` (board points) that took hold of `hold` on
 * `start`. A handle dragged past the opposite side turns the rectangle over; the result is
 * whole units and at least one unit in each direction.
 */
export function dragRect(
  start: Rect,
  hold: DragHold,
  from: Point,
  to: Point,
): Rect {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (hold === "move")
    return roundRect({ ...start, x: start.x + dx, y: start.y + dy });
  if (hold === "new")
    return roundRect({
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      w: Math.abs(to.x - from.x),
      h: Math.abs(to.y - from.y),
    });
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (hold.includes("w")) left += dx;
  if (hold.includes("e")) right += dx;
  if (hold.includes("n")) top += dy;
  if (hold.includes("s")) bottom += dy;
  return roundRect({
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    w: Math.abs(right - left),
    h: Math.abs(bottom - top),
  });
}

/** The units an arrow key moves the selected rectangle; Shift moves it by one. */
export const NUDGE = 8;

/** The rectangle after an arrow key; null for any other key. */
export function nudgeRect(
  rect: Rect,
  key: string,
  shift: boolean,
): Rect | null {
  const step = shift ? 1 : NUDGE;
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const move = moves[key];
  if (!move) return null;
  return roundRect({ ...rect, x: rect.x + move[0], y: rect.y + move[1] });
}
