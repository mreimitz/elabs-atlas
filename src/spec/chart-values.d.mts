/** Types of chart-values.mjs: the values a chart computes from its data and marks (DG-554). */
import type {
  ChartPlaceholder,
  ColumnType,
  EmphasisMode,
  FigureValue,
} from "./chart-schema.mjs";
import type {
  Chart,
  ChartCell,
  ChartEmphasis,
  ChartMark,
  ChartPanels,
  StepPeriod,
} from "./chart-source.mjs";

import type { ChartWriting } from "./chart-language.mjs";

export interface ChartSeriesPoint {
  x: ChartCell;
  y: number;
}
export interface ChartSeries {
  /** The series column's value, or the y column's key. */
  key: string;
  name: string;
  points: ChartSeriesPoint[];
}
export declare function chartSeries(
  chart: Chart,
  rows?: ChartCell[][],
): ChartSeries[];

export interface ChartStateView {
  marks: ChartMark[];
  emphasis: ChartEmphasis;
  panels: ChartPanels | null;
  /** DG-562: the part in focus; null as authored and at a step without one. */
  focus: string | null;
  /** DG-558: the series shown; null for all. */
  series: string[] | null;
  /** DG-558: the x values shown, both ends included; null for all. */
  period: StepPeriod | null;
  /** DG-565: the driver tree's items whose children show; null for the whole tree. */
  open: string[] | null;
}
/** DG-558: whether a step can show some series or one period of the form. */
export declare function stepShowsData(form: string): boolean;
/** DG-556: the kinds of mark the form draws; none for a form without marks. */
export declare function markKinds(form: string): ChartMark["kind"][];
/** The x values of the chart, each once, in the order of the data. */
export declare function chartXValues(chart: Chart): (string | number)[];
/** DG-557: whether the form draws two rows of one name as two things. */
export declare function drawsNamesAgain(form: string): boolean;
/** DG-557: a name as it is written, without what `distinctNames` added to tell it apart. */
export declare function plainName(name: string): string;
/** DG-557: the chart with two rows of one name told apart, for drawing only. */
export declare function distinctNames(chart: Chart): Chart;
/** What an x value is ordered by: a date or a number itself, text its place in `values`. */
export declare function xRank(
  type: ColumnType,
  values: Iterable<string | number>,
): (x: string | number) => string | number | undefined;
/** The x values inside `period`, in the order of the data. */
export declare function periodXValues(
  chart: Chart,
  period: StepPeriod,
): (string | number)[];
/** DG-556: the chart with only the rows its window shows; the chart itself without a window. */
export declare function windowChart(chart: Chart): Chart;
/** DG-556: the x values the chart or one of its steps shows; null for all of them. */
export declare function coveredXValues(
  chart: Chart,
): Set<string | number> | null;
export declare function resolveChartState(
  chart: Chart,
  stepId?: string | null,
): ChartStateView;

