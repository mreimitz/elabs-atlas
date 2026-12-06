/**
 * DG-554: the drawing of a chart placed in a document (`::chart-asset`), the chart page's own
 * drawing (`ChartSheet`, src/chart/) from the pinned revision's text. Its own file so the chart
 * format's reader and the chart sheet load only when a document places a chart
 * (`chart-figure.tsx` imports it lazily).
 */
import { useMemo, type ReactNode } from "react";
import {
  ChartSheet,
  loadChartCardSheet,
  loadChartSheetPlot,
} from "../../chart/chart-sheet";
import { isCardChart, loadChart } from "../../spec/chart-source.mjs";

export type LoadedChart = ReturnType<typeof loadChart>;

/** The chart in `text`, or null when it does not read as a valid chart. */
export function chartOf(text: string): LoadedChart["chart"] | null {
  return loadChart(text).chart ?? null;
}

/**
 * Loads the code `text`'s chart draws with (the card sheet or the plot), so a print view can
 * wait for it before the page is printed.
 */
export function preloadChart(text: string): Promise<unknown> {
  const chart = chartOf(text);
  if (!chart) return Promise.resolve();
  return isCardChart(chart) ? loadChartCardSheet() : loadChartSheetPlot();
}

export default function ChartFigureSheet({
  text,
  paper,
  invalid,
}: {
  readonly text: string;
  readonly paper: boolean;
  /** Drawn in place of a chart the text does not hold. */
  readonly invalid: ReactNode;
}) {
  const chart = useMemo(() => chartOf(text), [text]);
  if (!chart) return <>{invalid}</>;
  return <ChartSheet chart={chart} paper={paper} />;
}
