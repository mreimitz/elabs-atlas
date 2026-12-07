/**
 * DG-559 milestone 1: a CSV or Excel file as a chart's data. React free, no DOM: the Data view
 * (chart-editor-upload.tsx) reads a file's bytes and calls these.
 *
 * - `readUploadFile(name, bytes)`: the file as sheets of text cells. A ZIP is read as an Excel
 *   workbook (chart-xlsx.mjs); an old binary Excel file (.xls) and an OpenDocument sheet are
 *   refused with a plain sentence; anything else is text: UTF-8 (a BOM is dropped), UTF-16 with
 *   a BOM, or Windows-1252 when it is not UTF-8. The separator is found from the first lines
 *   (comma, semicolon or tab; a first line `sep=;` names it); quoted fields hold separators,
 *   line breaks and `""`. The separator suggests the decimal mark (a comma with a semicolon);
 *   `detectDecimal` says the values themselves may say otherwise.
 * - `buildTable(grid, options)`: one sheet as the chart's typed table and a report. Empty rows
 *   and columns are skipped, short lines above the table (a title) too; the first row names
 *   the columns unless it reads as data (`header: "auto"`), or as the author says. Numbers lose
 *   their grouping marks and take a decimal point. Which mark is the decimal one is read from
 *   the values: a value that can be read one way only (`0.125`, `6,5`, `1.234,5`) is read that
 *   way, and one that can be read two ways (`1.250`) as its column's other values, else as the
 *   whole table's, else as the separator suggests. Columns past `CHART_LIMITS.columns`, rows past
 *   `CHART_LIMITS.rows` are skipped and texts are cut to their limit, each counted. The table is
 *   typed as pasted cells are (`parsePastedTable`).
 * - `uploadData(chart, table)`: the chart on the new table, in one edit. A column whose label
 *   matches an old column's (case and spaces aside) keeps that column's key, so what the chart
 *   draws from it stays; the parts of the old encoding whose columns remain are kept.
 * - `uploadReportLines(report)`: the report in words.
 */
import { CHART_LIMITS, COLUMN_KEY_PATTERN } from "../spec/chart-schema.mjs";
import { serializeChart } from "../spec/chart-source.mjs";
import { parsePastedTable, replaceData, setEncoding } from "./chart-edit.mjs";
import { plainNumber, readXlsx } from "./chart-xlsx.mjs";

/** The largest file the Data view reads. */
export const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
/** The file picker's filter. */
export const UPLOAD_ACCEPT =
  ".csv,.tsv,.txt,.xlsx,.xlsm,text/csv,text/tab-separated-values,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Lines with one value above the table that are skipped as its title, at most. */
const TITLE_LINES = 5;

const SEPARATORS = Object.freeze({
  ",": "comma",
  ";": "semicolon",
  "\t": "tab",
});

const count = (value) => value.toLocaleString("en-US");
const plural = (value, one, many = `${one}s`) =>
  `${count(value)} ${value === 1 ? one : many}`;

// ---------------------------------------------------------------- text

/** The text of a file's bytes and the encoding it was read in. */
export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return {
      text: new TextDecoder("utf-16le").decode(bytes),
      encoding: "UTF-16",
    };
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return {
      text: new TextDecoder("utf-16be").decode(bytes),
      encoding: "UTF-16",
    };
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: text.replace(/^\uFEFF/, ""), encoding: "UTF-8" };
  } catch {
    return {
      text: new TextDecoder("windows-1252").decode(bytes),
      encoding: "Windows-1252",
    };
  }
}

/**
 * Records of separated text: a quoted field may hold the separator, line breaks and `""`; a
 * quote inside an unquoted field is kept as it is. Stops after `limit` records.
 */
export function parseDelimited(text, separator, limit = Infinity) {
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;
  let started = false;
  const endField = () => {
    record.push(field);
    field = "";
    started = false;
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };
  for (let at = 0; at < text.length && records.length < limit; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === '"') {
        if (text[at + 1] === '"') {
          field += '"';
          at += 1;
        } else quoted = false;
      } else field += char;
    } else if (char === '"' && !started && field === "") {
      quoted = true;
      started = true;
    } else if (char === separator) endField();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at += 1;
      endRecord();
    } else {
      field += char;
      started = true;
    }
  }
  if (records.length < limit && (field !== "" || record.length > 0 || started))
    endRecord();
  return records;
}

