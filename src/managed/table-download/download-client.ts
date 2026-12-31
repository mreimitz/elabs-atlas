/**
 * DG-591: how one download runs (slice 591-D2). The server decides what a file holds
 * (`download-plan` and `download-rows`); this reads all of it, makes the file, has the download
 * noted and only then hands the file over. No record, no file. No React, no DOM.
 */
import {
  isManagedApiError,
  type DownloadRequest,
  type ManagedClient,
} from "../client";
import type { DownloadPlan, DownloadRow, DownloadRows } from "./download-model";

export type DownloadKind = "table" | "workbook";

/** What one download needs of the server. */
export interface DownloadSource {
  readonly kind: DownloadKind;
  readonly id: string;
  plan(input: DownloadRequest, signal?: AbortSignal): Promise<DownloadPlan>;
  rows(
    tableId: string,
    input: DownloadRequest & { cursor?: string },
    signal?: AbortSignal,
  ): Promise<{ rows: DownloadRow[]; nextCursor: string | null }>;
  record(input: DownloadRequest): Promise<unknown>;
}

export function downloadSource(
  client: ManagedClient,
  kind: DownloadKind,
  id: string,
): DownloadSource {
  return {
    kind,
    id,
    plan: (input, signal) => client.downloadPlan(kind, id, input, signal),
    rows: (tableId, input, signal) =>
      client.downloadRows(
        tableId,
        kind === "workbook" ? { ...input, workbook: id } : input,
        signal,
      ),
    record: (input) => client.createTableDownloadRecord(id, input),
  };
}

/** The request of a choice: a workbook has no view of its own. */
export function requestOf(
  kind: DownloadKind,
  choice: DownloadRequest,
): DownloadRequest {
  const { format, columns, audience, view } = choice;
  return {
    format,
    columns,
    audience,
    ...(kind === "table" && view ? { view } : {}),
  };
}

/**
 * All of a plan that a file or the window shows, but for its moment, its name and its counts:
 * rows added while a file is read change the counts, not what the file may hold.
 */
export function sameShape(a: DownloadPlan, b: DownloadPlan): boolean {
  const shape = (plan: DownloadPlan) =>
    JSON.stringify({
      ...plan,
      asOf: null,
      fileName: null,
      tables: plan.tables.map((table) => ({
        ...table,
        rowCount: null,
        privateAnswers: null,
      })),
    });
  return shape(a) === shape(b);
}

/** The table or its access changed while the rows were read; `plan` is what holds now. */
export class DownloadChangedError extends Error {
  constructor(readonly plan: DownloadPlan) {
    super(
      "This changed while it was read, so no file was made. Check what is listed and download again.",
    );
    this.name = "DownloadChangedError";
  }
}

/** The download could not be noted, so no file is handed over. */
export class DownloadRecordError extends Error {
  constructor(override readonly cause: unknown) {
    super("The download could not be noted.");
    this.name = "DownloadRecordError";
  }
}

export interface DownloadProgress {
  stage: "rows" | "file" | "record";
  read: number;
  of: number;
}

export const rowsInPlan = (plan: DownloadPlan): number =>
  plan.tables.reduce((sum, table) => sum + table.rowCount, 0);

/** Every page of every table of the plan. An abort stops before the next request. */
export async function readAllRows(
  source: DownloadSource,
  plan: DownloadPlan,
  choice: DownloadRequest,
  signal: AbortSignal,
  onProgress?: (read: number) => void,
): Promise<DownloadRows> {
  const all: Record<string, DownloadRow[]> = {};
  let read = 0;
  for (const table of plan.tables) {
    const rows: DownloadRow[] = (all[table.id] = []);
    // A row that moves while the pages are read can be answered twice; the file holds it once.
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      signal.throwIfAborted();
      const page: Awaited<ReturnType<DownloadSource["rows"]>> =
        await source.rows(
          table.id,
          { ...requestOf(source.kind, choice), ...(cursor ? { cursor } : {}) },
          signal,
        );
      signal.throwIfAborted();
      for (const row of page.rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        rows.push(row);
        read += 1;
      }
      onProgress?.(read);
      cursor = page.nextCursor;
    } while (cursor);
  }
  return all;
}

