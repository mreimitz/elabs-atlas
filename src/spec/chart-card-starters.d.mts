/** Types of chart-card-starters.mjs: two starters per key-figure card form (DG-562). */
import type { ChartCardFormId } from "./chart-card-schema.mjs";

/** `<form>` is the pattern as first met, `<form>-stressed` the same pattern under stress. */
export type ChartCardStarterId =
  ChartCardFormId | `${ChartCardFormId}-stressed`;
/** Each card starter as chart source text. */
export declare const CHART_CARD_STARTERS: Readonly<
  Record<ChartCardStarterId, string>
>;
export declare const CHART_CARD_STARTER_LABELS: Readonly<
  Record<ChartCardStarterId, string>
>;
