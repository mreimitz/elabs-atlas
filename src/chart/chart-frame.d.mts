/** Types of chart-frame.mjs: the frame texts of a chart and its data download (DG-562). */
import type { FrameText } from "../spec/chart-schema.mjs";
import type { Chart } from "../spec/chart-source.mjs";

export declare const FRAME_TEXT_LABELS: Readonly<Record<FrameText, string>>;
export declare function hiddenFrameTexts(
  chart: Pick<Chart, "text">,
): FrameText[];
export declare function chartDataCsv(chart: Pick<Chart, "data">): string;
export declare function chartDataFileName(chart: Pick<Chart, "title">): string;
export declare function chartDataHref(chart: Pick<Chart, "data">): string;
export interface ChartDataTable {
  columns: {
    key: string;
    /** The column's label, with its unit. */
    label: string;
    numeric: boolean;
    /** A number or a date, which never breaks over two lines. */
    oneLine: boolean;
    /** The rows are named by this column. */
    rowHeader: boolean;
  }[];
  /** The cells of the rows asked for, as a reader reads them; empty for a gap. */
  rows: string[][];
}
export declare function chartDataTable(
  chart: Pick<Chart, "data" | "encoding">,
  rows?: { from?: number; to?: number },
): ChartDataTable;
export interface RowPage {
  /** Rows on a full page. */
  size: number;
  /** The page shown, counted from 0. */
  page: number;
  pages: number;
  /** The first row shown, counted from 0, and the row after the last one. */
  from: number;
  to: number;
}
export declare function rowPage(
  rows: number,
  columns: number,
  cells: number,
  row?: number,
): RowPage;
