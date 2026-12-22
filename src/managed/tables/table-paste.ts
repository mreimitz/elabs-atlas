/**
 * DG-585: reading what a person typed or pasted into a cell, in one place, and the words said
 * about a batch ("4 cells cleared", "12 cells pasted, 1 marked").
 *
 * A value that does not fit its column is never dropped: it stays as typed and is marked (the
 * contract's rule 5; the server stores it as `{ v, bad: true }`). The grid's own parser would
 * skip such a cell, so every editable column uses `parseCellText` instead.
 */
import type { TableColumn } from "./table-client";
import { parseLinkText } from "./table-links";

/** A cell whose value does not fit its column, as the rows API stores and answers it. */
export interface MarkedCell {
  readonly v: unknown;
  readonly bad: true;
}

export function isMarkedCell(value: unknown): value is MarkedCell {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as { bad?: unknown }).bad === true &&
    "v" in (value as object)
  );
}

const NUMBER_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DOTTED_DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
const YES = new Set(["yes", "true", "ja", "x", "1", "✓"]);
const NO = new Set(["no", "false", "nein", "0"]);

function validDate(y: number, m: number, d: number): boolean {
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    y >= 1 &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/**
 * How text reached the cell. `typed`: one value a person keyed in, where a choice takes the first
 * match as they go. `pasted` (the default, so a path that forgets to say stays strict): the text
 * must be exact; a pasted word that is not an option is kept as typed and marked, never changed
 * into another word.
 */
export type ParseMode = "typed" | "pasted";

/** What a cell stores for `text` typed or pasted into `column`: a fitting value, or the text. */
export function parseCellText(
  column: TableColumn,
  text: string,
  mode: ParseMode = "pasted",
): unknown {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  switch (column.type) {
    case "number": {
      if (NUMBER_TEXT.test(trimmed)) {
        const n = Number(trimmed);
        if (Number.isFinite(n)) return n;
      }
      return text;
    }
    case "date": {
      const iso = ISO_DATE.exec(trimmed);
      if (iso && validDate(Number(iso[1]), Number(iso[2]), Number(iso[3])))
        return trimmed;
      const dotted = DOTTED_DATE.exec(trimmed);
      if (
        dotted &&
        validDate(Number(dotted[3]), Number(dotted[2]), Number(dotted[1]))
      )
        return `${dotted[3]}-${pad(Number(dotted[2]), 2)}-${pad(Number(dotted[1]), 2)}`;
      return text;
    }
    case "check": {
      const word = trimmed.toLowerCase();
      if (YES.has(word)) return true;
      if (NO.has(word)) return false;
      return text;
    }
    case "choice": {
      // Typing filters the options and Enter takes the first match: an exact word first, then one
      // that starts with the text, then one that contains it. No match stays as typed and is
      // marked. Adding a new word to the column waits for the define operations (it changes the
      // column definition, which is not this slice's to write).
      const wanted = trimmed.toLowerCase();
      const options = column.options ?? [];
      const exact = options.find((option) => option.toLowerCase() === wanted);
      if (mode === "pasted") return exact ?? text;
      const found =
        exact ??
        options.find((option) => option.toLowerCase().startsWith(wanted)) ??
        options.find((option) => option.toLowerCase().includes(wanted));
      return found ?? text;
    }
    // The server finds the row of that name; a name with no row stays as typed (DG-586).
    case "link":
      return parseLinkText(column, text);
    default:
      return text;
  }
}

/** Whether `value` fits `column` (an empty value always does). */
export function cellFits(column: TableColumn, value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (isMarkedCell(value)) return false;
  switch (column.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "date": {
      const m = typeof value === "string" ? ISO_DATE.exec(value) : null;
      return Boolean(m && validDate(Number(m[1]), Number(m[2]), Number(m[3])));
    }
    case "check":
      return typeof value === "boolean";
    case "choice":
      return (
        typeof value === "string" && Boolean(column.options?.includes(value))
      );
    case "person":
      return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
    case "link":
      return typeof value === "string" || Array.isArray(value);
    default:
      return typeof value === "string" || typeof value === "number";
  }
}

/** The stored form the server will hold for a value just written: marked when it does not fit. */
export function storedCell(column: TableColumn, value: unknown): unknown {
  if (value === null || value === undefined || value === "") return null;
  return cellFits(column, value) ? value : { v: value, bad: true };
}

/** Why a value is marked, as the tooltip says it. */
export function markedReason(column: TableColumn): string {
  switch (column.type) {
    case "number":
      return "This is not a number. It is kept as typed.";
    case "date":
      return "This is not a date. It is kept as typed.";
    case "check":
      return "This is not Yes or No. It is kept as typed.";
    case "choice":
      return "This is not one of the choices. It is kept as typed.";
    case "person":
      return "This person was not found. It is kept as typed.";
    default:
      return "This does not fit the column. It is kept as typed.";
  }
}

const cells = (n: number) => (n === 1 ? "1 cell" : `${n} cells`);

export type BatchKind = "edit" | "paste" | "fill" | "clear";

/** The sentence after a batch, or null when a single typed edit needs none. */
export function batchMessage(
  kind: BatchKind,
  changed: number,
  marked: number,
): string | null {
  if (kind === "clear") return `${cells(changed)} cleared`;
  if (kind === "paste")
    return marked > 0
      ? `${cells(changed)} pasted, ${marked} marked`
      : `${cells(changed)} pasted`;
  if (kind === "fill")
    return marked > 0
      ? `${cells(changed)} filled, ${marked} marked`
      : `${cells(changed)} filled`;
  return null;
}

/** The most rows one create request may carry. */
export const MAX_ROWS_PER_REQUEST = 500;

/**
 * Pasted text as lines of cells (tab-separated); one trailing line break adds no line. A quoted
 * field may hold tabs, line breaks and doubled quotes, as spreadsheets copy them: `"Two\nlines"`
 * is one cell, not two lines. This reads the text the way the grid's own paste does
 * (`parseTsv` in @elabs-ai/components-data), so the rows written below the last one and the
 * count in the message match the cells the grid writes (DG-585 acceptance, red.mjs P7).
 */
export function splitPasted(text: string): string[][] {
  const src = text.replace(/\r\n?/g, "\n");
  const lines: string[][] = [];
  let line: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === "\t") {
      line.push(cell);
      cell = "";
    } else if (ch === "\n") {
      line.push(cell);
      lines.push(line);
      line = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || line.length > 0 || lines.length === 0) {
    line.push(cell);
    lines.push(line);
  }
  return lines;
}

