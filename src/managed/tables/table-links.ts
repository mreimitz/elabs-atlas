/**
 * DG-586: reading a cell that links to rows of another table, and what a linked column shows.
 *
 * The rows API answers a link cell as a list: `{id, text}` for a linked row, the same with
 * `deleted` when that row is gone, and `{text}` for a name with no row there. What a person types
 * or pastes is text (a list of texts when the column takes several): it stays text in the cell
 * until the row is read again, which is when the page knows whether the name was found. React free.
 */
import type { LinkedColumns, TableColumn } from "./table-client";

export interface LinkEntry {
  /** The linked row; absent for a name with no row there, and for text not yet answered. */
  readonly id?: string;
  readonly text: string;
  readonly deleted?: boolean;
  /** Typed or pasted here; the server has not said yet whether a row has this name. */
  readonly pending?: boolean;
}

/** The rows and names of a link cell, in their order; empty for an empty cell. */
export function linkEntries(value: unknown): LinkEntry[] {
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((item: unknown): LinkEntry[] => {
    if (typeof item === "string")
      return item.trim() === "" ? [] : [{ text: item, pending: true }];
    if (item === null || typeof item !== "object") return [];
    const { id, text, deleted } = item as Record<string, unknown>;
    if (typeof id !== "string" && typeof text !== "string") return [];
    return [
      {
        ...(typeof id === "string" ? { id } : {}),
        text: typeof text === "string" ? text : "",
        ...(deleted === true ? { deleted: true } : {}),
      },
    ];
  });
}

/** Whether a stored value is a list of links (never a lookup's list of plain values). */
export const isLinkList = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(
    (item: unknown) =>
      item !== null &&
      typeof item === "object" &&
      typeof (item as { text?: unknown }).text === "string",
  );

/**
 * A link cell as one line of text; the same text pasted back links the same rows. An entry without
 * a name (a deleted row in a published copy) adds nothing.
 */
export const linkText = (value: unknown): string =>
  linkEntries(value)
    .flatMap((entry) => (entry.text === "" ? [] : [entry.text]))
    .join("; ");

const word = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** A typed name and a linked row of that name are the same; a typed name and an unmatched one are not. */
function sameEntry(a: LinkEntry, b: LinkEntry): boolean {
  if (a.id !== undefined && b.id !== undefined) return a.id === b.id;
  if (word(a.text) !== word(b.text)) return false;
  if (a.id === undefined && b.id === undefined)
    return Boolean(a.pending) === Boolean(b.pending);
  const linked = a.id === undefined ? b : a;
  const other = a.id === undefined ? a : b;
  return Boolean(other.pending) && !linked.deleted;
}

/** Whether two link cells hold the same links, so writing one over the other changes nothing. */
export function sameLinks(a: unknown, b: unknown): boolean {
  const x = linkEntries(a);
  const y = linkEntries(b);
  return (
    x.length === y.length && x.every((entry, i) => sameEntry(entry, y[i]!))
  );
}

/**
 * Whether `read` is the server's answer to the cell as it is `drawn`: the same rows or the same
 * names. When it is not, the person has typed something else since, and what they typed stays.
 */
export function answersLinks(drawn: unknown, read: unknown): boolean {
  const x = linkEntries(drawn);
  const y = linkEntries(read);
  return (
    x.length === y.length &&
    x.every((entry, i) => {
      const other = y[i]!;
      return (
        (entry.id !== undefined && entry.id === other.id) ||
        word(entry.text) === word(other.text)
      );
    })
  );
}

/** What typed or pasted text stores in a link column: the name, or each name when it takes several. */
export function parseLinkText(column: TableColumn, text: string): unknown {
  if (!column.many) return text.trim();
  const seen = new Set<string>();
  const names = text.split(";").flatMap((part) => {
    const name = part.trim();
    if (name === "" || seen.has(word(name))) return [];
    seen.add(word(name));
    return [name];
  });
  return names.length === 0 ? null : names;
}

/** Column types whose value comes from another table and cannot be typed. */
export const isShownFrom = (column: TableColumn): boolean =>
  column.type === "lookup" || column.type === "rollup";

/**
 * The columns with what the rows' first page said about them: what a linked column shows, and
 * whether its table is closed to this person. A column nothing was said about is the same object.
 */
export function withLinked(
  columns: readonly TableColumn[],
  linked: LinkedColumns,
  closed: readonly string[],
  leftOut: readonly string[] = [],
): readonly TableColumn[] {
  const next = columns.map((column) => {
    const shows = linked[column.key];
    const shut = closed.includes(column.key);
    const left = leftOut.includes(column.key);
    if (!shows && !shut && !left) return column;
    return {
      ...column,
      ...(shows ? { shows } : {}),
      ...(shut ? { closed: true } : {}),
      ...(left ? { leftOut: true } : {}),
    };
  });
  return next.some((column, i) => column !== columns[i]) ? next : columns;
}

/**
 * The column as its values are drawn: a lookup or a rollup takes the type and the choices of what
 * it shows (a number aligns right, a day reads as a day). Any other column is itself.
 */
export function drawnColumn(column: TableColumn): TableColumn {
  if (!isShownFrom(column)) return column;
  const { type = "text", options, many = false } = column.shows ?? {};
  return { ...column, type, many, ...(options ? { options } : {}) };
}

/** The id of the table a link column points to, without its workspace prefix. */
export const linkedTableId = (table: string | undefined): string =>
  (table ?? "").replace(/^ws\//, "");

/** A value that could not be worked out, as the rows API answers it. */
export interface CellProblem {
  readonly error: string;
  readonly message: string;
}

export function cellProblem(value: unknown): CellProblem | null {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return null;
  const { error, message } = value as Record<string, unknown>;
  if (typeof error !== "string") return null;
  return { error, message: typeof message === "string" ? message : error };
}

/** What a cell with such a value reads: its code when it is one people know (`#REF!`), else nothing. */
export const problemText = (problem: CellProblem): string =>
  problem.error.startsWith("#") ? problem.error : "";