/**
 * The separator of a text: the one that splits the first lines into the same number of
 * fields, more than one, most often; a first line `sep=X` names it.
 */
export function detectSeparator(text) {
  const named = /^sep=(.)\r?\n/i.exec(text);
  if (named && named[1] && named[1] in SEPARATORS)
    return { separator: named[1], named: true };
  let best = { separator: ",", score: -1 };
  for (const separator of Object.keys(SEPARATORS)) {
    const records = parseDelimited(text, separator, 30).filter((record) =>
      record.some((field) => field.trim() !== ""),
    );
    const widths = new Map();
    for (const record of records)
      widths.set(record.length, (widths.get(record.length) ?? 0) + 1);
    let score = 0;
    for (const [width, times] of widths)
      if (width > 1) score = Math.max(score, times * 1000 + width);
    if (score > best.score) best = { separator, score };
  }
  return { separator: best.separator, named: false };
}

/** A text file as one sheet: separator found, decimal comma with a semicolon. */
export function readDelimitedText(source) {
  let text = source.replace(/^\uFEFF/, "");
  const { separator, named } = detectSeparator(text);
  if (named) text = text.replace(/^[^\n]*\n/, "");
  return {
    grid: parseDelimited(text, separator),
    separator,
    decimalComma: separator === ";",
    detectDecimal: true,
  };
}

// ---------------------------------------------------------------- files

const startsWith = (bytes, signature) =>
  signature.every((byte, index) => bytes[index] === byte);

/**
 * A file as sheets: `{ kind, sheets: [{ name, grid, counts }], separator, decimalComma,
 * encoding, notOffered, error }`. `kind` is `csv` or `xlsx`; `error` is a plain sentence when
 * the file is refused or cannot be read.
 */
export async function readUploadFile(name, bytes) {
  const lower = String(name).toLowerCase();
  const base = {
    kind: "csv",
    sheets: [],
    separator: null,
    decimalComma: false,
    detectDecimal: false,
    encoding: null,
    notOffered: 0,
    error: null,
  };
  if (bytes.length > UPLOAD_MAX_BYTES)
    return {
      ...base,
      error: `The file is ${(bytes.length / 1048576).toFixed(1)} MB; Atlas reads files up to ${UPLOAD_MAX_BYTES / 1048576} MB.`,
    };
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0]) || lower.endsWith(".xls"))
    return {
      ...base,
      kind: "xlsx",
      error:
        "This is an older Excel file (.xls). Save it as .xlsx or CSV in Excel, then upload that.",
    };
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (lower.endsWith(".ods"))
      return {
        ...base,
        kind: "xlsx",
        error:
          "Atlas reads Excel (.xlsx) and CSV files. Save the sheet as one of those.",
      };
    const book = await readXlsx(bytes);
    return {
      ...base,
      kind: "xlsx",
      sheets: book.sheets,
      notOffered: book.notOffered,
      error: book.error,
    };
  }
  const { text, encoding } = decodeText(bytes);
  if (text.slice(0, 4096).includes("\u0000"))
    return {
      ...base,
      error:
        "The file is not a CSV or Excel file. Atlas reads .csv, .tsv and .xlsx files.",
    };
  const { grid, separator, decimalComma, detectDecimal } =
    readDelimitedText(text);
  return {
    ...base,
    sheets: [{ name: null, grid, counts: {} }],
    separator,
    decimalComma,
    detectDecimal,
    encoding,
  };
}

/** The sheet shown first: the first one that holds a value. */
export function firstFilledSheet(sheets) {
  const index = sheets.findIndex((sheet) =>
    sheet.grid.some((row) => row.some((cell) => String(cell).trim() !== "")),
  );
  return Math.max(0, index);
}

// ---------------------------------------------------------------- table