/**
 * The rows of the plan the person was shown, or a refusal to mix two states. A cursor the server
 * no longer takes starts again from the first page, once. After the last page the plan is asked
 * again: had anything changed but counts, nothing is written and the new plan is shown.
 */
async function readForPlan(
  source: DownloadSource,
  shown: DownloadPlan,
  choice: DownloadRequest,
  signal: AbortSignal,
  onProgress: (read: number) => void,
): Promise<{ plan: DownloadPlan; rows: DownloadRows }> {
  const request = requestOf(source.kind, choice);
  for (let attempt = 0; ; attempt += 1) {
    let rows: DownloadRows | null = null;
    try {
      rows = await readAllRows(source, shown, choice, signal, onProgress);
    } catch (error) {
      if (!(isManagedApiError(error) && error.code === "invalid-cursor"))
        throw error;
    }
    const now = await source.plan(request, signal);
    signal.throwIfAborted();
    if (!sameShape(shown, now)) throw new DownloadChangedError(now);
    if (rows) return { plan: now, rows };
    if (attempt > 0) throw new DownloadChangedError(now);
  }
}

/** The plan with the counts of the rows that are in the file. */
function counted(plan: DownloadPlan, rows: DownloadRows): DownloadPlan {
  return {
    ...plan,
    tables: plan.tables.map((table) => ({
      ...table,
      rowCount: rows[table.id]?.length ?? 0,
    })),
  };
}

/**
 * One download: read, make, note, hand over. `make` builds the file and answers how to hand it
 * over; nothing reaches the person before the record is written. Once the record is asked for, an
 * abort no longer counts: the download is noted, so the file follows.
 */
export async function runDownload({
  source,
  plan: shown,
  choice,
  signal,
  onProgress,
  make,
}: {
  source: DownloadSource;
  plan: DownloadPlan;
  choice: DownloadRequest;
  signal: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
  make: (
    plan: DownloadPlan,
    rows: DownloadRows,
  ) => Promise<() => void | Promise<void>>;
}): Promise<{ plan: DownloadPlan; rows: DownloadRows }> {
  const of = rowsInPlan(shown);
  onProgress?.({ stage: "rows", read: 0, of });
  const read = await readForPlan(source, shown, choice, signal, (count) =>
    onProgress?.({ stage: "rows", read: count, of }),
  );
  const plan = counted(read.plan, read.rows);
  onProgress?.({ stage: "file", read: of, of });
  const hand = await make(plan, read.rows);
  signal.throwIfAborted();
  onProgress?.({ stage: "record", read: of, of });
  try {
    await source.record(requestOf(source.kind, choice));
  } catch (error) {
    throw new DownloadRecordError(error);
  }
  await hand();
  return { plan, rows: read.rows };
}

/** A refusal or failure in the words the window shows. */
export function downloadErrorText(error: unknown): string {
  if (error instanceof DownloadRecordError)
    return `The download could not be noted, so no file was made. ${downloadErrorText(error.cause)}`;
  if (error instanceof DownloadChangedError) return error.message;
  if (!isManagedApiError(error))
    return error instanceof Error && error.message
      ? error.message
      : "Something went wrong, so no file was made. Try again.";
  switch (error.code) {
    case "download-not-allowed":
      return "The owner does not allow downloads. Ask the owner to allow them.";
    case "view-uses-internal":
      return `This view keeps its rows by ${
        error.column ? `“${error.column}”, a column` : "a column"
      } that may not go to a customer. Open another view, or choose people in our organization.`;
    case "hidden-source":
      return "This view keeps its rows by something from a table you cannot open. Open another view.";
    case "invalid-cursor":
      return "This changed while it was read. Download again to start from the first row.";
    case "invalid-request":
      return "No file can be made of this choice: choose another format or, if the view you had open is gone, close this and open the download again.";
    case "not-found":
      return "You can no longer open this.";
    case "network":
      return "No connection. Check the network and try again.";
    default:
      return "Atlas could not answer. Try again.";
  }
}