export interface PasteOverflow {
  /** One cells object per new row. */
  readonly cellsList: Record<string, unknown>[];
  /** Cells that carry a value, and how many of them do not fit their column. */
  readonly cells: number;
  readonly marked: number;
}

/**
 * The lines of a paste that fall below the last loaded row. The paste starts at the selected cell
 * (`anchorRowId`, `anchorColumnId`); a line that no row is left for becomes a new row, filling the
 * editable columns from the selected one to the right.
 */
export function pasteOverflow(
  text: string,
  rows: readonly { readonly id: string }[],
  columns: readonly TableColumn[],
  anchor: { readonly rowId: string; readonly columnId: string } | null,
  editable: (column: TableColumn) => boolean,
): PasteOverflow | null {
  if (!anchor) return null;
  const start = rows.findIndex((row) => row.id === anchor.rowId);
  if (start < 0) return null;
  const firstColumn = Math.max(
    0,
    columns.findIndex((c) => c.key === anchor.columnId),
  );
  const targets = columns.slice(firstColumn).filter(editable);
  const lines = splitPasted(text).slice(rows.length - start);
  const cellsList: Record<string, unknown>[] = [];
  let cells = 0;
  let marked = 0;
  for (const line of lines) {
    const made: Record<string, unknown> = {};
    line.forEach((cell, i) => {
      const column = targets[i];
      if (!column || cell.trim() === "") return;
      const value = parseCellText(column, cell, "pasted");
      if (value === null) return;
      made[column.key] = value;
      cells += 1;
      if (!cellFits(column, value)) marked += 1;
    });
    if (Object.keys(made).length > 0) cellsList.push(made);
  }
  return cellsList.length === 0 ? null : { cellsList, cells, marked };
}

/**
 * DG-585 (prototype check P8): how many pasted values no column takes, so the person hears that
 * they were dropped. The paste starts at the selected cell, over the columns as shown (`shown`, in
 * the grid's order). On a loaded row a value goes to the shown column at its place: it is counted
 * when that place is past the last column or is a column that takes no typing (a formula). On a
 * line below the last loaded row the values fill the editable columns from the selected one, as
 * `pasteOverflow` does: a value past the last of them is counted. Empty values are never counted.
 */
export function pasteWithoutColumn(
  text: string,
  rows: readonly { readonly id: string }[],
  shown: readonly TableColumn[],
  anchor: { readonly rowId: string; readonly columnId: string } | null,
  editable: (column: TableColumn) => boolean,
): number {
  if (!anchor) return 0;
  const start = rows.findIndex((row) => row.id === anchor.rowId);
  const from = shown.findIndex((c) => c.key === anchor.columnId);
  if (start < 0 || from < 0) return 0;
  const room = shown.slice(from).filter(editable).length;
  let lost = 0;
  splitPasted(text).forEach((line, i) => {
    const loaded = start + i < rows.length;
    line.forEach((cell, c) => {
      if (cell.trim() === "") return;
      if (loaded) {
        const column = shown[from + c];
        if (!column || !editable(column)) lost += 1;
      } else if (c >= room) lost += 1;
    });
  });
  return lost;
}
