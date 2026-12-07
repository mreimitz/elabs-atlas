/**
 * DG-560: what the offline page of a chart holds. The chart is written from its parsed source, so
 * an author's YAML comments never reach the file; a computed column stays its formula. The
 * exporter and the page both read it through `readChartSnapshot`.
 */
import { chartSource, readChart, type Chart } from "../spec/chart-source.mjs";
import { schemeOf } from "../themes/app-theme";
import { MAX_SNAPSHOT_BYTES } from "./snapshot-json";

export interface ChartSnapshot {
  readonly version: 1;
  readonly kind: "chart";
  /** The stored theme name, as the page's `data-theme` carries it. */
  readonly theme: string;
  readonly chart: Record<string, unknown>;
}

const UNSUPPORTED = "This published chart uses an unsupported version.";
const KEYS = new Set(["version", "kind", "theme", "chart"]);

export const chartSnapshot = (chart: Chart, theme: string): ChartSnapshot => ({
  version: 1,
  kind: "chart",
  theme,
  chart: chartSource(chart),
});

/** The theme and the chart of a snapshot's JSON; throws what is wrong, in words. */
export function readChartSnapshot(source: string | null | undefined): {
  theme: string;
  chart: Chart;
} {
  if (!source || source.length > MAX_SNAPSHOT_BYTES)
    throw new Error("The published chart is missing or too large.");
  const value = JSON.parse(source) as Partial<ChartSnapshot> | null;
  if (
    value?.version !== 1 ||
    value.kind !== "chart" ||
    Object.keys(value).some((key) => !KEYS.has(key)) ||
    typeof value.theme !== "string" ||
    !schemeOf(value.theme)
  )
    throw new Error(UNSUPPORTED);
  // JSON is YAML. Its size is bounded above; quoted, a chart is longer than in its own source.
  const { chart, diagnostics } = readChart(JSON.stringify(value.chart), {
    maxBytes: Infinity,
  });
  if (!chart) throw new Error(diagnostics[0]?.message ?? UNSUPPORTED);
  return { theme: value.theme, chart };
}
