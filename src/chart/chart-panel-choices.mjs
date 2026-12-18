/**
 * DG-563: what the chart editor's Panels section offers. A chart is split into small panels by
 * series or by a text column; splitting by the column that already names the series is the same
 * as splitting by series, so it is offered once, as "Each series". A grey baseline is offered
 * where the form draws one and the panels are split by series; a panel title is filled from the
 * first panel's own values. React free.
 */
import { drawsBaseline } from "../spec/chart-schema.mjs";
import { chartPanels, chartSeries } from "../spec/chart-values.mjs";

/** The choice for one chart without panels. */
export const PANELS_NONE = "__none__";
/** The choice for one panel per series (`panels.by` null). */
export const PANELS_BY_SERIES = "__series__";
/** The baseline choice for no baseline. */
export const BASELINE_NONE = "__none__";

/** Whether the chart's panels, if any, hold one series each. */
export function splitBySeries(chart) {
  const by = chart.panels?.by ?? null;
  return (
    chart.panels !== null &&
    (by === null || (chart.encoding.series ?? null) === by)
  );
}

/**
 * The "One small chart per" choices and the one chosen. "Each series" is offered when the chart
 * draws more than one series, or when it is chosen already; the series column is not offered
 * again under its own name.
 */
export function panelSplitChoices(chart) {
  const seriesColumn = chart.encoding.series ?? null;
  const several = chartSeries(chart).length > 1;
  const value = !chart.panels
    ? PANELS_NONE
    : splitBySeries(chart)
      ? PANELS_BY_SERIES
      : chart.panels.by;
  const choices = [{ value: PANELS_NONE, label: "None, one chart" }];
  if (several || value === PANELS_BY_SERIES)
    choices.push({ value: PANELS_BY_SERIES, label: "Each series" });
  for (const column of chart.data.columns)
    if (column.type === "text" && column.key !== seriesColumn)
      choices.push({ value: column.key, label: column.label });
  return { value, choices };
}

/** The `setPanels` argument a split choice makes: no panels, by series, or by a column. */
export function panelSplitPatch(value) {
  if (value === PANELS_NONE) return null;
  return { by: value === PANELS_BY_SERIES ? null : value };
}

/**
 * The series a baseline may be, each with its name; empty where no baseline is offered: the form
 * draws none (a pie, a stacked form) or the panels are not split by series.
 */
export function baselineChoices(chart) {
  if (!drawsBaseline(chart.form) || !splitBySeries(chart)) return [];
  return chartSeries(chart).map((item) => ({
    value: item.key,
    label: String(item.name),
  }));
}

/**
 * The first panel, whose values the panel title's menu shows: its key and the name its title
 * gives it (a series of wide data is named by its column's label). Null without panels.
 */
export function firstPanel(chart) {
  const [key] = chartPanels(chart);
  if (key === undefined) return null;
  const byColumn = chart.data.columns.some(
    (column) => column.key === chart.panels?.by,
  );
  const series = byColumn
    ? null
    : chartSeries(chart).find((item) => item.key === key);
  return { key, name: String(series?.name ?? key) };
}
