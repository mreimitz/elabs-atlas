import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACCESS_MARK_PRUNE,
  pruneAccessMarks,
} from "../../server/managed/access-mark-prune.mjs";
import { DEFAULT_CURSOR_TTL_MS } from "../../server/managed/cursors.mjs";

// DG-339 (event-time refinements): the daily access mark pruning against a
// fake store. What the statement deletes, and that the database refuses the
// newest mark of a group, is proven on PostgreSQL in
// scripts/integration/managed-event-stream.test.mjs.

function fakeStore(counts) {
  const calls = [];
  return {
    calls,
    async transaction(fn) {
      return fn({
        outbox: {
          async pruneAccessMarks(input) {
            calls.push(input);
            return counts[calls.length - 1] ?? 0;
          },
        },
      });
    },
  };
}

test("keeps marks recorded within a resume ID's lifetime: one cutoff for the whole run", async () => {
  assert.equal(ACCESS_MARK_PRUNE.retentionMs, DEFAULT_CURSOR_TTL_MS);
  const store = fakeStore([1000, 1000, 3]);
  let now = 50 * DEFAULT_CURSOR_TTL_MS;
  const start = now;
  const result = await pruneAccessMarks({
    store,
    clock: () => (now += 1000),
  });
  assert.deepEqual(result, { pruned: 2003 });
  assert.equal(store.calls.length, 3);
  for (const call of store.calls) {
    assert.equal(call.limit, ACCESS_MARK_PRUNE.batch);
    assert.equal(+call.before, start + 1000 - DEFAULT_CURSOR_TTL_MS);
    // The same instant every batch, so a mark recorded during the run is
    // never a candidate.
    assert.equal(+call.before, +store.calls[0].before);
  }
});

test("stops after a short batch, and after the run's batch bound", async () => {
  const short = fakeStore([0]);
  assert.deepEqual(await pruneAccessMarks({ store: short }), { pruned: 0 });
  assert.equal(short.calls.length, 1);
  const busy = fakeStore(Array(10).fill(5));
  assert.deepEqual(
    await pruneAccessMarks({ store: busy, batch: 5, batches: 3 }),
    { pruned: 15 },
  );
  assert.equal(busy.calls.length, 3);
});

test("refuses a retention shorter than a resume ID lives, and a malformed result", async () => {
  await assert.rejects(
    pruneAccessMarks({
      store: fakeStore([]),
      retentionMs: DEFAULT_CURSOR_TTL_MS - 1,
    }),
    TypeError,
  );
  for (const batch of [0, 1001, 1.5])
    await assert.rejects(
      pruneAccessMarks({ store: fakeStore([]), batch }),
      TypeError,
    );
  await assert.rejects(pruneAccessMarks({ store: fakeStore([-1]) }), TypeError);
  await assert.rejects(
    pruneAccessMarks({ store: fakeStore(["7"]) }),
    TypeError,
  );
});
