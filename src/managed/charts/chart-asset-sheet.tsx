/**
 * DG-554: the chart of the chart page as it is read: drawn, or its numbers as a table. The page's
 * bar holds the choice (`chartReaderStore`), and offers it while this shows a chart. Its own file
 * so the chart format's reader and the chart sheet load only when a chart is opened
 * (`ChartAssetView` imports it lazily). DG-558: a chart with steps offers its walkthrough under
 * the sheet.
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
import { readChart } from "../../spec/chart-source.mjs";
import { CHART_LABELS } from "./labels";

// A stored chart past a limit a drawing still shows (more than three rows of parts, DG-562) is
// drawn; its editor names the problem.
export default function ChartAssetSheet({
  text,
  path,
}: {
  readonly text: string;
  /** The chart's managed path, by which the bar knows whose view it switches. */
  readonly path?: string;
}) {
  const loaded = useMemo(() => readChart(text), [text]);
  const readable = loaded.chart !== null;
  const reader = useChartReader();
  useEffect(() => {
    if (!readable || path === undefined) return;
    chartReaderActions.attach(path);
    return () => chartReaderActions.detach(path);
  }, [readable, path]);
  // After the effect above, which a new chart resets.
  const dataLink = loaded.chart?.text.download?.show === true;
  useEffect(() => {
    if (readable && path !== undefined)
      chartReaderActions.setDataLink(dataLink);
  }, [readable, path, dataLink]);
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
      {path !== undefined && reader.path === path && reader.view === "data" ? (
        <ChartDataTable chart={loaded.chart} />
      ) : (
        <ChartWalkthrough chart={loaded.chart} sticky />
      )}
    </div>
  );
}
