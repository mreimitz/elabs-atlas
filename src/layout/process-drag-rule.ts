/**
 * DG-94 P4c — where a dragged process step may go, and where the written positions put the steps.
 * One rule, used by the `swimlane-layered` family when it lays out a manual process (so a file
 * opened anywhere, the published viewer included, draws the same picture) and by the canvas while
 * a step is dragged or nudged (so the preview is the drop). Pure and React-free.
 *
 * The rule (docs/dialect-v2.md §9.10):
 * - **Inside its cell.** The step's whole drag footprint (shape, beside text, branch labels on
 *   every side they may take, side stubs, loops, route escapes) stays inside its cell, its lane
 *   content ∩ its phase content: the box `dragClamp` gives (swimlane-layered-place.ts), and
 *   across the flow `CELL_MARGIN` more off the lane's rules.
 * - **Its row along the flow.** Along the flow axis (TB: y, LR: x) the step keeps the row its
 *   rank gives it. A step dragged above its predecessor would turn a forward edge against the
 *   flow and could sit on another row's steps or routing channels; the rank is the process logic,
 *   the place across the lane is the author's.
 * - **Between its neighbours across the flow.** Across the flow (TB: x, LR: y) it slides freely
 *   within the cell, but never onto or past a step of its own cell whose row overlaps its own
 *   (its in-row neighbours, an annotation beside it included): it stops a gap short of each,
 *   where the gap is the room both footprints need, or the automatic layout's own spacing when
 *   that is smaller (so the automatic place is always allowed).
 *
 * Positions in the text are relative to the step's cell (`ProcStepData.position`), so inserting a
 * lane or widening a phase never pushes a dragged step out of place. Only the across-flow
 * coordinate is read; the along-flow one, if written, is not (the row decides it).
 */
import type {
  ProcLayoutDirection,
  ProcRect,
  ProcessLayout,
} from "../spec/flow-spec/process-layout";
import {
  dragClamp,
  type ProcessLayoutWithDrag,
} from "./families/swimlane-layered-place";

export type ProcPosition = { x: number; y: number };

/** The top-lefts a step may take while dragged: every coordinate between `min` and `max`. */
export interface StepDragRange {
  min: ProcPosition;
  max: ProcPosition;
  /** The step's cell (what a written position is relative to). */
  cell: ProcRect;
}

/** The smallest gap kept between two in-row neighbours beyond their footprints, in px. */
export const NEIGHBOUR_GAP = 8;

/**
 * How far a dragged step stays off its cell's rules across the flow, beyond its footprint, in px
 * (a shape flush against a lane rule reads as touching the next lane); its automatic place may be
 * closer, and stays allowed.
 */
export const CELL_MARGIN = 8;

/** A position far outside every drawing: `dragClamp` of it is an edge of the step's box. */
const FAR = 1e9;

type Axis = "x" | "y";
interface Axes {
  /** Along the flow. */
  u: Axis;
  /** Across the flow. */
  v: Axis;
  /** Extent across the flow. */
  sv: "width" | "height";
  /** Extent along the flow. */
  su: "width" | "height";
  /** The footprint sides on the low and high side across the flow. */
  low: "left" | "top";
  high: "right" | "bottom";
}

/** The across-flow axis of a direction: TB → x, LR → y. */
export function acrossAxis(direction: ProcLayoutDirection): Axis {
  return direction === "TB" ? "x" : "y";
}

const axesOf = (direction: ProcLayoutDirection): Axes =>
  direction === "TB"
    ? {
        u: "y",
        v: "x",
        sv: "width",
        su: "height",
        low: "left",
        high: "right",
      }
    : {
        u: "x",
        v: "y",
        sv: "height",
        su: "width",
        low: "top",
        high: "bottom",
      };

