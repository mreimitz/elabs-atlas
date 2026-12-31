/** Types of read-grid.mjs: an Excel workbook's sheets as grids of text (DG-559, DG-592). */

export declare const XLSX_PART_LIMIT: number;

export interface XlsxCounts {
  /** Formula cells without a saved result, left empty. */
  formulaWithoutValue: number;
  /** Cells holding an error value (`#DIV/0!`), left empty. */
  errorCells: number;
  mergedRanges: number;
}
export interface XlsxSheet {
  name: string;
  /** Rows of cells as text; "" is an empty cell. */
  grid: string[][];
  counts: XlsxCounts;
}
export interface XlsxBook {
  sheets: XlsxSheet[];
  /** Sheets hidden or without cells (chart sheets). */
  notOffered: number;
  /** A plain sentence when the file cannot be read. */
  error: string | null;
}
export type XlsxFormatKind =
  "number" | "percent" | "day" | "month" | "year" | "time" | "elapsed";

export declare function formatKind(id: number, code?: string): XlsxFormatKind;
export declare function serialText(
  serial: number,
  kind: Exclude<XlsxFormatKind, "number" | "percent">,
  date1904?: boolean,
): string;
export declare function plainNumber(value: number): string;
export declare function readXlsx(bytes: Uint8Array): Promise<XlsxBook>;
