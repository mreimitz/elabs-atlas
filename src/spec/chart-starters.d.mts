/** Types of chart-starters.mjs: the starters a new line chart is created from (DG-554). */
export type ChartStarterId =
  "chart-only" | "figures-above" | "figures-and-note";
/** Each starter as chart source text. */
export declare const CHART_STARTERS: Readonly<Record<ChartStarterId, string>>;
export declare const CHART_STARTER_LABELS: Readonly<
  Record<ChartStarterId, string>
>;
