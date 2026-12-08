/** Types of chart-mark-keys.mjs: the arrow keys on a selected mark of a chart (DG-556). */
import type { Chart, ChartMark } from "../spec/chart-source.mjs";
import type { MarkPatch } from "./chart-edit.mjs";

/** How far one key press moves a value of the chart. */
export declare function valueStep(chart: Chart): number;
export declare function markKeyPatch(
  chart: Chart,
  mark: ChartMark,
  key: string,
  shift?: boolean,
): MarkPatch | null;
