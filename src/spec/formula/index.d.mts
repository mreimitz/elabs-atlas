/** Types of the formula language module's public surface (`index.mjs`), for TypeScript callers. */
export interface FormulaFix {
  title: string;
  from: number;
  to: number;
  insert: string;
}
export interface FormulaDiagnostic {
  code: string;
  message: string;
  from: number;
  to: number;
  severity: "error" | "warning";
  fix?: FormulaFix;
}
export type TokenType =
  | "number"
  | "text"
  | "ref"
  | "name"
  | "function"
  | "operator"
  | "open"
  | "close"
  | "comma"
  | "unknown";
export interface FormulaToken {
  type: TokenType;
  text: string;
  from: number;
  to: number;
  closed?: boolean;
}
export type AssetKind = "chart" | "table" | "document" | "story" | "whiteboard";
export type ParamKind =
  | "number"
  | "text"
  | "date"
  | "boolean"
  | "any"
  | "list"
  | "condition"
  | "column";
export interface FormulaParam {
  name: string;
  kind: ParamKind;
  optional?: boolean;
  repeat?: boolean;
}
export interface FormulaFunctionDef {
  name: string;
  group: string;
  signature: string;
  params: FormulaParam[];
  minArgs: number;
  maxArgs: number;
  meaning: string;
  example: string;
  returns: ParamKind;
  availableIn: AssetKind[];
  pairs?: boolean;
  /** DG-583: `to-sql.mjs` translates it to PostgreSQL. */
  sql?: boolean;
}
export type FormulaValueType = "number" | "text" | "date" | "boolean" | "list";
export interface FormulaNameDef {
  key: string;
  label: string;
  type: FormulaValueType;
  sample?: unknown;
}
export interface CheckContextDef {
  kind: AssetKind;
  names: FormulaNameDef[];
  self?: string;
  dependsOn?: (key: string) => string[];
  match?: "key" | "label";
}

export const ASSET_KINDS: readonly AssetKind[];
export const FORMULA_FUNCTIONS: readonly FormulaFunctionDef[];
export const NOT_AVAILABLE: Readonly<Record<string, string>>;
export const MAX_FORMULA_LENGTH: number;
export const MAX_DEPTH: number;
export function functionByName(name: string): FormulaFunctionDef | undefined;
export function paramAt(
  fn: FormulaFunctionDef,
  index: number,
): FormulaParam | undefined;
export function operatorOf(text: string): string;
export function tokenize(text: string): FormulaToken[];
export function parse(text: string): {
  ast: unknown | null;
  diagnostics: FormulaDiagnostic[];
};
export function check(
  ast: unknown,
  context: CheckContextDef,
): FormulaDiagnostic[];
export function checkText(
  text: string,
  context: CheckContextDef,
): { ast: unknown | null; diagnostics: FormulaDiagnostic[] };
export function readFormula(
  display: string,
  names: { key: string; label?: string }[],
): string;
export function showFormula(
  stored: string,
  names: { key: string; label?: string }[],
): string;
export function convertChartFormula(old: string): {
  formula: string;
  exact: boolean;
};
export function wrapForEmpties(formula: string, columnKeys: string[]): string;

export type FormulaErrorCode =
  | "#DIV/0!"
  | "#VALUE!"
  | "#N/A"
  | "#NUM!"
  | "#NAME?"
  | "#REF!"
  | "#CALC!"
  | "#CIRCLE!";
/** An error is a value: its code, and plain words for the author ("Divided by zero"). */
export interface FormulaError {
  error: FormulaErrorCode;
  message: string;
}
/** A number (dates are Excel serial day numbers), a text, a boolean, `null` for empty, or an error. */
export type FormulaValue = number | string | boolean | null | FormulaError;
export interface FormulaScope {
  /** A name's value; `undefined` when nothing has that name (`#REF!`), `null` when it is empty. */
  value(key: string): FormulaValue | undefined;
  /** Today as a serial day number; default: this machine's calendar day. */
  today?: number;
  /** The asset the formula belongs to; default `chart`. */
  kind?: AssetKind;
}
export interface EvaluateColumnOptions {
  today?: number;
  kind?: AssetKind;
}
export interface EvaluateTextOptions {
  names?: FormulaNameDef[];
  kind?: AssetKind;
  /** A name's value; without it, a name's `sample` is its value. */
  value?: (key: string) => FormulaValue | undefined;
  today?: number;
}
export type ReadValueType =
  "number" | "percent" | "currency" | "date" | "text" | "boolean";
export type InferredType = ReadValueType | "any";
export interface FormatValueOptions {
  /** `number`, `percent`, `currency:<code>` (`currency:CHF`) or `date`. */
  format?: string;
  /** 0 to 6. */
  decimals?: number;
  type?: InferredType;
  locale?: string;
}

export function isFormulaError(value: unknown): value is FormulaError;
export function evaluate(ast: unknown, scope: FormulaScope): FormulaValue;
export function evaluateColumn(
  ast: unknown,
  columns: Record<string, FormulaValue[]>,
  rowCount: number,
  options?: EvaluateColumnOptions,
): FormulaValue[];
export function evaluateText(
  text: string,
  options?: EvaluateTextOptions,
): { value: FormulaValue | null; diagnostics: FormulaDiagnostic[] };
export function dateToSerial(isoDate: string): number;
export function serialToIso(serial: number): string;
export function todaySerial(now?: Date): number;
export function readValue(text: string): {
  value: FormulaValue;
  type: ReadValueType;
};
export function inferType(
  ast: unknown,
  typeOf: (key: string) => string | undefined,
): InferredType;
export function formatValue(
  value: FormulaValue | FormulaValue[] | undefined,
  options?: FormatValueOptions,
): string;

/** DG-583: the type of a column `toSql` reads. */
export type SqlColumnType =
  "number" | "date" | "check" | "text" | "choice" | "person";
export interface ToSqlOptions {
  /**
   * The SQL expression of a column and its type; NULL is an empty cell. `key` is untrusted author
   * text: look it up in the table's own columns and never put it into SQL.
   */
  column: (key: string) => { sql: string; type: SqlColumnType } | undefined;
  /**
   * Today as a serial (bound) or a SQL `date` expression; default CURRENT_DATE. A string is put
   * into the SQL as written: it must be the caller's constant SQL, never user text.
   */
  today?: number | string;
  /** The number of the first bind parameter (default 1). */
  firstParam?: number;
  /**
   * A SQL expression of the row order, for ALLROWS sums and first errors. Put in as written: the
   * caller's constant SQL, never user text.
   */
  order?: string;
  /** Work a constant call without SQL form out in JavaScript (default true). */
  fold?: boolean;
  /** The longest SQL accepted (default 200000 characters). */
  maxLength?: number;
}
export interface ToSqlResult {
  /** The value: float8 (numbers, dates as serials), text or boolean; NULL is empty. */
  sql: string;
  /** NULL, or the error code of the row. */
  error: string;
  params: Array<number | string>;
  kind: InferredType;
  type: "number" | "text" | "boolean";
  /** It holds window functions (ALLROWS): use it in a SELECT list only. */
  windowed: boolean;
}
export interface ToSqlRefusal {
  reason: string;
  message: string;
}
export function toSql(
  formula: string | { ast: unknown } | unknown,
  options: ToSqlOptions,
): ToSqlResult | ToSqlRefusal;
export function orderBySql(
  result: Pick<ToSqlResult, "sql" | "error">,
  direction?: "ASC" | "DESC",
): string;
export function serialToDateSql(sql: string): string;
