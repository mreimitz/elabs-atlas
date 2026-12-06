/** Types of chart-history.mjs: the chart editor's undo history (DG-555). */
import type { Chart } from "../spec/chart-source.mjs";

export declare const HISTORY_LIMIT: number;
export interface ChartHistory {
  /** Earlier charts, oldest first. */
  readonly past: readonly Chart[];
  readonly present: Chart;
  /** Undone charts, next first. */
  readonly future: readonly Chart[];
  /** The field the last edit changed; an edit with the same key joins it. */
  readonly key: string | null;
  readonly limit: number;
}
export declare function createHistory(
  chart: Chart,
  options?: { limit?: number },
): ChartHistory;
export declare function recordChart(
  history: ChartHistory,
  chart: Chart,
  options?: { key?: string | null },
): ChartHistory;
export declare function sealHistory(history: ChartHistory): ChartHistory;
export declare function canUndo(history: ChartHistory): boolean;
export declare function canRedo(history: ChartHistory): boolean;
export declare function undoChart(history: ChartHistory): ChartHistory;
export declare function redoChart(history: ChartHistory): ChartHistory;