const sameRect = (a: ProcRect, b: ProcRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

type Step = ProcessLayout["steps"][number];

/**
 * What the rule reads off the automatic layout of a scene (the same for every layout of it):
 * built once per layout (`dragModel`) and shared by `resolveStepPositions` and `stepDragRanges`.
 */
export interface DragModel {
  axes: Axes;
  steps: Map<string, Step>;
  /** Steps sorted by their automatic across-flow coordinate. */
  order: Step[];
  /** The `dragClamp` box per step (top-left range inside its cell). */
  box: Map<string, { min: ProcPosition; max: ProcPosition }>;
  /** In-row neighbours per step: below and above it across the flow, each with the gap kept. */
  below: Map<string, { id: string; gap: number }[]>;
  above: Map<string, { id: string; gap: number }[]>;
}

/** The rule's model of `auto`, the automatic layout of a scene in `direction`. */
export function dragModel(
  auto: ProcessLayoutWithDrag,
  direction: ProcLayoutDirection,
): DragModel {
  const axes = axesOf(direction);
  const { u, v, su, sv, low, high } = axes;
  const steps = new Map(auto.steps.map((s) => [s.id, s]));
  const order = [...auto.steps].sort(
    (a, b) => a.rect[v] - b.rect[v] || (a.id < b.id ? -1 : 1),
  );
  const box = new Map<string, { min: ProcPosition; max: ProcPosition }>();
  for (const s of auto.steps) {
    const min = dragClamp(auto, s.id, { x: -FAR, y: -FAR });
    const max = dragClamp(auto, s.id, { x: FAR, y: FAR });
    // Across the flow, CELL_MARGIN off the lane's rules (unless the automatic place is closer).
    const inside = (value: number) => clamp(value, min[v], max[v]);
    const lo = inside(Math.min(min[v] + CELL_MARGIN, s.rect[v]));
    const hi = inside(Math.max(max[v] - CELL_MARGIN, s.rect[v]));
    box.set(s.id, {
      min: { ...min, [v]: Math.min(lo, hi) },
      max: { ...max, [v]: Math.max(lo, hi) },
    });
  }
  const below = new Map<string, { id: string; gap: number }[]>();
  const above = new Map<string, { id: string; gap: number }[]>();
  const none = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const s of order) {
    below.set(s.id, []);
    above.set(s.id, []);
  }
  for (let i = 0; i < order.length; i++)
    for (let j = i + 1; j < order.length; j++) {
      const a = order[i]!;
      const b = order[j]!;
      if (!sameRect(a.cell, b.cell)) continue;
      const rowsOverlap =
        a.rect[u] < b.rect[u] + b.rect[su] &&
        b.rect[u] < a.rect[u] + a.rect[su];
      if (!rowsOverlap) continue;
      const room =
        (auto.dragFacts?.[a.id]?.reserve ?? none)[high] +
        (auto.dragFacts?.[b.id]?.reserve ?? none)[low] +
        NEIGHBOUR_GAP;
      const spacing = b.rect[v] - (a.rect[v] + a.rect[sv]);
      const gap = Math.max(0, Math.min(room, spacing));
      above.get(a.id)!.push({ id: b.id, gap });
      below.get(b.id)!.push({ id: a.id, gap });
    }
  return { axes, steps, order, box, below, above };
}

const clamp = (value: number, lo: number, hi: number) =>
  Math.min(Math.max(value, lo), hi);

/** The across-flow interval step `s` may take, given where its neighbours are. */
function interval(
  m: DragModel,
  s: Step,
  lowerAt: (id: string) => number,
  upperAt: (id: string) => number,
): [number, number] {
  const { v, sv } = m.axes;
  const box = m.box.get(s.id)!;
  let lo = box.min[v];
  let hi = box.max[v];
  for (const { id, gap } of m.below.get(s.id)!)
    lo = Math.max(lo, Math.ceil(lowerAt(id) + m.steps.get(id)!.rect[sv] + gap));
  for (const { id, gap } of m.above.get(s.id)!)
    hi = Math.min(hi, Math.floor(upperAt(id) - gap - s.rect[sv]));
  return [lo, hi];
}

/**
 * The absolute top-left of every step with a written position, for `placeProcess`'s overrides:
 * `written` maps a step id to its cell-relative position as written; the result keeps the step's
 * automatic row along the flow and places it across the flow by the rule above. A step without a
 * written across-flow coordinate stays at its automatic place.
 *
 * Collisions are packed, never stacked: across the flow each step must clear the in-row
 * neighbours before it (its gap past their right or bottom side) and leave room for those after
 * it, so a forward pass finds the lowest place each step can take and a backward pass the
 * highest, and each step then takes its written place clamped between where the steps before it
 * landed and that highest place. Written places that do not collide land exactly as written; ones
 * that do are pushed apart as little as the order allows (three 100 px steps written onto one spot
 * of a 450 px cell land side by side). The automatic places are always such a packing, so one
 * exists; should none (a model inconsistent with its layout), every step keeps its automatic place.
 */
