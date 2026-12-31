/** Types of formulas.mjs (DG-592). Plain JSON. */
import type { TableColumnType } from "../table-schema.mjs";
import type { ImportFormula } from "./columns.mjs";
import type { WorkbookPlan } from "./index.mjs";

export declare const CELL_ENTRIES_MAX: number;

export interface MadeColumn {
  key: string;
  label: string;
  type: TableColumnType;
  options?: string[];
  unit?: string;
  total?: string;
  /** Formula. */
  formula?: string;
  /** Link and rollup: `ws/<table key>`. */
  table?: string;
  /** Lookup: the connection it goes through. */
  via?: string;
  /** Lookup and rollup: the column shown or added up. */
  column?: string;
  /** Rollup: the connection of the other table, how it adds up and which rows. */
  link?: string;
  agg?: string;
  where?: { key: string; value: string };
}
export interface TableDefinition {
  table: 1;
  title: string;
  one?: string;
  about?: string;
  columns: MadeColumn[];
  views: { id: string; name: string; kind: string; hidden?: string[] }[];
  colours?: unknown[];
}

export interface FormulaEntry {
  /** The same for the same file and the same tables switched off. */
  id: string;
  /**
   * `column` a calculated column, `summary` a column of an added-up block, `total` a totals row,
   * `cell` one cell (an exception of a column, or a formula in no table), `block` a pivot table
   * or an added-up block without formulas.
   */
  kind: "column" | "summary" | "total" | "cell" | "block";
  /** The table it stands in; null for a block or a lone cell. */
  table: string | null;
  column: string | null;
  /** Totals: every column this entry adds up. */
  columns?: string[];
  sheet: string;
  ref: string;
  /** As Excel shows it, with "="; null for a typed value. */
  formula: string | null;
  ok: boolean;
  /** `same`: the table already has the column. `chart`: a chart shows it without a column. */
  becomes:
    null | "formula" | "shown-from" | "added-up" | "same" | "chart" | "total";
  into: { table: string; column: string } | null;
  /** The Atlas formula of a formula column. */
  formulaAtlas?: string | null;
  /** Why not, in words; null when `ok`. */
  reason: string | null;
  words: string;
  /**
   * Rows that follow the column's formula from now on and did not in the file. Missing where that is
   * not known: the formula is not the first cell's, and more than the 50 cells the analyser lists
   * differ from the first one's. Also missing on entries of a cell, a block or a total.
   */
  newRows?: number;
  /**
   * `summary`: cells of the block found not to follow the formula. `more`: whether there are others.
   * `maybe`: the analyser lists at most 50 cells that differ from the first formula; when its
   * list was cut and the formula is not the first cell's, the rest is not known.
   */
  odd?: { cells: string[]; more: "no" | "yes" | "maybe" };
}

export interface PlanTranslation {
  /**
   * The tables to make, for `tablesTogether`. They point at each other as `ws/<key>`, which
   * `validateTable` takes only once the keys are replaced with documents (`pointedAt`).
   */
  tables: { key: string; definition: TableDefinition }[];
  entries: FormulaEntry[];
  /** Entries of single cells beyond the first `CELL_ENTRIES_MAX`. */
  moreEntries: number;
  connections: {
    from: string;
    column: string;
    to: string;
    because: string;
    words: string;
  }[];
  /** Colour rules the table format does not take. */
  coloursLeft: { table: string; range: string; words: string }[];
  /** What the table format still refuses; empty for every table that can be made. */
  problems: { table: string | null; reason: string }[];
}

export declare function translatePlan(
  plan: WorkbookPlan,
  options?: {
    /** Keys of tables that are switched off: what points there keeps its saved values. */
    leave?: Iterable<string>;
  },
): PlanTranslation;

/** The formula most cells of a column follow, and the row it is written for. */
export declare function ruleOf(formula: ImportFormula): {
  text: string;
  row: number;
  /** Most cells follow neither this formula nor any other one. */
  mixed?: true;
};
type Definitions = PlanTranslation["tables"];
/** `table.column` of each calculated column in a circle. */
export declare function circlesOf(definitions: Definitions): Set<string>;
/** `table.column` of what a column reads. */
export declare function readsOf(
  key: string,
  definition: TableDefinition,
  column: MadeColumn,
): string[];
