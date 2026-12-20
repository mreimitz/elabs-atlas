/** Types of table-source.mjs: the table source format, version 1 (DG-584). */

/** What a source is: a table, a workbook or a form (one format family). */
export type TableSourceKind = "table" | "workbook" | "form";

export interface TableDiagnostic {
  /** `shape`: what the JSON Schema also refuses; `rule`: what only the validator knows. */
  kind: "shape" | "rule";
  code: string;
  /** The column key, view id or colour key it concerns, or "". */
  subject: string;
  /** `columns[2].type`; "" for the whole source. */
  path: string;
  /** A plain sentence for a person. */
  message: string;
}

/** A parsed source as plain data; the validator decides whether it is sound. */
export type TableSource = Record<string, unknown>;

export declare function parseTable(text: string): {
  value: TableSource | null;
  diagnostics: TableDiagnostic[];
};
export declare function validateTable(src: unknown): TableDiagnostic[];
export declare function loadTable(text: string): {
  source: TableSource | null;
  kind: TableSourceKind | null;
  diagnostics: TableDiagnostic[];
};

/** The totals a column of `type` may show at the bottom of the grid (DG-585): sum and average, or none. */
export declare function totalChoices(
  type: string,
): readonly ("sum" | "average")[];

/** One thing that stops working when a column goes or changes its type (DG-585). */
export interface ColumnUse {
  column: string;
  what: "column" | "view" | "colour";
  /** The formula column's key, the view's id, or the colour rule's index. */
  id: string | number;
  name: string;
  how:
    | "reads it"
    | "filters by it"
    | "sorts by it"
    | "groups by it"
    | "colours by it";
}
export declare function columnUses(source: unknown, key: string): ColumnUse[];
/** Drops the column `key` from every view and colour rule of the YAML document `doc` (DG-585). */
export declare function dropColumnMentions(
  doc: import("yaml").Document,
  key: string,
): void;
