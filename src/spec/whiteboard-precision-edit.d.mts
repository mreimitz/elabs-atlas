import type {
  alignWhiteboardBoxes,
  distributeWhiteboardBoxes,
  layoutConnectedItem,
  tidyWhiteboardBoxes,
} from "./whiteboard-arrange.mjs";
import type { GeometryPatch } from "./whiteboard-geometry.mjs";
import type { EditOptions, EditResult } from "./whiteboard-edit.mjs";
import type { Rect, ShapeKind, WhiteboardBoard } from "./whiteboard-source.mjs";

export type TidyLayout = Parameters<typeof tidyWhiteboardBoxes>[1];
export type ConnectedDirection = Parameters<typeof layoutConnectedItem>[2];
export type Alignment = Parameters<typeof alignWhiteboardBoxes>[1];
export type Distribution = Parameters<typeof distributeWhiteboardBoxes>[1];

export interface TidyPlan {
  board: WhiteboardBoard;
  boxes: ReadonlyMap<string, Rect>;
  patches: ReadonlyMap<string, GeometryPatch>;
  lockedIds: readonly string[];
}

export declare function carriedObjectCount(
  board: WhiteboardBoard,
  ids: readonly string[],
): number;
export declare function movePlan(
  board: WhiteboardBoard,
  units: readonly string[],
): { movable: string[]; locked: string[] };
export declare function movePatches(
  board: WhiteboardBoard,
  units: readonly string[],
  dx: number,
  dy: number,
): Map<string, GeometryPatch>;
export declare function frameFor(
  board: WhiteboardBoard,
  box: Rect,
): string | null;
export declare function planTidy(
  board: WhiteboardBoard,
  selection: readonly string[],
  layout: TidyLayout,
  gap?: number,
  columns?: number,
): TidyPlan;
export declare function planArrange(
  board: WhiteboardBoard,
  selection: readonly string[],
  options: { align: Alignment } | { distribute: Distribution },
): TidyPlan;
export declare function canTidySelection(
  board: WhiteboardBoard,
  selection: readonly string[],
): boolean;
export declare function applyTidy(
  text: string,
  plan: TidyPlan,
  options?: EditOptions,
): EditResult;
export declare function addConnectedShape(
  text: string,
  board: WhiteboardBoard,
  from: string,
  direction: ConnectedDirection,
  options?: EditOptions & { shape?: ShapeKind; label?: string },
): { id: string; edit: EditResult } | null;
