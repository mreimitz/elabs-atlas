/** Types of chart-sizes.mjs: a drawn chart in a narrow place (DG-562). */
import type { ChartSize } from "../spec/chart-schema.mjs";
import type { Chart, ChartPart } from "../spec/chart-source.mjs";

type SheetSize = "full" | ChartSize;

export declare const SHEET_MIN_WIDTHS: Readonly<
  Record<"full" | "column", number>
>;
/** The size a sheet is drawn at in this many pixels. */
export declare function sheetWidthFor(pixels: number | undefined): SheetSize;
/** The size of a sheet and the width it was chosen at. */
export interface MeasuredSize {
  size: SheetSize;
  at: number;
}
/** The size after another measurement; one near the last keeps it. */
export declare function followWidth(
  last: MeasuredSize | null,
  pixels: number,
): MeasuredSize | null;

export type RowFit = "beside" | "stacked";
export interface SizeRow {
  parts: ChartPart[];
  /** No part of it shows at this size. */
  hidden: boolean;
  /** What is set for the row; null where the automatic rule decides. */
  fit: RowFit | null;
  /** What the automatic rule does with it; `pairs` is two in a row. */
  automatic: RowFit | "pairs";
}
export declare function sizeRows(chart: Chart, size: SheetSize): SizeRow[];
export declare function sizeLayout(
  chart: Chart,
  size: SheetSize,
): { part: ChartPart; span: number; start: boolean }[];
export declare function sizeAdjusted(chart: Chart, size: SheetSize): boolean;
