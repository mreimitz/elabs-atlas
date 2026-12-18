/**
 * DG-560: a chart as one offline page. Its viewer is a template of its own
 * (`/viewer.chart.json`, `scripts/build-viewer.mjs`), so a diagram's page carries no chart code
 * and a chart's page no canvas.
 */
import {
  loadMapBoundaries,
  type MapBoundaryLayer,
} from "../geography/map-boundaries.mjs";
import type { OrganizationNames } from "../pack/runtime-organization";
import type { Chart } from "../spec/chart-source.mjs";
import {
  chartBorderLayer,
  chartSnapshot,
  readChartSnapshot,
} from "./chart-snapshot";
import { offlinePage } from "./page";

export interface ChartViewerTemplate {
  readonly code: string;
  readonly css: string;
}

const FAILED = "The offline page could not be built. Try exporting again.";

export async function fetchChartTemplate(
  load: (url: string) => Promise<Response> = (url) => fetch(url),
): Promise<ChartViewerTemplate> {
  const response = await load("/viewer.chart.json");
  if (!response.ok) throw new Error(FAILED);
  const { code, css } = (await response.json()) as Partial<ChartViewerTemplate>;
  if (typeof code !== "string" || typeof css !== "string")
    throw new Error(FAILED);
  return { code, css };
}

/**
 * `theme`: the stored theme name the page is drawn in. DG-566: a filled map's page carries the one
 * border layer it draws (`loadBorders` fetches it); a layer that is not served is left out and the
 * page says the borders are not available yet.
 */
export async function chartHtml(
  chart: Chart,
  theme: string,
  template: ChartViewerTemplate,
  title: string,
  organization?: OrganizationNames,
  loadBorders: (
    layer: string,
  ) => Promise<MapBoundaryLayer | null> = loadMapBoundaries,
): Promise<string> {
  const layer = chartBorderLayer(chart);
  const borders = layer ? await loadBorders(layer) : null;
  const snapshot = chartSnapshot(chart, theme, borders);
  // The page refuses what this refuses: better now than in the reader's hands.
  readChartSnapshot(JSON.stringify(snapshot));
  return offlinePage({
    snapshot,
    script: template.code,
    css: template.css,
    title,
    organization,
  });
}
