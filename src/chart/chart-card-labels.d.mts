/** Types of chart-card-labels.mjs: where the drawn labels under a card's track sit (DG-554). */
export declare const TRACK_LABEL_GAP: number;
export declare function clampLabel(
  start: number,
  size: number,
  width: number,
): number;
export declare function placeZoneLabels(
  zones: readonly { from: number; to: number; holds: boolean }[],
  sizes: readonly number[],
  width: number,
  gap?: number,
): { shown: boolean; left: number }[];
