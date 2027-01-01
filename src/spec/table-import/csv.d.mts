/** Types of csv.mjs (DG-592). Plain JSON, but for the readers. */
import type { XlsxLimits } from "../xlsx/limits.mjs";
import type { openWorkbook } from "../xlsx/read-workbook.mjs";
import type { WorkbookPlan } from "./index.mjs";

export type CsvEncoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

export interface CsvColumnReading {
  /** From zero, as in the plan. */
  column: number;
  /** What starts the decimals; null when no number of the column has any. */
  decimal: "comma" | "point" | null;
  /** How its dates are written; null when it holds none, or they stay text. */
  order: "year-first" | "day-first" | "month-first" | null;
  /**
   * Its values alone do not say how to read it. `numbers`: read as the other columns are when
   * `decimal` is set, else kept as text; the others are kept as text.
   */
  unclear: "numbers" | "numbers-mixed" | "dates" | "dates-mixed" | null;
  /** The same for a person; null when there is nothing to say. */
  words: string | null;
}
export interface CsvReading {
  encoding: CsvEncoding;
  separator: "," | ";" | "\t" | "|";
  /** The first line names the columns. */
  header: boolean;
  columns: CsvColumnReading[];
}

/** What a person said about a column whose dates do not say it (`unclear: "dates"`). */
export interface CsvDateOrder {
  column: number;
  order: "day-first" | "month-first";
}

type Workbook = Awaited<ReturnType<typeof openWorkbook>>;

export declare function encodingOf(bytes: Uint8Array): CsvEncoding;
export declare function recordReader(separator: string): {
  push(text: string): string[][];
  end(): string[][];
};
export declare function openCsv(
  bytes: Uint8Array,
  options?: Partial<XlsxLimits> & {
    sheetName?: string;
    /** An order for a column that does not ask for one fails the file. */
    dateOrders?: readonly CsvDateOrder[];
  },
): Promise<Workbook & { reading: CsvReading | null }>;
export declare function analyseCsv(
  bytes: Uint8Array,
  options?: {
    fileName?: string;
    limits?: Partial<XlsxLimits>;
    dateOrders?: readonly CsvDateOrder[];
    /** Gives back the reader to use in its place, to count the rows that go by. */
    watch?: (book: Workbook) => Workbook;
  },
): Promise<{ plan: WorkbookPlan; reading: CsvReading | null }>;
