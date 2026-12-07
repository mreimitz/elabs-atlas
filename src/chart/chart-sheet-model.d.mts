/** Types of chart-sheet-model.mjs: what a chart sheet draws (DG-555). */
import type { ValueScale } from "./chart-value-scale.mjs";
import type {
  ChartPlaceholder,
  ColumnType,
  EmphasisMode,
  FigureValue,
  MarkShade,
  PartHeight,
  PartWidth,
  RangeAxis,
} from "../spec/chart-schema.mjs";
import type { Chart, ChartCell } from "../spec/chart-source.mjs";
import type { DesignAxis } from "./chart-design-options.mjs";
import type { LibraryInput } from "./chart-encoding.mjs";
import type { LinkedSeries } from "./chart-linked.mjs";

/** The preview widths of a sheet. */
export type SheetWidth = "full" | "column" | "phone";
export declare const SHEET_WIDTHS: Readonly<Record<SheetWidth, number>>;
export declare const PART_SPANS: Readonly<Record<PartWidth, number>>;
export declare const PANEL_MIN_WIDTH: number;
/** How much taller than medium a row height draws its charts (DG-562). */
export declare function heightScale(height: PartHeight | undefined): number;

/** `line`: the sheet's own drawing; `auto`: the library's general drawing; `none`: not yet. */
export type SheetDrawMode = "line" | "auto" | "card" | "none";
export declare function sheetDrawMode(formId: string): SheetDrawMode;

export type SheetScale = ValueScale;
export { niceScale } from "./chart-value-scale.mjs";
export declare function xLabelCount(width: number): number;
export declare function referenceLabelSide(
  side: "above" | "below",
  y: number,
  height: number,
): "above" | "below";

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
      /** A later row of a narrow size begins here (DG-562). */
      start?: true;
      figure: FigureValue;
      /** The value as text; null when it cannot be computed. */
      value: string | null;
      label: string;
      /** The series the figure is about, when it names one. */
      seriesKey: string | null;
      /** That series is the emphasised one. */
      emphasised: boolean;
      /** The series' shared colour; null when the colours are not linked (DG-562). */
      color: string | null;
      /** How that series is drawn now; `plain` without a colour. */
      tone: SheetTone;
    }
  | ({ id: string; kind: "text"; span: number; start?: true } & SheetText)
  | {
      id: string;
      kind: "chart";
      span: number;
      start?: true;
      /** DG-562: a quarter or a third wide, drawn low as a small chart. */
      small: boolean;
      /** The form this part draws: its own, else the chart's. */
      form: string;
      /** The one series it draws; null for every series. */
      series: string | null;
      /** The height of its row (DG-562). */
      height: PartHeight;
      /** What this part draws (`partChart`); the sheet's own drawing when it draws the chart. */
      view: SheetDrawing;
    };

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
  /** Its colour in every part of the chart; null when the colours are not linked (DG-562). */
  color: string | null;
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
  /**
   * What the library's general drawing reads, in the shape its chart type takes
   * (chart-encoding.mjs); null for a panel the sheet draws itself.
   */
  library: LibraryInput | null;
  /** The value range the sheet sets for a stacked area; null where the library chooses it. */
  range: [number, number] | null;
  marks: {
    referenceLines: SheetReferenceLine[];
    ranges: SheetRange[];
    notes: SheetNote[];
  };
  /** The text alternative: each series' name, first and last value, relation to the line. */
  description: string;
  y: SheetScale;
  /**
   * DG-558: the value range the library's drawing keeps at every step; null where the library
   * chooses it, and for a panel the sheet draws itself (`y`).
   */
  range: [number, number] | null;
  /** The panel has several series, also at a step that draws one of them: it is named. */
  named: boolean;
}
/** What one chart is drawn as: its form and its plot. */
export interface SheetDrawing {
  form: ChartSheetModel["form"];
  plot: ChartSheetModel["plot"];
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
    /** Bars drawn from left to right, their names down the side. */
    lying: boolean;
    /**
     * The drawing options of the chart's `design` that its form reads, as fields of the chart
     * library's spec (chart-design-options.mjs); empty when it sets none.
     */
    design: Record<string, unknown>;
    /** The axes with options of their own that a selection can name; none for the line form. */
    axes: DesignAxis[];
  };
  /**
   * The accessible name: the filled headline, else the chart's title. The headline, the
   * subheader, the text parts and the figures are filled from the chart as authored at every
   * step; a step changes only what is drawn.
   */
  name: string;
  headline: SheetText | null;
  subheader: SheetText | null;
  /** DG-562: the note under the parts, filled. */
  note: SheetText | null;
  source: SheetText | null;
  /** DG-562: the byline after the source line, as written. */
  byline: SheetText | null;
  /** DG-561: the authored description for screen readers, filled; never drawn. */
  description: SheetText | null;
  /** DG-562: the data download is switched on. */
  download: boolean;
  /** DG-562: the logo is switched on. */
  logo: boolean;
  /** Every placeholder shown that has no value in the chart as authored. */
  unresolved: string[];
  parts: SheetPart[];
  /** DG-562: the part the step puts in focus, while it is shown beside others; else null. */
  focus: string | null;
  /** DG-562: the series that keep one colour in every part; null when colours are not linked. */
  linked: {
    series: (LinkedSeries & {
      tone: SheetTone;
      /** DG-558: a chart part draws the series at this step. */
      shown: boolean;
    })[];
    /** The series the reader picked; null when none is. */
    highlight: string | null;
    /** A line of series names with their colours is drawn: the figures do not name them all. */
    keyLine: boolean;
  } | null;
  /** DG-562: a point hovered in one part is shown in the others. */
  sharesHover: boolean;
  /** DG-562: of one chart part's model in the sheet, the height of its row; absent: medium. */
  rowHeight?: PartHeight;
  plot: {
    /** One small chart per panel, or one chart. */
    split: boolean;
    /** Panels in a row. */
    columns: number;
    sharedScale: boolean;
    /** DG-562: drawn low, as a small chart part. */
    small: boolean;
    /** DG-562: the name of the one series a chart part draws, written above it; else null. */
    title: string | null;
    /** DG-562: drawn in the colours the parts share. */
    linked: boolean;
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
  /** False: the headline and the subheader are not drawn (a placement hides them, DG-562). */
  heading?: boolean;
  /** DG-562: the series a reader picked, drawn as the emphasised one; needs linked colours. */
  highlight?: string | null;
  /** Internal: the model is one chart part's own chart (`partChart`), in the whole's colours. */
  part?: {
    linked: LinkedSeries[] | null;
    emphasisKey: string | null;
    title: string | null;
    /** DG-558: the x values of the step's period and their order; null for all. */
    period: {
      shown: Set<string | number>;
      rank: (x: string | number) => string | number | undefined;
    } | null;
  };
}
/** The chart one chart part draws (DG-562); the chart itself when the part draws it as it is. */
export declare function partChart(
  chart: Chart,
  part: { id: string; width: string; form?: string; series?: string },
): Chart;
export declare function sheetFocus(
  focus: string | null,
  parts: readonly { id: string }[],
): string | null;
export declare function chartSheetModel(
  chart: Chart,
  options?: ChartSheetOptions,
): ChartSheetModel;

