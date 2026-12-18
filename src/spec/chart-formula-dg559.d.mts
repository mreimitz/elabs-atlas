/** Types of chart-formula-dg559.mjs: the DG-559 chart formula language, kept for charts not yet converted (DG-596). */
import type { ChartCell, ChartColumn } from "./chart-source.mjs";

/** `[name, how it is written, what it gives]`. */
export declare const FORMULA_FUNCTIONS: readonly (readonly [
  name: string,
  usage: string,
  gives: string,
])[];
export declare function isComputed(column: unknown): boolean;
export interface FormulaProblem {
  index: number;
  code: "bad-formula" | "unknown-column" | "bad-column-type";
  message: string;
}
export declare function formulaProblems(
  columns: readonly Pick<ChartColumn, "key" | "type" | "formula">[],
): FormulaProblem[];
/** A cell without a result, at its place in the whole table. */
export interface FormulaCellError {
  row: number;
  column: number;
  message: string;
}
export declare function computeRows(
  columns: readonly Pick<ChartColumn, "key" | "formula">[],
  rows: ChartCell[][],
): { rows: ChartCell[][]; errors: FormulaCellError[] };
export declare function filledRows(
  columns: readonly unknown[],
  rows: unknown[][],
): unknown[][];
export declare function formulaReads(
  formula: string,
): { key: string; number: boolean }[];
export declare function storedRows(
  columns: readonly Pick<ChartColumn, "formula">[],
  rows: ChartCell[][],
): ChartCell[][];
export declare function formulaErrors(data: {
  columns: readonly ChartColumn[];
  rows: ChartCell[][];
}): FormulaCellError[];
export declare function recomputed<
  Data extends { columns: ChartColumn[]; rows: ChartCell[][] },
>(data: Data): Data;
export declare function formulaName(
  column: Pick<ChartColumn, "key" | "label">,
): string;
export declare function formulaWithLabels(
  columns: readonly ChartColumn[],
  formula: string,
): string;
export declare function formulaWithKeys(
  columns: readonly ChartColumn[],
  text: string,
): { formula: string; problem: null } | { formula: null; problem: string };
