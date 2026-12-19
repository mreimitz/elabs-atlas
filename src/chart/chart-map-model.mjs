/**
 * DG-566: what a filled map draws, before its border layer is known. Pure and React free: the
 * sheet (chart-map-view.tsx) loads the layer the map names, matches the rows to its regions and
 * hands both to the chart library's `ChoroplethChart`.
 *
 * - One row per region: the place column names it (a code or a name; src/geography matches
 *   them), the first value column colours it, the map's `symbols` column sizes a symbol on it.
 * - The scale: `steps` classes of equal width, the author's `breaks`, or a continuous ramp.
 * - The key sits beside the map, below it on a phone and in a text column. A region without data
 *   is a flat muted grey (chart-map-view.tsx).
 * - What the emphasis sets apart (a picked place, or the place a rule finds) is striped; on a
 *   walkthrough step the map also zooms to it.
 * - A note (`at.x`, the region) is drawn at a point inside its region; on a phone the library
 *   numbers it and lists it under the map.
 *
 * Exports
 * - `mapDrawing(chart, { size?, step? })`: the drawing, every text written.
 * - `mapRowValues(chart)`: the place of every data row, for matching.
 */
import { normalMap } from "../spec/chart-map.mjs";
import { chartWords, sayChart } from "../spec/chart-language.mjs";
import {
  computeChartValues,
  decimalsOf,
  formatChartNumber,
  formatChartX,
  resolveChartState,
  windowChart,
  xWriting,
} from "../spec/chart-values.mjs";

const finite = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const withUnit = (text, unit) => (unit ? `${text} ${unit}` : text);

const columnAt = (chart, key) =>
  key === null || key === undefined
    ? -1
    : chart.data.columns.findIndex((column) => column.key === key);

/** The place of every data row, in row order, as the matching reads it. */
export function mapRowValues(chart) {
  const at = columnAt(chart, chart.encoding.x);
  return chart.data.rows.map((row) => (at < 0 ? null : (row[at] ?? null)));
}

/** The places the emphasis of `step` sets apart: picked x values, or those a rule finds. */
function apartPlaces(chart, step) {
  const { emphasis } = resolveChartState(chart, step);
  const places = new Set();
  if (emphasis.mode === "pick")
    for (const pick of emphasis.picks ?? [])
      if (pick.x !== null && pick.x !== undefined) places.add(pick.x);
  if (emphasis.mode === "rule")
    for (const mark of computeChartValues(chart, { step }).emphasis.marks)
      places.add(mark.x);
  return places;
}

/** The scale as the library's colour scale spec reads it. */
function scaleOf(map) {
  if (map.scale === "continuous") return { type: "continuous" };
  if (map.breaks)
    return { type: "stepped", method: "custom", breaks: [...map.breaks] };
  return { type: "stepped", steps: map.steps };
}

export function mapDrawing(whole, options = {}) {
  const chart = windowChart(whole);
  const size = options.size ?? "full";
  const step = options.step ?? null;
  const map = chart.map ?? normalMap();
  const words = chartWords(chart.language);
  const { columns } = chart.data;
  const xAt = columnAt(chart, chart.encoding.x);
  const valueKey = chart.encoding.y[0] ?? null;
  const yAt = columnAt(chart, valueKey);
  const symbolAt = columnAt(chart, map.symbols);
  const valueColumn = columns[yAt] ?? null;
  const symbolColumn = columns[symbolAt] ?? null;

  const writingOf = (column, at) => {
    let decimals = 0;
    for (const row of chart.data.rows) {
      const value = finite(row[at]);
      if (value !== null) decimals = Math.max(decimals, decimalsOf(value));
    }
    return {
      decimals,
      ...(column?.format ? { format: column.format } : {}),
      ...(chart.language ? { language: chart.language } : {}),
    };
  };
  const valueWriting = writingOf(valueColumn, yAt);
  const symbolWriting = writingOf(symbolColumn, symbolAt);
  const written = (value, writing, column) =>
    value === null
      ? ""
      : withUnit(formatChartNumber(value, writing), column?.unit ?? null);

  const apart = apartPlaces(chart, step);
  const xType = columns[xAt]?.type;
  const names = xWriting(chart);
  const rows = [];
  chart.data.rows.forEach((row, index) => {
    const place = xAt < 0 ? null : (row[xAt] ?? null);
    if (place === null || String(place).trim() === "") return;
    const value = yAt < 0 ? null : finite(row[yAt]);
    const symbol = symbolAt < 0 ? null : finite(row[symbolAt]);
    rows.push({
      row: index,
      place,
      name: formatChartX(place, xType, names),
      value,
      valueText: written(value, valueWriting, valueColumn),
      symbol,
      symbolText: written(symbol, symbolWriting, symbolColumn),
      setApart: apart.has(place),
    });
  });

  const notes = resolveChartState(chart, step)
    .marks.filter((mark) => mark.kind === "note")
    .map((mark) => ({ id: mark.id, place: mark.at.x, text: mark.text }));

  const narrow = size === "phone" || size === "column";
  const valueLabel = valueColumn?.label ?? valueKey ?? "";
  const described = rows
    .filter((row) => row.value !== null)
    .map((row) => `${row.name}: ${row.valueText}`);
  return {
    layer: map.layer,
    edition: map.edition,
    size,
    scale: scaleOf(map),
    legend: {
      title: valueLabel,
      position: narrow ? "below" : "bottom-left",
    },
    labels: map.labels === "auto",
    inset: map.inset === "locator",
    fit: map.fit,
    // A walkthrough step that sets places apart frames them (DG-566 milestone).
    zoomTo: step !== null && apart.size > 0 ? [...apart] : null,
    symbols: symbolColumn
      ? { label: symbolColumn.label ?? symbolColumn.key }
      : null,
    valueLabel,
    rows,
    notes,
    unavailable: words.mapBorders,
    // The owner's condition for shipping borders (2026-12-18): every map names their source and
    // viewpoint; `{source}` and `{viewpoint}` come from the border file itself.
    borderSource: words.mapBorderSource,
    // The key names the stripes on what the emphasis sets apart.
    apartLabel:
      words.emphasised.charAt(0).toUpperCase() + words.emphasised.slice(1),
    description: [
      sayChart(words.mapRegions, { count: rows.length }),
      ...described,
    ].join(". "),
  };
}
