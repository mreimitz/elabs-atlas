/**
 * DG-591: one table as CSV: UTF-8 with a byte order mark, comma separated, CRLF lines, dates as
 * YYYY-MM-DD and plain numbers. No totals line and no "as of" line: other programs read it.
 *
 * Answers to a form are typed by strangers, so no text may run as a formula. A text (cell or
 * column label) that starts with = + - @, a tab, a return or a line feed gets an apostrophe in
 * front. An Excel whose list separator is ";" (Swiss and German settings) takes a quote in the
 * middle of a line for a letter, so it also cuts a text at ";" and at line breaks. Therefore,
 * inside a text too, the apostrophe stands after every ";", tab, line feed and return that is
 * followed by = @ + or - (quotes in between do not help), whatever comes next: such a cell does
 * not end where our text ends, it runs on into the next field. So every line of a list "- one"
 * gets one. Numbers, and a text that is only a signed number, stay as they are.
 */
import {
  cellText,
  type DownloadPlan,
  type DownloadRows,
  type DownloadValue,
} from "./download-model";

const RUNS = /^[=+\-@\t\r\n＝＋－＠]/;
const SIGNED_NUMBER = /^[+-]\d+([.,]\d+)?$/;
/** The places inside a text where a ";" Excel would start a cell that runs. */
const RUNS_INSIDE = /(?<=[;\t\n\r])(?="*[=@+\-＝＠＋－])/g;

/** A text no spreadsheet takes for a formula. */
export const safeText = (text: string): string => {
  const inside = text.replace(RUNS_INSIDE, "'");
  return RUNS.test(text) && !SIGNED_NUMBER.test(text) ? `'${inside}` : inside;
};

const quoted = (text: string): string =>
  /[",;\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

const field = (value: DownloadValue): string =>
  quoted(
    typeof value === "number" ? cellText(value) : safeText(cellText(value)),
  );

export function buildCsv(plan: DownloadPlan, rows: DownloadRows): Blob {
  const [table, ...more] = plan.tables;
  if (!table || more.length > 0) throw new Error("A CSV file holds one table.");
  // A lone empty field is written as "", or the line would be read as no row.
  const line = ([first = "", second, ...rest]: string[]) => {
    // A ";" Excel with a decimal comma reads `-3,1+cmd|…` as one formula. A quote right after the
    // comma stops it, since a number directly followed by a text is no formula; a program that
    // splits at commas reads the same value.
    const runsOn = /^"?[+-]/.test(first) && !(second ?? "").startsWith('"');
    const fields =
      second === undefined
        ? [first]
        : [first, runsOn ? `"${second}"` : second, ...rest];
    return `${fields.join(",") || '""'}\r\n`;
  };
  const lines = [
    "\uFEFF",
    line(table.columns.map((c) => quoted(safeText(c.label)))),
  ];
  for (const row of rows[table.id] ?? [])
    lines.push(
      line(
        table.columns.map((c) =>
          // Own cells only: a column may be keyed "constructor" or "toString".
          field(Object.hasOwn(row.cells, c.key) ? row.cells[c.key] : undefined),
        ),
      ),
    );
  return new Blob(lines, { type: "text/csv;charset=utf-8" });
}
