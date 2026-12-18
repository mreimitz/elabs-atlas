/** Types of whiteboard-source.mjs: the whiteboard source format, version 1 (DG-533). */
import type { Document } from "yaml";
import type { SpliceResult } from "./design-splice.mjs";

export declare const WHITEBOARD_VERSION: 1;

export interface WhiteboardLimits {
  readonly objects: number;
  readonly placements: number;
  readonly steps: number;
  readonly guides: number;
  readonly layouts: number;
  readonly cells: number;
  readonly nesting: number;
  readonly bytes: number;
}
export declare const WHITEBOARD_LIMITS: WhiteboardLimits;
export type WhiteboardLimit = keyof WhiteboardLimits;

export type WhiteboardDiagnosticCode =
  | "yaml-syntax"
  | "yaml-duplicate-key"
  | "yaml-unsupported"
  | "not-a-whiteboard"
  | "unsupported-version"
  | "unknown-prop"
  | "missing-prop"
  | "wrong-type"
  | "not-in-enum"
  | "out-of-range"
  | "bad-geometry"
  | "bad-id"
  | "duplicate-id"
  | "reused-id"
  | "order-key"
  | "bound-end-coordinates"
  | "implicit-membership"
  | "derived-content"
  | "literal-color"
  | "transient-state"
  | "unknown-reference"
  | "bad-reference-kind"
  | "conflicting-props"
  | "membership-conflict"
  | "membership-cycle"
  | "bad-view"
  | "duplicate-name"
  | "capacity-exceeded";
export declare const WHITEBOARD_DIAGNOSTIC_CODES: readonly WhiteboardDiagnosticCode[];

export interface WhiteboardDiagnostic {
  code: WhiteboardDiagnosticCode;
  severity: "error";
  /** `objects[3].box.x`; "" for the whole source. */
  path: string;
  message: string;
  /** The limit a `capacity-exceeded` names. */
  limit?: WhiteboardLimit;
  /** 1-based line of the place, when found. */
  line?: number;
}

export type ObjectType =
  | "sticky"
  | "text"
  | "shape"
  | "connector"
  | "ink"
  | "image"
  | "placement"
  | "frame"
  | "group"
  | "layout";
export type LineStyle = "clean" | "sketch";
export type Pattern = "solid" | "dashed" | "dotted";
export type ShapeKind =
  "rect" | "rounded" | "ellipse" | "diamond" | "triangle" | "cylinder";
export type Anchor = "top" | "right" | "bottom" | "left" | "center";
export type Arrow = "none" | "start" | "end" | "both";
export type Brush = "pen" | "marker" | "highlighter";
export type LayoutKind = "grid" | "bento" | "card" | "card-grid";
export type Resolution = "live" | "approved";
export type ColorRole = string;

export declare const OBJECT_TYPES: readonly ObjectType[];
export declare const LINE_STYLES: readonly LineStyle[];
export declare const PATTERNS: readonly Pattern[];
export declare const SHAPES: readonly ShapeKind[];
export declare const ANCHORS: readonly Anchor[];
export declare const ARROWS: readonly Arrow[];
export declare const BRUSHES: readonly Brush[];
export declare const LAYOUTS: readonly LayoutKind[];
export declare const RESOLUTIONS: readonly Resolution[];
export declare const COLOR_ROLES: readonly ColorRole[];
export declare const ID_PATTERN: RegExp;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}
export type ConnectorEnd =
  { object: string; anchor: Anchor } | { point: Point };

/**
 * A normalized object: every optional key of its type present (null when it has no default),
 * and `locked` (false unless the source says true).
 */
