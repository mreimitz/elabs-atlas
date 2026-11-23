/**
 * DG-94 — the process layout contract: the geometry the `swimlane-layered` layout family (P2,
 * src/layout/families/swimlane-layered.ts) attaches to the compiled process scene
 * (src/spec/flow-spec/process.ts) and the process renderers (P3, src/nodes/process/,
 * src/edges/) draw. Types only; React-free and dependency-free.
 *
 * Conventions used everywhere below:
 * - Coordinates are flow coordinates in CSS pixels at zoom 1. The origin (0, 0) is the top-left
 *   corner of the whole drawing; x grows right, y grows down. Every coordinate is absolute.
 * - A `ProcRect` is `{ x, y, width, height }` with (x, y) its top-left corner.
 * - Ids are the scene's node and edge ids, so geometry joins to the scene by `id`.
 * - Text is measured and wrapped once, by the family (the shared measurement probe in the
 *   browser, the deterministic text-width estimate in Node). Renderers draw `lines` exactly as
 *   given, at `fontSize` / `lineHeight`, inside `box`; they never re-wrap.
 *
 * Bands. With `direction: TB` the flow runs down: lanes are columns left to right, each with its
 * header at the top; phases are rows top to bottom, each with its header at the left. With `LR`
 * the flow runs right: lanes are rows top to bottom with their header at the left; phases are
 * columns left to right with their header at the top. A lane's `rect` spans the whole drawing
 * along the flow axis (header included); a phase's `rect` spans every lane across it. When both
 * exist, the corner where the lane headers and phase headers meet stays empty. A step sits inside
 * the content area of its lane AND its phase: `ProcStepGeometry.cell`.
 *
 * Attachment (what `swimlaneLayeredFamily.layout()` returns, a `DiagramLayoutResult` with the
 * scene's node and edge ids):
 * - `proc/lane` node: `position` and size from `geometry.rect`; `data` is the compiled
 *   `ProcLaneData` plus `geometry: ProcLaneGeometry`; `zIndex: -1`.
 * - `proc/phase` node: `position` and size from `geometry.rect`; `data` plus
 *   `geometry: ProcPhaseGeometry`; `zIndex: -2` (phases draw behind lanes).
 * - `proc/step` node: `position` and size from `geometry.rect` (the shape's box, label excluded
 *   when the label sits outside the shape); `data` plus `geometry: ProcStepGeometry`.
 * - `proc/next` edge: `data` is the compiled `ProcNextData` plus `route: ProcNextRoute`.
 * - `proc/association` edge: `data` plus `route: ProcAssociationRoute`.
 * - The whole layout rides on the result as `process?: ProcessLayout` (P2 adds that optional,
 *   type-only field to `DiagramLayoutResult`), for export sizing, the legend and checks.
 *
 * Renderers subtract their node's `position` to draw in node-local space. Edge renderers draw
 * `route.points` directly in flow coordinates and ignore React Flow's computed endpoints; step
 * nodes render invisible, non-connectable handles named `out` and `in` (`PROC_PORTS`) so React
 * Flow creates every edge without warnings.
 */

export type ProcPoint = { x: number; y: number };
export type ProcRect = { x: number; y: number; width: number; height: number };
export type ProcSide = "top" | "right" | "bottom" | "left";
export type ProcLayoutDirection = "TB" | "LR";

/** Measured, pre-wrapped text. */
export type ProcTextBlock = {
  lines: string[];
  box: ProcRect;
  fontSize: number;
  lineHeight: number;
};

export type ProcLaneGeometry = {
  /** The whole band, header included. */
  rect: ProcRect;
  /** The header strip: top of a column (TB) or left of a row (LR). */
  header: ProcRect;
  /** The band minus its header: where the lane's steps sit. */
  content: ProcRect;
  title: ProcTextBlock;
  /** Room for the lane icon inside the header, when the lane has one. */
  icon?: ProcRect;
  orientation: "column" | "row";
};

export type ProcPhaseGeometry = {
  rect: ProcRect;
  /** Left of a row (TB) or top of a column (LR). */
  header: ProcRect;
  content: ProcRect;
  title: ProcTextBlock;
  orientation: "row" | "column";
};

export type ProcStepGeometry = {
  /** The shape's box; the shape fills it (a decision's diamond touches its four sides). */
  rect: ProcRect;
  /** The title: inside the shape for most types, beside or below it for small shapes. */
  label?: ProcTextBlock;
  /** Room for the step icon, when the step has one and its shape shows icons. */
  icon?: ProcRect;
  /** DG-116: a subprocess's frame drawing another kind's diagram, below its title. */
  frame?: ProcRect;
  /**
   * The area the step must stay inside: its lane's content intersected with its phase's content
   * (either one alone when only lanes or only phases exist; the whole drawing when neither).
   * Manual dragging (P4c) clamps to it.
   */
  cell: ProcRect;
  /** 0-based layer along the flow axis (ELK's rank after phase ordering). */
  layer: number;
};

export type ProcNextRoute = {
  /**
   * An orthogonal polyline: every segment is horizontal or vertical. The first point lies on the
   * source shape's boundary at `sourceSide`, the last on the target's at `targetSide`. A self
   * loop has at least four segments.
   */
  points: ProcPoint[];
  sourceSide: ProcSide;
  targetSide: ProcSide;
  /**
   * The label at the branch origin, clear of shapes and other labels. Its `lines` are final
   * text: the family writes `[condition]` (brackets included) when the edge has a condition and
   * no label.
   */
  label?: ProcTextBlock;
  /**
   * Where the default-flow slash mark sits, for a `default` edge: `at` is a point on the first
   * segment, `angle` that segment's direction in degrees, clockwise from +x (0 = right,
   * 90 = down, 180 = left, 270 = up). The renderer draws the slash across the segment at `at`.
   */
  defaultMark?: { at: ProcPoint; angle: number };
};

export type ProcAssociationRoute = {
  /** Optional protocol chip reserved by the association router. */
  label?: ProcTextBlock;
  /** A leader associates a chip offset from a crowded route. */
  labelAnchor?: ProcPoint;
  /**
   * An orthogonal dotted connector from the annotation to its step: straight or single-bend
   * whenever that path is clear, more bends only to stay clear of shapes, text and labels.
   */
  points: ProcPoint[];
};

export type ProcessLayout = {
  direction: ProcLayoutDirection;
  /** The whole drawing, bands included. */
  size: { width: number; height: number };
  lanes: Array<{ id: string } & ProcLaneGeometry>;
  phases: Array<{ id: string } & ProcPhaseGeometry>;
  steps: Array<{ id: string } & ProcStepGeometry>;
  next: Array<{ id: string } & ProcNextRoute>;
  associations: Array<{ id: string } & ProcAssociationRoute>;
};
