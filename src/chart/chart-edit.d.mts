/** Types of chart-edit.mjs: the edits the chart editor makes (DG-555). */
import type {
  ChartLanguage,
  ChartSize,
  ColumnType,
  FigureValue,
  MarkShade,
  PartChartForm,
  PartWidth,
  PhoneMode,
  RangeAxis,
} from "../spec/chart-schema.mjs";
import type {
  Chart,
  ChartCell,
  ChartColumn,
  ChartDiagnostic,
  ChartEmphasis,
  ChartPanels,
  ChartPart,
  ColumnFormat,
  StepPeriod,
} from "../spec/chart-source.mjs";
import type {
  ChartTable,
  ChartTableColumn,
  TableColumnKind,
  TableNarrow,
  TableSortOrder,
} from "../spec/chart-table.mjs";
import type { ChartMap } from "../spec/chart-map.mjs";
import type { ChartTree } from "../spec/chart-tree.mjs";

/** The edited chart, or the diagnostics that refuse the edit (`chart` is then null). */
export type ChartEditResult =
  | { chart: Chart; diagnostics: [] }
  | { chart: null; diagnostics: ChartDiagnostic[] };
export declare function editFailed(
  result: ChartEditResult,
): result is { chart: null; diagnostics: ChartDiagnostic[] };

/** A written frame text (DG-562 added the note and the byline). */
export type TextSlot = "headline" | "subheader" | "note" | "source" | "byline";
/** A frame text that is only switched on or off (DG-562). */
export type FrameSwitch = "download" | "logo";
export type MarkKind = "reference-line" | "range" | "note" | "target";
/** `card` only in a key-figure card chart, which has no `figure` and no `chart` part. */
export type PartKind = "figure" | "chart" | "text" | "card";
export type { PartWidth };
/** The parts a plus can add to a drawn chart (DG-562). */
export type NewPartKind = "figure" | "text" | "chart" | "small-chart";

export interface MarkPatch {
  value?: number;
  label?: string;
  shade?: MarkShade;
  from?: string | number;
  to?: string | number;
  axis?: RangeAxis;
  text?: string;
  at?: { x?: string | number; series?: string | null };
  /** DG-556: where a note's text stands; null lets the drawing find its place again. */
  textAt?: { x: string | number; y: number } | null;
  /** DG-563: a target's number column. */
  column?: string;
  /** DG-563: with `value`, the row whose cell of a target's column a dragged tick sets. */
  row?: number;
}
export interface PartPatch {
  width?: PartWidth;
  phone?: PhoneMode;
  /** Of a drawn chart (DG-562): whether the part shows in a text column. */
  column?: PhoneMode;
  value?: FigureValue;
  text?: string;
  /** Of a chart part (DG-562): its own form; null for the chart's. */
  form?: PartChartForm | null;
  /** The one series a chart part draws (null: all), or a figure is about (null: the first). */
  series?: string | null;
  /** Of a card part: the measure it states; "" for the default title or sentence. */
  measure?: string;
  title?: string;
  sentence?: string;
}
/** What a step shows, as `shownState` reads it and `setStepState` takes it. */
export interface StepShown {
  marks: string[];
  emphasis: ChartEmphasis;
  panels: ChartPanels | "off";
  /** DG-562: the part in focus; null for none. */
  focus: string | null;
  /** DG-558: the series the step shows, by name; null for all. */
  series: string[] | null;
  /** DG-558: the x values the step shows, both ends included; null for all. */
  period: StepPeriod | null;
  /** DG-565: the driver tree's items whose children the step shows; null for the whole tree. */
  open: string[] | null;
}
export interface PastedTable {
  columns: ChartColumn[] | null;
  rows: ChartCell[][] | null;
  diagnostics: ChartDiagnostic[];
}

export * from "./chart-card-edit.mjs";

