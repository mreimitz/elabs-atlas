import type { Chart, ChartColumn } from "../spec/chart-source.mjs";

export interface DesignChoice {
  id: string;
  label: string;
  /** The value written in `design`; undefined leaves the option out (Automatic). */
  value: unknown;
}
export interface DesignOption {
  id: string;
  path: readonly string[];
  label: string;
  kind: "choice" | "switch" | "number" | "text" | "column";
  choices?: readonly DesignChoice[];
  draws: readonly string[];
  /** Forms of those types that do not read the option. */
  except: readonly string[];
  /** The forms that read it, where the library type alone does not say; null for all of them. */
  only: readonly string[] | null;
  more: boolean;
  time: boolean;
  help?: string;
  min?: number;
  max?: number;
  /** A `number` option that need not be whole. */
  decimals?: boolean;
  /** A `column` option: the column types it takes. */
  columns?: readonly ("date" | "number" | "text")[];
  /** A `column` option: fields set beside the key, from the column picked. */
  beside?: (column: ChartColumn) => Record<string, unknown>;
  /** The path of an option that must hold a value before this one is read. */
  needs: readonly string[] | null;
  /** The axis the option belongs to; null for an option of the whole chart. */
  axis: DesignAxis | null;
}
export type DesignAxis = "value" | "category";
export const DESIGN_AXES: Readonly<Record<DesignAxis, string>>;
/** The axes of the chart that have options of their own. */
export function designAxes(chart: Chart): DesignAxis[];
/** The options of one axis the chart's form reads. */
export function designAxisOptions(
  chart: Chart,
  axis: DesignAxis,
): DesignOption[];
export const DESIGN_OPTIONS: readonly DesignOption[];
export function designOptionsFor(chart: Chart): DesignOption[];
export function designValue(chart: Chart, option: DesignOption): unknown;
export function designChoice(
  option: DesignOption,
  value: unknown,
): DesignChoice | null;
export function checkDesignValue(
  option: DesignOption,
  value: unknown,
  chart?: Chart,
): string | null;
export function designSpec(chart: Chart): Record<string, unknown>;
/** Whether the chart draws lines whose value axis has to hold 0. */
export function linesFromZero(chart: Chart): boolean;
/** DG-557: what a scale reads of `design`. */
export function scaleDesign(chart: Chart): {
  /** The key of the column with the segments' tones; null without one. */
  tone: string | null;
  stripes: string | null;
  limit: boolean;
  shorten: number | null;
  labels: { value: number; label: string | null }[];
};
/** The keys of the columns the chart's `column` options name. */
export function designColumns(chart: Chart): string[];
/** The row field a column's values are under in what the sheet hands the library. */
export function designColumnField(key: string): string;
/** The data columns a `column` option may name. */
export function designColumnChoices(
  chart: Chart,
  option: DesignOption,
): ChartColumn[];
