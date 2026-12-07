/**
 * DG-562: when the parts of a combined chart share one colour per series, and which colours.
 * React free, no DOM.
 *
 * The colours are linked when the chart has 2 to 12 series (the theme has twelve chart colours)
 * and a reader has to match a series from one part to another: at least two chart parts are
 * coloured by series, or one is and a key figure is about one named series (`latest`, `change`,
 * `peak`, `total`). A chart part is coloured by series when its form draws each series in a
 * colour of its own and no drawing option colours it by a column instead. Every other chart
 * keeps its look.
 *
 * Exports: `LINKED_SERIES_MAX`, `partColouredBySeries(chart, part)`, `linkedSeries(chart)`.
 */
import { SERIES_FIGURE_VALUES, chartForm } from "../spec/chart-schema.mjs";
import { chartSeries } from "../spec/chart-values.mjs";
import { designSpec } from "./chart-design-options.mjs";

/** The theme's chart colours: past them a colour would stand for two series. */
export const LINKED_SERIES_MAX = 12;

/** The library types that draw each series in a colour of its own. */
const SERIES_COLOURED = Object.freeze([
  "line",
  "area",
  "stream",
  "bar",
  "scatter",
  "radar",
]);

/** Whether a chart part draws each series in a colour of its own. */
export function partColouredBySeries(chart, part) {
  const form = part.form ?? chart.form;
  if (!SERIES_COLOURED.includes(chartForm(form)?.draws ?? "")) return false;
  // A part with a form of its own draws without the chart's drawing options (`partChart`).
  return form !== chart.form || designSpec(chart).colorBy === undefined;
}

/**
 * The series of a chart whose parts share their colours: `key`, `name` and `color` in the order
 * of the data; null when the colours are not linked.
 */
export function linkedSeries(chart) {
  const coloured = chart.parts.filter(
    (part) => part.kind === "chart" && partColouredBySeries(chart, part),
  ).length;
  const named = chart.parts.some(
    (part) =>
      part.kind === "figure" && SERIES_FIGURE_VALUES.includes(part.value),
  );
  if (coloured === 0 || (coloured === 1 && !named)) return null;
  const series = chartSeries(chart);
  if (series.length < 2 || series.length > LINKED_SERIES_MAX) return null;
  return series.map((item, index) => ({
    key: item.key,
    name: item.name,
    color: `var(--chart-${index + 1})`,
  }));
}
