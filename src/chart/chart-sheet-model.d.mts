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
import type { ChartWriting } from "../spec/chart-language.mjs";
import type { Chart, ChartCell } from "../spec/chart-source.mjs";
import type { DesignAxis } from "./chart-design-options.mjs";
import type { LibraryInput } from "./chart-encoding.mjs";
import type { ScaleDrawing } from "./chart-scale.mjs";
import type { TableDrawing } from "./chart-table-model.mjs";
import type { MapDrawing } from "./chart-map-model.mjs";
import type { TreeDrawing } from "./chart-tree-model.mjs";
import type { LinkDrawing } from "./chart-links-model.mjs";
import type { LinkedSeries } from "./chart-linked.mjs";

/** The preview widths of a sheet. */
export type SheetWidth = "full" | "column" | "phone";
export declare const SHEET_WIDTHS: Readonly<Record<SheetWidth, number>>;
export declare const PART_SPANS: Readonly<Record<PartWidth, number>>;
export declare const PANEL_MIN_WIDTH: number;
/** How much taller than medium a row height draws its charts (DG-562). */
export declare function heightScale(height: PartHeight | undefined): number;

/** A value of a series as the reader reads it: in the series' own format and unit. */
export function sheetValueText(
  plot: Pick<ChartSheetModel["plot"], "decimals" | "format" | "language">,
  series: Pick<SheetSeries, "unit" | "writing">,
  value: number,
): string;
/** A value of data row `index`; a share with its amount behind it (DG-557). */
export function shareText(
  plot: Pick<ChartSheetModel["plot"], "decimals" | "format" | "language">,
  series: Pick<SheetSeries, "unit" | "writing" | "amountTexts">,
  value: number,
  index: number,
): string;
/** Whether the series of a panel are written in more than one unit or number format. */
export function writesApart(
  series: Pick<SheetSeries, "unit" | "writing">[],
): boolean;
/**
 * `line`: the sheet's own drawing; `auto`: the library's general drawing; `tiles`: one figure per
 * row; `scale`: one bar of segments; `table`: rows with small charts (DG-564); `map`: a filled map (DG-566); `tree`: a driver tree or a plain tree (DG-565); `links`: a flow or a network (DG-565 part D); `card`: the card
 * sheet; `none`: not yet.
 */
export type SheetDrawMode =
  | "line"
  | "auto"
  | "tiles"
  | "scale"
  | "table"
  | "map"
  | "tree"
  | "links"
  | "card"
  | "none";
/** DG-557: one tile of a key-figure chart, every text as a reader reads it. */
export interface FigureTile {
  key: string;
  name: string;
  value: string;
  change: { text: string; direction: "up" | "down" | "flat" } | null;
}
export declare function figureTiles(
  plot: ChartSheetModel["plot"],
  panel: SheetPanel,
): { tiles: FigureTile[]; more: string | null };
export declare function sheetDrawMode(formId: string): SheetDrawMode;

export type SheetScale = ValueScale;
export { niceScale } from "./chart-value-scale.mjs";
export declare function xLabelCount(width: number): number;
export declare function valueLabelRoom(
  plot: Pick<
    ChartSheetModel["plot"],
    "format" | "language" | "decimals" | "unit" | "split"
  >,
  ticks: readonly number[],
  least: number,
): number;
export declare function referenceLabelSide(
  side: "above" | "below",
  y: number,
  height: number,
): "above" | "below";
/** Whether a line, in pixels, runs through a box. */
export declare function runsThrough(
  points: readonly (readonly [number, number] | null)[],
  box: { left: number; right: number; top: number; bottom: number },
): boolean;
/** Where a reference line's label stands so that no data line runs through it. */
export declare function referenceLabelPlace(
  label: { side: "above" | "below"; y: number; text: string },
  lines: readonly (readonly (readonly [number, number] | null)[])[],
  width: number,
  height: number,
): {
  x: number;
  anchor: "start" | "middle" | "end";
  side: "above" | "below";
};

