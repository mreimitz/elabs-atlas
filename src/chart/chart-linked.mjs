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
 * DG-556: the names of the series in a text, so that they can be written in their colours.
 *
 * Exports: `LINKED_SERIES_MAX`, `partColouredBySeries(chart, part)`, `linkedSeries(chart)`,
 * `seriesNameRuns(text, names)`.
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

/**
 * The text in runs, `{ text, name }`: `name` is the series name the run is, null for the text
 * between. A name is found as a whole word and as it is written; where two begin at the same place
 * the longer one is taken. A name of one letter is left alone: it is also an ordinary word.
 */
export function seriesNameRuns(text, names) {
  const known = names
    .map((name) => name.trim())
    .filter((name) => name.length > 1)
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (known.length === 0) return [{ text, name: null }];
  const found = new RegExp(
    `(?<![\\p{L}\\p{N}_])(?:${known.join("|")})(?![\\p{L}\\p{N}_])`,
    "gu",
  );
  const runs = [];
  let end = 0;
  for (const match of text.matchAll(found)) {
    if (match.index > end)
      runs.push({ text: text.slice(end, match.index), name: null });
    runs.push({ text: match[0], name: match[0] });
    end = match.index + match[0].length;
  }
  if (end < text.length) runs.push({ text: text.slice(end), name: null });
  return runs;
}
