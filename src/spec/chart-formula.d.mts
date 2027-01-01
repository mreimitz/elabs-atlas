/** Types of chart-formula.mjs: the computed column of a chart (DG-559), in the Atlas formula language (DG-596). */
import type { ChartCell, ChartColumn } from "./chart-source.mjs";

import type { FormulaFunctionDef, FormulaNameDef } from "./formula/index.mjs";

/** The functions of the formula language a chart's formula may use (also MCP `formulaFunctions`). */
export declare const CHART_FORMULA_FUNCTIONS: readonly FormulaFunctionDef[];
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
/** Whether a result of the formula can change when another row goes (a total, the row before). */
export declare function readsAcrossRows(formula: string): boolean;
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
export declare function drawnFormula(formula: string): string | null;
/** The text to store for a formula: a DG-559 one as the chart draws it (DG-596 M4 writes this). */
export declare function storedFormulaFor(formula: string): string | null;
/** A DG-559 formula being written now: its formula in the language to suggest; null otherwise. */
export declare function oldFormulaSuggestion(
  formula: unknown,
  columns?: readonly Pick<ChartColumn, "key" | "label" | "type">[],
  index?: number,
): string | null;
/** True for a formula written in the DG-559 language (the language does not read it). */
export declare function isOldFormula(formula: unknown): boolean;
export declare function formulaNames(
  columns: readonly Pick<ChartColumn, "key" | "label" | "type">[],
): FormulaNameDef[];
