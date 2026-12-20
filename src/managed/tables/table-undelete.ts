/**
 * Undo of a row delete (tables follow-up "undelete rows by id"). The undo first asks the server to
 * bring the deleted rows back with their own ids (`POST …/rows/undelete`), so their comments,
 * history and the links other tables hold to them return. The server answers all or none, so a
 * refusal is taken apart here:
 *
 * - `not-deleted` names each refused row with its reason. A row that is `live` is already back
 *   (someone brought it back) and is left as it is: making it again would show it twice. The rows
 *   not named are asked for once more by id. Only the `expired` and `unknown` rows (and, when that
 *   second ask is refused too, the rest) are made again from their values under new ids. A second
 *   `not-deleted` is taken apart the same way: a row it names `live` is left as it is.
 * - Any other HTTP refusal except rights (a limit, 429; a table gone, 404; an older server) makes
 *   every row again under new ids.
 * - A rights refusal (401, 403) never falls back: adding the rows anew would be refused the same
 *   way, or would sidestep "own rows only". Neither does a failure that is not an HTTP answer (the
 *   network, a broken answer): the caller reports it and nothing is made. A yes whose answer could
 *   not be read is no failure: `undeleteAndRead` reads the rows back by id so they show.
 *
 * The result says which happened, with the old-to-new id map the undo stacks need when rows were
 * made again, and `undoWords` gives the toast words for each reason. Pure: the writes are passed
 * in, so a unit test drives every path without a server.
 */
import {
  rowsAlreadyBackMessage,
  rowsExpiredMessage,
  rowsOverLimitMessage,
  rowsRecreatedMessage,
  rowsUnknownMessage,
  undeleteForbiddenMessage,
} from "./labels";

/** Why the server would not bring a row back (`409 not-deleted`, per row). */
export type UndeleteReason = "live" | "expired" | "unknown";

/** What an undo of a row delete did. */
export type RowDeleteUndo =
  | {
      readonly restored: "same-ids";
      /** Rows that were already back before the undo; left as they are. */
      readonly live: readonly string[];
    }
  | {
      readonly restored: "recreated";
      /** Old row id to the id of the row added in its place. */
      readonly idMap: ReadonlyMap<string, string>;
      /** The HTTP status of the refusal that made rows anew (409, 429, 404, …). */
      readonly status: number;
      /** Its code (`not-deleted`, `capacity-exceeded`, …). */
      readonly reason: string;
      /** Rows that were already back before the undo; left as they are, never made again. */
      readonly live: readonly string[];
      /** Rows made anew because they were deleted too long ago (`expired`). */
      readonly expired: readonly string[];
      /** Rows made anew because the table's history does not hold them (`unknown`). */
      readonly unknown: readonly string[];
      /** Every row made anew (old ids), whatever the reason. */
      readonly recreated: readonly string[];
    };

interface HttpRefusal {
  readonly status: number;
  readonly code: string;
  readonly refused: readonly {
    readonly rowId: string;
    readonly reason: UndeleteReason;
  }[];
}

const REASONS: readonly string[] = ["live", "expired", "unknown"];

/** An HTTP refusal from the Atlas API, by shape (the class may be loaded twice by a bundler). */
function httpRefusal(error: unknown): HttpRefusal | null {
  if (!(error instanceof Error)) return null;
  if (error.name !== "TableApiError" && error.name !== "ManagedApiError")
    return null;
  const { status, code, refused } = error as Error & {
    status?: unknown;
    code?: unknown;
    refused?: unknown;
  };
  // Status 0 is the client's own "network" refusal: no answer came.
  if (typeof status !== "number" || !Number.isInteger(status) || status < 400)
    return null;
  const rows = Array.isArray(refused)
    ? refused.flatMap((entry: unknown) => {
        const r = entry as { rowId?: unknown; reason?: unknown } | null;
        return r &&
          typeof r.rowId === "string" &&
          typeof r.reason === "string" &&
          REASONS.includes(r.reason)
          ? [{ rowId: r.rowId, reason: r.reason as UndeleteReason }]
          : [];
      })
    : [];
  return {
    status,
    code: typeof code === "string" ? code : "unknown",
    refused: rows,
  };
}

/**
 * Whether a refused undelete may fall back to adding the rows anew: yes for every HTTP refusal
 * except a rights one (401, 403); no for anything that is not an HTTP answer (a broken answer, a
 * network failure), which the caller reports as it is.
 */
export function undeleteFallsBack(error: unknown): boolean {
  const refusal = httpRefusal(error);
  if (!refusal) return false;
  return refusal.status !== 401 && refusal.status !== 403;
}

/**
 * Undo a row delete: undelete the rows by id; when that is refused for a reason other than rights,
 * bring back what can come back by id, leave rows already back alone, and make the rest again.
 * A rights refusal, or a failure that is not an HTTP answer, is thrown unchanged and nothing is
 * made.
 */
