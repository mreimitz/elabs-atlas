import { DEFAULT_CURSOR_TTL_MS } from "./cursors.mjs";

/**
 * DG-339 (event-time refinements): pruning of the access marks (migration
 * 087) that can no longer change what a reader is shown.
 *
 * The change stream's filter reads, for a reader, the newest tenant-wide
 * mark and the newest mark of that reader at or above a page's first event
 * (`tx.outbox.accessFence`). A group has a mark at or above a position
 * exactly when its newest mark is, so every mark that is not the newest of
 * its group (tenant-wide, or one person's) changes no reader's result at any
 * position. This job deletes those, and of them only the ones recorded
 * longer ago than a resume ID lives (15 minutes, the cursor lifetime), so
 * the recent history stays readable. It keeps the newest tenant-wide mark
 * and each person's newest mark however old; the database refuses to delete
 * either (migration 090).
 *
 * It runs as a daily job (composition.mjs, at start and once per UTC day),
 * never on a request: a stream poll, a sign-in or a policy change writes or
 * reads no more statements than before. One run deletes at most
 * `batches` x `batch` marks, one bounded statement per transaction; what is
 * left waits for the next run.
 */
export const ACCESS_MARK_PRUNE = Object.freeze({
  retentionMs: DEFAULT_CURSOR_TTL_MS,
  batch: 1000,
  batches: 100,
});

export async function pruneAccessMarks({
  store,
  clock = Date.now,
  retentionMs = ACCESS_MARK_PRUNE.retentionMs,
  batch = ACCESS_MARK_PRUNE.batch,
  batches = ACCESS_MARK_PRUNE.batches,
}) {
  if (
    typeof store?.transaction !== "function" ||
    typeof clock !== "function" ||
    !Number.isSafeInteger(retentionMs) ||
    retentionMs < DEFAULT_CURSOR_TTL_MS ||
    !Number.isInteger(batch) ||
    batch < 1 ||
    batch > 1000 ||
    !Number.isInteger(batches) ||
    batches < 1
  )
    throw new TypeError("Invalid access mark pruning.");
  // One cutoff for the run: marks recorded while it runs are never candidates.
  const before = new Date(clock() - retentionMs);
  let pruned = 0;
  for (let i = 0; i < batches; i++) {
    const deleted = await store.transaction((tx) =>
      tx.outbox.pruneAccessMarks({ before, limit: batch }),
    );
    if (!Number.isSafeInteger(deleted) || deleted < 0)
      throw new TypeError("Invalid access mark pruning result.");
    pruned += deleted;
    if (deleted < batch) break;
  }
  return { pruned };
}
