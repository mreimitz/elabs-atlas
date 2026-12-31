/** Types of formats.mjs (DG-592). */
import type { XlsxFormatKind } from "./read-grid.mjs";

export type NumberFormatKind =
  | "general"
  | "number"
  | "currency"
  | "percent"
  | "scientific"
  | "fraction"
  | "text"
  | "date"
  | "datetime"
  | "month"
  | "year"
  | "time"
  | "duration";
export interface NumberFormat {
  /** The format code (`General` when the file gives none). */
  code: string;
  kind: NumberFormatKind;
  decimals: number;
  grouping: boolean;
  /** As the code writes it: `CHF`, `$`, `€`. */
  currency?: string;
  /** Other words the code adds to a number (`km`, `days`). */
  unit?: string;
}
export declare function formatKind(id: number, code?: string): XlsxFormatKind;
export declare function serialText(
  serial: number,
  kind: Exclude<XlsxFormatKind, "number" | "percent">,
  date1904?: boolean,
): string;
export declare function plainNumber(value: number): string;
export declare function describeFormat(id: number, code?: string): NumberFormat;
export declare function showNumber(value: number, format: NumberFormat): string;
