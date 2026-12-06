/**
 * DG-554: the drawn chart of the chart page. Its own file so the chart format's reader and the
 * chart sheet load only when a chart is opened (`ChartAssetView` imports it lazily).
 */
import { StatePanel } from "@elabs-ai/components-ui";
import { useMemo } from "react";
import { ChartSheet } from "../../chart/chart-sheet";
import { readChart } from "../../spec/chart-source.mjs";
import { CHART_LABELS } from "./labels";

// A stored chart past a limit a drawing still shows (more than three rows of parts, DG-562) is
// drawn; its editor names the problem.
export default function ChartAssetSheet({ text }: { readonly text: string }) {
  const loaded = useMemo(() => readChart(text), [text]);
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
          description={loaded.diagnostics[0]?.message}
        />
      </div>
    );
  return (
    <div data-slot="chart-asset-sheet" className="mx-auto w-full max-w-5xl p-6">
      <ChartSheet chart={loaded.chart} />
    </div>
  );
}
