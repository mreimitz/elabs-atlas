/** Types of chart-table-model.mjs: what a table draws (DG-564). */
import type { Chart } from "../spec/chart-source.mjs";
import type {
  ChartTableColumn,
  TableColumnKind,
  TableSortOrder,
  TableWidth,
} from "../spec/chart-table.mjs";

export type TableTone = "positive" | "warning" | "negative" | "neutral";
export declare const TABLE_TONES: readonly TableTone[];

/** A column the table draws, besides the row name. */
export interface TableDrawnColumn {
  /** Its place in `tableColumns(chart)`, the list the editor edits. */
  index: number;
  kind: TableColumnKind;
  label: string;
  width: TableWidth;
  /** The data columns it shows. */
  keys: string[];
  /** The order the table is sorted in by this column; null when it is not. */
  sorted: TableSortOrder | null;
  setApart: boolean;
}

/** A point of a small line, both from 0 to 1 (y up); null where a cell is empty. */
export type TablePoint = [number, number] | null;

export type TableCell = { setApart: boolean; text: string } & (
  | { kind: "text" }
  | { kind: "number"; value: number | null }
  | {
      kind: "change";
      value: number | null;
      direction: "up" | "down" | "flat" | null;
      tone: TableTone;
    }
  | { kind: "bar"; value: number | null; zero: number; at: number | null }
  | {
      kind: "line";
      value: number | null;
      points: TablePoint[];
      compare: TablePoint[] | null;
      /** The line as read: from its first value to its last. */
      said: string;
    }
  | {
      kind: "target";
      value: number | null;
      target: number | null;
      zero: number;
      at: number | null;
      targetAt: number | null;
      met: boolean | null;
    }
  | {
      kind: "status";
      value: number | null;
      state: "met" | "near" | "missed" | null;
      tone: TableTone;
    }
);

export interface TableRow {
  x: string | number;
  name: string;
  setApart: boolean;
  cells: TableCell[];
}

export interface TableDrawing {
  size: "full" | "column" | "phone";
  /** A phone with `narrow: cards`: each row a card of all its columns. */
  cards: boolean;
  /** How many columns this size leaves out. */
  hidden: number;
  nameLabel: string;
  columns: TableDrawnColumn[];
  rows: TableRow[];
  description: string;
}

export declare const TABLE_COLUMN_PX: Readonly<
  Record<"narrow" | "medium" | "wide", number>
>;
export declare const TABLE_NAME_PX: number;
export declare function tableColumns(
  chart: Chart,
): (ChartTableColumn & { series: boolean })[];
export declare function tableColumnLabel(
  chart: Chart,
  column: ChartTableColumn & { series?: boolean },
): string;
export declare function tableDrawing(
  chart: Chart,
  options?: { size?: "full" | "column" | "phone"; step?: string | null },
): TableDrawing;
