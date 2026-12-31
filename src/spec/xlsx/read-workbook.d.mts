/** Types of read-workbook.mjs: a workbook as facts (DG-592). Rows and columns count from zero. */
import type { Anchor, ChartInfo } from "./drawings.mjs";
import type { XlsxLimits } from "./limits.mjs";
import type { Range } from "./ranges.mjs";
import type { Cell, Row, SheetPartFacts } from "./sheet.mjs";

export { XLSX_LIMITS, type XlsxLimits } from "./limits.mjs";
export type { Cell, CellFormula, Row } from "./sheet.mjs";

export interface TableColumn {
  name: string;
  totalsFunction: string | null;
  totalsLabel: string | null;
  formula: string | null;
  totalsFormula: string | null;
}
export interface TablePart extends Range {
  name: string;
  displayName: string;
  headerRows: number;
  totalsRows: number;
  autoFilter: boolean;
  columns: TableColumn[];
}
export interface Comment {
  ref: string;
  row: number;
  column: number;
  author: string | null;
  text: string;
  threaded: boolean;
}
export interface SheetChart extends ChartInfo {
  name: string | null;
  anchor: Anchor | null;
  part: string;
}
export interface PivotTable {
  name: string | null;
  location: Range | null;
  source: {
    sheet: string | null;
    ref: string | null;
    name: string | null;
  } | null;
  rows: string[];
  columns: string[];
  filters: string[];
  values: { name: string | null; field: string | null; summary: string }[];
}
export interface Picture {
  name: string | null;
  anchor: Anchor | null;
  target: string | null;
  /** The picture is linked, not inside the file. */
  external: boolean;
}
export interface Shape {
  name: string | null;
  anchor: Anchor | null;
  text?: string;
}
export interface SheetHead {
  name: string;
  index: number;
  kind: "worksheet" | "chartsheet" | "other";
  /** `visible`, `hidden` or `veryHidden`. */
  state: string;
  hidden: boolean;
}
export interface SheetFacts extends SheetHead, SheetPartFacts {
  tables: TablePart[];
  comments: Comment[];
  charts: SheetChart[];
  pivotTables: PivotTable[];
  images: Picture[];
  shapes: Shape[];
}
export interface Sheet extends SheetFacts {
  cells: Cell[];
}
export interface DefinedName {
  name: string;
  formula: string;
  /** The sheet a local name belongs to, or null for the whole book. */
  sheet: string | null;
  hidden: boolean;
}
export interface ExternalLink {
  /** The number formulas use (`[1]`). */
  index: number;
  target: string | null;
  sheetNames: string[];
}
export interface BookFacts {
  /** A plain sentence when the file cannot be read; everything else is then empty. */
  error: string | null;
  date1904: boolean;
  names: DefinedName[];
  externalLinks: ExternalLink[];
  /** Parts holding macros; they are never read. */
  macros: string[];
  connections: boolean;
  /** Embedded files, by part. */
  embedded: string[];
}
export interface Workbook extends BookFacts {
  sheets: Sheet[];
}
export interface OpenWorkbook extends BookFacts {
  sheets: SheetHead[];
  /**
   * The rows given to `onRows` are provisional until this resolves with `error: null`; stopping
   * early skips the part's checksum.
   */
  readSheet(
    index: number,
    options?: {
      batchRows?: number;
      /** Return false to stop; the facts written after the rows are then missing. */
      onRows?: (rows: Row[]) => unknown;
    },
  ): Promise<{ error: string | null; sheet: SheetFacts | null }>;
}
export declare function readWorkbook(
  bytes: Uint8Array,
  options?: Partial<XlsxLimits>,
): Promise<Workbook>;
export declare function openWorkbook(
  bytes: Uint8Array,
  options?: Partial<XlsxLimits>,
): Promise<OpenWorkbook>;