/** A text as shown, and the placeholders in it that have no value now. */
/** DG-556: a run of a text; `series` for the name of a series, with what colours it. */
export interface SheetTextRun {
  text: string;
  series: {
    key: string;
    tone: "emphasis" | "context" | "plain";
    color: string | null;
  } | null;
}
export interface SheetText {
  text: string;
  /** DG-556: the subheader of a chart whose series have colours of their own, when it names one. */
  runs?: SheetTextRun[];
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
      /** DG-562: a quarter or a third wide, drawn as one chart without panels. */
      small: boolean;
      /** A small chart with no large chart beside it in its row, drawn low. */
      low: boolean;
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
  /** The unit its values are written with. */
  unit: string | null;
  /** DG-559: the number format it is written in, where its column has one. */
  writing?: Pick<ChartWriting, "format">;
  /**
   * DG-563: the panels' baseline, drawn behind every panel in the context grey; `showName`: its
   * name is written at its end (in the first panel only).
   */
  baseline?: true;
  showName?: boolean;
  /** DG-557: of a share, the amount behind it in each `data` row, written; null for a gap. */
  amountTexts?: (string | null)[];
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
  /**
   * DG-563: with a `good-above` or `good-below` shade, the data key of the line the two colours
   * follow: the panel's one line, else its emphasised one; null when there is none.
   */
  follows: string | null;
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
  /** DG-556: where the author put the middle of the text; absent: the drawing finds a place. */
  textAt?: { x: string | number; y: number };
}
/** DG-563: one tick of a target: a row's value in the target's column. */
export interface SheetTargetPoint {
  x: string | number;
  value: number;
  /** The row of the chart's data it is read from; null where the whole chart has no such row. */
  row: number | null;
}
/** DG-563: a target per row, as a panel draws it. */
export interface SheetTarget {
  id: string;
  column: string;
  label: string;
  /** The label as drawn: the mark's label, else its column's. */
  text: string;
  showLabel: boolean;
  /** With a series column, the data key of the series the ticks follow; else null. */
  follows: string | null;
  /** True: a series column and no one series to follow, so no tick is drawn. */
  waiting: boolean;
  /** Its column is worked out from a formula: its ticks cannot be dragged. */
  computed: boolean;
  points: SheetTargetPoint[];
  /** Each tick's value, written with the chart's numbers and unit. */
  texts: string[];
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
    targets: SheetTarget[];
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
    /** DG-557: the stacks are shares, each filling 100 %. */
    shares: boolean;
    /** DG-557: the first half of the series stands on one side of a middle line, the rest on the other. */
    middle: boolean;
    /** Bars drawn from left to right, their names down the side. */
    lying: boolean;
    /**
     * The drawing options of the chart's `design` that its form reads, as fields of the chart
     * library's spec (chart-design-options.mjs); empty when it sets none.
     */
    design: Record<string, unknown>;
    /** The axes with options of their own that a selection can name. */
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
    /** DG-562: drawn low: a small chart part with no large chart beside it. */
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
      /** DG-559: how the x values are written, where the chart says so. */
      writing?: ChartWriting;
    };
    /** The unit on the value axis: the one every value column has. */
    unit: string | null;
    decimals: number;
    /** DG-557: each column's own unit and number format, by column key. */
    columnUnits: Record<
      string,
      { unit: string | null; writing: Pick<ChartWriting, "format"> }
    >;
    /** DG-559: the number format of the first value column, and the chart's language. */
    format?: ChartWriting["format"];
    language?: ChartWriting["language"];
    emphasis: {
      mode: EmphasisMode;
      /** The first series drawn in colour; null when none is. */
      key: string | null;
      /** DG-563: every series drawn in colour. */
      keys: string[];
      /** DG-563: the single values set apart; `series` null: every value at that x. */
      marks: { series: string | null; x: string | number }[];
    };
    panels: SheetPanel[];
    /** DG-557: the drawing of a scale; absent for every other form. */
    scale?: ScaleDrawing;
    /** DG-564: the drawing of a table; absent for every other form. */
    table?: TableDrawing;
    /** DG-566: the drawing of a filled map; absent for every other form. */
    map?: MapDrawing;
    /** DG-565: the drawing of a driver tree; absent for every other form. */
    tree?: TreeDrawing;
    /** DG-565 part D: the drawing of a flow or a network; absent for every other form. */
    links?: LinkDrawing;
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
    emphasisKeys: string[];
    emphasisMarks: {
      series: string | null;
      x: string | number;
      value: number | null;
    }[];
    title: string | null;
    /** DG-558: the x values of the step's period and their order; null for all. */
    period: {
      shown: Set<string | number>;
      rank: (x: string | number) => string | number | undefined;
    } | null;
    /** DG-556: the x values the value axis covers; null for all. */
    covered: Set<string | number> | null;
    /** DG-563: the row of the whole chart that row `index` of the part's chart is; -1: none. */
    rowAt?: (index: number) => number;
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
  writing?: ChartWriting,
): string;
/** DG-559: the dates of a bar chart as written, or null where they stay as they are. */
export declare function sheetXTexts(
  plot: Pick<ChartSheetModel["plot"], "x">,
): string[] | null;
/** DG-559: the dates a formatted date axis writes, or null where the library writes them. */
export declare function sheetXTicks(
  plot: Pick<ChartSheetModel["plot"], "x" | "split">,
  count: number,
): string[] | null;
/** The number of the x value a library chart names; -1 when the data has none (DG-562). */
/** The dates written where evenly counted ones would touch; null when they all have room. */
export declare function spacedDates(
  values: readonly string[],
  at: (date: string) => number,
  count: number,
): string[] | null;
export declare function sheetXIndex(
  plot: Pick<ChartSheetModel["plot"], "x">,
  category: unknown,
): number;
export declare function sheetMarkState(
  plot: Pick<ChartSheetModel["plot"], "x" | "emphasis">,
  index: number,
  seriesKey: string | null,
): "associated" | "excluded" | undefined;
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
  writing?: ChartWriting,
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
