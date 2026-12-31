/**
 * DG-615 milestone 5: an erased table row stays erased after a restore.
 *
 * Every erasure leaves a receipt in `table_erasures` (store, row, workspace,
 * who, when; no content; migration 164). A backup taken before the erasure
 * still holds the row, so every restore applies the receipts again:
 *
 * - the row dump restore (scripts/restore-table-rows.mjs, and
 *   scripts/restore-managed.mjs with --table-rows) calls `reapplyErasures` in
 *   its own transaction once the stores are filled;
 * - a restore to a moment loses the receipts written after that moment, so the
 *   operator exports them from the database being replaced
 *   (`readErasureReceipts`) and applies them to the restored one
 *   (`recordErasureReceipts`, then `reapplyErasures`).
 *
 * DG-593: a receipt of a table also speaks for the copies that publications
 * show of it (migration 179), whichever comes back first: the copy or the
 * receipt, and also when the table itself is purged.
 *
 * A receipt is a promise already made, and it must hold even if the switch is
 * later turned off: nothing here reads ATLAS_TABLE_ERASURE, and the person who
 * erased the row need not exist any more. The database functions (migration
 * 165) check only that a receipt and its table belong to the workspace being
 * restored. Every function takes a query handle (`{ query(text, values) }`),
 * a client inside the caller's transaction.
 */

/** Receipts per call of restore_table_erasures, the most it takes. */
export const RECEIPT_BATCH = 500;

/**
 * Deletes again, for every table of the workspace and every copy of one, what a
 * receipt of the store or of the copy's table names and a
 * restore brought back (rows, their changes and link entries both ways), and
 * lowers the store counters to match. Answers how many receipts found
 * anything; a second run answers 0.
 */
export async function reapplyErasures(q, tenantId) {
  const result = await q.query(
    "SELECT public.reapply_table_erasures($1::uuid)::int AS erased",
    [tenantId],
  );
  return Number(result.rows[0]?.erased ?? 0);
}

/**
 * The workspace's receipts written at or after `since` (an ISO time), oldest
 * first, as `{ store, row, actor, at }` with `at` in ISO 8601.
 */
export async function readErasureReceipts(q, tenantId, since) {
  const result = await q.query(
    "SELECT e.store_id AS store, e.row_id AS row, e.actor, to_json(e.at) #>> '{}' AS at FROM public.table_erasures e WHERE e.tenant_id = $1::uuid AND e.at >= $2::timestamptz ORDER BY e.at, e.store_id, e.row_id",
    [tenantId, since],
  );
  return result.rows.map(({ store, row, actor, at }) => ({
    store,
    row,
    actor,
    at,
  }));
}

/**
 * Writes receipts carried over from the database a restore replaced, in
 * batches. A receipt already held is passed over; one of another workspace
 * stops the whole call. Answers how many were written.
 */
export async function recordErasureReceipts(q, tenantId, receipts) {
  let recorded = 0;
  for (let i = 0; i < receipts.length; i += RECEIPT_BATCH) {
    const result = await q.query(
      "SELECT public.restore_table_erasures($1::uuid, $2::jsonb)::int AS recorded",
      [tenantId, JSON.stringify(receipts.slice(i, i + RECEIPT_BATCH))],
    );
    recorded += Number(result.rows[0]?.recorded ?? 0);
  }
  return recorded;
}
