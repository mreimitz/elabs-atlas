/** Types of chart-card-model.mjs: what the chart sheet draws for a key-figure card chart (DG-562). */
import type { CardChart, CardMeasure } from "../spec/chart-card-source.mjs";
import type {
  CardBaselineValue,
  CardChartView,
  CardView,
} from "../spec/chart-card-values.mjs";
import type { ChartCardFormId, StatusKey } from "../spec/chart-card-schema.mjs";
import type { SheetWidth } from "./chart-sheet-model.mjs";

export declare const CARD_COMPACT_BELOW: number;
export declare const CARD_DRAW_WORDS: Readonly<Record<string, string>>;

/** The sign of a difference. */
export type CardArrow = "up" | "down" | "flat";
/** Whether a difference is good for the measure's direction. */
export type CardTone = "good" | "bad" | "neutral";
export type CardStatusTone = "success" | "warning" | "destructive" | "neutral";

/** The headline number: `prefix number unit`; `text` is number and unit as one. */
export interface CardHeadline {
  text: string;
  number: string;
  unit: string;
  prefix: string;
}
export interface CardStatus {
  key: StatusKey;
  label: string;
  tone: CardStatusTone;
}
export interface CardComparison {
  id: string;
  label: string;
  /** What is compared when it is not the headline (`P90`); "" otherwise. */
  subject: string;
  valueText: string;
  /** "" when level. */
  deltaText: string;
  /** "" for a percent measure, a zero baseline or no difference. */
  changeText: string;
  arrow: CardArrow;
  tone: CardTone;
  /** The tone as a word: better, worse, level. */
  word: string;
  /** The row as one line, without the tone word. */
  text: string;
  /** The row with its tone word, for a reader who does not see the colour. */
  alt: string;
}
export interface CardFact {
  label: string;
  text: string;
  /** A second, quieter text. */
  detail?: string;
  arrow?: CardArrow;
  /** Kept in the compact arrangement of a card that keeps only its key facts. */
  key?: boolean;
}

/** How the chart library writes a value on an axis. */
export interface CardAxisFormat {
  style: "number" | "currency";
  currency?: string;
  suffix?: string;
  abbreviate?: "auto";
}

export interface BulletVisual {
  type: "bullet";
  value: number;
  target: number | null;
  min: number;
  max: number;
  /** The two ends of the scale, as written under it. */
  scale: { min: string; max: string };
  bands: { label: string; to: number }[];
  /** The label of the band that holds the value. */
  band: string | null;
  higherIsBetter: boolean;
  format: CardAxisFormat;
  labels: { value: string; target: string };
}
export interface DotsVisual {
  type: "dots";
  /** The value first, then the baselines from low to high; `at` is 0 to 1 on the scale. */
  dots: {
    id: string;
    label: string;
    valueText: string;
    at: number;
    value: boolean;
    side: "none" | "below" | "above";
  }[];
  lowText: string;
  highText: string;
  alt: string;
}
export interface GaugeVisual {
  type: "gauge";
  /** 0 to 100. */
  value: number;
  centerValue: number;
  suffix: string;
  label: string;
  target: number | null;
  thresholds: { value: number; label: string }[];
  alt: string;
}
export interface ProgressVisual {
  type: "progress";
  /** 0 to 100. */
  value: number;
  marker: number | null;
  markerLabel: string;
  tone: CardStatusTone;
  label: string;
}
export interface TrackVisual {
  type: "track";
  /** Low to high; `from` and `to` are 0 to 1. */
  zones: {
    key: StatusKey;
    label: string;
    tone: CardStatusTone;
    from: number;
    to: number;
    holds: boolean;
  }[];
  ticks: { at: number; text: string }[];
  marker: { at: number; text: string };
  series: {
    values: number[];
    labels: string[];
    target: number | null;
    caption: string;
  } | null;
  alt: string;
}
export interface DaysVisual {
  type: "days";
  cells: { label: string; hit: boolean; valueText: string }[];
  first: string;
  last: string;
  alt: string;
}
export interface ProjectionVisual {
  type: "projection";
  /** The running total: actual to `today`, projected after it. */
  rows: { period: number; value: number; low: number; high: number }[];
  todayIndex: number;
  today: number;
  todayLabel: string;
  periods: number;
  target: number | null;
  axisLabel: string;
  legend: string[];
  format: CardAxisFormat;
  alt: string;
}
export interface TrendVisual {
  type: "trend";
  values: number[];
  labels: string[];
  baseline: number[] | null;
  band: [number, number] | null;
  labelsFor: { value: string; baseline: string; band: string };
  caption: string;
  legend: string[];
  alt: string;
}
export interface SharesVisual {
  type: "shares";
  segments: {
    label: string;
    /** Whole percent; all add up to 100. */
    share: number;
    shareText: string;
    valueText: string;
    deltaText: string;
    arrow: CardArrow;
    other: boolean;
    merged: number;
    index: number;
  }[];
  changeLabel: string;
  alt: string;
}
export interface MoverRow {
  label: string;
  valueText: string;
  changeText: string;
  placesText: string;
  rank: number;
  arrow: CardArrow;
  tone: CardTone;
  word: string;
  /** 0 to 1 of half the track. */
  length: number;
}
export interface MoversVisual {
  type: "movers";
  groups: { id: string; label: string; empty: string; rows: MoverRow[] }[];
  scaleText: string;
  alt: string;
}
export interface BoxVisual {
  type: "box";
  values: number[];
  limit: { value: number; label: string } | null;
  format: CardAxisFormat;
  alt: string;
}
export interface WaffleVisual {
  type: "waffle";
  total: number;
  columns: number;
  data: { label: string; value: number; variant: "solid" | "outline" }[];
  unitLabel: string;
  alt: string;
}
export interface SatellitesVisual {
  type: "satellites";
  label: string;
  satellites: {
    id: string;
    label: string;
    valueText: string;
    status: CardStatus | null;
    comparison: CardComparison | null;
  }[];
}
export type CardVisual =
  | BulletVisual
  | DotsVisual
  | GaugeVisual
  | ProgressVisual
  | TrackVisual
  | DaysVisual
  | ProjectionVisual
  | TrendVisual
  | SharesVisual
  | MoversVisual
  | BoxVisual
  | WaffleVisual
  | SatellitesVisual;

