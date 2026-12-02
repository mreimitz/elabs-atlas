/**
 * DG-521: pruning of stored request answers (`idempotency_results`).
 *
 * A write that carries an Idempotency-Key (HTTP) or an `idempotencyKey`
 * (hosted MCP) keeps its answer so a repeat with the same key replays it
 * (docs/managed-repeated-requests.md). The replay window is 7 days: an
 * answer replays for at least that long, and this daily job deletes it
 * afterwards, so at most about a day later. A repeat after that is a new
 * request.
 *
 * The window is not set here. It is fixed inside the database function
 * `prune_idempotency_results` (migration 126), the only delete path: the
 * runtime holds no DELETE on the table, and the database refuses deleting a
 * row younger than 7 days for every role. This job only bounds the work:
 * one run deletes at most `batches` x `batch` answers, one bounded
 * statement per transaction, and what is left waits for the next run.
 *
 * It runs as a daily job (composition.mjs, on the in-process timer or the
 * run-due trigger of DG-403), never on a request.
 */
export const REQUEST_ANSWER_PRUNE = Object.freeze({
  batch: 1000,
  batches: 100,
});

export async function pruneRequestAnswers({
  store,
  batch = REQUEST_ANSWER_PRUNE.batch,
  batches = REQUEST_ANSWER_PRUNE.batches,
}) {
  if (
    typeof store?.transaction !== "function" ||
    !Number.isInteger(batch) ||
    batch < 1 ||
    batch > 1000 ||
    !Number.isInteger(batches) ||
    batches < 1
  )
    throw new TypeError("Invalid request answer pruning.");
  let pruned = 0;
  for (let i = 0; i < batches; i++) {
    const deleted = await store.transaction((tx) =>
      tx.idempotency.prune({ limit: batch }),
    );
    if (!Number.isSafeInteger(deleted) || deleted < 0 || deleted > batch)
      throw new TypeError("Invalid request answer pruning result.");
    pruned += deleted;
    if (deleted < batch) break;
  }
  return { pruned };
}
