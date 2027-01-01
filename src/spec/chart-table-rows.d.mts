/** Types of chart-table-rows.mjs: a chart that reads its rows from a table asset (DG-593). */
import type {
  Chart,
  ChartCell,
  ChartDefinition,
  ChartDiagnostic,
  ParseOptions,
} from "./chart-source.mjs";
import type { TableSource } from "./table-source.mjs";

/** The IDs of the chart forms that show a missing value as a gap or as nothing. */
export const MISSING_IS_A_GAP: readonly string[];

/** The rows of a table and what is needed to read them, as the rows API answers them. */
export interface TableRowsAnswer {
  /** The definition of the table (a valid one). */
  table: TableSource;
  /** Already kept and ordered by the chart's view. */
  rows: readonly { readonly cells: Readonly<Record<string, unknown>> }[];
  /** Names by person ID, of every page of rows; one without a name is left out. */
  people?: Readonly<Record<string, string>>;
  /**
   * What of a person's ID each column can show, by column key (`personOrigins` of
   * table-person-origin.mjs). "derived" leaves the whole column out, as `hidden` does. A formula,
   * rollup, lookup or link that is not named counts as "derived", every other type as "none".
   */
  personOrigins?: Readonly<Record<string, "none" | "person" | "derived">>;
  /** What each lookup shows; the rows API sends it with the first page only. */
  linkedColumns?: Readonly<Record<string, { readonly type: string }>>;
  /**
   * Columns closed for this person: left out whole, with a warning. The chart is refused when the
   * column names, groups or places its marks, is read as a date, is one of several values the form
   * reads together, is a value the form would show a false number for (`MISSING_IS_A_GAP` names the
   * forms that leave a gap), leaves the chart, or a part with its own colours, no value at all, is
   * any value of a chart that says something worked out from its values (in a text, figure, rule or
   * panel order), or is read by the formula of a computed column, also of one the chart does not
   * draw.
   */
  hidden?: readonly string[];
  /** Link columns into a table this person cannot open: the same. */
  closedLinks?: readonly string[];
  /** Columns taken out of `rows` for everyone: a chart that reads one is refused. */
  leftOut?: readonly string[];
  /** Columns still in `rows` that readers of the published version will not get: a warning. */
  leavesForReaders?: readonly string[];
}

/**
 * What the chart leaves empty or out because of one column. `not-usable`: cells that hold something
 * the chart cannot use, left empty, or their row left out where a formula reads them.
 * Every other reason: whole rows left out; a row counts once.
 */
export interface ColumnGaps {
  column: string;
  reason: "not-usable" | "no-date" | "no-name" | "name-twice" | "no-parent";
  count: number;
}

/**
 * What became of the chart: `ready`; `empty` (nothing wrong, no row left); `data` (refused for what
 * the cells hold now, back when they are corrected); `closed` (refused for a column this person may
 * not see); `chart` (it does not fit the table: its author has to change it).
 */
export type ChartRowsState = "ready" | "empty" | "data" | "closed" | "chart";

export declare function holdsHiddenSource(cell: unknown): boolean;
export declare function cellTexts(
  cell: unknown,
  column: { readonly type: string },
  options?: {
    people?: Readonly<Record<string, string>>;
    linked?: { readonly type: string };
  },
): string[];

export declare function chartRowsFromTable(
  input: TableRowsAnswer & { chart: ChartDefinition },
): {
  /** Null when a diagnostic is an error. */
  rows: ChartCell[][] | null;
  /** The same rows with their computed cells, worked out over every row of the table. */
  worked: ChartCell[][] | null;
  state: ChartRowsState;
  diagnostics: ChartDiagnostic[];
  gaps: ColumnGaps[];
  /** Keys of the columns left out whole: closed, or derived from people's names. */
  omittedColumns: string[];
};

export declare function resolveChart(
  text: unknown,
  options: TableRowsAnswer & Pick<ParseOptions, "maxBytes">,
): {
  /** Null when a diagnostic is an error. Draw `drawableChart(chart)`. */
  chart: Chart | null;
  /** Absent for a chart with its own rows, and for a source that cannot be read at all. */
  state?: ChartRowsState;
  diagnostics: ChartDiagnostic[];
  gaps: ColumnGaps[];
  omittedColumns: string[];
};

export type TableForm =
  | {
      /** The same chart, reading `ref`; its rows stay loaded. */
      chart: Chart;
      /** The plain value of a table source. */
      table: TableSource;
      /** One mapping per row, in order; an empty cell is left out. */
      rows: Record<string, string | number>[];
      diagnostics: ChartDiagnostic[];
    }
  | {
      chart: null;
      table: null;
      rows: null;
      /** Why the chart cannot be moved to a table. */
      diagnostics: ChartDiagnostic[];
    };
export declare function tableFormOf(
  chart: Chart,
  options: {
    ref: string;
    view?: string | null;
    title?: string;
    one?: string;
    viewName?: string;
  },
): TableForm;
