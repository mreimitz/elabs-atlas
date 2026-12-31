/**
 * DG-591: a table or workbook as an Excel file, written without a library. One sheet per table and
 * a last sheet "About". Values only: the file holds no formula, and every text is an inline
 * string, so a text that starts with "=" stays text. Numbers and dates are real numbers and
 * dates; yes and no are the words the other formats write; colour rules are fixed cell fills.
 */
import type { ColourTone } from "../../spec/table-colours.mjs";
import {
  aboutRows,
  cellText,
  numberText,
  rowTones,
  stampSentence,
  TONE_FILLS,
  totalsOf,
  type DownloadColumn,
  type DownloadPlan,
  type DownloadRow,
  type DownloadRows,
  type DownloadTable,
  type DownloadValue,
} from "./download-model";
import { zipBlob, type ZipPart } from "./zip-write";

export interface XlsxOptions {
  /** The downloader's name, for a colour rule on "@me". */
  readonly me?: string;
  /** For the "as of" words; the reader's own when left out. */
  readonly timeZone?: string;
  /** The page's resolved tone colours as "#RRGGBB"; else `TONE_FILLS`. */
  readonly toneFills?: Partial<Record<ColourTone, string>>;
}

export const XLSX_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The most characters Excel takes in one cell. */
const CELL_LIMIT = 32_767;

/**
 * The columns holding a text Excel cannot take whole (`CELL_LIMIT`), as "Table: Column": the
 * writer cuts it there, and the window says which.
 */
export function cutColumns(plan: DownloadPlan, rows: DownloadRows): string[] {
  return plan.tables.flatMap((table) => {
    const own = Object.hasOwn(rows, table.id) ? rows[table.id]! : [];
    return table.columns
      .filter((column) =>
        own.some(
          (row) =>
            Object.hasOwn(row.cells, column.key) &&
            cellText(row.cells[column.key]).length > CELL_LIMIT,
        ),
      )
      .map((column) => `${table.title}: ${column.label}`);
  });
}
const ABOUT = "About";

// ---------------------------------------------------------------- names and text

/** Legal, unique sheet names in order: 31 characters, no `: \ / ? * [ ]`, no outer apostrophe. */
export function sheetNames(titles: readonly string[]): string[] {
  // "History" is Excel's own; "About" is the last sheet's.
  const taken = new Set(["history", ABOUT.toLowerCase()]);
  const cut = (text: string, length: number) => {
    let out = "";
    for (const letter of text) {
      if (out.length + letter.length > length) break;
      out += letter;
    }
    return out.replace(/^['\s]+|['\s]+$/g, "");
  };
  return titles.map((title) => {
    // Cleaned before the names are compared, so two cannot end up the same.
    const clean = title
      .replace(NOT_XML, " ")
      .replace(/[:\\/?*[\]\p{Cc}]/gu, " ");
    const base = cut(clean.trim(), 31) || "Table";
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) {
      const suffix = ` (${n})`;
      name = `${cut(base, 31 - suffix.length)}${suffix}`;
    }
    taken.add(name.toLowerCase());
    return name;
  });
}

/** What XML 1.0 cannot hold: control characters, two code points, half surrogates. */
const NOT_XML = /(?![\t\n\r\u007F-\u009F])[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu;

/** Every string that enters a part passes here; a cell's control characters are coded before. */
const escapeXml = (text: string): string =>
  text
    .replace(NOT_XML, "\uFFFD")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const hex4 = (code: number) => code.toString(16).toUpperCase().padStart(4, "0");

/**
 * Cell text as SpreadsheetML writes it: control characters as `_xHHHH_` (a return too, which XML
 * would turn into a line feed), a text that looks like that escape kept, half surrogates replaced.
 */
const cellXml = (text: string): string =>
  escapeXml(
    text
      .slice(0, CELL_LIMIT)
      // Half a surrogate pair is no character: neither coded nor kept.
      .replace(/\p{Cs}/gu, "\uFFFD")
      // The closing "_" may also come from the code of the character that follows.
      .replace(
        /_(?=x[0-9A-Fa-f]{4}(?:_|(?![\t\n\u007F-\u009F])[\p{Cc}\uFFFE\uFFFF]))/gu,
        "_x005F_",
      )
      .replace(
        /(?![\t\n\u007F-\u009F])[\p{Cc}\uFFFE\uFFFF]/gu,
        (c) => `_x${hex4(c.charCodeAt(0))}_`,
      ),
  );

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

// ---------------------------------------------------------------- dates and numbers

/**
 * The serial of an ISO day, or null when Excel cannot hold it (before 1900, or no such day).
 * Excel counts a 29 February 1900 that never was, so days before March 1900 are one lower.
 */
export function dateSerial(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const at = Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!);
  if (+match[1]! < 1900 || new Date(at).toISOString().slice(0, 10) !== day)
    return null;
  const serial = (at - Date.UTC(1899, 11, 30)) / 86_400_000;
  return serial < 61 ? serial - 1 : serial;
}

