/**
 * DG-562: the frame of a chart, shared by the chart sheet, the card sheet and the editor: what
 * each frame text is called, which are hidden, and the chart's data as a CSV file for the data
 * download and as the reader's table (DG-554). React free.
 */
import { FRAME_TEXTS } from "../spec/chart-schema.mjs";
import { formatChartX } from "../spec/chart-values.mjs";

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

const labelWithUnit = (column) =>
  column.unit ? `${column.label} (${column.unit})` : column.label;

/** The chart's data as CSV: a header row of the column labels (with the unit), then the rows. */
export function chartDataCsv(chart) {
  const { columns, rows } = chart.data;
  const head = columns.map((column) => csvCell(labelWithUnit(column)));
  return [
    head,
    ...rows.map((row) => columns.map((_, index) => csvCell(row[index]))),
  ]
    .map((line) => line.join(","))
    .join("\r\n");
}

/** A number's digits as written, apart from its sign; `1e-7` and the like stay as they are. */
const digitsOf = (number) => String(number).replace(/^-/, "");
const decimalsOf = (digits) =>
  digits.includes("e") ? 0 : (digits.split(".")[1]?.length ?? 0);

/**
 * The chart's data as a reader's table: every column and row of the download, a date as the
 * chart writes it. A number keeps every digit it has (a figure on the chart may round, the table
 * is where it is looked up); zeros fill a column up to its longest, so the decimals line up. An
 * empty cell is a gap and stays empty. `rowHeader` is the column the rows are named by.
 */
export function chartDataTable(chart) {
  const { columns, rows } = chart.data;
  const longest = columns.map((column, at) =>
    column.type === "number"
      ? rows.reduce(
          (most, row) =>
            typeof row[at] === "number"
              ? Math.max(most, decimalsOf(digitsOf(row[at])))
              : most,
          0,
        )
      : 0,
  );
  const cell = (value, at) => {
    if (value === null || value === undefined) return "";
    if (typeof value !== "number") return formatChartX(value, columns[at].type);
    const digits = digitsOf(value);
    const missing = digits.includes("e") ? 0 : longest[at] - decimalsOf(digits);
    const filled =
      missing > 0
        ? `${digits}${digits.includes(".") ? "" : "."}${"0".repeat(missing)}`
        : digits;
    return value < 0 ? `\u2212${filled}` : filled;
  };
  return {
    columns: columns.map((column) => ({
      key: column.key,
      label: labelWithUnit(column),
      numeric: column.type === "number",
      oneLine: column.type !== "text",
      rowHeader: column.key === chart.encoding.x,
    })),
    rows: rows.map((row) => columns.map((_, at) => cell(row[at], at))),
  };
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
