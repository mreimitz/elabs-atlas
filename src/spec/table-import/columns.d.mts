/** Types of columns.mjs (DG-592). */
import type { TableColumnType } from "../table-schema.mjs";
import type { Cell } from "../xlsx/sheet.mjs";

export type ImportColumnType = Extract<
  TableColumnType,
  "text" | "number" | "date" | "check" | "choice"
>;

export interface CellSample {
  /** `D8`, on the table's sheet. */
  ref: string;
  /** As the file shows it, at most 200 characters. */
  value: string;
}
export interface SampleList<Item = CellSample> {
  /** All of them; `cells` holds the first 50. */
  count: number;
  cells: Item[];
}

/** What slice 592-C makes of a formula; this slice leaves it null. */
export interface FormulaTranslation {
  ok: boolean;
  /** The Atlas formula, link or rollup, as 592-C defines it. */
  to: unknown;
  words: string;
}

export interface ImportFormula {
  /** The column's formula as read at `at`, without "="; other rows move with the row. */
  text: string;
  at: string;
  /** Cells of the column that hold a formula. */
  cells: number;
  /** Of them, those that hold another formula; `exceptions` may list fewer. */
  others: number;
  /** Cells that hold another formula, or a typed value (`formula: null`). */
  exceptions: SampleList<CellSample & { formula: string | null }>;
  /** Some cell reads another file. */
  externals: boolean;
  /** Some cell reads another sheet. */
  otherSheets: boolean;
  /** The values Excel saved, at most 1,000 a column and 20,000 a workbook. */
  saved: {
    ref: string;
    type: Cell["type"];
    value: number | string | boolean | null;
  }[];
  /** False: compare by reading the file's rows again. */
  savedComplete: boolean;
  translation: FormulaTranslation | null;
}

export interface ColumnFacts {
  /** The sheet column, from zero, and its letters. */
  column: number;
  letter: string;
  type: ImportColumnType;
  unit: string | null;
  /** Multiply saved numbers by this (100 for percentages). */
  scale: number;
  /** The choices of a choice column. */
  options: string[] | null;
  /** The type most of a mixed column had before it became text. */
  fallback: "number" | "date" | "check" | null;
  /** Cells that do not fit the type (or, of a mixed column, its commonest kind). */
  unfit: SampleList;
  filled: number;
  formula: ImportFormula | null;
}

export declare const COLUMN_THRESHOLDS: Readonly<{
  fit: number;
  listCover: number;
  formulaShare: number;
  samples: number;
  savedPerColumn: number;
  savedInWorkbook: number;
  listsPerColumn: number;
}>;
export declare function plainText(value: unknown, max?: number): string;
export declare function unique(
  name: string,
  taken: Set<string>,
  counts: Map<string, number>,
  max?: number,
): string;
export declare function columnKey(
  label: string,
  taken: Set<string>,
  counts: Map<string, number>,
): string;
export declare function isBlank(cell: Cell): boolean;
export declare function cellKind(
  cell: Cell,
): "number" | "date" | "check" | "text" | "error";
export declare function cellText(cell: Cell): string;

export interface ColumnList {
  top: number;
  bottom: number;
  values: Set<string>;
}
/** The running counts of one column; opaque outside this folder. */
export interface ColumnAccumulator {
  column: number;
  lists: ColumnList[];
  filled: number;
  /** The first and last filled row. */
  firstFilled: number | null;
  lastFilled: number | null;
  sum: number;
  numbers: number;
  formula: { addsUp: boolean } | null;
}
export declare function newColumn(
  column: number,
  lists?: ColumnList[],
): ColumnAccumulator;
export declare function addCell(
  column: ColumnAccumulator,
  cell: Cell,
  budget: { saved: number },
): void;
export declare function isFormulaColumn(column: ColumnAccumulator): boolean;
export declare function finishColumn(
  column: ColumnAccumulator,
  rows: { first: number | null; last: number | null },
  notes: { code: string; count?: number }[],
): ColumnFacts;
export declare function importValue(
  cell: Cell | null | undefined,
  column: Pick<ColumnFacts, "type" | "options" | "scale">,
): { value: string | number | boolean | null; fits: boolean };
