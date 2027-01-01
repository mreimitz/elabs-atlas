/**
 * DG-560: what the offline page of a chart holds. The chart is written from its parsed source, so
 * an author's YAML comments never reach the file; a computed column stays its formula. The
 * exporter and the page both read it through `readChartSnapshot`.
 *
 * DG-566: a filled map's page also holds the one border layer it draws (`borders`), and nothing
 * else of the boundary files; a map whose layer is not served is written without it and says so.
 */
import { chartFailure } from "../chart/chart-unloaded";
import type { MapBoundaryLayer } from "../geography/map-boundaries.mjs";
import { MAP_FORM, normalMap } from "../spec/chart-map.mjs";
import { chartSource, readChart, type Chart } from "../spec/chart-source.mjs";
import { schemeOf } from "../themes/app-theme";
import { MAX_SNAPSHOT_BYTES } from "./snapshot-json";

export interface ChartSnapshot {
  readonly version: 1;
  readonly kind: "chart";
  /** The stored theme name, as the page's `data-theme` carries it. */
  readonly theme: string;
  readonly chart: Record<string, unknown>;
  /** DG-566: the border layer a filled map draws, under the name the map gives it. */
  readonly borders?: {
    readonly layer: string;
    readonly collection: MapBoundaryLayer;
  };
}

/** DG-566: the border layer a chart draws: a filled map's, or none. */
export const chartBorderLayer = (chart: Chart): string | null =>
  chart.form === MAP_FORM ? (chart.map?.layer ?? normalMap().layer) : null;

const UNSUPPORTED = "This published chart uses an unsupported version.";
const KEYS = new Set(["version", "kind", "theme", "chart", "borders"]);

export const chartSnapshot = (
  chart: Chart,
  theme: string,
  borders?: MapBoundaryLayer | null,
): ChartSnapshot => {
  const layer = chartBorderLayer(chart);
  return {
    version: 1,
    kind: "chart",
    theme,
    chart: chartSource(chart),
    ...(layer && borders ? { borders: { layer, collection: borders } } : {}),
  };
};

/** The borders a snapshot carries: one FeatureCollection, for the layer its map names. */
function readBorders(
  value: unknown,
  chart: Chart,
): ChartSnapshot["borders"] | null {
  if (value === undefined) return null;
  const borders = value as Partial<NonNullable<ChartSnapshot["borders"]>>;
  const collection = borders?.collection as
    { type?: unknown; features?: unknown } | undefined;
  if (
    !borders ||
    typeof borders !== "object" ||
    Object.keys(borders).some(
      (key) => key !== "layer" && key !== "collection",
    ) ||
    borders.layer !== chartBorderLayer(chart) ||
    collection?.type !== "FeatureCollection" ||
    !Array.isArray(collection.features)
  )
    throw new Error(UNSUPPORTED);
  return borders as NonNullable<ChartSnapshot["borders"]>;
}

/** The theme and the chart of a snapshot's JSON; throws what is wrong, in words. */
export function readChartSnapshot(source: string | null | undefined): {
  theme: string;
  chart: Chart;
  borders: ChartSnapshot["borders"] | null;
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
  if (!chart) throw new Error(chartFailure(diagnostics) ?? UNSUPPORTED);
  return {
    theme: value.theme,
    chart,
    borders: readBorders(value.borders, chart),
  };
}
