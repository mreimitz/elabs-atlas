/** Types of sheet.mjs (DG-592): what one worksheet says. Rows and columns count from zero. */
import type { NumberFormat } from "./formats.mjs";
import type { Range } from "./ranges.mjs";
import type { Color, Look } from "./styles.mjs";

export interface CellFormula {
  /** As Excel shows it, without "="; a shared formula moved to this cell. */
  text: string;
  shared?: true;
  /** The range of an array formula; every cell in it carries the formula. */
  array?: string;
  /** A what-if data table. */
  dataTable?: string | true;
  /** Numbers of the other files read (`[1]`), see `externalLinks`. */
  externals?: number[];
}
interface CellBase {
  row: number;
  column: number;
  /** The saved value as text, the way the number format writes it. */
  shown: string;
  format: NumberFormat;
  formula?: CellFormula;
}
export type Cell = CellBase &
  (
    | { type: "number"; value: number }
    | { type: "text"; value: string }
    | { type: "boolean"; value: boolean }
    /**
     * `value` is ISO: a day, a day with `T` and a time, or a time. `day` is the day a time
     * of one day or more also holds.
     */
    | { type: "date"; value: string; serial?: number; day?: string }
    /** `value` is the code (`#DIV/0!`). */
    | { type: "error"; value: string }
    /** A formula saved without a result. */
    | { type: "empty"; value: null }
  );
export interface Row {
  row: number;
  hidden: boolean;
  cells: Cell[];
}
export interface Validation {
  /** `list`, `whole`, `decimal`, `date`, `time`, `textLength`, `custom` or `any`. */
  type: string;
  ranges: Range[];
  allowBlank: boolean;
  operator?: string;
  formula1?: string;
  formula2?: string;
  /** A list typed into the rule. */
  values?: string[];
  /** A list read from a range or name. */
  source?: string;
}
export interface Stop {
  type: string;
  value: string | null;
}
export interface ConditionalFormat {
  ranges: Range[];
  /** `cellIs`, `expression`, `containsText`, `top10`, `colorScale`, `dataBar`, ... */
  type: string;
  priority: number;
  formulas: string[];
  style: Look | null;
  operator?: string;
  text?: string;
  timePeriod?: string;
  rank?: number;
  percent?: true;
  bottom?: true;
  stopIfTrue?: true;
  aboveAverage?: boolean;
  colorScale?: { stops: Stop[]; colors: (Color | null)[] };
  dataBar?: { stops: Stop[]; colors: (Color | null)[] };
  iconSet?: { name: string; stops: Stop[] };
  /** Stands only in the sheet's newer extension; its look is not read. */
  extension?: true;
}
export interface Hyperlink extends Range {
  /** An address outside the file, or null. */
  target: string | null;
  /** A place inside the workbook, or null. */
  location: string | null;
  display: string | null;
  tooltip: string | null;
}
export interface SheetPartFacts {
  used: { rows: number; columns: number };
  frozen: { rows: number; columns: number } | null;
  hiddenRows: number[];
  hiddenColumns: number[];
  merged: Range[];
  autoFilter: (Range & { filtered: boolean }) | null;
  validations: Validation[];
  conditionalFormats: ConditionalFormat[];
  hyperlinks: Hyperlink[];
  printSetup: boolean;
}
export declare function readSheetPart<Facts extends SheetPartFacts>(
  chunks: AsyncIterable<string>,
  book: object,
  facts: Facts,
  take: import("./limits.mjs").Take,
  onRow: (row: Row) => unknown,
): Promise<Facts>;
