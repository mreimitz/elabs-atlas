/**
 * DG-560: the offline page of a chart as a reader has it in Atlas (`chart-asset-sheet.tsx`): the
 * chart with its walkthrough, or its numbers as a table.
 */
import { Text } from "@elabs-ai/components-ui";
import { useState } from "react";
import { ChartDataTable } from "../chart/chart-data-table";
import {
  CHART_READER_VIEWS,
  type ChartReaderView,
} from "../chart/chart-editor-bar";
import { ChartViewSwitch } from "../chart/chart-view-switch";
import { ChartWalkthrough } from "../chart/chart-walkthrough";
import type { Chart } from "../spec/chart-source.mjs";

export function ChartPage({
  chart,
  title,
}: {
  readonly chart: Chart;
  readonly title: string;
}) {
  const [view, setView] = useState<ChartReaderView>("chart");
  return (
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground print:h-auto">
      <header className="bg-hairline-stripes flex min-w-0 items-center gap-3 border-b border-border px-4 py-2 print:hidden">
        <Text className="min-w-0 flex-1 truncate">{title}</Text>
        <ChartViewSwitch
          view={view}
          views={CHART_READER_VIEWS}
          onView={setView}
        />
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto print:overflow-visible">
        <div className="mx-auto w-full max-w-5xl p-4 sm:p-6">
          {view === "data" ? (
            <ChartDataTable chart={chart} />
          ) : (
            <ChartWalkthrough chart={chart} sticky />
          )}
        </div>
      </main>
    </div>
  );
}
