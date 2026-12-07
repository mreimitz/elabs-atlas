/** Types of chart-card-values.mjs: everything a key-figure card states, computed (DG-562). */
import type {
  BaselineRole,
  CardSentenceKey,
  ChartCardFormId,
  MeasureDirection,
  MoverChange,
  StatusKey,
} from "./chart-card-schema.mjs";
import type {
  CardChart,
  CardMeasure,
  CardPeriod,
} from "./chart-card-source.mjs";
import type { TextSlot } from "./chart-schema.mjs";

/** What `formatCardNumber` reads of a measure. */
export type CardNumberUnit = Partial<
  Pick<CardMeasure, "unit" | "currency" | "duration" | "decimals">
>;
export declare function formatCardNumber(
  number: unknown,
  measure: CardNumberUnit,
  options?: { signed?: boolean; delta?: boolean },
): string;
export declare function formatCardDate(
  text: unknown,
  options?: { year?: boolean },
): string;
export declare function formatAsOf(text: unknown): string;
export declare function fillCardText(
  text: unknown,
  values: Readonly<Record<string, string>>,
): { text: string; unresolved: string[] };

export declare function singularNoun(noun: unknown): string;
export declare function countNoun(count: number | string, noun: string): string;

export declare function percentChange(
  actual: unknown,
  baseline: unknown,
): number | null;
export declare function statusOf(
  value: unknown,
  measure: Pick<CardMeasure, "thresholds" | "direction">,
  target?: number | null,
): StatusKey | null;
export declare function bandOf(
  bands: readonly { to: number | null }[],
  value: unknown,
): number;
export declare function quantile(
  sorted: readonly number[],
  p: number,
): number | null;
export interface FiveNumbers {
  count: number;
  min: number | null;
  q1: number | null;
  median: number | null;
  q3: number | null;
  max: number | null;
  sorted: number[];
}
export declare function fiveNumbers(values: readonly number[]): FiveNumbers;
export declare function roundShares(
  values: readonly number[],
  whole?: number,
): number[];
export declare function competitionRanks(
  values: readonly number[],
  direction?: MeasureDirection,
): number[];
export interface ShareSegment {
  label: string;
  value: number;
  prior: number | null;
  /** Percent of the whole, not rounded. */
  share: number | null;
  /** Whole percents; all segments add up to 100. */
  shareRounded: number;
  priorShare: number | null;
  deltaPp: number | null;
  /** From 1, largest first; null for the merged part. */
  rank: number | null;
  other: boolean;
  /** How many parts the merged part holds; 0 otherwise. */
  merged: number;
}
export declare function composeShares(
  parts: readonly { label: string; value: number; prior?: number | null }[],
  options?: { mergeBelow?: number; otherLabel?: string },
): {
  total: number;
  priorTotal: number | null;
  merged: number;
  segments: ShareSegment[];
};
export interface Streak {
  count: number;
  hits: number;
  misses: number;
  /** Percent of hits; null for no points. */
  ratio: number | null;
  /** The run of hits at the end. */
  current: number;
  longest: number;
}
export declare function streakOf(hits: readonly boolean[]): Streak;
export interface Projection {
  elapsed: number;
  periods: number;
  remaining: number;
  window: number;
  toDate: number;
  runRate: number;
  /** The half width of the range at the end, in percent of the landing. */
  band: number;
  landing: number;
  low: number;
  high: number;
  steps: { period: number; value: number; low: number; high: number }[];
}
export declare function projectRunRate(
  points: readonly number[],
  options: {
    periods: number;
    window?: number;
    minBand?: number;
    toDate?: number;
  },
): Projection;
export interface Pace {
  expected: number | null;
  expectedShare: number | null;
  share: number | null;
  /** Days behind an even pace; negative when ahead. */
  daysBehind: number | null;
}
export declare function paceOf(
  value: number,
  target: number,
  day: number,
  days: number,
  direction?: MeasureDirection,
): Pace;
export interface RankMove {
  label: string;
  value: number;
  prior: number;
  change: number;
  rank: number;
  priorRank: number;
  /** Places gained (positive) or lost. */
  places: number;
  index: number;
}
export declare function rankMoves(
  items: readonly { label: string; value: number; prior: number }[],
  options?: {
    change?: MoverChange;
    top?: number;
    direction?: MeasureDirection;
    scaleStep?: number | null;
  },
): {
  items: RankMove[];
  risers: RankMove[];
  fallers: RankMove[];
  scale: number;
};
export declare function nearestUnitFraction(
  rate: unknown,
): { numerator: 1; denominator: number } | null;
export declare function sharedScale(
  values: readonly unknown[],
): { low: number; high: number } | null;

export interface CardBaselineValue {
  id: string;
  label: string;
  value: number | null;
  valueText: string;
  /** The measure minus the baseline. */
  delta: number | null;
  deltaText: string;
  /** The same in percent of the baseline; null for a zero baseline. */
  change: number | null;
  changeText: string;
  verdict: "better" | "worse" | "level" | null;
  role?: BaselineRole;
}
/** What one measure states, whether or not a part shows it. */
export interface CardMeasureView {
  /** The card kind: the form, or `progress`/`gauge` (pace), `rate`/`shares` (ratio-unit). */
  kind: string;
  sentenceKey: CardSentenceKey;
  measure: string;
  label: string;
  value: number | null;
  valueText: string;
  status: { key: StatusKey; label: string } | null;
  baselines: CardBaselineValue[];
  /** The computed numbers of the form (docs/chart-format.md lists them per form). */
  numbers: Record<string, unknown>;
  /** The same as text, by placeholder name (`CARD_VALUES`). */
  values: Record<string, string>;
  /** The rows a drawing needs: points, segments, items, steps. */
  detail: Record<string, unknown>;
}
export interface CardView extends CardMeasureView {
  id: string;
  form: ChartCardFormId;
  title: string;
  sentence: string;
  unresolved: string[];
  /** The one-sentence text alternative. */
  alt: string;
}
export interface CardChartView {
  form: ChartCardFormId;
  /** `elapsed` is day / days (0 to 1), null when either is not given. */
  period: CardPeriod & { asOfText: string; elapsed: number | null };
  cards: CardView[];
  measures: Record<string, CardMeasureView>;
  /** Every value a chart-level text can name: `period.<name>`, `<measure>.<name>`. */
  values: Record<string, string>;
  text: Record<
    TextSlot,
    { text: string; unresolved: string[]; show: boolean }
  > & { description: { text: string; unresolved: string[] } };
  parts: (
    | { id: string; kind: "card"; card: CardView }
    | { id: string; kind: "text"; text: string; unresolved: string[] }
  )[];
}
export declare function computeCardValues(chart: CardChart): CardChartView;
