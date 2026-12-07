import type { Rect } from "./whiteboard-source.mjs";

export type SnapAxis = "x" | "y";
export type SnapAnchor = "start" | "end" | "centre";
export type SnapMode = "move" | "start" | "end" | "none";

export interface ReusableGuide {
  id: string;
  axis: SnapAxis;
  at: number;
}

export type SnapGuide = { axis: SnapAxis; at: number } & (
  | {
      kind: "line";
      anchor: SnapAnchor;
      target: { id: string; anchor: SnapAnchor };
      from: number;
      to: number;
    }
  | {
      kind: "gap";
      gap: number;
      spans: [number, number][];
      cross: number;
      targets: [string, string];
    }
  | { kind: "grid"; anchor: "start" | "end" }
  | { kind: "reusable"; id: string; anchor: SnapAnchor }
);

export interface SnapRequest {
  /** Proposed board-unit box. Fractional values are accepted. */
  box: Rect;
  targets?: readonly { id: string; box: Rect }[];
  reusableGuides?: readonly ReusableGuide[];
  /** Screen pixels per board unit. Omitting zoom returns the proposed box at source precision with no guides. */
  zoom?: number;
  mode?: Partial<Record<SnapAxis, SnapMode>>;
  bypass?: boolean;
  /** Board units. Defaults to 8. Pass 0 to disable grid snapping. */
  grid?: number;
  /** Minimum size of a snapped resize, in board units. Defaults to the editor minimum. */
  min?: number;
}

export declare const WHITEBOARD_SNAP_PX: 8;
export declare const WHITEBOARD_GRID: 8;
export declare const WHITEBOARD_GAP_TARGET_LIMIT: 50;
export declare const WHITEBOARD_GUIDE_OVERHANG_PX: 8;
/** Box and guide coordinates have at most two decimals. Bypass preserves the proposed coordinates. */
export declare function snapWhiteboardBox(request: SnapRequest): {
  box: Rect;
  guides: SnapGuide[];
};
