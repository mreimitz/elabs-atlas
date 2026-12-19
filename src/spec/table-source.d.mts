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
