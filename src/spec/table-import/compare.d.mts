/** Types of compare.mjs (DG-592). Plain JSON. */
import type { openWorkbook } from "../xlsx/read-workbook.mjs";
import type { XlsxLimits } from "../xlsx/limits.mjs";
import type { PlanTranslation } from "./formulas.mjs";
import type { WorkbookPlan } from "./index.mjs";

export declare const COMPARE_LIMITS: Readonly<{
  cells: number;
  causes: number;
  places: number;
  tries: number;
}>;
export declare const TOLERANCE: number;
export declare function closeEnough(a: number, b: number): boolean;

/** An error reads `{ error: "#VALUE!" }`, a date `2027-03-01`, an empty cell null. */
export type ComparedValue =
  string | number | boolean | null | { error: string };

export interface ComparisonCount {
  /** Cells to compare; `compared` + `unsaved` + `changing` when `complete`. */
  total: number;
  compared: number;
  same: number;
  different: number;
  /** Formulas Excel saved without a result. */
  unsaved: number;
  /** Formulas that change every day (TODAY). */
  changing: number;
}

export interface ComparedPlace {
  sheet: string;
  ref: string;
  table: string;
  column: string;
  label: string;
  /** The name of the row. */
  name: string | null;
  /** `shown`: a value shown from another table, which has a count of its own. */
  kind: "calculated" | "shown";
  saved: ComparedValue;
  atlas: ComparedValue;
  /** Of an error in Atlas. */
  message: string | null;
  /** The file has no formula in this cell. */
  noFormula: boolean;
  /** The cell's own formula when it is not the one of its column, and whether it reads another file. */
  formula: string | null;
  otherFile: boolean;
}

export type CauseKind =
  | "name-missing"
  | "name-twice"
  | "name-spaces"
  | "name-signs"
  | "name-hidden"
  | "name-written"
  | "not-a-number"
  | "own-formula"
  | "typed-value"
  | "no-formula"
  | "no-name"
  | "nothing-to-add"
  | "empty-for-zero";

export interface ComparisonCause {
  /** The kind and the place in the list of causes: unique in one comparison only. */
  id: string;
  kind: CauseKind;
  /** The Excel cell it starts at (of a cause of a whole column, the first one). */
  sheet: string;
  ref: string;
  /**
   * The cells it covers, `Sheet!A1`: at most as many as `places`, and of names listed together
   * (`also`) the first eight.
   */
  cells: string[];
  /**
   * How many cells it covers in all. `words` and `ways` name the first, or those in `also` too, and
   * say how many more there are; of a whole column they name the first only.
   */
  count: number;
  table: string;
  column: string;
  label: string;
  /** What the cell holds. */
  holds?: string;
  /** `name-written`: the same name as its table spells it. */
  written?: string;
  /**
   * `name-written`, when no single cell accounts for the difference: the other cells with another
   * spelling the formula reads, up to seven (`count` says how many with this one). With all of them
   * as typed it gives Excel's value; not each of them need matter.
   */
  also?: {
    sheet: string;
    ref: string;
    table: string;
    column: string;
    label: string;
    holds: string;
    written: string;
    target: { table: string; title: string };
  }[];
  /** The table a name was searched in, or whose rows are added up. */
  target?: { table: string; title: string };
  /** The error Atlas shows, or what Excel shows. */
  error?: string;
  excel?: string;
  formula?: string;
  otherFile?: boolean;
  /** Differences that go back to it. */
  calculated: number;
  shown: number;
  places: ComparedPlace[];
  morePlaces: number;
  words: string;
  /** What a person can do about it, where it starts in a cell. */
  ways: string | null;
}

export interface WorkbookComparison {
  /** The file could not be read. */
  error: unknown;
  /**
   * Every column with saved values was compared. False when some are in `left`, or the file could
   * not be read. It says nothing about the result, nor about `unchecked`: see `agrees`.
   */
  complete: boolean;
  /**
   * The only sign for "everything agrees": at least one cell was compared, every one is the same,
   * and nothing is different, unexplained, saved without a result, changing every day, in `left` or
   * in `unchecked`. Two things are not part of it, and the entries of the translation say so:
   * formulas that stay saved values, and a block's column of shares that a chart shows instead
   * (`becomes: "chart"`; the column it divides is in `unchecked`).
   */
  agrees: boolean;
  /** Formulas and added-up columns. */
  calculated: ComparisonCount;
  /** Columns shown from another table. */
  shown: ComparisonCount;
  columns: ({
    table: string;
    column: string;
    label: string;
    kind: "formula" | "added-up" | "shown-from";
  } & ComparisonCount)[];
  causes: ComparisonCause[];
  moreCauses: { causes: number; calculated: number; shown: number };
  /** Differences no cause was found for. */
  unexplained: { calculated: number; shown: number; places: ComparedPlace[] };
  /**
   * Columns that were not compared: the file is too large to hold at once, or the result depends on
   * how many rows Atlas reads together, or the column reads such a one. They count in `total` only;
   * `words` say which.
   */
  left: {
    table: string;
    column: string;
    label: string;
    cells: number;
    words: string;
  }[];
  /**
   * Added-up blocks and totals rows Atlas works out in `table`.`column`: their saved values are not
   * compared and in no count. `cells`: those of a block that do not follow its formula.
   */
  unchecked: {
    table: string;
    column: string;
    label: string;
    cells: string[];
    words: string;
  }[];
}

export declare function compareWorkbook(
  bytes: Uint8Array | ArrayBuffer,
  plan: WorkbookPlan,
  translation: PlanTranslation,
  options?: {
    limits?: Partial<XlsxLimits>;
    /** In place of `openWorkbook`. */
    open?: typeof openWorkbook;
    /** In place of the limits of `COMPARE_LIMITS`. */
    cells?: number;
    causes?: number;
    places?: number;
    /** Past it, all names a formula reads are listed together. */
    tries?: number;
    /** Rows the server reads at once, when fewer than ALLROWS_ROWS_MAX. */
    together?: number;
    /** The serial number of today. */
    today?: number;
  },
): Promise<WorkbookComparison>;
