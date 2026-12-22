/** DG-587: making tables: one with its rows, or several at once as a workbook. */
import type { TableOnMap } from "../../spec/table-start.mjs";
import type { GivenTable } from "../../spec/table-workbook.mjs";
import {
  createRows,
  tableTransport,
  type TableTransport,
} from "./table-client";
import { MAX_ROWS_PER_REQUEST } from "./table-paste";

export type NewTableRows = "empty" | "examples";

const idOf = (value: unknown): string => {
  const id = (value as { id?: unknown } | null | undefined)?.id;
  if (typeof id !== "string")
    throw new Error("Atlas sent an answer this page cannot read.");
  return id;
};

/** `POST /api/v1/workbooks`: the new workbook's id. All of it is made, or nothing. */
export async function createWorkbook(
  input: {
    folderId: string;
    yaml: string;
    tables: readonly GivenTable[];
    rows: NewTableRows;
  },
  transport: TableTransport = tableTransport(),
): Promise<string> {
  const answer = (await transport.command(
    "POST",
    "/api/v1/workbooks",
    input,
  )) as { document?: unknown } | null;
  return idOf(answer?.document);
}

/**
 * Adds `rows` to a new table, a request's worth at a time and in order. `"@me"` stands for the
 * person who creates it. Answers how many are in; it stops at the first refusal.
 */
export async function fillTable(
  tableId: string,
  rows: readonly Readonly<Record<string, unknown>>[],
  me: () => Promise<string>,
  transport: TableTransport = tableTransport(),
): Promise<number> {
  let added = 0;
  try {
    const mine = rows.some((row) => Object.values(row).includes("@me"))
      ? await me()
      : "";
    while (added < rows.length) {
      const part = rows.slice(added, added + MAX_ROWS_PER_REQUEST);
      await createRows(
        tableId,
        part.map((row) => ({
          cells: Object.fromEntries(
            Object.entries(row).map(([key, value]) => [
              key,
              value === "@me" ? mine : value,
            ]),
          ),
        })),
        transport,
      );
      added += part.length;
    }
  } catch {
    // The table is there; the caller says how many rows are not.
  }
  return added;
}

export type { TableOnMap };

const documentTables = (documentId: string) =>
  `/api/v1/documents/${encodeURIComponent(documentId)}/tables`;
const tablePath = (tableId: string, what: string) =>
  `/api/v1/tables/${encodeURIComponent(tableId)}/${what}`;

/** The tables of a workbook, document, story or whiteboard, in their order. */
export async function fetchTablesOf(
  documentId: string,
  signal?: AbortSignal,
  transport: TableTransport = tableTransport(),
): Promise<TableOnMap[]> {
  const answer = (await transport.read(documentTables(documentId), signal)) as {
    tables?: unknown;
  } | null;
  if (!Array.isArray(answer?.tables))
    throw new Error("Atlas sent an answer this page cannot read.");
  return answer.tables as TableOnMap[];
}

/** Adds new tables after the ones `documentId` has; the ids of the new ones, in order. */
export async function addTables(
  documentId: string,
  input: { tables: readonly GivenTable[]; rows: NewTableRows },
  transport: TableTransport = tableTransport(),
): Promise<string[]> {
  const answer = (await transport.command(
    "POST",
    documentTables(documentId),
    input,
  )) as { tables?: unknown } | null;
  if (!Array.isArray(answer?.tables))
    throw new Error("Atlas sent an answer this page cannot read.");
  return answer.tables.map(idOf);
}

export type TemplateRows = "none" | "examples";

/** Saves a table, or a workbook with its tables, as a template of the person's own; its id. */
export async function saveTemplate(
  documentId: string,
  input: { title: string; rows: TemplateRows },
  transport: TableTransport = tableTransport(),
): Promise<string> {
  return idOf(
    await transport.command(
      "POST",
      `/api/v1/documents/${encodeURIComponent(documentId)}/template`,
      input,
    ),
  );
}

/** The person's own templates, the newest first. */
export async function fetchOwnTemplates(
  signal?: AbortSignal,
  transport: TableTransport = tableTransport(),
): Promise<{ id: string; title: string; text: string }[]> {
  const answer = (await transport.read("/api/v1/table-templates", signal)) as {
    templates?: { documentId: string; title: string; yaml: string }[];
  } | null;
  if (!Array.isArray(answer?.templates))
    throw new Error("Atlas sent an answer this page cannot read.");
  return answer.templates.map(({ documentId, title, yaml }) => ({
    id: documentId,
    title,
    text: yaml,
  }));
}

/** Takes the table out of its workbook or document, into its folder. */
export async function standAlone(
  tableId: string,
  etag: string,
  transport: TableTransport = tableTransport(),
): Promise<void> {
  await transport.command(
    "POST",
    tablePath(tableId, "stand-alone"),
    {},
    undefined,
    etag,
  );
}

/** Makes a workbook around a table that stands alone, with new tables beside it. */
export async function workbookAround(
  tableId: string,
  etag: string,
  input: {
    title?: string;
    tables?: readonly GivenTable[];
    rows?: NewTableRows;
  },
  transport: TableTransport = tableTransport(),
): Promise<{ workbookId: string; tables: string[] }> {
  const answer = (await transport.command(
    "POST",
    tablePath(tableId, "workbook"),
    input,
    undefined,
    etag,
  )) as { document?: unknown; tables?: unknown } | null;
  return {
    workbookId: idOf(answer?.document),
    tables: Array.isArray(answer?.tables) ? answer.tables.map(idOf) : [],
  };
}
