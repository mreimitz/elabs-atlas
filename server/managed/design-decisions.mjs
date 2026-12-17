/**
 * DG-547: which design and theme package versions a resolution asks the reader's
 * `publication.read` for. One decision reads that version's whole chain of revisions, so deciding
 * every version of a name costs the square of its releases, and a design released often enough
 * would become unreadable for everyone. So a resolution runs over every version that is not yet
 * known to be unreadable, and only the versions its answer rests on are decided
 * (src/spec/theme-resolution.mjs, "Deciding late"). An unreadable one is dropped and the
 * resolution runs again, so the answer is the one over the readable versions alone, and no
 * version the reader may not read ever contributes to it.
 *
 * - `memoised(tx, readable)` the reader's decision by publication id, asked at most once per
 *   transaction and reader function; nothing is kept between transactions.
 * - `createDecisions(tx, readable)` `{ may, excluded, settle }`: `may` that decision, `excluded`
 *   the unreadable ids found so far (for `createDesignIndex`), `settle(resolve)` the loop above
 *   over the synchronous `resolve(used)`.
 */
import { StoreError } from "./store-errors.mjs";

const readMemo = new WeakMap();
export function memoised(tx, readable) {
  let byReader = readMemo.get(tx);
  if (!byReader) readMemo.set(tx, (byReader = new WeakMap()));
  let decided = byReader.get(readable);
  if (!decided) byReader.set(readable, (decided = new Map()));
  return async (publicationId) => {
    if (!decided.has(publicationId))
      decided.set(publicationId, Boolean(await readable({ publicationId })));
    return decided.get(publicationId);
  };
}

export function createDecisions(tx, readable) {
  const may = memoised(tx, readable);
  const accepted = new Set();
  const excluded = new Set();
  /** The first unreadable id of `used`, or null; in order, so nothing past it is decided. */
  const firstUnreadable = async (used) => {
    for (const id of used) {
      if (accepted.has(id)) continue;
      if (!(await may(id))) return id;
      accepted.add(id);
    }
    return null;
  };
  return {
    may,
    excluded,
    async settle(resolve) {
      for (;;) {
        const used = new Set();
        const result = resolve(used);
        const unreadable = await firstUnreadable(used);
        if (unreadable === null) return result;
        // An index that ignores `excluded` would never settle.
        if (excluded.has(unreadable)) throw new StoreError("unavailable");
        excluded.add(unreadable);
      }
    },
  };
}