/** The index of the position nearest to `at`; -1 when there is none. */
export declare function nearestPointIndex(
  positions: readonly number[],
  at: number,
): number;
/** An x value as a reader reads it: `2026-06` is "Jun 2026". */
export declare function formatSheetX(
  x: ChartCell | undefined,
  type: ColumnType,
): string;
/** The number of the x value a library chart names; -1 when the data has none (DG-562). */
export declare function sheetXIndex(
  plot: Pick<ChartSheetModel["plot"], "x">,
  category: unknown,
): number;
export interface SheetFigureAt {
  value: string | null;
  label: string;
  seriesKey: string | null;
  color: string | null;
  tone: SheetTone;
}
/** Every key figure as it stands at an x value of the data, by the part's ID (DG-562). */
export declare function sheetFiguresAt(
  chart: Chart,
  model: ChartSheetModel,
  x: string | number,
): Map<string, SheetFigureAt>;
export interface SheetDifference {
  /** The reference line's ID. */
  id: string;
  relation: "below" | "above" | "on";
  /** The value minus the line's value. */
  delta: number;
  /** "2 below Target", "On Target". */
  text: string;
}
export declare function referenceDifference(
  value: number,
  line: { id: string; value: number; label: string },
  decimals?: number,
): SheetDifference;
export interface SheetHoverRow {
  key: string;
  name: string;
  tone: SheetTone;
  /** Null where the series has no value at this x. */
  value: number | null;
  /** The value with its unit. */
  text: string | null;
  differences: SheetDifference[];
}
export interface SheetHoverPanel {
  key: string;
  title: string;
  rows: SheetHoverRow[];
  /** A one-series panel's value at this x, with its unit; null with several series. */
  valueText: string | null;
}
export interface SheetHover {
  index: number;
  x: string | number;
  xText: string;
  /** The panel the sentence is about. */
  panelKey: string | null;
  panels: SheetHoverPanel[];
  /** The tooltip in one sentence, for a live region. */
  sentence: string;
}
export declare function sheetHover(
  model: ChartSheetModel,
  index: number,
  panelKey?: string | null,
): SheetHover | null;
