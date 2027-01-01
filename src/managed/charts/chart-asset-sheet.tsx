/**
 * DG-554: the chart of the chart page as it is read: drawn, or its numbers as a table. The page's
 * bar holds the choice (`chartReaderStore`), and offers it while this shows a chart. Its own file
 * so the chart format's reader and the chart sheet load only when a chart is opened
 * (`ChartAssetView` imports it lazily). DG-558: a chart with steps offers its walkthrough under
 * the sheet. DG-593: a chart that reads a table loads its rows first (`chart-rows-view.tsx`).
 */
import { StatePanel } from "@elabs-ai/components-ui";
import { useEffect, useMemo } from "react";
import { ChartDataTable } from "../../chart/chart-data-table";
import {
  chartReaderActions,
  useChartReader,
} from "../../chart/chart-editor-bar";
import { ChartWalkthrough } from "../../chart/chart-walkthrough";
import { chartFailure, rowsNote } from "../../chart/chart-unloaded";
import { readChart, type Chart } from "../../spec/chart-source.mjs";
import { readsTable, type ChartVersion } from "./chart-rows";
import { ChartRowsNotes, TableChart } from "./chart-rows-view";
import { CHART_LABELS } from "./labels";

// A stored chart past a limit a drawing still shows (more than three rows of parts, DG-562) is
// drawn; its editor names the problem.
export default function ChartAssetSheet({
  text,
  path,
  saved = text,
  version,
}: {
  readonly text: string;
  /** The chart's managed path, by which the bar knows whose view it switches. */
  readonly path?: string;
  /** DG-593: the stored text of `version`, when `text` is still being written over it. */
  readonly saved?: string;
  /** DG-593: the saved version shown, whose rows are read when it reads a table. */
  readonly version?: ChartVersion;
}) {
  const loaded = useMemo(() => readChart(text), [text]);
  const table = useMemo(
    () => version !== undefined && readsTable(saved),
    [version, saved],
  );
  if (table && version)
    return (
      <div
        data-slot="chart-asset-sheet"
        className="mx-auto w-full max-w-5xl p-6"
      >
        <TableChart target={{ ...version, text: saved }} draft={text} warned>
          {(chart, shown) => (
            <>
              <ChartBody chart={chart} path={path} />
              <ChartRowsNotes chart={chart} shown={shown} />
            </>
          )}
        </TableChart>
      </div>
    );
  const waiting = loaded.chart ? null : rowsNote(loaded.diagnostics);
  if (waiting)
    return (
      <div
        data-slot="chart-rows-not-loaded"
        role="status"
        className="flex size-full items-center justify-center p-6"
      >
        <StatePanel kind="empty" title={waiting} />
      </div>
    );
  if (!loaded.chart)
    return (
      <div
        data-slot="chart-invalid"
        role="alert"
        className="flex size-full items-center justify-center p-6"
      >
        <StatePanel
          kind="error"
          title={CHART_LABELS.invalid}
          description={chartFailure(loaded.diagnostics)}
        />
      </div>
    );
  return (
    <div data-slot="chart-asset-sheet" className="mx-auto w-full max-w-5xl p-6">
      <ChartBody chart={loaded.chart} path={path} />
    </div>
  );
}

/** The drawn chart, or its numbers; it tells the page's bar that there is a chart to switch. */
function ChartBody({
  chart,
  path,
}: {
  readonly chart: Chart;
  readonly path?: string;
}) {
  const reader = useChartReader();
  useEffect(() => {
    if (path === undefined) return;
    chartReaderActions.attach(path);
    return () => chartReaderActions.detach(path);
  }, [path]);
  // After the effect above, which a new chart resets.
  const dataLink = chart.text.download?.show === true;
  useEffect(() => {
    if (path !== undefined) chartReaderActions.setDataLink(dataLink);
  }, [path, dataLink]);
  return path !== undefined &&
    reader.path === path &&
    reader.view === "data" ? (
    <ChartDataTable chart={chart} />
  ) : (
    <ChartWalkthrough chart={chart} sticky />
  );
}
