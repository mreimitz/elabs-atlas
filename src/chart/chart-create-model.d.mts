/** Types of chart-create-model.mjs: what the chart Create step decides (DG-555). */
import type { ChartForm } from "../spec/chart-schema.mjs";
import type { ChartStarterId } from "../spec/chart-starters.mjs";
import type { PastedTable } from "./chart-edit.mjs";

export declare const CHART_DEFAULT_START: ChartStarterId;
export declare const FORM_NAMES: Readonly<Record<string, readonly string[]>>;
export declare function searchForms(query: string): ChartForm[];

/** Counts of a pasted table that decide which forms fit it. */
export interface TableProfile {
  dates: number;
  texts: number;
  numbers: number;
  rows: number;
  /** The series a chart would draw: number columns, or values of a group column. */
  series: number;
  /** Whether the first date column holds days. */
  dayDates: boolean;
}
export interface PastedRead {
  table: PastedTable | null;
  profile: TableProfile | null;
  /** Why the text cannot be read; "" when it can, or when nothing was pasted. */
  error: string;
}
export declare function readPasted(text: string): PastedRead;
export declare function profileTable(table: PastedTable): TableProfile;
export declare function describeProfile(profile: TableProfile): string;

export interface FormFit {
  /** null: the question does not apply (not buildable, a key-figure card, no data). */
  fits: boolean | null;
  reason: string;
}
export declare function formFit(
  formId: string,
  profile: TableProfile | null,
): FormFit;

export interface NewChartOptions {
  form?: string;
  start?: ChartStarterId;
  /** A house template's chart text; replaces the starting arrangement. */
  template?: string | null;
  pasted?: string;
  name?: string;
}
export declare function newChartText(options: NewChartOptions): {
  text: string;
  error: string;
};
