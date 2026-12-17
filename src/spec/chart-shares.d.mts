import type { Chart } from "./chart-source.mjs";

export declare function stackShares(
  amounts: readonly number[],
):
  | { kind: "negative" }
  | null
  | { kind: "shares"; shares: number[]; edges: number[] };
export declare function asksForShares(chart: Chart): boolean;
export declare function asksForMiddle(chart: Chart): boolean;
export declare function standsFromMiddle(chart: Chart): boolean;
/** The chart in percent; `amounts` is the chart it was worked out from. */
export declare function sharesChart(chart: Chart): Chart & { amounts?: Chart };