const DATE = /^\d{4}-\d{2}(-\d{2})?$/;
const NUMBER = /^[+-]?(\d+(\.\d+)?|\.\d+)%?$/;

const SIGN_BODY_PERCENT = /^([+-]?)(.*?)(\s*%)?$/;

/**
 * The decimal mark a value can only have been written with: `"comma"`, `"point"`, or null when
 * it has no mark, can be read both ways (`1.250`) or is not a number. A mark followed by other
 * than three digits, or after a zero, more than three digits or nothing, is not a grouping mark.
 */
export function decimalMarkOf(text) {
  const body = SIGN_BODY_PERCENT.exec(text)?.[2] ?? "";
  for (const [mark, other, name, otherName] of [
    [",", ".", "comma", "point"],
    [".", ",", "point", "comma"],
  ]) {
    const m = `\\${mark}`;
    const o = `\\${other}`;
    // 1.234,5 or 1 234,5: the other mark, or a space, groups.
    if (
      new RegExp(
        `^\\d{1,3}((${o}\\d{3})+|([\\s\\u00a0\\u202f]\\d{3})+)${m}\\d+$`,
      ).test(body)
    )
      return name;
    // 1,234,567: the mark groups.
    if (new RegExp(`^[1-9]\\d{0,2}(${m}\\d{3}){2,}$`).test(body))
      return otherName;
    const single = new RegExp(`^(\\d*)${m}(\\d+)$`).exec(body);
    if (single && (single[2].length !== 3 || !/^[1-9]\d{0,2}$/.test(single[1])))
      return name;
  }
  return null;
}

/** The one mark the values of a column (or of a table) show, or null: none, or a tie. */
function sharedMark(marks) {
  let balance = 0;
  for (const mark of marks) if (mark) balance += mark === "comma" ? 1 : -1;
  return balance === 0 ? null : balance > 0 ? "comma" : "point";
}

/**
 * A number as text with a decimal point and no grouping marks, or the text as it was. With a
 * decimal comma `1.234,5` is `1234.5`; with a decimal point `1,234.5` is `1234.5`. A value that
 * can be read one way only is read that way, whatever `decimalComma` says. `1.5E+05`, as a
 * spreadsheet writes a wide number into a CSV file, is `150000`.
 */
export function normalizeNumber(text, decimalComma) {
  const own = decimalMarkOf(text);
  if (own) decimalComma = own === "comma";
  const match = SIGN_BODY_PERCENT.exec(text);
  const sign = match?.[1] ?? "";
  const body = match?.[2] ?? "";
  const percent = match?.[3] ? "%" : "";
  if (/^\d+([.,]\d+)?e[+-]\d{1,3}$/i.test(body)) {
    const value = Number(body.replace(",", "."));
    return Number.isFinite(value)
      ? `${sign}${plainNumber(value)}${percent}`
      : text;
  }
  const group = decimalComma ? "[.\\s\\u00a0\\u202f]" : "[,\\s\\u00a0\\u202f]";
  const point = decimalComma ? "," : "\\.";
  const shape = new RegExp(
    `^(\\d{1,3}(${group}\\d{3})+|\\d+)(${point}\\d+)?$|^${point}\\d+$`,
  );
  if (!shape.test(body)) return text;
  let plain = body.replace(new RegExp(group, "g"), "");
  if (decimalComma) plain = plain.replace(",", ".");
  return `${sign}${plain}${percent}`;
}

const clean = (cell) =>
  String(cell ?? "")
    .replace(/[\t\r\n]+/g, " ")
    .trim();

function kindOf(text) {
  if (text === "") return "empty";
  if (NUMBER.test(text)) return "number";
  if (DATE.test(text)) return "date";
  return "text";
}

const isYear = (text) => /^\d{4}$/.test(text) && +text >= 1000 && +text < 3000;

/**
 * Whether the first row holds data rather than the column names: every value in it has the
 * type of its column below, and one of them is a number that is not a year (a row of years
 * names the columns of a wide table).
 */
