/**
 * DG-562: the frame of a chart, shared by the chart sheet, the card sheet and the editor: what
 * each frame text is called, which are hidden, and the chart's data as a CSV file for the data
 * download. React free.
 */
import { FRAME_TEXTS } from "../spec/chart-schema.mjs";

/** What each frame text is called where it is switched, in the order of `FRAME_TEXTS`. */
export const FRAME_TEXT_LABELS = Object.freeze({
  headline: "Headline",
  subheader: "Subheader",
  note: "Note",
  source: "Source line",
  byline: "Byline",
  download: "Data download",
  logo: "Logo",
});

/** The frame texts the chart has switched off, in the order of `FRAME_TEXTS`. */
export function hiddenFrameTexts(chart) {
  return FRAME_TEXTS.filter(
    (slot) => chart.text?.[slot] && chart.text[slot].show === false,
  );
}

/**
 * A cell as CSV: quoted when it holds a comma, a quote or a line break. A text that a
 * spreadsheet would read as a formula (it starts with =, +, -, @, a tab or a carriage return)
 * gets a leading apostrophe, so opening the download never runs it.
 */
function csvCell(value) {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The chart's data as CSV: a header row of the column labels (with the unit), then the rows. */
export function chartDataCsv(chart) {
  const { columns, rows } = chart.data;
  const head = columns.map((column) =>
    csvCell(column.unit ? `${column.label} (${column.unit})` : column.label),
  );
  return [
    head,
    ...rows.map((row) => columns.map((_, index) => csvCell(row[index]))),
  ]
    .map((line) => line.join(","))
    .join("\r\n");
}

/** The name of the downloaded file: the chart's name in plain letters, then `.csv`. */
export function chartDataFileName(chart) {
  const base = String(chart.title ?? "")
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 60);
  return `${base || "chart-data"}.csv`;
}

/** The byte order mark that tells a spreadsheet the file is UTF-8. */
const BOM = String.fromCharCode(0xfeff);

/** The data download as a link target: the CSV in a `data:` address, no server involved. */
export const chartDataHref = (chart) =>
  `data:text/csv;charset=utf-8,${encodeURIComponent(BOM + chartDataCsv(chart))}`;
