/**
 * DG-557: the charts of ONE document text whose old chart forms the server converted when it
 * read an earlier revision (`convertedCharts` on a revision and a snapshot text). The text then
 * places `::chart-asset{ref=ws/<id>}`, and each listed reference is drawn from the chart text
 * given here: no request, and no action on a saved chart, as there may be none behind the id.
 * The list belongs to the text it came with, so every view wraps its own text: two sides of a
 * compare may give one reference different charts. A provider always sets its own map (empty
 * without a list), so a drawn text never takes an outer text's charts.
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { Text } from "@elabs-ai/components-ui";
import type { ConvertedChart } from "./guards";

/** Reference (`ws/<id>`, as the text writes it) to chart text. */
export type ConvertedCharts = ReadonlyMap<string, string>;

export const NO_CONVERTED_CHARTS: ConvertedCharts = new Map();

export function convertedChartMap(
  list: readonly ConvertedChart[] | undefined,
): ConvertedCharts {
  return list
    ? new Map(list.map((chart) => [chart.reference, chart.yaml]))
    : NO_CONVERTED_CHARTS;
}

const Context = createContext<ConvertedCharts>(NO_CONVERTED_CHARTS);

/** Wraps the drawing of one text in that text's converted charts. */
export function ConvertedChartsProvider({
  charts,
  children,
}: {
  charts: readonly ConvertedChart[] | ConvertedCharts | undefined;
  children?: ReactNode;
}) {
  const value = useMemo(
    () =>
      charts instanceof Map
        ? (charts as ConvertedCharts)
        : convertedChartMap(charts as readonly ConvertedChart[] | undefined),
    [charts],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useConvertedCharts(): ConvertedCharts {
  return useContext(Context);
}

// True on every page that shows it, publication pages too, where nothing can be restored.
export const CONVERTED_SOURCE_NOTE =
  "The charts in this version are shown converted. This is not the stored text, and its chart references do not work when pasted elsewhere.";

/** What the source of a converted version, or a comparison of one, is: above its text. */
export function ConvertedSourceNote({ className }: { className?: string }) {
  return (
    <Text variant="meta" tone="muted" role="note" className={className}>
      {CONVERTED_SOURCE_NOTE}
    </Text>
  );
}