export function resolveStepPositions(
  m: DragModel,
  written: ReadonlyMap<string, { x?: number; y?: number }>,
): Map<string, ProcPosition> {
  const out = new Map<string, ProcPosition>();
  const { u, v, sv } = m.axes;
  const target = new Map<string, number>();
  const lo = new Map<string, number>();
  const hi = new Map<string, number>();
  for (const s of m.order) {
    const at = written.get(s.id)?.[v];
    const box = m.box.get(s.id)!;
    const free = typeof at === "number" && Number.isFinite(at);
    target.set(
      s.id,
      free
        ? clamp(Math.round(s.cell[v] + at), box.min[v], box.max[v])
        : s.rect[v],
    );
    // A step without a written place is fixed at its automatic one.
    lo.set(s.id, free ? box.min[v] : s.rect[v]);
    hi.set(s.id, free ? box.max[v] : s.rect[v]);
  }
  if (![...written.values()].some((w) => typeof w[v] === "number")) return out;
  // The lowest place each step can take after the ones before it, the highest before the rest.
  const sizeOf = (id: string) => m.steps.get(id)!.rect[sv];
  for (const s of m.order)
    for (const { id, gap } of m.below.get(s.id)!)
      lo.set(
        s.id,
        Math.max(lo.get(s.id)!, Math.ceil(lo.get(id)! + sizeOf(id) + gap)),
      );
  for (const s of [...m.order].reverse())
    for (const { id, gap } of m.above.get(s.id)!)
      hi.set(
        s.id,
        Math.min(hi.get(s.id)!, Math.floor(hi.get(id)! - gap - s.rect[sv])),
      );
  const packable = m.order.every((s) => lo.get(s.id)! <= hi.get(s.id)!);
  const final = new Map<string, number>();
  for (const s of m.order) {
    let floor = lo.get(s.id)!;
    for (const { id, gap } of m.below.get(s.id)!)
      floor = Math.max(floor, Math.ceil(final.get(id)! + sizeOf(id) + gap));
    const at = packable
      ? clamp(target.get(s.id)!, Math.min(floor, hi.get(s.id)!), hi.get(s.id)!)
      : s.rect[v];
    final.set(s.id, at);
    if (typeof written.get(s.id)?.[v] === "number")
      out.set(s.id, { [u]: s.rect[u], [v]: at } as ProcPosition);
  }
  return out;
}

/**
 * Per step, the top-lefts it may be dragged to in `layout` (the layout on screen, made from the
 * scene `m` models): its row along the flow, and across it the interval between where its in-row
 * neighbours are now, inside its cell. The step's own place is always in its range.
 */
export function stepDragRanges(
  m: DragModel,
  layout: ProcessLayout,
): Map<string, StepDragRange> {
  const { u, v } = m.axes;
  const now = new Map(layout.steps.map((s) => [s.id, s.rect[v]]));
  const at = (id: string) => now.get(id) ?? m.steps.get(id)!.rect[v];
  const out = new Map<string, StepDragRange>();
  for (const s of m.order) {
    const [lo, hi] = interval(m, s, at, at);
    const here = at(s.id);
    const min = { [u]: s.rect[u], [v]: Math.min(lo, here) } as ProcPosition;
    const max = { [u]: s.rect[u], [v]: Math.max(hi, here) } as ProcPosition;
    out.set(s.id, { min, max, cell: s.cell });
  }
  return out;
}

/** `position` (a pointer's top-left, or a nudge) inside `range`, in whole pixels. */
export function clampToRange(
  position: { x: number; y: number },
  range: StepDragRange,
): ProcPosition {
  const value = (p: number, lo: number, hi: number) =>
    Math.round(clamp(Number.isFinite(p) ? p : lo, lo, hi));
  return {
    x: value(position.x, range.min.x, range.max.x),
    y: value(position.y, range.min.y, range.max.y),
  };
}

/** What the text writes for a step dropped at absolute top-left `at`: its across-flow offset in its cell. */
export function writtenPosition(
  at: ProcPosition,
  range: StepDragRange,
  direction: ProcLayoutDirection,
): { x?: number; y?: number } {
  const v = acrossAxis(direction);
  return { [v]: Math.round(at[v] - range.cell[v]) };
}

/** What `replaceWanted` compares: the canvas now, and the full layout it last applied. */
export interface ReplaceState {
  /** The layout status for the current `layoutKey` is "ready" (no full layout due or running). */
  ready: boolean;
  /** A layout run (full, re-place or fold) is in flight. */
  busy: boolean;
  /** `layout.engine === "none"` (an architecture manual layout: positions straight from the text). */
  manual: boolean;
  /** The compiled structure (`structureKey`). */
  source: string;
  /** The kind whose pipeline drew the scene (`drawnKind`). */
  kind: string | undefined;
  /** The written positions (`processPositionsKey`): `""` when the scene is not a process. */
  positions: string;
  /** The written positions the canvas shows, `null` before the first full layout. */
  shown: string | null;
}

/**
 * DG-94 P4c/P4e: whether a change is the re-place's: the written positions of a process alone
 * changed since the last full layout, which drew a process of the same structure. Anything else is
 * the full layout's, with the positions it reads: a new structure (a deleted, restored, renamed or
 * pasted step, even one that also moves positions: the canvas's nodes are still the old ones in
 * that commit), a change to or from another kind, or nothing laid out yet.
 */
export function replaceWanted(
  now: ReplaceState,
  laid: { source: string; kind: string | undefined } | null,
): boolean {
  return (
    now.ready &&
    !now.busy &&
    !now.manual &&
    laid !== null &&
    now.kind === "process" &&
    laid.kind === "process" &&
    now.source === laid.source &&
    now.positions !== "" &&
    now.shown !== null &&
    now.shown !== now.positions
  );
}
