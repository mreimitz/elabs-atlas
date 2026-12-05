/** Types of chart-sheet-model.mjs: what a chart sheet draws (DG-555). */
import type {
  ChartPlaceholder,
  ColumnType,
  EmphasisMode,
  FigureValue,
  MarkShade,
  RangeAxis,
} from "../spec/chart-schema.mjs";
import type { Chart, ChartCell } from "../spec/chart-source.mjs";

/** The preview widths of a sheet. */
export type SheetWidth = "full" | "column" | "phone";
export declare const SHEET_WIDTHS: Readonly<Record<SheetWidth, number>>;
export declare const PART_SPANS: Readonly<
  Record<"quarter" | "third" | "half" | "two-thirds" | "full", number>
>;
export declare const PANEL_MIN_WIDTH: number;

/** `line`: the sheet's own drawing; `auto`: the library's general drawing; `none`: not yet. */
export type SheetDrawMode = "line" | "auto" | "none";
export declare function sheetDrawMode(formId: string): SheetDrawMode;

export interface SheetScale {
  domain: [number, number];
  ticks: number[];
}
export declare function niceScale(low: number, high: number): SheetScale;

/** A text as shown, and the placeholders in it that have no value now. */
export interface SheetText {
  text: string;
  unresolved: (ChartPlaceholder | string)[];
}

export type SheetPart =
  | {
      id: string;
      kind: "figure";
      /** Columns of twelve. */
      span: number;
      figure: FigureValue;
      /** The value as text; null when it cannot be computed. */
      value: string | null;
      label: string;
      /** The series the figure is about, when it names one. */
      seriesKey: string | null;
      /** That series is the emphasised one. */
      emphasised: boolean;
    }
  | ({ id: string; kind: "text"; span: number } & SheetText)
  | { id: string; kind: "chart"; span: number };

export interface SheetPoint {
  x: ChartCell;
  y: number;
}
/** `plain`: nothing is emphasised and every series is drawn alike. */
export type SheetTone = "emphasis" | "context" | "plain";
export interface SheetSeries {
  key: string;
  name: string;
  /** The field of a `data` row that holds this series' value. */
  dataKey: string;
  emphasised: boolean;
  tone: SheetTone;
  /** How many values it has. */
  count: number;
  first: SheetPoint | null;
  last: SheetPoint | null;
}
export interface SheetReferenceLine {
  id: string;
  value: number;
  label: string;
  /** The label as drawn: the label, the value and the unit. */
  text: string;
  /** `below` when the panel's data ends on or above the line. */
  labelSide: "above" | "below";
  showLabel: boolean;
  shade: MarkShade;
}
export interface SheetRange {
  id: string;
  axis: RangeAxis;
  from: string | number;
  to: string | number;
  label: string;
  showLabel: boolean;
}
export interface SheetNote {
  id: string;
  x: string | number;
  y: number;
  /** The series the note sits on. */
  series: string;
  text: string;
}
export interface SheetPanel {
  /** The panel's value of the `panels.by` column; `chart` when the chart is not split. */
  key: string;
  title: string;
  /** The last value of a panel with one series, with its unit. */
  lastText: string | null;
  emphasised: boolean;
  series: SheetSeries[];
  /** One row per x value: `x`, and one field per series (`dataKey`), null for a gap. */
  data: Record<string, ChartCell>[];
  marks: {
    referenceLines: SheetReferenceLine[];
    ranges: SheetRange[];
    notes: SheetNote[];
  };
  /** The text alternative: each series' name, first and last value, relation to the line. */
  description: string;
  y: SheetScale;
}
export interface ChartSheetModel {
  width: SheetWidth;
  pixelWidth: number;
  /** The step drawn; null for the chart as authored (also for an unknown step). */
  step: string | null;
  form: {
    id: string;
    label: string;
    mode: SheetDrawMode;
    /** The library chart type that draws the form, when one does. */
    draws: string | null;
    stacked: boolean;
  };
  /** The accessible name: the filled headline, else the chart's title. */
  name: string;
  headline: SheetText | null;
  subheader: SheetText | null;
  source: SheetText | null;
  /** Every placeholder shown that has no value in this state. */
  unresolved: string[];
  parts: SheetPart[];
  plot: {
    /** One small chart per panel, or one chart. */
    split: boolean;
    /** Panels in a row. */
    columns: number;
    sharedScale: boolean;
    x: {
      key: string;
      label: string;
      type: ColumnType;
      values: (string | number)[];
    };
    unit: string | null;
    decimals: number;
    emphasis: { mode: EmphasisMode; key: string | null };
    panels: SheetPanel[];
  };
}
export interface ChartSheetOptions {
  /** A step of the walkthrough; the chart as authored when absent. */
  step?: string | null;
  /** The preview width; `full` when absent. */
  width?: SheetWidth;
}
export declare function chartSheetModel(
  chart: Chart,
  options?: ChartSheetOptions,
): ChartSheetModel;
