/**
 * DG-591: what the offline page of a table or workbook holds, made from the download's plan and
 * rows (`../managed/table-download/download-model.ts`). Only what the page draws goes in: what the
 * plan says was left out (`omitted`, `hidden`, `privateAnswers`, `namesOnly`), a column's formula
 * and source, and every id and column key stay out of the file. A row is a list of values in
 * column order; a link into the file names its row by position. The exporter and the page both
 * check it with `checkTableSnapshot`.
 */
import {
  asOfText,
  cellText,
  rowTones,
  stampSentence,
  totalsOf,
  type DownloadPlan,
  type DownloadRows,
  type DownloadValue,
} from "../managed/table-download/download-model";
import type { ColourTone } from "../spec/table-colours.mjs";
import { schemeOf } from "../themes/app-theme";
import { MAX_SNAPSHOT_BYTES, safeSnapshotJson } from "./snapshot-json";

/** A link whose table and row are in the file; `row` counts from 0 in that table. */
export interface SnapshotLink {
  readonly text: string;
  readonly row: number;
}
export type SnapshotValue = null | string | number | boolean | SnapshotLink;
export type SnapshotCell = SnapshotValue | readonly SnapshotValue[];

export type SnapshotType =
  "text" | "number" | "date" | "check" | "choice" | "person" | "link";

export interface SnapshotColumn {
  readonly label: string;
  readonly type: SnapshotType;
  readonly unit?: string;
  /** The position of the table this column links into, when that table is in the file. */
  readonly to?: number;
  readonly total?: {
    readonly kind: "sum" | "average";
    readonly value: number | null;
  };
  /** When the values were fixed at publishing, in words. */
  readonly fixed?: string;
}

/** A colour rule that holds: row, column (-1: the whole row), tone. */
export type SnapshotTone = readonly [number, number, ColourTone];

export interface SnapshotTable {
  readonly title: string;
  readonly one?: string;
  readonly columns: readonly SnapshotColumn[];
  readonly rows: readonly (readonly SnapshotCell[])[];
  readonly tones: readonly SnapshotTone[];
}

export interface TableSnapshot {
  readonly version: 1;
  readonly kind: "table";
  /** The stored theme name, as the page's `data-theme` carries it. */
  readonly theme: string;
  readonly title: string;
  /** The first line: as of when, and that the file is not updated. */
  readonly stamp: string;
  /** The tones' resolved colours; without them the page's theme draws them. */
  readonly toneFills?: Partial<Record<ColourTone, string>>;
  readonly tables: readonly SnapshotTable[];
}

export interface TableSnapshotOptions {
  /** The downloader's name, for a colour rule on "@me". */
  readonly me?: string | undefined;
  /** For the "as of" words; the reader's own when left out. */
  readonly timeZone?: string | undefined;
  /** The page's resolved tone colours as "#RRGGBB". */
  readonly toneFills?: Partial<Record<ColourTone, string>> | undefined;
}

const TONES = /^(?:attention|watch|good|note|chart-[1-8])$/;
const FILL = /^#[0-9a-fA-F]{6}$/;
const TYPES = new Set<string>([
  "text",
  "number",
  "date",
  "check",
  "choice",
  "person",
  "link",
]);

export function tableSnapshot(
  plan: DownloadPlan,
  rows: DownloadRows,
  theme: string,
  options: TableSnapshotOptions = {},
): TableSnapshot {
  const rowsOf = plan.tables.map((table) =>
    Object.hasOwn(rows, table.id) ? rows[table.id]! : [],
  );
  const at = new Map(plan.tables.map((table, i) => [table.id, i]));
  const places = rowsOf.map(
    (list) => new Map(list.map((row, i) => [row.id, i])),
  );
  const fills = Object.entries(options.toneFills ?? {}).filter(
    ([tone, fill]) => TONES.test(tone) && FILL.test(fill),
  );
  const tables = plan.tables.map((table, i): SnapshotTable => {
    const list = rowsOf[i]!;
    const totals = totalsOf(table, list);
    const columns = table.columns.map((column): SnapshotColumn => {
      const { tableId } = column.shows;
      const to = tableId === undefined ? undefined : at.get(tableId);
      return {
        label: column.label,
        type: column.shows.type,
        ...(column.unit ? { unit: column.unit } : {}),
        ...(to === undefined ? {} : { to }),
        ...(column.total
          ? {
              total: {
                kind: column.total,
                value: totals.get(column.key) ?? null,
              },
            }
          : {}),
        ...(column.asOf
          ? { fixed: asOfText(column.asOf, options.timeZone) }
          : {}),
      };
    });
    const value = (
      one: DownloadValue,
      to: number | undefined,
    ): SnapshotCell => {
      if (Array.isArray(one))
        return one.map((entry) => value(entry, to) as SnapshotValue);
      if (one === null || one === undefined) return null;
      if (typeof one !== "object") return one;
      const row =
        to === undefined || one.rowId === undefined
          ? undefined
          : places[to]!.get(one.rowId);
      return row === undefined ? cellText(one) : { text: one.text, row };
    };
    const tones: SnapshotTone[] = [];
    const body = list.map((row, r) => {
      const toned = rowTones(plan, table, row, options.me);
      if (toned.row) tones.push([r, -1, toned.row]);
      return table.columns.map((column, c) => {
        if (Object.hasOwn(toned.cells, column.key))
          tones.push([r, c, toned.cells[column.key]!]);
        return value(
          Object.hasOwn(row.cells, column.key) ? row.cells[column.key] : null,
          columns[c]!.to,
        );
      });
    });
    return {
      title: table.title,
      ...(table.one ? { one: table.one } : {}),
      columns,
      rows: body,
      tones,
    };
  });
  return {
    version: 1,
    kind: "table",
    theme,
    title: plan.title,
    stamp: stampSentence(plan.asOf, options.timeZone),
    ...(fills.length ? { toneFills: Object.fromEntries(fills) } : {}),
    tables,
  };
}

