/**
 * Undo of a row delete (tables follow-up "undelete rows by id"). The undo first asks the server to
 * bring the deleted rows back with their own ids (`POST …/rows/undelete`), so their comments,
 * history and the links other tables hold to them return. Only when the server refuses for a
 * reason other than rights (a row that cannot come back, a limit, an older server) does the undo
 * fall back to adding the rows anew, and the result says so, with the old-to-new id map the undo
 * stacks need. A rights refusal (401, 403) never falls back: adding the rows anew would be refused
 * the same way, or would sidestep "own rows only".
 *
 * Pure: the two writes are passed in, so a unit test drives every path without a server.
 */

/** What an undo of a row delete did. */
export type RowDeleteUndo =
  | { readonly restored: "same-ids" }
  | {
      readonly restored: "recreated";
      /** Old row id to the id of the row added in its place. */
      readonly idMap: ReadonlyMap<string, string>;
      /** The refusal that made the undo add the rows anew (`not-deleted`, `limit-reached`, …). */
      readonly reason: string;
    };

/** An HTTP refusal from the Atlas API, by shape (the class may be loaded twice by a bundler). */
function httpRefusal(
  error: unknown,
): { readonly status: number; readonly code: string } | null {
  if (!(error instanceof Error)) return null;
  if (error.name !== "TableApiError" && error.name !== "ManagedApiError")
    return null;
  const { status, code } = error as Error & {
    status?: unknown;
    code?: unknown;
  };
  if (typeof status !== "number" || !Number.isInteger(status)) return null;
  return { status, code: typeof code === "string" ? code : "unknown" };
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
 * re-create them and return the id map. A rights refusal, or a failure that is not an HTTP answer,
 * is thrown unchanged and nothing is re-created.
 */
export async function undoRowDelete(
  ids: readonly string[],
  writes: {
    readonly undelete: (ids: readonly string[]) => Promise<unknown>;
    readonly recreate: () => Promise<ReadonlyMap<string, string>>;
  },
): Promise<RowDeleteUndo> {
  try {
    await writes.undelete(ids);
    return { restored: "same-ids" };
  } catch (error) {
    if (!undeleteFallsBack(error)) throw error;
    const idMap = await writes.recreate();
    return {
      restored: "recreated",
      idMap,
      reason: httpRefusal(error)?.code ?? "unknown",
    };
  }
}
