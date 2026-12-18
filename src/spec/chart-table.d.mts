/** Types of chart-table.mjs: the table of a chart (DG-564). */
export type TableColumnKind =
  "text" | "number" | "change" | "bar" | "line" | "target" | "status";
export type TableWidth = "narrow" | "medium" | "wide";
export type TableSortOrder = "highest-first" | "lowest-first";
export type TableNarrow = "drop" | "cards";
export type TableGood = "up" | "down";

/** One column of a normalized table. */
export interface ChartTableColumn {
  kind: TableColumnKind;
  /** The column shown; every kind but `line`. */
  key?: string;
  /** `line`: the cells it runs through, and the grey line behind it (null: none). */
  values?: string[];
  compare?: string[] | null;
  /** `target` and `status`: a number column or a number. */
  target?: string | number;
  /** `change` (null: no tone) and `status` (default `up`). */
  good?: TableGood | null;
  /** `status`: how far a value may miss its target and still be near. */
  near?: number;
  /** null: the data column's label (a small line: none). */
  label: string | null;
  width: TableWidth;
  phone: "show" | "hide";
  column: "show" | "hide";
}

export interface ChartTable {
  /** null: one number column per `y` column (per series with a series column). */
  columns: ChartTableColumn[] | null;
  sort: { key: string; order: TableSortOrder } | null;
  narrow: TableNarrow;
}

export declare const TABLE_FORM: "table-with-small-charts";
export declare const TABLE_COLUMN_KINDS: readonly TableColumnKind[];
export declare const TABLE_WIDTHS: readonly TableWidth[];
export declare const TABLE_SORT_ORDERS: readonly TableSortOrder[];
export declare const TABLE_NARROW: readonly TableNarrow[];
export declare const TABLE_GOOD: readonly TableGood[];
export declare const TABLE_LIMITS: Readonly<{
  columns: number;
  lineValues: number;
}>;
export declare const TABLE_COLUMN_FIELDS: Readonly<
  Record<TableColumnKind, readonly [readonly string[], readonly string[]]>
>;
/** The fields every kind of table column takes besides its own. */
export declare const SHARED_TABLE_FIELDS: readonly string[];
export declare function tableColumnKeys(column: ChartTableColumn): string[];
export declare function defaultTableWidth(kind: TableColumnKind): TableWidth;
export declare function normalTable(table: unknown): ChartTable;
export declare function keptTable(
  table: ChartTable,
  columns: Map<string, { type: string }>,
  bySeries: boolean,
): ChartTable;
export declare function plainTable(table: ChartTable): Record<string, unknown>;
export declare function checkTable(
  report: unknown,
  table: unknown,
  segments: (string | number)[],
  context: unknown,
  tools: unknown,
): void;
