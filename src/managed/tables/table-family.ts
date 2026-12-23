/**
 * DG-587: the tables that belong together: those of one workbook, document, story or whiteboard.
 * Remembered per parent in the page cache, so going from one table to the next draws the strip at
 * once, and asked again behind it. React-free but for the one hook.
 */
import { managedClient } from "../store";
import type { DocumentKind } from "../guards";
import { pageCache, usePageRead, type Held } from "../page-cache";
import {
  publishedDocumentView,
  readDocumentOrPublished,
} from "../published-read";
import type { MapTable } from "./table-map-place";
import { fetchTablesOf, type TableOnMap } from "./workbook-client";

export interface TableFamily {
  readonly parent: {
    readonly id: string;
    readonly title: string;
    readonly kind: DocumentKind;
    readonly folderId: string;
  };
  readonly tables: readonly TableOnMap[];
}

const FAMILY = "table-family";
const familyKey = (parentId: string) => [FAMILY, parentId] as const;

export async function readFamily(
  parentId: string,
  signal?: AbortSignal,
): Promise<TableFamily> {
  // A reader of Public has no author read: they get the published parent (DG-588).
  const [read, tables] = await Promise.all([
    readDocumentOrPublished(managedClient(), parentId, signal),
    fetchTablesOf(parentId, signal),
  ]);
  const { id, title, kind, folderId } =
    read.source === "head"
      ? read.document
      : publishedDocumentView(read.published).document;
  return { parent: { id, title, kind, folderId }, tables };
}

/** The remembered family of `documentId`: its own, or the one it is a table of. */
export function heldFamily(documentId: string): TableFamily | null {
  for (const [, held] of pageCache().getQueriesData<Held<TableFamily>>({
    queryKey: [FAMILY],
  })) {
    const family = held?.value;
    if (
      family &&
      (family.parent.id === documentId ||
        family.tables.some(({ id }) => id === documentId))
    )
      return family;
  }
  return null;
}

/** The kind of a table no folder lists, before its page has read it. */
export const heldTableKind = (documentId: string): "table" | undefined =>
  heldFamily(documentId)?.tables.some(({ id }) => id === documentId)
    ? "table"
    : undefined;

/** Changes the remembered family at once; the page asks the server behind it. */
export function changeFamily(
  parentId: string,
  change: (family: TableFamily) => TableFamily,
): void {
  pageCache().setQueryData<Held<TableFamily>>(familyKey(parentId), (held) =>
    held ? { ...held, value: change(held.value) } : held,
  );
}

/** Asks for the family again; an open strip or map shows the new answer. */
export const refreshFamily = (parentId: string): Promise<void> =>
  pageCache().invalidateQueries({ queryKey: familyKey(parentId) });

export function useTableFamily(parentId: string | null, version = "") {
  return usePageRead<TableFamily>(
    parentId === null ? null : familyKey(parentId),
    { read: (signal) => readFamily(parentId!, signal) },
    { version },
  );
}

/** The family as the map draws it: a line only where the other table is in it too. */
export function mapTables(tables: readonly TableOnMap[]): MapTable[] {
  const here = new Set(tables.map(({ id }) => id));
  return tables.map(({ id, title, rows, columns, links }) => {
    const to = new Map(
      links.flatMap(({ key, table }) =>
        "id" in table && here.has(table.id) ? [[key, table.id] as const] : [],
      ),
    );
    return {
      id,
      title,
      rows,
      columns: columns.map(({ key, label, type }) => ({
        key,
        label,
        type,
        ...(to.has(key) ? { to: to.get(key)! } : {}),
      })),
    };
  });
}

/** The titles of the other tables whose link columns name `tableId`. */
export const tablesNaming = (
  tables: readonly TableOnMap[],
  tableId: string,
): string[] =>
  tables
    .filter(
      ({ id, links }) =>
        id !== tableId &&
        links.some(({ table }) => "id" in table && table.id === tableId),
    )
    .map(({ title }) => title);

/** The lists more than one column takes its choices from. */
export function sharedLists(
  tables: readonly TableOnMap[],
): { list: string; label: string; tables: string[] }[] {
  const uses = new Map<string, { label: string; tables: string[] }>();
  const columns = new Map<string, number>();
  for (const { title, columns: own } of tables)
    for (const { list, label } of own) {
      if (list === undefined) continue;
      const use = uses.get(list) ?? { label, tables: [] };
      if (!use.tables.includes(title)) use.tables.push(title);
      uses.set(list, use);
      columns.set(list, (columns.get(list) ?? 0) + 1);
    }
  return [...uses]
    .filter(([list]) => columns.get(list)! > 1)
    .map(([list, use]) => ({ list, ...use }));
}