function firstRowIsData(rows) {
  if (rows.length < 2) return false;
  const [first, ...body] = rows;
  let number = false;
  for (const [index, cell] of first.entries()) {
    const kind = kindOf(cell);
    if (kind === "empty") continue;
    const below = new Set(
      body.map((row) => kindOf(row[index] ?? "")).filter((k) => k !== "empty"),
    );
    if (below.size !== 1 || !below.has(kind)) return false;
    if (kind === "number" && !isYear(cell)) number = true;
  }
  return number;
}

const quote = (cell) => `"${cell.replace(/"/g, '""')}"`;

/**
 * One sheet's cells as the chart's table: `{ table, report }`, `table` being `{ columns, rows }`
 * or null with `report.error` when no table can be read. `header`: `"auto"`, `true` or `false`.
 */
export function buildTable(
  grid,
  { header = "auto", decimalComma = false, detectDecimal = false } = {},
) {
  const skipped = {
    emptyRows: 0,
    titleLines: 0,
    emptyColumns: 0,
    columnsOverLimit: 0,
    rowsOnlyInSkippedColumns: 0,
    rowsOverLimit: 0,
    cutCells: 0,
  };
  const report = {
    header: true,
    headerFound: true,
    rowsRead: 0,
    columnsRead: 0,
    columns: [],
    decimalComma,
    otherDecimal: [],
    skipped,
    error: null,
  };
  const fail = (error) => ({ table: null, report: { ...report, error } });
  let rows = [];
  for (const row of grid) {
    const cells = (row ?? []).map(clean);
    if (cells.some((cell) => cell !== "")) rows.push(cells);
    else skipped.emptyRows += 1;
  }
  if (rows.length === 0) return fail("The file holds no values.");
  const filled = (row) => row.filter((cell) => cell !== "").length;
  let widest = 0;
  for (const row of rows) widest = Math.max(widest, filled(row));
  while (
    widest > 1 &&
    rows.length > 1 &&
    skipped.titleLines < TITLE_LINES &&
    filled(rows[0]) === 1 &&
    kindOf(rows[0].find((cell) => cell !== "") ?? "") === "text"
  ) {
    rows.shift();
    skipped.titleLines += 1;
  }

  let width = 0;
  for (const row of rows) {
    let last = row.length - 1;
    while (last >= 0 && row[last] === "") last -= 1;
    width = Math.max(width, last + 1);
  }
  let keep = [];
  for (let column = 0; column < width; column += 1)
    if (rows.some((row) => (row[column] ?? "") !== "")) keep.push(column);
    else skipped.emptyColumns += 1;
  if (keep.length > CHART_LIMITS.columns) {
    skipped.columnsOverLimit = keep.length - CHART_LIMITS.columns;
    keep = keep.slice(0, CHART_LIMITS.columns);
  }
  rows = rows.map((row) => keep.map((column) => row[column] ?? ""));
  const before = rows.length;
  rows = rows.filter((row) => filled(row) > 0);
  skipped.rowsOnlyInSkippedColumns = before - rows.length;

  // Numbers of an Excel sheet come with a decimal point; only a text file's are in question.
  const marks = keep.map((_, index) =>
    detectDecimal
      ? sharedMark(rows.map((row) => decimalMarkOf(row[index])))
      : null,
  );
  const tableMark = sharedMark(marks);
  if (tableMark) report.decimalComma = tableMark === "comma";
  const commas = marks.map((mark) =>
    mark ? mark === "comma" : report.decimalComma,
  );
  const typed = rows.map((row) =>
    row.map((cell, index) => normalizeNumber(cell, commas[index])),
  );
  const looksLikeData = firstRowIsData(typed);
  report.headerFound = !looksLikeData;
  report.header = header === "auto" ? !looksLikeData : Boolean(header);
  let labels = report.header
    ? rows[0]
    : keep.map((_, index) => `Column ${index + 1}`);
  let body = report.header ? typed.slice(1) : typed;
  if (body.length > CHART_LIMITS.rows) {
    skipped.rowsOverLimit = body.length - CHART_LIMITS.rows;
    body = body.slice(0, CHART_LIMITS.rows);
  }
  const cut = (text, limit) => {
    if (text.length <= limit) return text;
    skipped.cutCells += 1;
    return text.slice(0, limit);
  };
  labels = labels.map((label) => cut(label, CHART_LIMITS.label));
  body = body.map((row) => row.map((cell) => cut(cell, CHART_LIMITS.cell)));

  const parsed = parsePastedTable(
    [labels, ...body].map((row) => row.map(quote).join(",")).join("\n"),
  );
  if (!parsed.columns || !parsed.rows)
    return fail(parsed.diagnostics?.[0]?.message ?? "No table could be read.");
  const table = { columns: parsed.columns, rows: parsed.rows };
  report.rowsRead = table.rows.length;
  report.columnsRead = table.columns.length;
  report.columns = table.columns.map((column) => ({
    label: column.label,
    type: column.type,
  }));
  report.otherDecimal = table.columns
    .filter(
      (column, index) =>
        column.type === "number" && commas[index] !== report.decimalComma,
    )
    .map((column) => column.label);
  return { table, report };
}

