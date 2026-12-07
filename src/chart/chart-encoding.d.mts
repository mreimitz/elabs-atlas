import type { Chart, ChartCell, ChartColumn } from "../spec/chart-source.mjs";

export interface EncodingRole {
  /** The role's name in the form's words ("Categories", "Rows from"). */
  label: string;
  help: string | null;
  /** The columns the role takes. */
  columns: ChartColumn[];
}
export interface EncodingRoles {
  /** Null when the form does not read the x column. */
  x: EncodingRole | null;
  /** `many`: the form reads several value columns now (no series column is set). */
  y: EncodingRole & { many: boolean };
  /** Null when the form reads no series column and none is set. */
  series: EncodingRole | null;
}
export function encodingRoles(chart: Chart): EncodingRoles | null;

/** A role one data column can play (DG-559). */
export interface ColumnRole {
  /** `x`, `y`, `series` or the id of a `column` drawing option. */
  id: string;
  label: string;
  on: boolean;
  /** On, and only another column can take the role over. */
  fixed: boolean;
}
/** Per data column, in their order, its roles in the chart's form; null for a key figure or card chart. */
export function columnRoles(
  chart: Chart,
): { key: string; roles: ColumnRole[] }[] | null;

export interface LibraryInput {
  data: Record<string, unknown>[];
  series: { key: string; label: string; color?: string }[];
  fields: Record<string, unknown>;
}
export function libraryInput(
  chart: Chart,
  drawn: readonly {
    key: string;
    name: string;
    dataKey: string;
    points: readonly { x: ChartCell; y: number | null }[];
    /** The series' shared colour, and how it is drawn (DG-562). */
    color?: string | null;
    tone?: "emphasis" | "context" | "plain";
  }[],
  data: readonly Record<string, ChartCell>[],
): LibraryInput;
/** The CSS variable a library drawing reads for a greyed series (DG-562). */
export declare const LIBRARY_CONTEXT_VARIABLE: string;
/** The same for the emphasised series. */
export declare const LIBRARY_EMPHASIS_VARIABLE: string;
