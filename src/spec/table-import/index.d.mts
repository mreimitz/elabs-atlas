/** Types of index.mjs (DG-592). Plain JSON. Rows and columns count from zero. */
import type { XlsxLimits } from "../xlsx/limits.mjs";
import type { ChartInfo } from "../xlsx/drawings.mjs";
import type { ColumnFacts } from "./columns.mjs";
import type { MadeColourRule } from "./rules.mjs";

export { importValue } from "./columns.mjs";

export declare const ANALYSIS_LIMITS: Readonly<{
  entries: number;
  items: number;
  summaries: number;
  names: number;
  regions: number;
  series: number;
  listRanges: number;
}>;

export type RegionKind =
  "title" | "header" | "table" | "totals" | "note" | "summary" | "list";

export interface PlanRegion {
  kind: RegionKind;
  /** `A4:F9` on the sheet. */
  range: string;
  /** Title and note; for a list, its heading. */
  text?: string;
  /** Title and note: the numbers and formulas beside the words. */
  cells?: { ref: string; value: string; formula: string | null }[];
  /** Header, table and totals: the table's key. */
  table?: string;
}

export interface PlanSheet {
  index: number;
  name: string;
  kind: "worksheet" | "chartsheet" | "other";
  hidden: boolean;
  becomes:
    "table" | "tables" | "added-up" | "choices" | "chart" | "text" | "nothing";
  /** Letters of the columns Excel hides. */
  hiddenColumns: string[];
  regions: PlanRegion[];
}

export interface PlanColumn extends ColumnFacts {
  /** A column key of the table format, unique in its table. */
  key: string;
  /** Unique in its table, ignoring case. */
  label: string;
  hidden: boolean;
}

export interface PlanTotals {
  row: number;
  /** The one word of the totals row that is no total. */
  label: string | null;
  columns: {
    key: string;
    /** `sum`, `average`, or what an Excel table names. */
    kind: string;
    formula: string | null;
    saved: number | null;
    /** The table format can show it. */
    supported: boolean;
  }[];
}

export interface PlanTable {
  /** `a`, `b`, … in reading order: the same for the same file. */
  key: string;
  /** `<sheet index>:<range>`. */
  id: string;
  sheet: string;
  sheetIndex: number;
  hidden: boolean;
  range: string;
  title: string;
  /** What one row is. */
  one: string;
  about: string;
  /** The name of the Excel table it was, or null when it was found. */
  declared: string | null;
  headerRow: number | null;
  /** The data rows, `first` to `last` inclusive; `count` leaves out empty ones. */
  rows: {
    first: number | null;
    last: number | null;
    count: number;
    hidden: number;
  };
  columns: PlanColumn[];
  totals: PlanTotals | null;
  /** In the order they are tried; the first that holds wins. */
  colours: (MadeColourRule & { range: string; priority: number })[];
}

/** Numbers added up from elsewhere; 592-C translates the formulas of its columns. */
export interface PlanSummary {
  id: string;
  sheet: string;
  sheetIndex: number;
  range: string;
  /** The words over the block, or the sheet's name. */
  title: string;
  columns: PlanColumn[];
  totals: PlanTotals | null;
}

export interface PlanList {
  /** The source, `Lists!A2:A4`. */
  id: string;
  sheet: string;
  range: string;
  prefix: string;
  values: string[];
  hidden: boolean;
  usedBy: { table: string; column: string }[];
}

export interface PlanLeft {
  code: string;
  sheet: string | null;
  ref: string | null;
  what: string;
  why: string;
}

export interface WorkbookPlan {
  /** A plain sentence when the file cannot be read; everything else is then empty. */
  error: string | null;
  name: string | null;
  sheets: PlanSheet[];
  tables: PlanTable[];
  summaries: PlanSummary[];
  lists: PlanList[];
  notes: {
    sheet: string;
    ref: string;
    text: string;
    cells: { ref: string; value: string; formula: string | null }[];
    table: string | null;
  }[];
  comments: {
    sheet: string;
    ref: string;
    table: string | null;
    row: number | null;
    author: string | null;
    text: string;
  }[];
  charts: {
    sheet: string;
    sheetIndex: number;
    name: string;
    title: string | null;
    types: ChartInfo["types"];
    series: ChartInfo["series"];
  }[];
  notBroughtIn: PlanLeft[];
  /** The file counts its days from 1904, not 1900. */
  date1904: boolean;
  /** The defined names, at most 10,000 of at most 1,000 characters. `sheet`: null for a name of the whole workbook. */
  names: {
    name: string;
    formula: string;
    sheet: string | null;
    hidden: boolean;
  }[];
}

export declare function analyseWorkbook(
  bytes: Uint8Array,
  options?: {
    fileName?: string;
    palette?: string[];
    limits?: Partial<XlsxLimits>;
    /** Reads the file another way; tests use it to fail a later read. */
    open?: typeof import("../xlsx/read-workbook.mjs").openWorkbook;
  },
): Promise<WorkbookPlan>;
