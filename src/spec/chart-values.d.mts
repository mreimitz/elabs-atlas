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
}
/** DG-558: whether a step can show some series or one period of the form. */
export declare function stepShowsData(form: string): boolean;
/** The x values of the chart, each once, in the order of the data. */
export declare function chartXValues(chart: Chart): (string | number)[];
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
export declare function resolveChartState(
  chart: Chart,
  stepId?: string | null,
): ChartStateView;

export interface NamedValue {
  key: string;
  name: string;
  value: number;
}
export interface ChartValues {
  /** Decimals numbers are written with: the most any y value has, at most 3. */
  decimals: number;
  /** The unit of the first y column. */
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
  emphasis: { mode: EmphasisMode; key: string | null; name: string | null };
}
export interface ChartValueOptions {
  /** A step of the walkthrough; the chart as authored when absent. */
  step?: string | null;
}
export declare function computeChartValues(
  chart: Chart,
  options?: ChartValueOptions,
): ChartValues;
export declare function chartPanels(
  chart: Chart,
  options?: ChartValueOptions,
): string[];
export declare function formatChartNumber(
  number: number,
  values: Pick<ChartValues, "decimals">,
  options?: { signed?: boolean },
): string;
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
): string;
export declare function fillChartText(
  text: string,
  values: ChartValues,
): { text: string; unresolved: (ChartPlaceholder | string)[] };
