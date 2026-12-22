/**
 * DG-586: the tables this table's columns link to, as definitions the page can offer columns of.
 * Each is read once per page: its columns change over there, not here. A table the person cannot open is absent, so nothing
 * on the page ever names it.
 */
import { useEffect, useMemo, useState } from "react";
import {
  heldTableText,
  SAVE_DEPS,
  type InternalSaveDeps,
} from "./table-column-internal";
import {
  readTableDefinition,
  type TableColumn,
  type TableRow,
} from "./table-client";
import { linkEntries, linkedTableId } from "./table-links";

export interface LinkedTable {
  readonly id: string;
  readonly title: string;
  readonly columns: readonly TableColumn[];
}

export type LinkedTables = ReadonlyMap<string, LinkedTable>;

const NONE: LinkedTables = new Map();
const NAME_TYPES = ["text", "choice", "number", "date"];

/**
 * The column that names a table's rows, as the server picks it (`nameKeyOf`,
 * server/managed/table-links.mjs): the first a person types into, in the order written.
 */
export const nameColumn = (
  columns: readonly TableColumn[],
): TableColumn | null =>
  columns.find((column) => NAME_TYPES.includes(column.type)) ?? null;

/** Reads one table's definition; null when it is closed to this person or no table. */
export async function readLinkedTable(
  id: string,
  deps: InternalSaveDeps,
): Promise<LinkedTable | null> {
  try {
    const read = readTableDefinition(await heldTableText(id, deps));
    return read ? { id, title: read.title, columns: read.columns } : null;
  } catch {
    return null;
  }
}

/** The definitions of the tables `columns` link to, as they arrive. */
export function useLinkedTables(
  columns: readonly TableColumn[],
  enabled: boolean,
  deps: InternalSaveDeps = SAVE_DEPS,
): LinkedTables {
  const wanted = useMemo(
    () =>
      enabled
        ? [
            ...new Set(
              columns
                .filter((c) => c.type === "link" && !c.closed && c.table)
                .map((c) => linkedTableId(c.table)),
            ),
          ]
            .sort()
            .join("\n")
        : "",
    [columns, enabled],
  );
  const [found, setFound] = useState<LinkedTables>(NONE);
  useEffect(() => {
    if (wanted === "") return;
    let left = false;
    void Promise.all(
      wanted.split("\n").map((id) => readLinkedTable(id, deps)),
    ).then((tables) => {
      if (left) return;
      setFound(
        new Map(
          tables.flatMap((table): [string, LinkedTable][] =>
            table ? [[table.id, table]] : [],
          ),
        ),
      );
    });
    return () => {
      left = true;
    };
  }, [wanted, deps]);
  return wanted === "" ? NONE : found;
}

/** A column of another table that stops working with a column of this one, in `useLine`'s shape. */
export interface UseElsewhere {
  readonly what: "table";
  readonly id: string;
  readonly name: string;
  readonly how: string;
}

/**
 * The "Add up" columns of the tables this one links to that read `key` here. They live only over
 * there (an added-up column needs a link back to its table), so those tables are read again now:
 * one may have been added since the page opened. A table closed to this person is not named.
 */
export async function addedUpElsewhere(
  tableId: string,
  key: string,
  columns: readonly TableColumn[],
  deps: InternalSaveDeps,
): Promise<UseElsewhere[]> {
  const ids = new Set(
    columns
      .filter((c) => c.type === "link" && !c.closed && c.table)
      .map((c) => linkedTableId(c.table)),
  );
  ids.delete(tableId);
  const tables = await Promise.all(
    [...ids].map((id) => readLinkedTable(id, deps)),
  );
  return tables.flatMap((table) =>
    (table?.columns ?? [])
      .filter(
        (c) =>
          c.type === "rollup" &&
          linkedTableId(c.table) === tableId &&
          [c.column, c.link, c.where?.key].includes(key),
      )
      .map((c) => ({
        what: "table" as const,
        id: `${table!.id}/${c.key}`,
        name: c.label,
        how: `in ${table!.title} adds it up`,
      })),
  );
}

/** Whether a lookup may show this column: not the one that names the row, and not a link. */
const canShow = (table: LinkedTable, column: TableColumn) =>
  column.type !== "link" && column.key !== nameColumn(table.columns)?.key;

/** A column over there, and the column here that shows it already. */
export interface ShowChoice {
  readonly column: TableColumn;
  readonly shown: TableColumn | null;
}

/** Everything `link` could show from its table, in that table's order. */
export const showChoices = (
  link: TableColumn,
  table: LinkedTable,
  columns: readonly TableColumn[],
): ShowChoice[] =>
  table.columns
    .filter((column) => canShow(table, column))
    .map((column) => ({
      column,
      shown:
        columns.find(
          (c) =>
            c.type === "lookup" &&
            c.via === link.key &&
            c.column === column.key,
        ) ?? null,
    }));

/** The name a shown column takes here: its own, or with the link's in front when that is taken. */
export function shownLabel(
  link: TableColumn,
  column: TableColumn,
  columns: readonly TableColumn[],
): string {
  const taken = (label: string) =>
    columns.some((c) => c.label.toLowerCase() === label.toLowerCase());
  if (!taken(column.label)) return column.label;
  const first = `${link.label} ${column.label.toLowerCase()}`;
  let label = first;
  for (let n = 2; taken(label); n++) label = `${first} ${n}`;
  return label;
}

/** A new shown column goes after its link and after those already shown through it. */
export function shownAfter(
  link: TableColumn,
  columns: readonly TableColumn[],
): string {
  let after = link.key;
  for (let i = columns.findIndex((c) => c.key === link.key) + 1; ; i++) {
    const next = columns[i];
    if (next?.type !== "lookup" || next.via !== link.key) return after;
    after = next.key;
  }
}

/** A column over there whose name holds what is typed as a new column's name. */
export interface NameSuggestion {
  readonly link: TableColumn;
  readonly table: LinkedTable;
  readonly column: TableColumn;
}

/** Up to three columns of linked tables named like `typed` that are not shown here yet. */
export function nameSuggestions(
  typed: string,
  columns: readonly TableColumn[],
  tables: LinkedTables,
): NameSuggestion[] {
  const text = typed.trim().toLowerCase();
  if (text.length < 2) return [];
  return columns
    .flatMap((link): NameSuggestion[] => {
      const table =
        link.type === "link" ? tables.get(linkedTableId(link.table)) : null;
      if (!table) return [];
      return showChoices(link, table, columns)
        .filter((c) => !c.shown && c.column.label.toLowerCase().includes(text))
        .map((c) => ({ link, table, column: c.column }));
    })
    .slice(0, 3);
}

/** Where the value of a shown column comes from: the table, and the one row when there is one. */
export function shownFromRow(
  column: TableColumn,
  row: TableRow | undefined,
  columns: readonly TableColumn[],
): { readonly tableId: string; readonly rowId: string | null } | null {
  if (column.type !== "lookup") return null;
  const link = columns.find((c) => c.key === column.via);
  if (link?.type !== "link" || link.closed) return null;
  const linked = linkEntries(row?.cells[link.key]).filter(
    (entry) => entry.id !== undefined && !entry.deleted,
  );
  return {
    tableId: linkedTableId(link.table),
    rowId: linked.length === 1 ? linked[0]!.id! : null,
  };
}
