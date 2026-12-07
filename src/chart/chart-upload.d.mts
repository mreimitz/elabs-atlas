/** Types of chart-upload.mjs: a CSV or Excel file as a chart's data (DG-559). */
import type { ColumnType } from "../spec/chart-schema.mjs";
import type { Chart, ChartCell, ChartColumn } from "../spec/chart-source.mjs";
import type { ChartEditResult } from "./chart-edit.mjs";
import type { XlsxCounts } from "./chart-xlsx.mjs";

export declare const UPLOAD_MAX_BYTES: number;
export declare const UPLOAD_ACCEPT: string;

export type UploadSeparator = "," | ";" | "\t";

export interface UploadSheet {
  /** The sheet's name; null for a CSV file. */
  name: string | null;
  grid: string[][];
  counts: Partial<XlsxCounts>;
}
export interface UploadFile {
  kind: "csv" | "xlsx";
  sheets: UploadSheet[];
  separator: UploadSeparator | null;
  /** The decimal mark the separator suggests. */
  decimalComma: boolean;
  /** Whether the values may show another decimal mark (a text file; never a workbook). */
  detectDecimal: boolean;
  encoding: string | null;
  notOffered: number;
  error: string | null;
}
export interface UploadSkipped {
  emptyRows: number;
  titleLines: number;
  emptyColumns: number;
  columnsOverLimit: number;
  rowsOnlyInSkippedColumns: number;
  rowsOverLimit: number;
  cutCells: number;
}
export interface UploadTableReport {
  /** Whether the first row was taken as the column names. */
  header: boolean;
  /** Whether the first row looked like column names. */
  headerFound: boolean;
  rowsRead: number;
  columnsRead: number;
  columns: { label: string; type: ColumnType }[];
  /** Whether numbers were read with a decimal comma. */
  decimalComma: boolean;
  /** Labels of number columns read with the other decimal mark. */
  otherDecimal: string[];
  skipped: UploadSkipped;
  error: string | null;
}
export interface UploadTable {
  columns: ChartColumn[];
  rows: ChartCell[][];
}
export interface UploadReport extends Partial<UploadTableReport> {
  fileName: string;
  sheet?: string | null;
  kind?: "csv" | "xlsx";
  separator?: UploadSeparator | null;
  encoding?: string | null;
  counts?: Partial<XlsxCounts>;
  notOffered?: number;
  formulas?: UploadFormulas;
}

export declare function decodeText(bytes: Uint8Array): {
  text: string;
  encoding: string;
};
export declare function parseDelimited(
  text: string,
  separator: string,
  limit?: number,
): string[][];
export declare function detectSeparator(text: string): {
  separator: UploadSeparator;
  named: boolean;
};
export declare function readDelimitedText(text: string): {
  grid: string[][];
  separator: UploadSeparator;
  decimalComma: boolean;
  detectDecimal: boolean;
};
export declare function readUploadFile(
  name: string,
  bytes: Uint8Array,
): Promise<UploadFile>;
export declare function firstFilledSheet(
  sheets: readonly UploadSheet[],
): number;
export declare function decimalMarkOf(text: string): "comma" | "point" | null;
export declare function normalizeNumber(
  text: string,
  decimalComma: boolean,
): string;
export declare function buildTable(
  grid: readonly (readonly string[])[],
  options?: {
    header?: "auto" | boolean;
    decimalComma?: boolean;
    detectDecimal?: boolean;
  },
): { table: UploadTable | null; report: UploadTableReport };
/** The computed columns (labels) worked out again from the file, and those removed (DG-559). */
export interface UploadFormulas {
  kept: string[];
  dropped: string[];
}
export declare function uploadData(
  chart: Chart,
  table: UploadTable,
): ChartEditResult & { formulas?: UploadFormulas };
export declare function uploadReportLines(report: UploadReport): {
  summary: string;
  details: string[];
};