/** The decimals a number is shown with: none, or two to six. */
function placesOf(value: number): number {
  const places = numberText(value).split(".")[1]?.length ?? 0;
  return places ? Math.min(6, Math.max(2, places)) : 0;
}

/** A row's own cell: a column may be keyed "constructor" or "toString". */
const cellOf = (row: DownloadRow, key: string) =>
  Object.hasOwn(row.cells, key) ? row.cells[key] : undefined;

/** One column's decimals, so its values line up. */
const columnPlaces = (key: string, rows: readonly DownloadRow[]): number =>
  rows.reduce((most, row) => {
    const value = cellOf(row, key);
    return typeof value === "number" && Number.isFinite(value)
      ? Math.max(most, placesOf(value))
      : most;
  }, 0);

/** The number format of a column with a unit; "" is Excel's General. */
function unitFormat(unit: string | undefined, places: number): string {
  if (!unit) return "";
  const digits = places ? `#,##0.${"0".repeat(places)}` : "#,##0";
  const words = unit === "%" ? unit : ` ${unit}`;
  // A quote cannot stand inside a quoted piece of a format: it is escaped outside.
  return (
    digits +
    words
      .split('"')
      .map((w) => `"${w}"`)
      .join('\\"')
  );
}

// ---------------------------------------------------------------- styles

