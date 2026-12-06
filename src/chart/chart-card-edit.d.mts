/** Types of chart-card-edit.mjs: the edits of a key-figure card chart (DG-562). */
import type {
  CardOption,
  DurationUnit,
  MeasureDirection,
} from "../spec/chart-card-schema.mjs";
import type { CardOptions } from "../spec/chart-card-source.mjs";
import type { Chart } from "../spec/chart-source.mjs";
import type { ChartEditResult } from "./chart-edit.mjs";

/** Fields of the period; an empty text or null clears one. */
export interface PeriodPatch {
  label?: string;
  asOf?: string | null;
  day?: number | null;
  days?: number | null;
}
/** Fields of a measure that are one value; an empty text or null clears an optional one. */
export interface MeasurePatch {
  label?: string;
  unit?: string | null;
  currency?: string | null;
  duration?: DurationUnit | null;
  decimals?: number | null;
  direction?: MeasureDirection;
  value?: number | null;
  noun?: string | null;
}
export interface BaselinePatch {
  label?: string;
  value?: number | null;
}
export interface ThresholdsPatch {
  onTrack?: number;
  atRisk?: number | null;
}
export interface LimitPatch {
  value?: number;
  label?: string | null;
}
/** What a card of a form reads of its measure (`cardSettings`). */
export interface CardSettings {
  /** The card states the measure's value, so an authored value is read. */
  value: boolean;
  /** The form reads a target baseline. */
  target: boolean;
  /** `values`: baselines of one value, which can be added; `columns`: read from the data. */
  baselines: "values" | "columns";
  thresholds: "both" | "on-track" | "none";
  limit: boolean;
  /** The options of the form that are one number, one text or one of a few words. */
  options: readonly CardOption[];
}

export declare function finishCardChart(next: Chart): ChartEditResult;
export declare function cardSettings(form: string): CardSettings;
export declare function setPeriod(
  chart: Chart,
  patch: PeriodPatch,
): ChartEditResult;
export declare function setCardForm(
  chart: Chart,
  form: string,
): ChartEditResult;
export declare function setCardOption(
  chart: Chart,
  name: Exclude<keyof CardOptions, "statusLabels">,
  value: string | number | null,
): ChartEditResult;
export declare function addCardPart(
  chart: Chart,
  kind: "card" | "text",
  options?: { measure?: string },
): ChartEditResult;
export declare function setMeasure(
  chart: Chart,
  id: string,
  patch: MeasurePatch,
): ChartEditResult;
export declare function addBaseline(
  chart: Chart,
  measureId: string,
  fields?: { id?: string; label?: string; value?: number },
): ChartEditResult;
export declare function setBaseline(
  chart: Chart,
  measureId: string,
  baselineId: string,
  patch: BaselinePatch,
): ChartEditResult;
export declare function removeBaseline(
  chart: Chart,
  measureId: string,
  baselineId: string,
): ChartEditResult;
export declare function setThresholds(
  chart: Chart,
  measureId: string,
  thresholds: ThresholdsPatch | null,
): ChartEditResult;
export declare function setLimit(
  chart: Chart,
  measureId: string,
  limit: LimitPatch | null,
): ChartEditResult;
export declare function setTarget(
  chart: Chart,
  measureId: string,
  value: number,
): ChartEditResult;
