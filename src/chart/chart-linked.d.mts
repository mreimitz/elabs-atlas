/** Types of chart-linked.mjs: one colour per series across the parts of a chart (DG-562). */
import type { Chart } from "../spec/chart-source.mjs";

export interface LinkedSeries {
  key: string;
  name: string;
  /** A chart colour of the theme, `var(--chart-1)` to `var(--chart-12)`. */
  color: string;
}
export declare const LINKED_SERIES_MAX: number;
export declare function partColouredBySeries(
  chart: Chart,
  part: { form?: string },
): boolean;
export declare function linkedSeries(chart: Chart): LinkedSeries[] | null;
/** DG-556: the text in runs; `name` is the series name a run is, null for the text between. */
export declare function seriesNameRuns(
  text: string,
  names: readonly string[],
): { text: string; name: string | null }[];
