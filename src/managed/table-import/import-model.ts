/**
 * DG-592 (slice 592-E): what the server answers about the import of an Excel or CSV file, as
 * `schema/managed-api.v1.json` says it (`TableImport`, `TableImportPlan`). Types only; the
 * guards in `../guards.ts` check the answers.
 */

/** A list of the plan: `items` may be shortened, `count` says how many there are. */
export interface Listed<T> {
  count: number;
  items: T[];
}

export interface PlanCell {
  ref: string;
  value: string;
  formula: string | null;
}

export interface PlanRegion {
  kind: string;
  range: string;
  text?: string;
  cells?: Listed<PlanCell>;
  table?: string;
}

export interface PlanSheet {
  index: number;
  name: string;
  kind: "worksheet" | "chartsheet" | "other";
  hidden: boolean;
  becomes:
    "table" | "tables" | "added-up" | "choices" | "chart" | "text" | "nothing";
  hiddenColumns: Listed<string>;
  regions: Listed<PlanRegion>;
}

export interface PlanColumn {
  key: string;
  label: string;
  type: string;
  options?: Listed<string>;
  unit?: string;
  formula?: string;
  total?: string;
  table?: string;
  via?: string;
  column?: string;
  link?: string;
  agg?: string;
  letter: string | null;
  hidden: boolean;
  filled: number | null;
  unfit: Listed<{ ref: string; value: string }> | null;
  where?: { key: string; value: string };
}

export interface PlanTable {
  key: string;
  sheet: string;
  range: string;
  hidden: boolean;
  declared: string | null;
  title: string;
  one: string | null;
  about: string | null;
  rows: number;
  hiddenRows: number;
  columns: Listed<PlanColumn>;
  colours: Listed<{ range: string; words: string }>;
}

/** A table in short, as `allTables` names it. */
export type PlanTableShort = Pick<
  PlanTable,
  "key" | "sheet" | "range" | "title" | "rows"
>;

export interface PlanConnection {
  from: string;
  column: string;
  to: string;
  because: string;
  words: string;
}

export interface PlanSuggestion {
  from: string;
  column: string;
  label: string;
  to: string;
  sheet: string;
  names: number;
  matched: number;
  missing: Listed<string>;
  namesRows: boolean;
  words: string;
}

export interface PlanFormula {
  id: string;
  kind: "column" | "summary" | "total" | "cell" | "block";
  table: string | null;
  column: string | null;
  sheet: string;
  ref: string;
  formula: string | null;
  ok: boolean;
  becomes: string | null;
  into: { table: string; column: string } | null;
  formulaAtlas?: string | null;
  reason: string | null;
  words: string;
  /** Missing means not known, never zero. */
  newRows?: number;
  odd?: { cells: Listed<string>; more: "no" | "yes" | "maybe" } | null;
  columns?: Listed<string>;
}

/** A value of the file or of Atlas; an error is `{ error: "#N/A" }`. */
export type PlanValue = unknown;

export interface PlanPlace {
  sheet: string;
  ref: string;
  table: string;
  column: string;
  label: string;
  name: string | null;
  kind: "calculated" | "shown";
  saved: PlanValue;
  atlas: PlanValue;
  message: string | null;
  noFormula: boolean;
  formula: string | null;
  otherFile: boolean;
}

export interface PlanCause {
  id: string;
  kind: string;
  sheet: string;
  ref: string;
  cells: Listed<string>;
  count: number;
  table: string;
  column: string;
  label: string;
  calculated: number;
  shown: number;
  places: Listed<PlanPlace>;
  words: string;
  ways: string | null;
  holds?: string;
  written?: string;
  also?: Listed<{
    sheet: string;
    ref: string;
    table: string;
    column: string;
    label: string;
    holds: string;
    written: string;
    target: { table: string; title: string };
  }>;
  target?: { table: string; title: string };
  error?: string;
  excel?: string;
  formula?: string;
  otherFile?: boolean;
}

export interface PlanTally {
  total: number;
  compared: number;
  same: number;
  different: number;
  unsaved: number;
  changing: number;
}