// ---------------------------------------------------------------- edit

const sameName = (text) =>
  String(text).trim().replace(/\s+/g, " ").toLowerCase();

function freeKey(used, label) {
  let base = String(label)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase()
    .slice(0, 48);
  if (!/^[a-z]/.test(base)) base = base ? `c_${base}` : "column";
  if (!COLUMN_KEY_PATTERN.test(base)) base = "column";
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1)
    if (!used.has(`${base}_${n}`)) return `${base}_${n}`;
}

/** The new columns, each taking the key of the old column of the same name. */
function keysByName(old, columns) {
  const byName = new Map();
  for (const column of old)
    if (!byName.has(sameName(column.label)))
      byName.set(sameName(column.label), column);
  const matched = columns.map((column) => {
    const was = byName.get(sameName(column.label));
    if (!was) return null;
    byName.delete(sameName(column.label));
    return was;
  });
  const used = new Set(matched.filter(Boolean).map((was) => was.key));
  return columns.map((column, index) => {
    const was = matched[index];
    if (was)
      return {
        ...column,
        key: was.key,
        unit:
          column.unit ??
          (column.type === "number" && was.type === "number" ? was.unit : null),
      };
    const key = used.has(column.key) ? freeKey(used, column.label) : column.key;
    used.add(key);
    return { ...column, key };
  });
}

const UTF8 = new TextEncoder();

/**
 * The chart on an uploaded table, as one edit: columns named as before keep their keys, and
 * the encoding keeps every part whose column remains with a type it takes. Refused, as any
 * edit, when the chart would break the format or grow past `CHART_LIMITS.bytes`.
 */
export function uploadData(chart, table) {
  const columns = keysByName(chart.data.columns, table.columns);
  let result = replaceData(chart, { columns, rows: table.rows });
  if (!result.chart) return result;
  const old = chart.encoding;
  if (old) {
    const byKey = new Map(columns.map((column) => [column.key, column]));
    const y = old.y.filter((key) => byKey.get(key)?.type === "number");
    const series =
      old.series !== null && byKey.get(old.series)?.type === "text"
        ? old.series
        : null;
    const now = result.chart.encoding;
    if (
      byKey.has(old.x) &&
      y.length > 0 &&
      (now.x !== old.x ||
        now.series !== series ||
        now.y.join("\n") !== y.join("\n"))
    ) {
      const kept = setEncoding(result.chart, { x: old.x, y, series });
      if (kept.chart) result = kept;
    }
  }
  const bytes = UTF8.encode(serializeChart(result.chart)).length;
  if (bytes > CHART_LIMITS.bytes)
    return {
      chart: null,
      diagnostics: [
        {
          code: "capacity-exceeded",
          severity: "error",
          path: "data",
          message: `With this data the chart would be ${count(bytes)} bytes; a chart holds at most ${count(CHART_LIMITS.bytes)}. Upload fewer rows or columns.`,
        },
      ],
    };
  return result;
}

// ---------------------------------------------------------------- words

const TYPE_WORDS = { number: "number", date: "date", text: "text" };