export async function undoRowDelete(
  ids: readonly string[],
  writes: {
    /** Brings these rows back by id, all or none; throws the server's refusal. */
    readonly undelete: (ids: readonly string[]) => Promise<unknown>;
    /** Makes these rows again from their values; old id to new id. */
    readonly recreate: (
      ids: readonly string[],
    ) => Promise<ReadonlyMap<string, string>>;
  },
): Promise<RowDeleteUndo> {
  try {
    await writes.undelete(ids);
    return { restored: "same-ids", live: [] };
  } catch (error) {
    if (!undeleteFallsBack(error)) throw error;
    const first = httpRefusal(error) as HttpRefusal;
    /** Each row a `not-deleted` refusal named, with its reason (both asks). */
    const why = new Map<string, UndeleteReason>();
    const note = (refused: HttpRefusal) => {
      if (refused.code !== "not-deleted") return;
      for (const r of refused.refused) why.set(r.rowId, r.reason);
    };
    note(first);
    let refusal = first;
    /** The rows the second ask brought back by id. */
    let backAgain: ReadonlySet<string> = new Set();
    if (why.size > 0) {
      // The rows the server did not name can still come back by id.
      const rest = ids.filter((id) => !why.has(id));
      if (rest.length > 0) {
        try {
          await writes.undelete(rest);
          backAgain = new Set(rest);
        } catch (again) {
          if (!undeleteFallsBack(again)) throw again;
          refusal = httpRefusal(again) as HttpRefusal;
          // Taken apart like the first: a row it names `live` is back and stays as it is.
          note(refusal);
        }
      }
    }
    const pick = (reason: UndeleteReason) =>
      ids.filter((id) => why.get(id) === reason);
    const live = pick("live");
    const expired = pick("expired");
    const unknown = pick("unknown");
    const remake = ids.filter(
      (id) => why.get(id) !== "live" && !backAgain.has(id),
    );
    if (remake.length === 0) return { restored: "same-ids", live };
    const idMap = await writes.recreate(remake);
    return {
      restored: "recreated",
      idMap,
      status: refusal.status,
      reason: refusal.code,
      live,
      expired,
      unknown,
      recreated: remake,
    };
  }
}

/**
 * The toast words after an undo of a delete: one sentence per reason, in the order the reasons
 * are listed; none when every row came back by id.
 */
export function undoWords(outcome: RowDeleteUndo): string[] {
  const said: string[] = [];
  if (outcome.live.length > 0)
    said.push(rowsAlreadyBackMessage(outcome.live.length));
  if (outcome.restored === "same-ids") return said;
  if (outcome.expired.length > 0)
    said.push(rowsExpiredMessage(outcome.expired.length));
  if (outcome.unknown.length > 0)
    said.push(rowsUnknownMessage(outcome.unknown.length));
  const rest =
    outcome.recreated.length - outcome.expired.length - outcome.unknown.length;
  if (rest > 0)
    said.push(
      outcome.status === 429
        ? rowsOverLimitMessage(rest)
        : rowsRecreatedMessage(rest),
    );
  return said;
}

/**
 * A row the server brought back by id: from its answer, or read again when that answer was
 * broken.
 */
export interface BackRow {
  readonly rowId: string;
  readonly version: number;
  readonly position?: string;
  /** The row's cells as the server holds them, when read again; not in an undelete answer. */
  readonly cells?: Readonly<Record<string, unknown>>;
}

/**
 * Undelete by id, and read the rows back when the server said yes but its answer could not be
 * read (the client's `invalid-undelete`: a 2xx whose body is not the undelete's). The rows are back
 * under their ids then, so they are read by id and shown; a row the re-read no longer finds
 * (deleted again since) is left out. A failed re-read is thrown as `invalid-undelete`, never as
 * the re-read's own HTTP refusal: `undoRowDelete` would take that for a refused undelete and make
 * rows anew that are already back.
 */
export async function undeleteAndRead(
  ids: readonly string[],
  io: {
    readonly undelete: (ids: readonly string[]) => Promise<readonly BackRow[]>;
    readonly reread: (ids: readonly string[]) => Promise<
      readonly {
        readonly id: string;
        readonly version: number;
        readonly position?: string;
        readonly cells: Readonly<Record<string, unknown>>;
      }[]
    >;
  },
): Promise<readonly BackRow[]> {
  try {
    return await io.undelete(ids);
  } catch (error) {
    if (!answerUnreadable(error)) throw error;
    let rows: Awaited<ReturnType<typeof io.reread>>;
    try {
      rows = await io.reread(ids);
    } catch {
      throw new Error("invalid-undelete");
    }
    const asked = new Set(ids);
    return rows
      .filter((r) => asked.has(r.id))
      .map((r) => ({
        rowId: r.id,
        version: r.version,
        ...(r.position ? { position: r.position } : {}),
        cells: r.cells,
      }));
  }
}

/**
 * The client's own "the server said yes, but its answer is not an undelete's" (never an HTTP
 * refusal).
 */
function answerUnreadable(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message === "invalid-undelete" &&
    httpRefusal(error) === null
  );
}

/** The words for an undo the server refused on rights (403); null for any other failure. */
export function undoRefusedWords(error: unknown): string | null {
  return httpRefusal(error)?.status === 403 ? undeleteForbiddenMessage : null;
}
