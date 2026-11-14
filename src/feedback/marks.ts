/**
 * DG-308 — the marks of one feedback screen: boxes, arrows and freehand pen strokes drawn on
 * the frozen picture, each numbered in drawing order and carrying one comment. Points are in
 * the CSS pixels of the captured viewport, so the same mark draws on the scaled picture in the
 * overlay (an SVG viewBox) and onto the full-resolution PNG (a canvas scaled by the device
 * pixel ratio). The hand-drawn look is the comment marks' own rough paths, seeded by the mark
 * id so a mark never changes shape between renders. React-free.
 */
import {
  arrowPath,
  catmull,
  rectPath,
  threadRng,
} from "../comments/marks/rough";
import type { FeedbackShape } from "./client";

export interface Point {
  x: number;
  y: number;
}

export interface FeedbackMark {
  id: string;
  shape: FeedbackShape;
  /** box: two corners; arrow: tail then head; pen: the stroke. */
  points: Point[];
  comment: string;
}

export interface MarksState {
  marks: FeedbackMark[];
  /** Earlier mark lists, newest last: Undo restores the last one. */
  past: FeedbackMark[][];
}

export const EMPTY_MARKS: MarksState = { marks: [], past: [] };

/** The most marks one submission may carry (the server's limit). */
export const MAX_MARKS = 30;

function commit(state: MarksState, marks: FeedbackMark[]): MarksState {
  return { marks, past: [...state.past, state.marks] };
}

export function addMark(state: MarksState, mark: FeedbackMark): MarksState {
  if (state.marks.length >= MAX_MARKS) return state;
  return commit(state, [...state.marks, mark]);
}

export function removeMark(state: MarksState, id: string): MarksState {
  if (!state.marks.some((mark) => mark.id === id)) return state;
  return commit(
    state,
    state.marks.filter((mark) => mark.id !== id),
  );
}

export function setComment(
  state: MarksState,
  id: string,
  comment: string,
): MarksState {
  const current = state.marks.find((mark) => mark.id === id);
  if (!current || current.comment === comment) return state;
  return commit(
    state,
    state.marks.map((mark) => (mark.id === id ? { ...mark, comment } : mark)),
  );
}

/** Drop a mark without an undo step (a new mark whose comment was abandoned). */
export function discardMark(state: MarksState, id: string): MarksState {
  const index = state.marks.findIndex((mark) => mark.id === id);
  if (index < 0) return state;
  const last = state.past[state.past.length - 1];
  // The mark's own "add" step goes with it, so Undo does not bring it back.
  const addedLast =
    last !== undefined &&
    last.length === state.marks.length - 1 &&
    !last.some((mark) => mark.id === id);
  return {
    marks: state.marks.filter((mark) => mark.id !== id),
    past: addedLast ? state.past.slice(0, -1) : state.past,
  };
}

export function undo(state: MarksState): MarksState {
  const previous = state.past[state.past.length - 1];
  if (!previous) return state;
  return { marks: previous, past: state.past.slice(0, -1) };
}

/** A mark's number: its place in drawing order, so deleting one renumbers the rest. */
export function markNumber(marks: readonly FeedbackMark[], id: string): number {
  return marks.findIndex((mark) => mark.id === id) + 1;
}

/** The contract's mark list: numbers in order, the shape and the trimmed comment. */
export function submittedMarks(marks: readonly FeedbackMark[]) {
  return marks.map((mark, index) => ({
    number: index + 1,
    shape: mark.shape,
    comment: mark.comment.trim(),
  }));
}

export function normalizedBox(a: Point, b: Point) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Whether a drawn gesture is a mark rather than a stray click. */
export function isMeaningful(mark: Pick<FeedbackMark, "shape" | "points">) {
  const [first, second] = mark.points;
  if (!first || !second) return false;
  if (mark.shape === "box") {
    const box = normalizedBox(first, mark.points[mark.points.length - 1]!);
    return box.width >= 8 && box.height >= 8;
  }
  if (mark.shape === "arrow")
    return distance(first, mark.points[mark.points.length - 1]!) >= 16;
  let length = 0;
  for (let i = 1; i < mark.points.length; i++)
    length += distance(mark.points[i - 1]!, mark.points[i]!);
  return length >= 12;
}

/** Thin a pen stroke: keep a point only once it is `min` pixels from the last kept one. */
export function simplify(points: readonly Point[], min = 3): Point[] {
  if (points.length <= 2) return [...points];
  const kept: Point[] = [points[0]!];
  for (const point of points.slice(1, -1))
    if (distance(point, kept[kept.length - 1]!) >= min) kept.push(point);
  kept.push(points[points.length - 1]!);
  return kept;
}

/** The SVG paths of one mark, in viewport pixels: the first is the main stroke. */
export function feedbackMarkPaths(mark: FeedbackMark): string[] {
  const r = threadRng(mark.id);
  const first = mark.points[0]!;
  const last = mark.points[mark.points.length - 1]!;
  if (mark.shape === "box") {
    const box = normalizedBox(first, last);
    return [
      rectPath(box.x, box.y, box.width, box.height, r, 3),
      rectPath(
        box.x + 3,
        box.y + 3,
        Math.max(box.width - 6, 1),
        Math.max(box.height - 6, 1),
        r,
        2.5,
      ),
    ];
  }
  if (mark.shape === "arrow")
    return [arrowPath(first.x, first.y, last.x, last.y, 0.12, r, 2)];
  return [catmull(simplify(mark.points).map((p) => [p.x, p.y]))];
}

/** Stroke widths of the main and second pass (the comment marks' pen). */
export const PEN_WIDTH = [3.2, 2.2] as const;

/**
 * Where a mark's number sits: the box's top-left corner, the arrow's tail, the stroke's start,
 * kept `inset` pixels inside the viewport.
 */
export function badgeCenter(
  mark: FeedbackMark,
  viewport: { width: number; height: number },
  inset = 14,
): Point {
  const first = mark.points[0]!;
  const anchor =
    mark.shape === "box"
      ? (() => {
          const box = normalizedBox(
            first,
            mark.points[mark.points.length - 1]!,
          );
          return { x: box.x, y: box.y };
        })()
      : first;
  return {
    x: Math.min(Math.max(anchor.x, inset), viewport.width - inset),
    y: Math.min(Math.max(anchor.y, inset), viewport.height - inset),
  };
}

/** The bounding box of a mark's points. */
export function markBounds(mark: FeedbackMark) {
  const xs = mark.points.map((p) => p.x);
  const ys = mark.points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * Where a mark's chip goes, in viewport pixels: to the right of the mark, else to its left,
 * vertically centred on it, always inside the viewport.
 */
export function chipPosition(
  mark: FeedbackMark,
  viewport: { width: number; height: number },
  chip: { width: number; height: number },
  gap = 12,
): Point {
  const bounds = markBounds(mark);
  const right = bounds.x + bounds.width + gap;
  const x =
    right + chip.width <= viewport.width
      ? right
      : Math.max(bounds.x - gap - chip.width, 0);
  const y = bounds.y + bounds.height / 2 - chip.height / 2;
  return {
    x: Math.min(Math.max(x, 0), Math.max(viewport.width - chip.width, 0)),
    y: Math.min(Math.max(y, 0), Math.max(viewport.height - chip.height, 0)),
  };
}
