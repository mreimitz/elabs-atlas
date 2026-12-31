/**
 * DG-591: the PDF of a table or workbook is the browser's print of a page of its own, built here
 * from the download's plan and rows: A4, landscape when the columns do not fit portrait, the
 * header row on every page, text never below 9 pt. Columns that fit neither way stay out of the
 * paper and the window names them before the print. No React.
 */
import { onePrint, openPrintDialog } from "../document-export/print-dialog";
import { PRINT_ROWS } from "../../viewer/table-view";
import { rowsInPlan } from "./download-client";
import {
  cellText,
  countOf,
  rowTones,
  stampSentence,
  TONE_FILLS,
  totalsOf,
  type DownloadColumn,
  type DownloadPlan,
  type DownloadRows,
  type DownloadTable,
} from "./download-model";

export const PRINT_FONT_PT = 9;
/** A4 less 10 mm margins each side. */
export const PAGE_MM = { portrait: 190, landscape: 277 } as const;
/** The width of a column, in millimetres: 9 pt text is about 1.75 mm a letter. */
const LETTER_MM = 1.75;
const PADDING_MM = 3;
const COLUMN_MM = { min: 14, max: 60 } as const;

export interface PrintTable {
  readonly table: DownloadTable;
  readonly columns: readonly DownloadColumn[];
  /** Millimetres, in the order of `columns`. */
  readonly widths: readonly number[];
  /** Labels of the columns that do not fit the paper. */
  readonly dropped: readonly string[];
}

export interface PrintLayout {
  readonly orientation: keyof typeof PAGE_MM;
  readonly tables: readonly PrintTable[];
}

const heading = (column: DownloadColumn): string =>
  column.unit ? `${column.label} (${column.unit})` : column.label;

/** A column as wide as its longest text, within bounds; longer text wraps. */
function widthOf(
  column: DownloadColumn,
  rows: DownloadRows[string] | undefined,
): number {
  let letters = heading(column).length;
  for (const row of rows ?? [])
    if (Object.hasOwn(row.cells, column.key))
      letters = Math.max(letters, cellText(row.cells[column.key]).length);
  return Math.min(
    COLUMN_MM.max,
    Math.max(COLUMN_MM.min, letters * LETTER_MM + PADDING_MM),
  );
}

const total = (widths: readonly number[]) =>
  widths.reduce((sum, width) => sum + width, 0);

/** One orientation for the whole document; from `rows` alone in a preview. */
export function printLayout(
  plan: DownloadPlan,
  rows: DownloadRows,
): PrintLayout {
  const sized = plan.tables.map((table) => {
    const own = Object.hasOwn(rows, table.id) ? rows[table.id] : undefined;
    return { table, widths: table.columns.map((c) => widthOf(c, own)) };
  });
  const orientation = sized.every(
    (one) => total(one.widths) <= PAGE_MM.portrait,
  )
    ? "portrait"
    : "landscape";
  return {
    orientation,
    tables: sized.map(({ table, widths }) => {
      // The first column names the row and always stays.
      let kept = widths.length;
      while (kept > 1 && total(widths.slice(0, kept)) > PAGE_MM[orientation])
        kept -= 1;
      return {
        table,
        columns: table.columns.slice(0, kept),
        widths: widths.slice(0, kept),
        dropped: table.columns.slice(kept).map((column) => column.label),
      };
    }),
  };
}

/** Why no PDF can be made of this plan, or null. */
export function printRefusal(plan: DownloadPlan): string | null {
  const rows = rowsInPlan(plan);
  return rows > PRINT_ROWS
    ? `A PDF holds at most ${countOf(PRINT_ROWS, "row")}, and this has ${countOf(rows, "row")}. Choose Excel or CSV.`
    : null;
}

/** What the window says about columns the paper cannot take, or null. */
export function droppedSentence(layout: PrintLayout): string | null {
  const parts = layout.tables.flatMap(({ table, dropped }) =>
    dropped.length
      ? [
          `${layout.tables.length > 1 ? `${table.title}: ` : ""}${dropped.join(", ")}`,
        ]
      : [],
  );
  return parts.length
    ? `Too wide for the paper, so not in the PDF: ${parts.join("; ")}. Excel holds every column.`
    : null;
}

