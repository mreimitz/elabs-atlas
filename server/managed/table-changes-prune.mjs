/**
 * DG-594: pruning of a table's changes (`table_row_changes`, migration 149).
 *
 * Every change of a row is kept so a person can read a row's changes and
 * bring a cell, a row or a whole table back to a moment (RS-45 decision 6).
 * They are kept `keepDays` days, the operator setting
 * ATLAS_TABLE_CHANGES_DAYS (config.mjs): 90 by default, never fewer, at most
 * TABLE_CHANGES_DAYS.max. This daily job deletes the older ones.
 *
 * The delete path is the database function `prune_table_row_changes`
 * (migration 160): SECURITY DEFINER, refusing fewer than 90 days for every
 * caller, with each call deleting at most 1000 of the oldest changes and
 * skipping rows another transaction holds. Since migration 178 it also locks
 * the `table_stores` row of every table it deletes changes of, until its
 * transaction ends, and passes over a table another transaction holds; such a
 * table does not use up the batch and is taken by the next daily run, since a
 * run ends at the first batch that is not full. The runtime holds no DELETE on the
 * table. This job only bounds the work: one run deletes at most
 * `batches` x `batch` changes, one short statement per transaction, so no
 * long lock is ever held on the change log; what is left waits for the next
 * run.
 *
 * It runs as a daily job (composition.mjs, on the in-process timer or the
 * run-due trigger of DG-403), never on a request, and is safe to repeat. Each
 * run logs one `table-changes-pruned` line with the count; `more: true` says
 * the run stopped at its batch cap with a full last batch, so older changes
 * are probably still waiting (a backlog the next runs work through).
 */
export const TABLE_CHANGES_DAYS = Object.freeze({
  default: 90,
  // The contract's floor (decision 6): history and restore reach back 90 days.
  min: 90,
  max: 3650,
});
export const TABLE_CHANGES_PRUNE = Object.freeze({
  batch: 1000,
  batches: 100,
});

export async function pruneTableChanges({
  store,
  keepDays = TABLE_CHANGES_DAYS.default,
  batch = TABLE_CHANGES_PRUNE.batch,
  batches = TABLE_CHANGES_PRUNE.batches,
  log = () => {},
}) {
  if (
    typeof store?.transaction !== "function" ||
    typeof log !== "function" ||
    !Number.isInteger(keepDays) ||
    keepDays < TABLE_CHANGES_DAYS.min ||
    keepDays > TABLE_CHANGES_DAYS.max ||
    !Number.isInteger(batch) ||
    batch < 1 ||
    batch > 1000 ||
    !Number.isInteger(batches) ||
    batches < 1
  )
    throw new TypeError("Invalid table change pruning.");
  let pruned = 0;
  let more = false;
  for (let i = 0; i < batches; i++) {
    const deleted = await store.transaction(async (tx) => {
      tx.write();
      const { rows } = await tx.query(
        "SELECT public.prune_table_row_changes($1::int, $2::int)::int AS deleted",
        [keepDays, batch],
      );
      return rows[0]?.deleted;
    });
    if (!Number.isSafeInteger(deleted) || deleted < 0 || deleted > batch)
      throw new TypeError("Invalid table change pruning result.");
    pruned += deleted;
    if (deleted < batch) break;
    more = i === batches - 1;
  }
  log({ event: "table-changes-pruned", pruned, more });
  return { pruned };
}