/**
 * The report in words: `{ summary, details }`. `report` holds what `buildTable` reports plus
 * `fileName`, `sheet` (a sheet's name or null), `kind`, `separator`, `encoding`, `counts` (the sheet's own) and `notOffered`.
 */
export function uploadReportLines(report) {
  const from =
    report.sheet !== null && report.sheet !== undefined
      ? `sheet “${report.sheet}” of “${report.fileName}”`
      : `“${report.fileName}”`;
  const summary = `Read ${plural(report.rowsRead, "row")} and ${plural(report.columnsRead, "column")} from ${from}.`;
  const details = [];
  const how = [];
  if (report.separator)
    how.push(
      `${SEPARATORS[report.separator][0].toUpperCase()}${SEPARATORS[report.separator].slice(1)} separated${report.decimalComma ? ", decimal comma" : report.separator === ";" ? ", decimal point" : ""}`,
    );
  if (report.encoding && report.encoding !== "UTF-8")
    how.push(`read as ${report.encoding} text`);
  if (how.length > 0) details.push(`${how.join("; ")}.`);
  if (report.otherDecimal?.length > 0)
    details.push(
      `Read with a decimal ${report.decimalComma ? "point" : "comma"} instead: ${report.otherDecimal.join(", ")}.`,
    );
  if (report.header)
    details.push(
      report.headerFound
        ? "The first row names the columns."
        : "The first row names the columns, as you chose; it looked like data.",
    );
  else
    details.push(
      report.headerFound
        ? "No row of column names, as you chose: the first row is data."
        : "The first row looked like data, so the columns are named Column 1, Column 2 and so on.",
    );
  if (report.columns?.length > 0)
    details.push(
      `Columns: ${report.columns.map((column) => `${column.label} (${TYPE_WORDS[column.type] ?? column.type})`).join(", ")}.`,
    );
  const skipped = report.skipped ?? {};
  const counts = report.counts ?? {};
  if (skipped.titleLines)
    details.push(
      `Skipped ${plural(skipped.titleLines, "line")} above the table that held a single value, such as a title.`,
    );
  if (skipped.emptyRows)
    details.push(`Skipped ${plural(skipped.emptyRows, "empty row")}.`);
  if (skipped.emptyColumns)
    details.push(`Skipped ${plural(skipped.emptyColumns, "empty column")}.`);
  if (skipped.columnsOverLimit)
    details.push(
      `Skipped ${plural(skipped.columnsOverLimit, "column")} beyond the limit of ${count(CHART_LIMITS.columns)} columns.`,
    );
  if (skipped.rowsOnlyInSkippedColumns)
    details.push(
      `Skipped ${plural(skipped.rowsOnlyInSkippedColumns, "row")} with values only in skipped columns.`,
    );
  if (skipped.rowsOverLimit)
    details.push(
      `Skipped ${plural(skipped.rowsOverLimit, "row")} beyond the limit of ${count(CHART_LIMITS.rows)} rows.`,
    );
  if (skipped.cutCells)
    details.push(
      `Cut ${plural(skipped.cutCells, "cell")} to ${count(CHART_LIMITS.cell)} characters (column names to ${count(CHART_LIMITS.label)}).`,
    );
  if (counts.formulaWithoutValue)
    details.push(
      `Left ${plural(counts.formulaWithoutValue, "formula cell")} empty: the file holds no saved result for ${counts.formulaWithoutValue === 1 ? "it" : "them"}. Open and save the file in Excel to store the results.`,
    );
  if (counts.errorCells)
    details.push(
      `Left ${plural(counts.errorCells, "cell")} empty that held an error value such as #DIV/0!.`,
    );
  if (counts.mergedRanges)
    details.push(
      `Found ${plural(counts.mergedRanges, "merged range")}: each value is kept in the first cell of its range; the other cells are empty.`,
    );
  if (report.notOffered)
    details.push(
      `${plural(report.notOffered, "sheet")} hidden or without cells ${report.notOffered === 1 ? "is" : "are"} not offered.`,
    );
  return { summary, details };
}