export interface PlanComparison {
  error: string | null;
  complete: boolean;
  agrees: boolean;
  calculated: PlanTally;
  shown: PlanTally;
  columns: Listed<
    PlanTally & {
      table: string;
      column: string;
      label: string;
      kind: "formula" | "added-up" | "shown-from";
    }
  >;
  causes: Listed<PlanCause>;
  moreCauses: { causes: number; calculated: number; shown: number };
  unexplained: {
    calculated: number;
    shown: number;
    places: Listed<PlanPlace>;
  };
  left: Listed<{
    table: string;
    column: string;
    label: string;
    cells: number;
    words: string;
  }>;
  unchecked: Listed<{
    table: string;
    column: string;
    label: string;
    cells: Listed<string>;
    words: string;
  }>;
}

export interface PlanCsv {
  encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";
  separator: string;
  header: boolean;
  columns: Listed<{
    column: number;
    decimal: "comma" | "point" | null;
    order: "year-first" | "day-first" | "month-first" | null;
    unclear: "numbers" | "numbers-mixed" | "dates" | "dates-mixed" | null;
    words: string | null;
  }>;
}

export interface TableImportPlan {
  version: 1;
  file: { kind: "workbook" | "csv"; name: string };
  sheets: Listed<PlanSheet>;
  tables: Listed<PlanTable>;
  /** Every table, also those `tables` leaves unsaid; missing in a plan kept before it existed. */
  allTables?: Listed<PlanTableShort>;
  connections: Listed<PlanConnection>;
  suggestions: Listed<PlanSuggestion>;
  formulas: Listed<PlanFormula>;
  summaries: Listed<{
    id: string;
    sheet: string;
    range: string;
    title: string;
  }>;
  lists: Listed<{
    id: string;
    sheet: string;
    range: string;
    values: Listed<string>;
    hidden: boolean;
    usedBy: Listed<{ table: string; column: string }>;
  }>;
  notes: Listed<{
    sheet: string;
    ref: string;
    text: string;
    table: string | null;
    cells: Listed<PlanCell>;
  }>;
  comments: Listed<{
    sheet: string;
    ref: string;
    table: string | null;
    author: string | null;
    text: string;
    row: number | null;
  }>;
  charts: Listed<{
    sheet: string;
    name: string;
    title: string | null;
    types: Listed<unknown>;
  }>;
  notBroughtIn: Listed<{
    code: string;
    sheet: string | null;
    ref: string | null;
    what: string;
    why: string;
  }>;
  limits: Listed<{
    code: string;
    table: string | null;
    sheet: string | null;
    column: string | null;
    letter: string | null;
    words: string;
    /** Only for "tables" and "workspace-rows": what the file holds and what may be held. */
    count?: number;
    most?: number;
  }>;
  problems: Listed<{ table: string | null; reason: string }>;
  coloursLeft: Listed<{ table: string; range: string; words: string }>;
  comparison: PlanComparison | null;
  csv: PlanCsv | null;
  comparisonError: string | null;
}

/** What the person decided about the plan (`TableImportChoices` of the contract). */
export interface TableImportChoices {
  name: string;
  /** Keys of the plan's tables that are not brought in. */
  leftOut: string[];
  /** Suggested connections to make; none of a table that is left out. */
  suggestions: { from: string; column: string; to: string }[];
  /** CSV columns whose dates do not decide, read as dates in this order; the rest stay text. */
  dates: { column: number; order: "day-first" | "month-first" }[];
  /** Formula columns that keep the values Excel saved; missing when there are none. */
  savedValues?: { table: string; column: string }[];
}

export type TableImportState =
  "uploading" | "planning" | "ready" | "committing" | "done" | "failed";

export interface TableImport {
  importId: string;
  folderId: string;
  /** Null once the workbook is made: the name goes with the file. */
  fileName: string | null;
  bytes: number;
  partBytes: number;
  parts: number;
  state: TableImportState;
  progress: {
    bytesReceived: number;
    /** Only while the file is arriving. */
    partsReceived?: number[];
    stage: "reading" | "comparing" | "writing" | null;
    rowsRead: number;
    rowsCompared: number;
    /** Rows of all tables written so far. */
    rowsWritten: number;
  };
  createdAt: string;
  expiresAt: string;
  finishedAt: string | null;
  error: {
    code:
      "file-unreadable" | "file-too-complex" | "import-failed" | "interrupted";
    message: string;
  } | null;
  plan: TableImportPlan | null;
  /** Once `done`: the workbook and what its cells could not take. */
  result: {
    documentId: string;
    tables: number;
    rows: number;
    notFitting: number;
    unlinked: { missing: number; twice: number };
  } | null;
  replayed?: true;
}
