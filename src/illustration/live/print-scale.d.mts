/** Types for print-scale.mjs (DG-476: a live figure's frame and print sizes). */
export declare const PRINT_DPI: 300;
export declare const PRINT_MAX_SIDE: 8192;
export declare const PRINT_BUDGET_BYTES: number;
export declare function printScale(
  width: number,
  height: number,
  maxSide?: number,
): number;
export declare function frameScale(
  width: number,
  height: number,
  density: number,
  maxSide?: number,
): number;