export type WhiteboardObject = (
  | {
      id: string;
      type: "sticky";
      box: Rect;
      text: string;
      color: ColorRole;
      name?: string;
    }
  | {
      id: string;
      type: "text";
      box: Rect;
      text: string;
      color: ColorRole;
      name?: string;
    }
  | {
      id: string;
      type: "shape";
      shape: ShapeKind;
      box: Rect;
      label: string;
      color: ColorRole;
      line: LineStyle;
      pattern: Pattern;
      name?: string;
    }
  | {
      id: string;
      type: "connector";
      from: ConnectorEnd;
      to: ConnectorEnd;
      label: string;
      color: ColorRole;
      line: LineStyle;
      pattern: Pattern;
      arrow: Arrow;
    }
  | {
      id: string;
      type: "ink";
      at: Point;
      /** `[x, y]` or `[x, y, pressure]`, relative to `at`. */
      points: number[][];
      brush: Brush;
      width: number;
      color: ColorRole;
    }
  | {
      id: string;
      type: "image";
      media: string;
      box: Rect;
      alt: string;
      /** The part of the picture shown, in fractions of it; absent: the whole picture. */
      crop?: Rect;
    }
  | {
      id: string;
      type: "placement";
      asset: string;
      resolution: Resolution;
      box: Rect;
      part: string | null;
    }
  | {
      id: string;
      type: "frame";
      box: Rect;
      members: string[];
      title: string;
      color: ColorRole;
    }
  | { id: string; type: "group"; members: string[] }
  | {
      id: string;
      type: "layout";
      layout: LayoutKind;
      box: Rect;
      /** Each cell's box is relative to the layout's box; a layout with tracks calculates it. */
      cells: WhiteboardCell[];
      title: string;
      /** Track sizes and the gap (DG-538); absent on a layout that gives cell boxes. */
      columns?: number[];
      rows?: number[];
      gap?: number;
    }
) & { locked: boolean };

export interface WhiteboardCell {
  id: string;
  box: Rect;
  members: string[];
  /** The cell's place, counted from 1; only in a layout with tracks. */
  column?: number;
  row?: number;
  columnSpan?: number;
  rowSpan?: number;
}

export type WhiteboardLayout = Extract<WhiteboardObject, { type: "layout" }>;

export type StepView =
  | { frame: string }
  | { layout: string }
  | { cell: string }
  | { area: string }
  | { objects: string[] }
  | { rect: Rect; was?: StepWas };
/** What a step showed before its target was removed (DG-539). */
export type StepWas = "frame" | "layout" | "cell" | "objects";
export declare const STEP_WAS: readonly StepWas[];

export interface WhiteboardGuide {
  id: string;
  axis: "x" | "y";
  at: number;
}
export declare const GUIDE_AXES: readonly WhiteboardGuide["axis"][];

export interface WhiteboardBoard {
  whiteboard: 1;
  title: string;
  style: { line: LineStyle; pattern: Pattern };
  overview: Rect | null;
  /** List order is the z-order. */
  objects: WhiteboardObject[];
  areas: { id: string; name: string; rect: Rect }[];
  guides: WhiteboardGuide[];
  /** List order is the walkthrough order. */
  steps: { id: string; title: string; caption: string; view: StepView }[];
}

export interface WhiteboardOptions {
  /** Defaults to `WHITEBOARD_LIMITS.bytes`. */
  maxBytes?: number;
  /** IDs deleted earlier in the board's revision chain. */
  retiredIds?: Iterable<string>;
}

export declare function parseWhiteboard(
  text: string,
  options?: WhiteboardOptions,
): {
  value: unknown;
  document: Document | null;
  diagnostics: WhiteboardDiagnostic[];
};
export declare function validateWhiteboard(
  value: unknown,
  options?: WhiteboardOptions,
): WhiteboardDiagnostic[];
export declare function normalizeWhiteboard(value: unknown): WhiteboardBoard;
export declare function loadWhiteboard(
  text: string,
  options?: WhiteboardOptions,
):
  | { board: WhiteboardBoard; diagnostics: [] }
  | { board: null; diagnostics: WhiteboardDiagnostic[] };

export declare function setWhiteboardField(
  text: string,
  op: {
    /** An object, layout cell, area or step ID. */
    id: string;
    /** Key path inside that element, as `["box", "x"]`; never `id` or `type`. */
    field: readonly (string | number)[];
    value: string | number | boolean;
    /** The value the caller read there; `undefined` for absent. */
    read: unknown;
  },
  options?: WhiteboardOptions,
):
  | SpliceResult
  | {
      ok: false;
      reason: "invalid";
      detail: string;
      diagnostics?: WhiteboardDiagnostic[];
    };
