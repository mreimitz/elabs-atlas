/** Types of regions.mjs (DG-592). Rows and columns count from zero. */
import type { TablePart } from "../xlsx/read-workbook.mjs";
import type { Row } from "../xlsx/sheet.mjs";
import type { ColumnAccumulator, ColumnList } from "./columns.mjs";

export declare const REGION_THRESHOLDS: Readonly<{
  headRows: number;
  headerShare: number;
  proseRows: number;
  proseWords: number;
  blocksPerSheet: number;
  tablesPerSheet: number;
}>;

export interface TextLine {
  row: number;
  left: number;
  right: number;
  text: string;
  /** Numbers and formulas beside the words. */
  others: { ref: string; value: string; formula: string | null }[];
  /** Cells beyond those, and texts shortened. */
  more: number;
  cut: number;
  /** Set on a line of a block that joined this one from the side. */
  joined?: true;
}
export interface BlockTotal {
  column: number;
  /** `sum`, `average`, or what an Excel table names (`count`, `max`, `custom`, …). */
  kind: string;
  formula: string | null;
  saved: number | null;
}
export interface Block {
  declared: TablePart | null;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Set when the block is text and no table. */
  prose: TextLine[] | null;
  header: { row: number | null; cells: Map<number, string> } | null;
  lines: TextLine[];
  columns: Map<number, ColumnAccumulator>;
  dropped: Set<number>;
  bodyFirst: number | null;
  bodyLast: number | null;
  bodyRows: number;
  /** `cut` is 1 when a found totals row's label was shortened. */
  totals: {
    row: number;
    label: string | null;
    cut?: number;
    columns: BlockTotal[];
  } | null;
  hiddenRows: number;
  /** Past the sheet's block limit: only its place is followed. */
  skip: boolean;
  /** Headings and total labels shortened. */
  cut: number;
  /** Cells of an Excel totals row that are no total. */
  extras: { count: number; refs: string[] };
}
export declare function sheetRegions(given: {
  tables: TablePart[];
  hiddenRows: number[];
  listsAt: (column: number) => ColumnList[];
  budget: { saved: number };
}): {
  add(rows: Row[]): void;
  finish(): {
    blocks: Block[];
    refused: TablePart[];
    unlisted: number;
    unread: number;
    disordered: number;
    /** Filled cells no part of the sheet accounts for; none when all is well. */
    unplaced: { count: number; first: Cell | null };
  };
};
export declare function isSummary(block: Block): boolean;
