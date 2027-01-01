/**
 * DG-554: the drawing of a chart placed in a document (`::chart-asset`), the chart page's own
 * drawing (`ChartSheet`, src/chart/) from the pinned revision's text. Its own file so the chart
 * format's reader and the chart sheet load only when a document places a chart
 * (`chart-figure.tsx` imports it lazily). DG-558: with `walkthrough`, a chart with steps offers
 * them under the sheet; a slide does not ask for it, as its own steps are the slide's.
 */
import { useMemo, type ReactNode } from "react";
import {
  ChartSheet,
  loadChartCardSheet,
  loadChartSheetPlot,
} from "../../chart/chart-sheet";
import { ChartWalkthrough } from "../../chart/chart-walkthrough";
import { rowsNote } from "../../chart/chart-unloaded";
import { isCardChart, loadChart, readChart } from "../../spec/chart-source.mjs";

export type LoadedChart = ReturnType<typeof loadChart>;

/**
 * The chart in `text`, or null when it does not read as a chart. A stored chart past a limit a
 * drawing still shows (more than three rows of parts, DG-562) is drawn.
 */
export function chartOf(text: string): LoadedChart["chart"] | null {
  return readChart(text).chart ?? null;
}

/** The sentence for a `text` whose rows are not loaded (DG-593); else null. */
export function unloadedNote(text: string): string | null {
  const read = readChart(text);
  return read.chart ? null : rowsNote(read.diagnostics);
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
  hideHeading = false,
  walkthrough = false,
}: {
  readonly text: string;
  readonly paper: boolean;
  /** The placement leaves the chart's headline and subheader out (DG-562, `heading=false`). */
  readonly hideHeading?: boolean;
  /** A reader may click through the chart's steps here (DG-558); never on paper. */
  readonly walkthrough?: boolean;
  /**
   * Drawn in place of a chart the text does not hold; `note` says why when only the rows of its
   * table are missing.
   */
  readonly invalid: (note: string | null) => ReactNode;
}) {
  const chart = useMemo(() => chartOf(text), [text]);
  if (!chart) return <>{invalid(unloadedNote(text))}</>;
  const Drawing = walkthrough ? ChartWalkthrough : ChartSheet;
  return <Drawing chart={chart} paper={paper} hideHeading={hideHeading} />;
}
