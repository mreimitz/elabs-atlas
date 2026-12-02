import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  REQUEST_ANSWER_PRUNE,
  pruneRequestAnswers,
} from "../../server/managed/request-answer-prune.mjs";

// DG-521: the daily prune of stored request answers against a fake store.
// That the database keeps an answer younger than 7 days, deletes an older
// one, and refuses atlas_runtime a DELETE of its own is proven on PostgreSQL
// in scripts/integration/managed-mcp-request-keys.test.mjs.

function fakeStore(counts) {
  const calls = [];
  return {
    calls,
    async transaction(fn) {
      return fn({
        idempotency: {
          async prune(input) {
            calls.push(input);
            return calls.length <= counts.length ? counts[calls.length - 1] : 0;
          },
        },
      });
    },
  };
}

test("prunes in bounded batches, one transaction each, until a short batch", async () => {
  const store = fakeStore([1000, 1000, 7]);
  assert.deepEqual(await pruneRequestAnswers({ store }), { pruned: 2007 });
  assert.deepEqual(store.calls, [
    { limit: 1000 },
    { limit: 1000 },
    { limit: 1000 },
  ]);
});

test("one run stops after its batch count; the rest waits for the next run", async () => {
  const store = fakeStore([2, 2, 2, 2]);
  assert.deepEqual(await pruneRequestAnswers({ store, batch: 2, batches: 3 }), {
    pruned: 6,
  });
  assert.equal(store.calls.length, 3);
  assert.deepEqual(REQUEST_ANSWER_PRUNE, { batch: 1000, batches: 100 });
});

test("nothing to prune is one call and zero", async () => {
  const store = fakeStore([]);
  assert.deepEqual(await pruneRequestAnswers({ store }), { pruned: 0 });
  assert.equal(store.calls.length, 1);
});

test("refuses an invalid bound or an impossible answer from the store", async () => {
  for (const input of [
    { batch: 0 },
    { batch: 1001 },
    { batch: 1.5 },
    { batches: 0 },
    { batches: "2" },
  ])
    await assert.rejects(
      pruneRequestAnswers({ store: fakeStore([]), ...input }),
      TypeError,
    );
  await assert.rejects(pruneRequestAnswers({}), TypeError);
  for (const bad of [-1, 1001, 1.5, "3", null])
    await assert.rejects(
      pruneRequestAnswers({ store: fakeStore([bad]) }),
      /Invalid request answer pruning result/,
    );
});

test("the window and the batch clamp live in the database function, and the daily job is registered", () => {
  const migration = readFileSync(
    new URL(
      "../../server/managed/migrations/126-request-answer-pruning.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    migration,
    /FUNCTION public\.prune_idempotency_results\(batch integer\)[\s\S]*SECURITY DEFINER SET search_path=pg_catalog,public[\s\S]*interval '7 days'[\s\S]*least\(coalesce\(batch, 1\), 1000\)/,
  );
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.prune_idempotency_results\(integer\) FROM PUBLIC/,
  );
  // Its own delete guard; the shared forbid_immutable_change() is untouched.
  assert.doesNotMatch(
    migration,
    /CREATE (OR REPLACE )?FUNCTION public\.forbid_immutable_change/,
  );
  const composition = readFileSync(
    new URL("../../server/managed/composition.mjs", import.meta.url),
    "utf8",
  );
  assert.match(
    composition,
    /dailyJobs\.register\("request-answers", \(\) =>\s*pruneRequestAnswers\(\{ store \}\)/,
  );
});