const HOST = "table-print";

export function printCss(orientation: keyof typeof PAGE_MM): string {
  const host = `[data-slot="${HOST}"]`;
  return `@page { size: A4 ${orientation}; margin: 10mm; }
${host} { position: fixed; left: -100000px; top: 0; width: ${PAGE_MM[orientation]}mm; background: white; color: black; font: ${PRINT_FONT_PT}pt/1.35 sans-serif; }
${host} h1 { font-size: 13pt; margin: 0 0 1mm; }
${host} h2 { font-size: 11pt; margin: 4mm 0 1mm; }
${host} p { margin: 0 0 2mm; }
${host} table { border-collapse: collapse; table-layout: fixed; }
${host} thead { display: table-header-group; }
${host} tr { break-inside: avoid; }
${host} th, ${host} td { border: 0.2mm solid gray; padding: 0.8mm 1.2mm; text-align: left; vertical-align: top; overflow-wrap: anywhere; white-space: pre-wrap; }
@media print {
  html, body { background: white !important; height: auto !important; overflow: visible !important; }
  body > :not(${host}) { display: none !important; }
  ${host} { position: static; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
}`;
}

/** The page's elements; every text goes in as text. */
export function printDocument(
  plan: DownloadPlan,
  rows: DownloadRows,
  { me, timeZone }: { me?: string | undefined; timeZone?: string } = {},
): HTMLElement {
  const add = <K extends keyof HTMLElementTagNameMap>(
    parent: HTMLElement,
    tag: K,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    parent.append(element);
    return element;
  };
  const host = document.createElement("div");
  host.setAttribute("data-slot", HOST);
  add(host, "h1", plan.title);
  add(host, "p", stampSentence(plan.asOf, timeZone));
  const layout = printLayout(plan, rows);
  for (const { table, columns, widths } of layout.tables) {
    if (layout.tables.length > 1) add(host, "h2", table.title);
    const own = Object.hasOwn(rows, table.id) ? rows[table.id]! : [];
    const element = add(host, "table");
    element.style.width = `${total(widths)}mm`;
    const group = add(element, "colgroup");
    for (const width of widths) add(group, "col").style.width = `${width}mm`;
    const head = add(add(element, "thead"), "tr");
    for (const column of columns) add(head, "th", heading(column));
    const body = add(element, "tbody");
    for (const row of own) {
      const tones = rowTones(plan, table, row, me);
      const line = add(body, "tr");
      for (const column of columns) {
        const cell = add(
          line,
          "td",
          Object.hasOwn(row.cells, column.key)
            ? cellText(row.cells[column.key])
            : "",
        );
        const tone =
          tones.row ??
          (Object.hasOwn(tones.cells, column.key)
            ? tones.cells[column.key]
            : undefined);
        if (tone) cell.style.backgroundColor = TONE_FILLS[tone];
      }
    }
    const totals = totalsOf(table, own);
    if (totals.size > 0) {
      // The body's last row, not a foot: a foot would repeat on every page.
      const line = add(body, "tr");
      line.style.fontWeight = "bold";
      columns.forEach((column, i) => {
        const value = totals.get(column.key);
        add(
          line,
          "td",
          typeof value === "number"
            ? cellText(value)
            : i === 0 && !column.total
              ? "Total"
              : "",
        );
      });
    }
  }
  return host;
}

/** Opens the print dialog over the page; resolves once it closed. Saving is the person's. */
export function printTables(
  plan: DownloadPlan,
  rows: DownloadRows,
  options: { me?: string | undefined } = {},
): Promise<void> {
  return onePrint(async () => {
    const style = document.createElement("style");
    style.textContent = printCss(printLayout(plan, rows).orientation);
    const host = printDocument(plan, rows, options);
    document.head.append(style);
    document.body.append(host);
    try {
      await openPrintDialog(plan.fileName.replace(/\.pdf$/i, ""));
    } finally {
      host.remove();
      style.remove();
    }
  });
}
