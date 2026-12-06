/** Types of chart-card-source.mjs: a chart whose form is a key-figure card form (DG-562). */
import type {
  CardWidth,
  ChartCardFormId,
  DurationUnit,
  MeasureDirection,
  MoverChange,
  StatusKey,
  StreakHeadline,
} from "./chart-card-schema.mjs";
import type { PhoneMode } from "./chart-schema.mjs";
import type { Chart } from "./chart-source.mjs";

export interface CardBaseline {
  id: string;
  label: string;
  /** The authored value; null when it is read from `series`. */
  value: number | null;
  /** A number column; null when the baseline is one value. */
  series: string | null;
}
export interface CardMeasure {
  id: string;
  label: string;
  /** A unit kind (`UNIT_KINDS`), any other text written after the number, or null. */
  unit: string | null;
  /** The currency code of a `currency` measure. */
  currency: string | null;
  duration: DurationUnit | null;
  /** Decimals as authored; null leaves it to the unit. */
  decimals: number | null;
  direction: MeasureDirection;
  /** A total that builds up over the period (its series is summed). */
  accumulates: boolean;
  value: number | null;
  series: string | null;
  labels: string | null;
  records: string | null;
  noun: string | null;
  baselines: CardBaseline[];
  thresholds: { onTrack: number; atRisk: number | null } | null;
  /** Low to high; the last may be open (`to` null). */
  bands: { label: string; to: number | null }[];
  limit: { value: number; label: string | null } | null;
  normal: { low: number; high: number; label: string | null } | null;
}
export interface CardPeriod {
  label: string;
  /** `2026-08-31` or `2026-08-31T09:40`, with `Z` for UTC; null when not given. */
  asOf: string | null;
  day: number | null;
  days: number | null;
}
/** The options of every form in one record; a form fills only its own (`CARD_OPTIONS`). */
export interface CardOptions {
  statusLabels: Partial<Record<StatusKey, string>>;
  target?: string | null;
  compare?: string | null;
  reference?: string | null;
  atRiskDays?: number;
  headline?: StreakHeadline;
  periods?: number | null;
  window?: number;
  minBand?: number;
  mergeBelow?: number;
  otherLabel?: string | null;
  top?: number;
  change?: MoverChange | null;
  scaleStep?: number | null;
  percentile?: number;
  outOf?: number;
  satellites?: string[] | null;
}
export interface CardPart {
  id: string;
  kind: "card";
  measure: string;
  /** "" shows the measure's label. */
  title: string;
  /** "" uses the form's default sentence. */
  sentence: string;
  width: CardWidth;
  phone: PhoneMode;
}
/**
 * A normalized card chart. It keeps every field of a chart; `encoding.y`, `marks` and `panels`
 * are empty, and `parts` holds cards and texts.
 */
export interface CardChart extends Chart {
  form: ChartCardFormId;
  period: CardPeriod;
  measures: CardMeasure[];
  options: CardOptions;
}

export declare function isCardChart(chart: unknown): chart is CardChart;
export declare function cardRole(
  form: string,
  options: Record<string, unknown> | null | undefined,
  measure: { baselines?: unknown; labels?: unknown } | null | undefined,
  role: string,
): CardBaseline | null;
export declare function measureCells(
  chart: Chart,
  key: string,
): (string | number | null)[];
