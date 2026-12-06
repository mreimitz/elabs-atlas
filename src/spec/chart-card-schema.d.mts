/** Types of chart-card-schema.mjs: the key-figure card forms of the chart format (DG-562). */

export type ChartCardFormId =
  | "target-bullet"
  | "multi-baseline"
  | "pace"
  | "status-threshold"
  | "streak"
  | "forecast"
  | "trend-reference"
  | "composition"
  | "movers"
  | "distribution"
  | "ratio-unit"
  | "hero-satellites";
export type ChartCardLimit =
  "measures" | "baselines" | "bands" | "cards" | "satellites" | "segments";
export type ChartCardDiagnosticCode =
  | "unknown-measure"
  | "missing-role"
  | "bad-unit"
  | "bad-thresholds"
  | "bad-bands"
  | "bad-period"
  | "bad-shares"
  | "too-few-points"
  | "bad-cards"
  | "unknown-card-placeholder";
export type MeasureDirection = "higher-better" | "lower-better";
export type UnitKind =
  "percent" | "percentage-points" | "currency" | "count" | "duration";
export type DurationUnit = "seconds" | "minutes" | "hours" | "days";
export type CardPartKind = "card" | "text";
export type CardWidth = "quarter" | "third" | "half" | "two-thirds" | "full";
export type StatusKey = "on-track" | "at-risk" | "off-track";
export type StreakHeadline = "ratio" | "run";
export type MoverChange = "difference" | "relative";
export type BaselineRole = "target" | "compare" | "reference";
export type CardOptionType =
  | "baseline"
  | "number"
  | "count"
  | "percent"
  | "text"
  | "measures"
  | readonly string[];
export interface CardOption {
  readonly name: string;
  readonly type: CardOptionType;
  readonly default: string | number | null;
}
/** The key of a default sentence: a form, or a form and the kind of its card. */
export type CardSentenceKey =
  | Exclude<ChartCardFormId, "pace" | "streak" | "ratio-unit">
  | "pace.progress"
  | "pace.gauge"
  | "streak.ratio"
  | "streak.run"
  | "ratio-unit.rate"
  | "ratio-unit.shares";

export declare const CHART_CARD_LIMITS: Readonly<
  Record<ChartCardLimit, number>
>;
export declare const CHART_CARD_DIAGNOSTIC_CODES: readonly ChartCardDiagnosticCode[];
export declare const CARD_ROOT_KEYS: readonly string[];
export declare const DRAWN_ONLY_KEYS: readonly string[];
export declare const MEASURE_DIRECTIONS: readonly MeasureDirection[];
export declare const UNIT_KINDS: readonly UnitKind[];
export declare const DURATION_UNITS: Readonly<Record<DurationUnit, string>>;
export declare const CURRENCY_PATTERN: RegExp;
export declare const AS_OF_PATTERN: RegExp;
export declare const MAX_CARD_DECIMALS: number;
export declare const CARD_PART_KINDS: readonly CardPartKind[];
export declare const CARD_WIDTHS: readonly CardWidth[];
export declare const CARD_DEFAULT_WIDTH: CardWidth;
export declare const STATUS_KEYS: readonly StatusKey[];
export declare const STREAK_HEADLINES: readonly StreakHeadline[];
export declare const MOVER_CHANGES: readonly MoverChange[];
export declare const RESERVED_IDS: readonly string[];
export declare const BASELINE_ROLES: readonly BaselineRole[];
export declare const BASELINE_VALUES: readonly string[];
export declare const PERIOD_VALUES: readonly string[];
export declare const CARD_OPTIONS: Readonly<
  Record<ChartCardFormId, readonly CardOption[]>
>;
/** The values a card of each form computes, by placeholder name. */
export declare const CARD_VALUES: Readonly<
  Record<ChartCardFormId, readonly string[]>
>;
export declare const CARD_PLACEHOLDER_PATTERN: RegExp;
export declare function cardPlaceholdersIn(text: unknown): string[];
export declare function isCardPlaceholder(
  form: string,
  name: string,
  baselines?: readonly string[],
): boolean;
export declare const CARD_SENTENCES: Readonly<
  Record<CardSentenceKey, readonly string[]>
>;
export declare const CARD_WORDS: {
  readonly status: Readonly<Record<StatusKey, string>>;
  readonly verdict: Readonly<Record<"better" | "worse" | "level", string>>;
  readonly comparison: string;
  readonly join: string;
  readonly pace: Readonly<
    Record<"behind" | "ahead" | "level" | "day" | "days", string>
  >;
  readonly trend: Readonly<Record<"rising" | "falling" | "flat", string>>;
  readonly normal: Readonly<
    Record<"inside" | "above" | "below" | "label", string>
  >;
  readonly method: string;
  readonly share: string;
  readonly mover: string;
  readonly satellite: string;
  readonly other: string;
  readonly fraction: string;
  readonly unitShare: string;
  readonly percentile: string;
  readonly places: Readonly<Record<"up" | "down" | "level", string>>;
  readonly noun: Readonly<Partial<Record<ChartCardFormId, string>>>;
  readonly asOf: string;
  readonly utc: string;
  readonly months: readonly string[];
};