export declare function repairChart(chart: Chart): ChartEditResult;
export declare function setTitle(chart: Chart, title: string): ChartEditResult;
export declare function setForm(chart: Chart, form: string): ChartEditResult;
export declare function setTextSlot(
  chart: Chart,
  slot: TextSlot | "description",
  text: string,
): ChartEditResult;
export declare function setTextShown(
  chart: Chart,
  slot: TextSlot | FrameSwitch,
  show: boolean,
): ChartEditResult;
/** DG-563: the number columns a target can read: those the encoding does not draw. */
export declare function targetColumns(chart: Chart): ChartColumn[];
export declare function setMark(
  chart: Chart,
  id: string,
  patch: MarkPatch,
): ChartEditResult;
export declare function addMark(
  chart: Chart,
  kind: MarkKind,
  fields?: Record<string, unknown>,
): ChartEditResult;
export declare function removeMark(chart: Chart, id: string): ChartEditResult;
export declare function setEmphasis(
  chart: Chart,
  emphasis: Partial<ChartEmphasis>,
): ChartEditResult;
export declare function setPanels(
  chart: Chart,
  panels: Partial<ChartPanels> | null,
): ChartEditResult;
/** DG-564: the table, checked whole; null takes it away. */
export declare function setTable(
  chart: Chart,
  table: Partial<ChartTable> | Record<string, unknown> | null,
): ChartEditResult;
/** DG-566: the map of a filled map, checked whole; null takes it away. */
export declare function setMap(
  chart: Chart,
  map: Partial<ChartMap> | Record<string, unknown> | null,
): ChartEditResult;
/** DG-566: the map with `patch` laid over it; an `undefined` key is taken away. */
export declare function patchMap(
  chart: Chart,
  patch: Record<string, unknown>,
): ChartEditResult;
/** DG-565: the tree of a driver tree, checked whole; refused on any other form. */
export declare function setTree(
  chart: Chart,
  tree: Partial<ChartTree> | Record<string, unknown> | null,
): ChartEditResult;
/** DG-565: the tree with `patch` laid over it; an `undefined` or null key is taken away. */
export declare function patchTree(
  chart: Chart,
  patch: Record<string, unknown>,
): ChartEditResult;
/** DG-566: the renames `map-rows-unmatched` offers, in one edit; rows since changed are kept. */
export declare function renameMapRows(
  chart: Chart,
  fixes: readonly { row: number; from: string; to: string }[],
): ChartEditResult;
/** DG-564: a new table column of `kind`, after the column `after`, or last. */
export declare function addTableColumn(
  chart: Chart,
  kind: TableColumnKind,
  after?: number,
): ChartEditResult;
/** DG-564: one table column with `patch` laid over it; an `undefined` key is taken away. */
export declare function setTableColumn(
  chart: Chart,
  index: number,
  patch: Partial<Record<keyof ChartTableColumn, unknown>>,
): ChartEditResult;
/** DG-564: a table column made a column of `kind`, what it shows and its name kept. */
export declare function setTableColumnKind(
  chart: Chart,
  index: number,
  kind: TableColumnKind,
): ChartEditResult;
export declare function moveTableColumn(
  chart: Chart,
  index: number,
  by: number,
): ChartEditResult;
export declare function removeTableColumn(
  chart: Chart,
  index: number,
): ChartEditResult;
export declare function setTableSort(
  chart: Chart,
  sort: { key: string; order?: TableSortOrder } | null,
): ChartEditResult;
export declare function setTableNarrow(
  chart: Chart,
  narrow: TableNarrow,
): ChartEditResult;
/** DG-556: the part of the data the chart shows, an open end null; null for all of it. */
export declare function setWindow(
  chart: Chart,
  window: { from: string | number | null; to: string | number | null } | null,
): ChartEditResult;
/** Which columns the chart draws; the fields left out keep their value. */
export declare function setEncoding(
  chart: Chart,
  patch: { x?: string; y?: readonly string[]; series?: string | null },
): ChartEditResult;
/** Gives the data column at `column` a role of `columnRoles`, or takes it away (DG-559). */
export declare function setColumnRole(
  chart: Chart,
  column: number,
  role: string,
  on: boolean,
): ChartEditResult;
/** One drawing option in `design`; `value` undefined leaves it out. */
export declare function setDesign(
  chart: Chart,
  path: readonly string[],
  value: unknown,
): ChartEditResult;
export declare function addPart(
  chart: Chart,
  kind: PartKind,
  /**
   * In a card chart: the measure a new card states. Of a chart part: its width (half by
   * default) and the one series it draws.
   */
  options?: { measure?: string; width?: PartWidth; series?: string },
): ChartEditResult;
/** A part of this kind the chart does not have yet, not added to it (DG-562). */
export declare function newPart(
  chart: Chart,
  kind: NewPartKind,
  width: PartWidth,
): ChartPart;
/** The row of a part one place up (-1) or down (1) at a narrow size (DG-562). */
export declare function moveSizeRow(
  chart: Chart,
  size: ChartSize,
  id: string,
  by: number,
): ChartEditResult;
/** The row of a part side by side, stacked, or automatic (null) at a narrow size (DG-562). */
export declare function setSizeRow(
  chart: Chart,
  size: ChartSize,
  id: string,
  fit: "beside" | "stacked" | null,
): ChartEditResult;
/** A narrow size back to the automatic arrangement, every part shown (DG-562). */
export declare function resetSize(
  chart: Chart,
  size: ChartSize,
): ChartEditResult;
/** The first series no chart part draws alone yet (DG-562). */
export declare function smallChartSeries(chart: Chart): string | undefined;
/** The chart with this list of parts, as chart-arrange.mjs worked it out (DG-562). */
export declare function setParts(
  chart: Chart,
  parts: readonly ChartPart[],
): ChartEditResult;
export declare function removePart(chart: Chart, id: string): ChartEditResult;
export declare function movePart(
  chart: Chart,
  id: string,
  by: number,
): ChartEditResult;
export declare function setPart(
  chart: Chart,
  id: string,
  patch: PartPatch,
): ChartEditResult;
/** The widths a part of this kind may take; a card part takes any of them. */
export declare function partWidths(kind: PartKind): readonly PartWidth[];
export declare function shownState(
  chart: Chart,
  stepId?: string | null,
): StepShown;
export declare function addStep(
  chart: Chart,
  state: Partial<StepShown>,
  options?: {
    after?: string | null;
    title?: string;
    narration?: string;
    id?: string;
  },
): ChartEditResult;
export declare function renameStep(
  chart: Chart,
  id: string,
  title: string,
): ChartEditResult;
export declare function setStepNarration(
  chart: Chart,
  id: string,
  narration: string,
): ChartEditResult;
export declare function setStepState(
  chart: Chart,
  id: string,
  state: Partial<StepShown>,
): ChartEditResult;
/** DG-556: the emphasis of the step that is shown, or with no step of the chart. */
export declare function showEmphasis(
  chart: Chart,
  stepId: string | null,
  emphasis: Partial<ChartEmphasis>,
): ChartEditResult;
/**
 * DG-565 part C: the driver tree's items whose children the step shows; null for the whole
 * tree. Without a step nothing changes: the chart itself shows the whole tree.
 */
