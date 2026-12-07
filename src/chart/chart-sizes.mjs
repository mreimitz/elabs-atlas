/**
 * DG-562: a drawn chart in a narrow place. Pure and React free: the sheet's model, the editor
 * and the edits read the same arrangement from here.
 *
 * The chart follows the width it is given, not the screen: `sheetWidthFor(pixels)`, and
 * `followWidth(last, pixels)` for a sheet whose width changes.
 *
 * At a narrow size the rows of the wide page (`partRows`) stay together and are arranged by
 * fixed rules, unless the chart says otherwise for that size (docs/chart-format.md, "sizes"):
 * - in a text column a row of key figures and small charts stays as it is; a chart and a text
 *   take the whole row, and the figures or small charts that stood beside them one of their own;
 * - on a phone the key figures that stand together in a row sit two in a row (an odd last one
 *   takes the whole row), and everything else is stacked.
 *
 * Exports
 * - `sizeRows(chart, size)` the rows in the order of that size: `{ parts, hidden, fit, automatic }`.
 *   `hidden`: no part of it shows there. `fit`: `beside`, `stacked`, or null where the rule
 *   decides. `automatic`: what the rule does, `beside`, `pairs` (two in a row) or `stacked`.
 * - `sizeLayout(chart, size)` the parts drawn, in order: `{ part, span, start }`, `span` of
 *   twelve columns, `start` for the first part of each later row of a narrow size.
 * - `sizeAdjusted(chart, size)` whether the size differs from the automatic arrangement.
 */
import {
  CHART_SIZES,
  PART_COLUMNS,
  SMALL_CHART_WIDTHS,
  partRows,
} from "../spec/chart-schema.mjs";

/** The narrowest a sheet is drawn as the full page and as a text column, in pixels. */
export const SHEET_MIN_WIDTHS = Object.freeze({ full: 760, column: 560 });
/** How far the width has to move from where the size was chosen: more than a scrollbar. */
const HOLD = 24;

/** The size a sheet is drawn at in `pixels`, its whole width; unknown: the full page. */
export function sheetWidthFor(pixels) {
  if (!(pixels > 0) || pixels >= SHEET_MIN_WIDTHS.full) return "full";
  return pixels >= SHEET_MIN_WIDTHS.column ? "column" : "phone";
}

/**
 * The size of a sheet that is measured again and again: `{ size, at }`, the size and the width
 * it was chosen at. A width near that one keeps the size, so a scrollbar that comes with one
 * size and goes with the other cannot make the sheet flip between them. A sheet that is not
 * laid out (no width) keeps what it had; null before the first width.
 */
export function followWidth(last, pixels) {
  if (!(pixels > 0)) return last;
  const size = sheetWidthFor(pixels);
  if (last && (size === last.size || Math.abs(pixels - last.at) < HOLD))
    return last;
  return { size, at: pixels };
}

const narrow = (size) => CHART_SIZES.includes(size);
const shownAt = (part, size) => !narrow(size) || part[size] !== "hide";
const isFigure = (part) => part.kind === "figure";
const keepsWidth = (part) =>
  isFigure(part) ||
  (part.kind === "chart" && SMALL_CHART_WIDTHS.includes(part.width));
const columnsOf = (part) => PART_COLUMNS[part.width] ?? 12;
const total = (parts) => parts.reduce((sum, part) => sum + columnsOf(part), 0);

/** The rows of the wide page in the order of a size: each ranks by its first listed part. */
function inOrder(rows, order) {
  const rank = (row) => {
    const places = row
      .map((part) => order.indexOf(part.id))
      .filter((at) => at >= 0);
    return places.length > 0 ? Math.min(...places) : null;
  };
  const out = rows
    .filter((row) => rank(row) !== null)
    .sort((a, b) => rank(a) - rank(b));
  // A row the list does not name follows the row it follows on the wide page.
  for (const [index, row] of rows.entries())
    if (rank(row) === null)
      out.splice(index === 0 ? 0 : out.indexOf(rows[index - 1]) + 1, 0, row);
  return out;
}

/** What is set for a row: the first of its parts named in either list decides. */
function fitOf(row, lists) {
  if (row.length < 2) return null;
  for (const part of row) {
    if (lists.beside?.includes(part.id)) return "beside";
    if (lists.stacked?.includes(part.id)) return "stacked";
  }
  return null;
}

/** Parts that stand next to each other in a row and are alike, as runs. */
function runs(shown, alike) {
  const out = [];
  for (const part of shown) {
    const last = out.at(-1);
    if (last && alike(part) && alike(last[0])) last.push(part);
    else out.push([part]);
  }
  return out;
}

function automaticFit(shown, size) {
  if (!narrow(size)) return "beside";
  const alike = size === "phone" ? isFigure : keepsWidth;
  if (!runs(shown, alike).some((run) => run.length > 1)) return "stacked";
  return size === "phone" ? "pairs" : "beside";
}

export function sizeRows(chart, size) {
  const lists = (narrow(size) && chart.sizes?.[size]) || {};
  return inOrder(partRows(chart.parts), lists.order ?? []).map((parts) => ({
    parts,
    hidden: !parts.some((part) => shownAt(part, size)),
    fit: fitOf(parts, lists),
    automatic: automaticFit(
      parts.filter((part) => shownAt(part, size)),
      size,
    ),
  }));
}

/** The columns of parts side by side that together fill `room` of the twelve. */
function besideSpans(shown, room) {
  const own = total(shown);
  let used = 0;
  let given = 0;
  return shown.map((part) => {
    used += columnsOf(part);
    const span = Math.round((used * room) / own) - given;
    given += span;
    return span;
  });
}

const pairSpans = (run) =>
  run.map((_, at) => (at === run.length - 1 && at % 2 === 0 ? 12 : 6));

function spansOf(row, shown, size) {
  // With a part left out, the others fill what the row filled.
  if (!narrow(size) || row.fit === "beside")
    return besideSpans(shown, total(row.parts));
  if (row.fit === "stacked") return shown.map(() => 12);
  if (size === "phone") return runs(shown, isFigure).flatMap(pairSpans);
  if (row.parts.every(keepsWidth)) return besideSpans(shown, total(row.parts));
  // Beside a large chart or a text, which take the row: what stood together fills one of its own.
  return runs(shown, keepsWidth).flatMap((run) => besideSpans(run, 12));
}

export function sizeLayout(chart, size) {
  const out = [];
  for (const row of sizeRows(chart, size)) {
    const shown = row.parts.filter((part) => shownAt(part, size));
    const spans = spansOf(row, shown, size);
    for (const [at, part] of shown.entries())
      out.push({
        part,
        span: spans[at],
        start: narrow(size) && at === 0 && out.length > 0,
      });
  }
  return out;
}

export function sizeAdjusted(chart, size) {
  if (!narrow(size)) return false;
  const rows = sizeRows(chart, size);
  const order = rows.flatMap((row) => row.parts);
  return (
    rows.some((row) => row.fit !== null) ||
    chart.parts.some(
      (part, at) => part.id !== order[at].id || !shownAt(part, size),
    )
  );
}
