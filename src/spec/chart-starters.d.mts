/** Types of chart-starters.mjs: the starters a new line chart is created from (DG-554). */
export type ChartStarterId =
  | "chart-only"
  | "figures-above"
  | "figures-and-note"
  | "two-charts"
  | "small-charts";
/** Each starter as chart source text. */
export declare const CHART_STARTERS: Readonly<Record<ChartStarterId, string>>;
export declare const CHART_STARTER_LABELS: Readonly<
  Record<ChartStarterId, string>
>;
export {
  CHART_CARD_STARTERS,
  CHART_CARD_STARTER_LABELS,
} from "./chart-card-starters.mjs";
export type { ChartCardStarterId } from "./chart-card-starters.mjs";
