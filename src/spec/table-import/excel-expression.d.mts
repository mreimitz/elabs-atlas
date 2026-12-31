/** Types of excel-expression.mjs (DG-592). */
import type { ExcelNode } from "./excel-formula.mjs";

export declare const LOOKUPS: ReadonlySet<string>;
export declare const ADDS_UP: ReadonlySet<string>;

/** A column of the table a formula stands in. */
export interface ScopeColumn {
  ref: string;
  type: string;
  scale: number;
  label: string;
}
export interface ExpressionScope {
  /** The column it fills is a percentage. */
  percent: boolean;
  /** The column it fills holds dates. */
  date?: boolean;
  /** The file counts its days from 1904. */
  date1904?: boolean;
  /** Each gives the column a reference means, or throws `NotTranslated`. */
  own(node: ExcelNode): ScopeColumn;
  whole(node: ExcelNode): ScopeColumn;
  other(node: ExcelNode): unknown;
  held(node: ExcelNode): unknown;
  name(node: ExcelNode): unknown;
}
/** The Atlas formula of an Excel formula; throws `NotTranslated` with the reason. */
export declare function atlasFormula(
  tree: ExcelNode,
  scope: ExpressionScope,
): string;
