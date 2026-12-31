/** Types of ranges.mjs (DG-592). Rows and columns count from zero. */
export { columnLetters } from "./formula-text.mjs";
export interface CellAt {
  row: number;
  column: number;
}
export interface Range {
  /** The range as the file writes it (`A1:F9`). */
  ref: string;
  top: number;
  left: number;
  bottom: number;
  right: number;
}
export declare const cellName: (row: number, column: number) => string;
export declare function cellAt(reference?: string): CellAt | null;
export declare function rangeOf(reference?: string): Range | null;
export declare function rangesOf(list?: string, each?: () => void): Range[];
