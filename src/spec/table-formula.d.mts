/** Types of table-formula.mjs: a table's formula columns (DG-583), as the browser reads them. */

export type TableFormulaKind = "number" | "text" | "date" | "boolean" | "list";

export interface TableFormulaName {
  key: string;
  label: string;
  type: TableFormulaKind;
}

export interface TableFormulaDiagnostic {
  code: string;
  message: string;
  from: number;
  to: number;
  severity: "error" | "warning";
}

interface TableFormulaOptions {
  lookupKind?: (column: object) => string | undefined;
}

export declare const ALLROWS_ROWS_MAX: number;
export declare function formulaReads(ast: unknown): string[];
export declare function tableFormulaKinds(
  columns: readonly object[],
  options?: TableFormulaOptions,
): Record<string, TableFormulaKind>;
export declare function tableFormulaNames(
  columns: readonly object[],
  options?: TableFormulaOptions,
): TableFormulaName[];
export declare function tableFormulaChecks(
  columns: readonly object[],
  options?: TableFormulaOptions,
): Record<string, TableFormulaDiagnostic[]>;
export declare function cellValue(column: object, stored: unknown): unknown;
export declare function evaluateTableFormulas(args: {
  columns: readonly object[];
  rows: readonly { cells?: Readonly<Record<string, unknown>> }[];
  inputs?: Readonly<Record<string, readonly unknown[]>>;
  hidden?: readonly string[];
  only?: readonly string[] | null;
  today: number;
}): Record<string, unknown>[];