export interface NamedValue extends Pick<ChartWriting, "format"> {
  key: string;
  name: string;
  value: number;
}
/** DG-563: one drawn value; `name` is its series, or with one series its x value as written. */
export interface NamedPoint extends NamedValue {
  /** The x value as a reader reads it. */
  at: string;
}
/** `format` and `language` (DG-559): the first y column's format and the chart's language. */
export interface ChartValues extends ChartWriting {
  /** Decimals numbers are written with: the most any y value has, at most 3. */
  decimals: number;
  /** The unit the y columns share; null when they have none or different ones. */
  unit: string | null;
  series: { count: number; keys: string[] };
  /** The first reference line shown; null when none is. */
  reference: { id: string; value: number; label: string } | null;
  /** The series whose last value is under the reference line; null without a line. */
  below: { count: number; keys: string[] } | null;
  lowest: NamedValue | null;
  highest: NamedValue | null;
  /** The mean of the last values. */
  average: { last: number } | null;
  /** The series with the largest last minus first; `value` is that difference. */
  gain: NamedValue | null;
  /**
   * DG-565: the largest driver of a driver tree: the item whose own change moves the top item
   * most; `value` how far, signed, and `top` the top item's name. Null on any other form.
   */
  driver: (NamedValue & { top: string }) | null;
  emphasis: {
    mode: EmphasisMode;
    /** The first series drawn in colour; null when none is. */
    key: string | null;
    /** DG-563: every series drawn in colour, in data order. */
    keys: string[];
    /** DG-563: the single points set apart; `series` null: every point at that x. */
    marks: {
      series: string | null;
      x: string | number;
      value: number | null;
    }[];
    name: string | null;
    /** DG-563: the one point set apart, when exactly one is. */
    point: NamedPoint | null;
    /** Its x value as written; also of one x value set apart. */
    at: string | null;
  };
  /** DG-563: the largest and smallest single value; null when the columns' units differ. */
  largest: NamedPoint | null;
  smallest: NamedPoint | null;
  /** The last value of the emphasised series, else of the first; `name` is the series. */
  latest: NamedPoint | null;
  /** That series from its first to its last value; `text` is a phrase such as "rose by 7 pp". */
  change:
    | (Omit<NamedValue, "name"> & {
        /** Without a sign; null from 0, and for a percent. */
        percent: number | null;
        from: string;
        text: string;
      })
    | null;
  /** Its last value against the reference line; `text` such as "6 pp below Target". */
  gap: (Omit<NamedValue, "name"> & { text: string }) | null;
  /** What adds most to the sum; `share` in percent, null when a part is negative. */
  contributor: (NamedValue & { share: number | null }) | null;
  /** The values of a chart with one series; `below` null without a reference line. */
  points: { count: number; below: number | null } | null;
  /** DG-563: given for the values of one panel (`panelChartValues`). */
  panel?: { name: string };
}
export interface ChartValueOptions {
  /** A step of the walkthrough; the chart as authored when absent. */
  step?: string | null;
}
export declare function computeChartValues(
  chart: Chart,
  options?: ChartValueOptions,
): ChartValues;
/** DG-563: the values of one panel, from its data alone, for its title. */
export declare function panelChartValues(
  chart: Chart,
  panel: ChartCell,
  options?: ChartValueOptions & { name?: string },
): ChartValues;
export declare function chartPanels(
  chart: Chart,
  options?: ChartValueOptions,
): string[];
export declare function decimalsOf(number: number): number;
export declare function formatChartNumber(
  number: number,
  values: Pick<ChartValues, "decimals"> & ChartWriting,
  options?: { signed?: boolean },
): string;
/** Whether a number reads as zero with the decimals it is written with. */
export declare function readsAsZero(
  number: number,
  values: Pick<ChartValues, "decimals"> & ChartWriting,
): boolean;
/** DG-559: the number format of a series: its own column's, else the first value column's. */
export declare function seriesFormat(
  chart: Chart,
  key: string,
): Pick<ChartWriting, "format">;
/** DG-559: the unit of a series: its own column's, where each value column is a series. */
export declare function seriesUnit(chart: Chart, key: string): string | null;
/** The unit of the difference of two values: percentage points for two percents. */
export declare function differenceUnit(
  unit: string | null,
  language?: string | null,
): string | null;
/** DG-559: how the chart's x values are written. */
export declare function xWriting(chart: Chart): ChartWriting;
export declare function chartFigure(
  chart: Chart,
  name: FigureValue,
  options?: ChartValueOptions & {
    values?: ChartValues;
    /** The series of a `latest`, `change`, `peak` or `total`; absent: the first (DG-562). */
    series?: string;
    /** An x value of the data: the figure as it stood there (DG-562). */
    at?: ChartCell;
  },
): { value: string | null; label: string };
/** The series the figure is about, when it is about one. */
export declare function figureSeriesKey(
  chart: Chart,
  name: FigureValue,
  options?: { values?: ChartValues; series?: string; at?: ChartCell },
): string | null;
/** An x value as a reader reads it: `2026-06` is "Jun 2026". */
export declare function formatChartX(
  x: ChartCell | undefined,
  type: ColumnType | undefined,
  writing?: ChartWriting,
): string;
/** DG-563: a headline offered from the data: `text` with placeholders, `reads` as it reads now. */
export interface HeadlineSuggestion {
  text: string;
  reads: string;
}
export declare const SUGGESTIONS_MAX: number;
export declare function headlineSuggestions(
  chart: Chart,
  options?: ChartValueOptions,
): HeadlineSuggestion[];
export declare function fillChartText(
  text: string,
  values: ChartValues,
): { text: string; unresolved: (ChartPlaceholder | string)[] };
