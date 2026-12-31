/** Types of chart-table-rows.mjs: a chart that reads its rows from a table asset (DG-593). */
import type {
  Chart,
  ChartCell,
  ChartDefinition,
  ChartDiagnostic,
  ParseOptions,
} from "./chart-source.mjs";
import type { TableSource } from "./table-source.mjs";

/** The rows of a table and what is needed to read them, as the rows API answers them. */
export interface TableRowsAnswer {
  /** The definition of the table (a valid one). */
  table: TableSource;
  /** Already kept and ordered by the chart's view. */
  rows: readonly { readonly cells: Readonly<Record<string, unknown>> }[];
  /** Names by person ID, of every page of rows; one without a name is left out. */
  people?: Readonly<Record<string, string>>;
  /** What each lookup shows; the rows API sends it with the first page only. */
  linkedColumns?: Readonly<Record<string, { readonly type: string }>>;
  /** Link columns into a table this person cannot open. */
  closedLinks?: readonly string[];
  /** Columns the publication leaves out for everyone. */
  leftOut?: readonly string[];
}

/**
 * What the chart leaves empty or out because of one column. `not-usable`: cells that hold something
 * the chart cannot use, left empty. Every other reason: whole rows left out; a row counts once.
 */
export interface ColumnGaps {
  column: string;
  reason: "not-usable" | "no-date" | "no-name" | "name-twice" | "no-parent";
  count: number;
}

export declare function chartRowsFromTable(
  input: TableRowsAnswer & { chart: ChartDefinition },
): {
  /** Null when a diagnostic is an error. */
  rows: ChartCell[][] | null;
  diagnostics: ChartDiagnostic[];
  gaps: ColumnGaps[];
};

export declare function resolveChart(
  text: unknown,
  options: TableRowsAnswer & Pick<ParseOptions, "maxBytes">,
): {
  /** Null when a diagnostic is an error. Draw `drawableChart(chart)`. */
  chart: Chart | null;
  diagnostics: ChartDiagnostic[];
  gaps: ColumnGaps[];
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
