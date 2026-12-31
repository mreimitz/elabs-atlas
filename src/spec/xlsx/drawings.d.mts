/** Types of drawings.mjs (DG-592). */
export interface Anchor {
  /** Top left cell, from zero. */
  from: { row: number; column: number };
  to: { row: number; column: number } | null;
}
export interface ChartSeries {
  type: string;
  name: string | null;
  /** The ranges, as formulas (`Projects!$E$5:$E$8`). */
  nameRef: string | null;
  categories: string | null;
  values: string | null;
  sizes?: string | null;
}
export interface ChartInfo {
  /** `bar`, `line`, `pie`, ..., `combined`, `extended` or `unknown`. */
  type: string;
  types: string[];
  barDirection?: string;
  grouping?: string;
  title: string | null;
  titleRef?: string;
  series: ChartSeries[];
  axisTitles: string[];
}
export interface DrawingItem {
  kind: "chart" | "image" | "shape";
  /** Relationship id of a chart or picture. */
  id?: string;
  name: string | null;
  anchor: Anchor | null;
  /** A shape's words. */
  text?: string;
}
export declare function readChart(
  xml: string,
  take?: import("./limits.mjs").Take,
): ChartInfo;
export declare function readDrawing(
  xml: string,
  take?: import("./limits.mjs").Take,
): DrawingItem[];