export declare function showOpen(
  chart: Chart,
  stepId: string | null,
  names: readonly string[] | null,
): ChartEditResult;
/** DG-556: the period of the step that is shown, or with no step the chart's window. */
export declare function showPeriod(
  chart: Chart,
  stepId: string | null,
  period: { from: string | number | null; to: string | number | null },
): ChartEditResult;
/** DG-556: the last point of a series inside what is shown; null when it shows none. */
export declare function lastShownPoint(
  chart: Chart,
  stepId: string | null,
  key: string,
): { x: string | number; y: number } | null;
/** DG-556: a new mark, also listed by the step that is shown when it lists its marks. */
export declare function showMark(
  chart: Chart,
  stepId: string | null,
  kind: ChartMark["kind"],
  fields?: MarkPatch,
): ChartEditResult;
export declare function moveStep(
  chart: Chart,
  id: string,
  by: number,
): ChartEditResult;
export declare function removeStep(chart: Chart, id: string): ChartEditResult;
export declare function setCell(
  chart: Chart,
  row: number,
  column: number,
  raw: string | number | null,
): ChartEditResult;
export declare function addRow(chart: Chart, after?: number): ChartEditResult;
export declare function removeRow(chart: Chart, row: number): ChartEditResult;
export declare function addColumn(
  chart: Chart,
  label?: string,
): ChartEditResult;
export declare function removeColumn(
  chart: Chart,
  column: number,
): ChartEditResult;
export declare function renameColumn(
  chart: Chart,
  column: number,
  label: string,
): ChartEditResult;
export declare function setColumnType(
  chart: Chart,
  column: number,
  type: ColumnType,
): ChartEditResult;
/** How the column at `column` is written, and its unit; null takes either away (DG-559). */
export declare function setColumnFormat(
  chart: Chart,
  column: number,
  patch: { format?: ColumnFormat | null; unit?: string | null },
): ChartEditResult;
/** The column worked out from the others, by a formula of column keys; null for none (DG-559). */
export declare function setColumnFormula(
  chart: Chart,
  column: number,
  formula: string | null,
): ChartEditResult;
/** The language the chart is written in; null for none (DG-559). */
export declare function setLanguage(
  chart: Chart,
  language: ChartLanguage | null,
): ChartEditResult;
export declare function keepWriting(
  column: ChartColumn,
  was: ChartColumn | undefined,
): ChartColumn;
export declare function keepFormulas<
  Table extends { columns: ChartColumn[]; rows: ChartCell[][] },
>(
  old: readonly ChartColumn[],
  table: Table,
): { table: Table; kept: string[]; dropped: string[] };
export declare function parsePastedTable(text: string): PastedTable;
export declare function replaceData(
  chart: Chart,
  table: PastedTable | Pick<PastedTable, "columns" | "rows">,
): ChartEditResult;
export declare function replaceDataKept(
  chart: Chart,
  table: Pick<PastedTable, "columns" | "rows">,
): ChartEditResult;
export declare function replaceDataFromText(
  chart: Chart,
  text: string,
): ChartEditResult;
export declare function swapRowsAndColumns(chart: Chart): ChartEditResult;