/** What the narrow arrangement of a card keeps or changes; each form fills only its own. */
export interface CardCompact {
  axis?: boolean;
  visual?: boolean;
  series?: boolean;
  legend?: boolean;
  method?: boolean;
  places?: boolean;
  stacked?: boolean;
  width?: number;
  height?: number;
  rows?: number;
  restText?: string;
  missedText?: string;
  facts?: "key";
}

export interface CardModel {
  id: string;
  form: ChartCardFormId;
  /** The form, or `progress`/`gauge` (pace), `rate`/`shares` (ratio-unit). */
  kind: string;
  title: string;
  headline: CardHeadline | null;
  /** What the headline number is, when that is not the measure itself. */
  headlineLabel: string;
  status: CardStatus | null;
  comparisons: CardComparison[];
  facts: CardFact[];
  notes: string[];
  visual: CardVisual | null;
  compact: CardCompact;
  /** The card's sentence when its author wrote it; "" otherwise. */
  note: string;
  sentence: string;
  /** The one-sentence text alternative of the whole card. */
  alt: string;
  unresolved: string[];
}

export declare function comparisonOf(
  baseline: CardBaselineValue | null | undefined,
  measure: Partial<Pick<CardMeasure, "unit">>,
  subject?: string,
): CardComparison | null;
export declare function cardModel(
  card: CardView,
  measure: CardMeasure,
  view: CardChartView,
  chart?: Pick<CardChart, "options">,
): CardModel;

export interface CardSheetText {
  text: string;
  unresolved: string[];
}
export type CardSheetPart =
  | { id: string; kind: "card"; span: number; card: CardModel }
  | {
      id: string;
      kind: "text";
      span: number;
      text: string;
      unresolved: string[];
    };
export interface ChartCardSheetModel {
  width: SheetWidth;
  pixelWidth: number;
  form: { id: string; label: string; asks: string };
  name: string;
  headline: CardSheetText | null;
  subheader: CardSheetText | null;
  /** DG-562: the note under the parts. */
  note: CardSheetText | null;
  source: CardSheetText | null;
  /** DG-562: the byline after the source line. */
  byline: CardSheetText | null;
  /** DG-561: the authored description for screen readers, filled; never drawn. */
  description: CardSheetText | null;
  /** DG-562: the data download and the logo are switched on. */
  download: boolean;
  logo: boolean;
  /** The period and the as-of, as one line. */
  period: string;
  unresolved: string[];
  parts: CardSheetPart[];
  /** The part the step puts in focus, while it is shown beside others; else null. */
  focus: string | null;
}
export declare function chartCardSheetModel(
  chart: CardChart,
  /** `heading: false` leaves the headline and the subheader out (a placement hides them). */
  options?: { width?: SheetWidth; heading?: boolean; step?: string | null },
): ChartCardSheetModel;