/** The cell styles the sheets ask for; written after them. */
function styleBook() {
  const formats = new Map<string, number>();
  const fills = new Map<string, number>();
  const styles = new Map<string, number>([["0|0|0", 0]]);
  const at = (map: Map<string, number>, key: string, first: number) => {
    let id = map.get(key);
    if (id === undefined) map.set(key, (id = first + map.size));
    return id;
  };
  return {
    style({ format = "", fill = "", bold = false }): number {
      const numFmt = format ? at(formats, format, 164) : 0;
      // 0 and 1 are Excel's own two fills.
      const fillId = fill ? at(fills, fill, 2) : 0;
      return at(styles, `${numFmt}|${fillId}|${bold ? 1 : 0}`, 0);
    },
    *xml() {
      const numFmts = [...formats]
        .map(
          ([code, id]) =>
            `<numFmt numFmtId="${id}" formatCode="${escapeXml(code)}"/>`,
        )
        .join("");
      const solid = [...fills.keys()]
        .map(
          (rgb) =>
            `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`,
        )
        .join("");
      const xfs = [...styles.keys()]
        .map((key) => {
          const [numFmt, fill, font] = key.split("|");
          return `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>`;
        })
        .join("");
      const font = '<sz val="11"/><name val="Calibri"/>';
      yield `${HEAD}<styleSheet xmlns="${MAIN}">${numFmts && `<numFmts count="${formats.size}">${numFmts}</numFmts>`}<fonts count="2"><font>${font}</font><font><b/>${font}</font></fonts><fills count="${fills.size + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${styles.size}">${xfs}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    },
  };
}
type StyleBook = ReturnType<typeof styleBook>;

// ---------------------------------------------------------------- cells and sheets

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const textCell = (ref: string, text: string, style: number): string =>
  text === ""
    ? style
      ? `<c r="${ref}" s="${style}"/>`
      : ""
    : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${cellXml(text)}</t></is></c>`;

const numberCell = (ref: string, value: number, style: number): string =>
  `<c r="${ref}" s="${style}"><v>${value}</v></c>`;

function valueCell(
  ref: string,
  column: DownloadColumn,
  value: DownloadValue,
  format: string,
  fill: string,
  book: StyleBook,
): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return numberCell(ref, value, book.style({ format, fill }));
  }
  if (typeof value === "string" && column.shows.type === "date") {
    const serial = dateSerial(value);
    if (serial !== null)
      return numberCell(
        ref,
        serial,
        book.style({ format: "yyyy-mm-dd", fill }),
      );
  }
  return textCell(ref, cellText(value), book.style({ fill }));
}

/** Widths in characters, from the longest value of each column. */
function widths(table: DownloadTable, rows: readonly DownloadRow[]): number[] {
  return table.columns.map((column) => {
    const unit = column.unit ? column.unit.length + 1 : 0;
    let longest = column.label.length + 1;
    for (const row of rows) {
      const value = cellOf(row, column.key);
      const length =
        cellText(value).length +
        (typeof value === "number"
          ? unit + Math.floor(String(Math.trunc(Math.abs(value))).length / 3)
          : 0);
      if (length > longest) longest = length;
    }
    return Math.min(60, Math.max(10, longest + 2));
  });
}

const colsXml = (all: readonly number[]) =>
  all.length
    ? `<cols>${all.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";

/** Rows of XML handed to the packer at a time. */
const BATCH = 500;

function* tableSheet(
  plan: DownloadPlan,
  table: DownloadTable,
  rows: readonly DownloadRow[],
  book: StyleBook,
  options: XlsxOptions,
) {
  yield `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>${colsXml(widths(table, rows))}<sheetData>`;
  const bold = book.style({ bold: true });
  const header = table.columns.map((c, i) =>
    textCell(`${columnName(i)}1`, c.label, bold),
  );
  let out = `<row r="1">${header.join("")}</row>`;
  const fillOf = (tone: ColourTone | undefined) =>
    tone
      ? (options.toneFills?.[tone] ?? TONE_FILLS[tone]).replace("#", "")
      : "";
  const places = table.columns.map((c) => columnPlaces(c.key, rows));
  const formats = table.columns.map((c, i) => unitFormat(c.unit, places[i]!));
  let number = 1;
  for (const row of rows) {
    number += 1;
    const tones = rowTones(plan, table, row, options.me);
    let cells = "";
    table.columns.forEach((column, i) => {
      cells += valueCell(
        `${columnName(i)}${number}`,
        column,
        cellOf(row, column.key),
        formats[i]!,
        fillOf(
          tones.row ??
            (Object.hasOwn(tones.cells, column.key)
              ? tones.cells[column.key]
              : undefined),
        ),
        book,
      );
    });
    out += `<row r="${number}">${cells}</row>`;
    if (number % BATCH === 0) {
      yield out;
      out = "";
    }
  }
  const totals = totalsOf(table, rows);
  if (totals.size > 0) {
    // An empty row first, so sorting and filtering leave the totals where they are.
    number += 2;
    const cells = table.columns.map((column, i) => {
      const ref = `${columnName(i)}${number}`;
      const total = totals.get(column.key);
      if (typeof total === "number") {
        const format = unitFormat(
          column.unit,
          placesOf(total) ? Math.max(2, places[i]!) : places[i]!,
        );
        return numberCell(ref, total, book.style({ format, bold: true }));
      }
      return i === 0 && !column.total ? textCell(ref, "Total", bold) : "";
    });
    out += `<row r="${number}">${cells.join("")}</row>`;
  }
  // In a header or footer "&" starts a code, so it is doubled.
  const stamp = stampSentence(plan.asOf, options.timeZone);
  const footer = `&L${stamp.replaceAll("&", "&&")}&RPage &P of &N`;
  yield `${out}</sheetData><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><headerFooter><oddFooter>${escapeXml(footer)}</oddFooter></headerFooter></worksheet>`;
}

function* aboutSheet(
  plan: DownloadPlan,
  book: StyleBook,
  options: XlsxOptions,
) {
  const bold = book.style({ bold: true });
  const plain = book.style({});
  const line = (number: number, values: readonly string[], style: number) =>
    `<row r="${number}">${values.map((v, i) => textCell(`${columnName(i)}${number}`, v, style)).join("")}</row>`;
  const rows = [
    // The first line of the file: what it is and as of when.
    line(
      1,
      [`${plan.title}. ${stampSentence(plan.asOf, options.timeZone)}`],
      plain,
    ),
    line(3, ["Table", "Column", "What it holds"], bold),
    ...aboutRows(plan, options.timeZone).map((values, i) =>
      line(i + 4, values, plain),
    ),
  ];
  yield `${HEAD}<worksheet xmlns="${MAIN}">${colsXml([24, 28, 70])}<sheetData>${rows.join("")}</sheetData></worksheet>`;
}

export async function buildXlsx(
  plan: DownloadPlan,
  rows: DownloadRows,
  options: XlsxOptions = {},
): Promise<Blob> {
  const book = styleBook();
  const names = [...sheetNames(plan.tables.map((t) => t.title)), ABOUT];
  const sheetType =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const part = (name: string, xml: string): ZipPart => ({
    name,
    chunks: [HEAD + xml],
  });
  const relation = (id: number, type: string, target: string) =>
    `<Relationship Id="rId${id}" Type="${OFFICE}/${type}" Target="${target}"/>`;
  const parts: ZipPart[] = [
    part(
      "[Content_Types].xml",
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${sheetType}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${sheetType}styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${sheetType}worksheet+xml"/>`).join("")}</Types>`,
    ),
    part(
      "_rels/.rels",
      `<Relationships xmlns="${RELS}">${relation(1, "officeDocument", "xl/workbook.xml")}</Relationships>`,
    ),
    part(
      "xl/workbook.xml",
      `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><bookViews><workbookView/></bookViews><sheets>${names.map((name, i) => `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    ),
    part(
      "xl/_rels/workbook.xml.rels",
      `<Relationships xmlns="${RELS}">${names.map((_, i) => relation(i + 1, "worksheet", `worksheets/sheet${i + 1}.xml`)).join("")}${relation(names.length + 1, "styles", "styles.xml")}</Relationships>`,
    ),
    ...plan.tables.map((table, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      chunks: tableSheet(plan, table, rows[table.id] ?? [], book, options),
    })),
    {
      name: `xl/worksheets/sheet${names.length}.xml`,
      chunks: aboutSheet(plan, book, options),
    },
    // Last: the sheets above name the styles it holds.
    { name: "xl/styles.xml", chunks: book.xml() },
  ];
  return zipBlob(parts, new Date(plan.asOf), XLSX_TYPE);
}
