/** Types for drawing-size.mjs (DG-472: the size of a drawn illustration SVG). */
export declare const ILLUSTRATION_MAX: 4096;
export declare function drawingSize(
  svg: string,
): { width: number; height: number } | undefined;