/**
 * Whether the snapshot's JSON would pass the limit. Added up a row at a time and left as soon as
 * it does: the whole of a very large table does not fit in one string.
 */
function passesLimit(snapshot: TableSnapshot): boolean {
  const { tables } = snapshot;
  const bare = tables.map((table) => ({ ...table, rows: [], tones: [] }));
  let size = safeSnapshotJson({ ...snapshot, tables: bare }).length;
  for (const { rows, tones } of tables)
    for (const list of [rows, tones])
      for (let i = 0; i < list.length; i += 1) {
        // Each entry, and the comma before all but the first.
        size += safeSnapshotJson(list[i]).length + (i ? 1 : 0);
        if (size > MAX_SNAPSHOT_BYTES) return true;
      }
  return size > MAX_SNAPSHOT_BYTES;
}

/** Why this snapshot cannot become a page, in words; or null. */
export function tooLargeReason(snapshot: TableSnapshot): string | null {
  if (!passesLimit(snapshot)) return null;
  const book = snapshot.tables.length > 1;
  return `This ${book ? "workbook" : "table"} is too large for an interactive page: it holds more than 12 MB of data, the most a page takes. Download it as ${book ? "Excel" : "Excel or CSV"}, or with fewer columns.`;
}

const UNSUPPORTED =
  "This downloaded file could not be opened: it uses an unsupported version.";

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key));
const text = (value: unknown): value is string => typeof value === "string";
const place = (value: unknown, length: number): boolean =>
  Number.isInteger(value) &&
  (value as number) >= 0 &&
  (value as number) < length;

function fits(value: unknown, targetRows: number): boolean {
  if (value === null) return true;
  if (["string", "number", "boolean"].includes(typeof value)) return true;
  return (
    record(value) &&
    only(value, ["text", "row"]) &&
    text(value.text) &&
    place(value.row, targetRows)
  );
}

function tableFits(table: unknown, tables: readonly unknown[]): boolean {
  if (
    !record(table) ||
    !only(table, ["title", "one", "columns", "rows", "tones"]) ||
    !text(table.title) ||
    (table.one !== undefined && !text(table.one)) ||
    !Array.isArray(table.columns) ||
    !Array.isArray(table.rows) ||
    !Array.isArray(table.tones)
  )
    return false;
  const targets: number[] = [];
  for (const column of table.columns as unknown[]) {
    if (
      !record(column) ||
      !only(column, ["label", "type", "unit", "to", "total", "fixed"]) ||
      !text(column.label) ||
      !TYPES.has(column.type as string) ||
      (column.unit !== undefined && !text(column.unit)) ||
      (column.fixed !== undefined && !text(column.fixed)) ||
      (column.to !== undefined && !place(column.to, tables.length))
    )
      return false;
    const { total } = column;
    if (
      total !== undefined &&
      !(
        record(total) &&
        (total.kind === "sum" || total.kind === "average") &&
        (total.value === null || typeof total.value === "number")
      )
    )
      return false;
    const target =
      column.to === undefined ? undefined : tables[column.to as number];
    targets.push(
      record(target) && Array.isArray(target.rows) ? target.rows.length : 0,
    );
  }
  const width = targets.length;
  const height = table.rows.length;
  return (
    (table.rows as unknown[]).every(
      (row) =>
        Array.isArray(row) &&
        row.length === width &&
        row.every((cell, c) =>
          Array.isArray(cell)
            ? cell.every((one) => fits(one, targets[c]!))
            : fits(cell, targets[c]!),
        ),
    ) &&
    (table.tones as unknown[]).every(
      (tone) =>
        Array.isArray(tone) &&
        place(tone[0], height) &&
        (tone[1] === -1 || place(tone[1], width)) &&
        TONES.test(String(tone[2])),
    )
  );
}

/** The snapshot a value is; throws what is wrong, in words. */
export function checkTableSnapshot(value: unknown): TableSnapshot {
  if (
    !record(value) ||
    !only(value, [
      "version",
      "kind",
      "theme",
      "title",
      "stamp",
      "toneFills",
      "tables",
    ]) ||
    value.version !== 1 ||
    value.kind !== "table" ||
    !text(value.theme) ||
    !schemeOf(value.theme) ||
    !text(value.title) ||
    !text(value.stamp) ||
    (value.toneFills !== undefined &&
      !(
        record(value.toneFills) &&
        Object.entries(value.toneFills).every(
          ([tone, fill]) => TONES.test(tone) && FILL.test(String(fill)),
        )
      )) ||
    !Array.isArray(value.tables) ||
    value.tables.length === 0 ||
    !value.tables.every((table, _, all) => tableFits(table, all))
  )
    throw new Error(UNSUPPORTED);
  return value as unknown as TableSnapshot;
}

/** The snapshot of its JSON; throws what is wrong, in words. */
export function readTableSnapshot(
  source: string | null | undefined,
): TableSnapshot {
  if (!source || source.length > MAX_SNAPSHOT_BYTES)
    throw new Error(
      "This downloaded file could not be opened: its data is missing or too large.",
    );
  return checkTableSnapshot(JSON.parse(source));
}
