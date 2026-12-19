/** Types of table-schema.mjs: constants and limits of the table format, version 1 (DG-584). */
export declare const TABLE_VERSION: 1;

export interface TableLimits {
  readonly columns: number;
  readonly views: number;
  readonly colours: number;
  readonly formulas: number;
  readonly formulaLength: number;
  readonly options: number;
  readonly examples: number;
  readonly filters: number;
  readonly questions: number;
  readonly people: number;
  readonly label: number;
  readonly about: number;
  readonly intro: number;
  readonly unit: number;
  readonly keyLength: number;
  readonly widthMin: number;
  readonly widthMax: number;
  readonly tablesPerWorkbook: number;
  readonly cellCharacters: number;
  readonly rowBytes: number;
}
export declare const TABLE_LIMITS: TableLimits;
export type TableLimit = keyof TableLimits;

export declare const KEY_PATTERN: RegExp;
export declare const REF_PATTERN: RegExp;
export declare const DATE_PATTERN: RegExp;

export type TableColumnType =
  | "text"
  | "number"
  | "date"
  | "check"
  | "choice"
  | "person"
  | "link"
  | "lookup"
  | "rollup"
  | "formula";
export declare const COLUMN_TYPES: readonly TableColumnType[];
export declare const TOTALS: readonly string[];
export declare const ROLLUP_AGGREGATES: readonly string[];
export declare const ROW_RIGHTS: readonly string[];
export declare const VIEW_KINDS: readonly string[];
export declare const FILTER_OPS: readonly string[];
export declare const COLOUR_TONES: readonly string[];
export declare const COLOUR_SCOPES: readonly string[];
export declare const FORM_NAMES: readonly string[];
export declare const FORM_AFTER: readonly string[];
export declare const COLUMN_KEYS: readonly string[];
export declare const BAD_VALUE_FLAG: "bad";
