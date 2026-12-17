import test from "node:test";
import assert from "node:assert/strict";
import { packageWorld, themeText } from "./design-packages-fixture.mjs";
import { NAME } from "./template-versions-fixture.mjs";

/**
 * DG-573 L2 on PostgreSQL through the real managed server: a theme package passes 100 releases in
 * a row, its theme changed in each, every one through drafts, a save, a proposal and an approval.
 * The thirty-fourth used to be refused (429: each release is a copy of the one before it, and one
 * read follows 32 levels). A file of its own, for its length.
 */
const RELEASES = 100;
/** Releases whose requests are measured: the first, two early ones, the last. */
const MEASURED = [2, 10, 18, RELEASES];

/**
 * `left(fn)`: what `fn` returned, and the smallest metadata allowance any of its loads started
 * with, in bytes: what one request had left of the 16 MB it may read.
 */
function metadataWatch(store) {
  let lowest = null;
  for (const name of ["read", "transaction"]) {
    const original = store[name];
    store[name] = (fn, ...rest) =>
      original.call(
        store,
        (tx) => {
          const budgeted = tx.readModels.withMetadataBudget;
          tx.readModels.withMetadataBudget = (v) => {
            const bytes = Number(v.maxBytes);
            lowest = Math.min(lowest ?? bytes, bytes);
            return budgeted.call(tx.readModels, v);
          };
          return fn(tx);
        },
        ...rest,
      );
  }
  return async (fn) => {
    lowest = null;
    const result = await fn();
    assert.ok(lowest > 0, "the request's loads were seen");
    return { result, left: lowest };
  };
}

test("a theme package is released a hundred times in a row, its theme changed each time", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  await d.backfill();
  const left = metadataWatch(w.store);
  const budgets = new Map();
  const times = [];
  for (let n = 2; n <= RELEASES; n++) {
    const color = `#0080${(16 + n).toString(16)}`;
    const from = performance.now();
    const draft = await d
      .packageDraft(paula, { theme: themeText("1.4.0", color) }, `1.${n - 1}.0`)
      .catch((error) => {
        throw new Error(`release ${n}, draft: ${error.message}`, {
          cause: error,
        });
      });
    const submit = await left(() =>
      d.submit(paula, draft.packageId, draft.draftId),
    );
    const submitted = submit.result;
    assert.equal(submitted.status, 201, `release ${n}: ${submitted.body}`);
    const approve = await left(() => w.approve(erin, submitted.json));
    const approved = approve.result;
    assert.equal(approved.status, 201, `release ${n}: ${approved.body}`);
    times.push(performance.now() - from);
    if (!MEASURED.includes(n)) continue;
    const read = await left(() =>
      w.get(paula, `/api/v1/story-contract?template=${NAME}`),
    );
    const contract = read.result;
    budgets.set(n, {
      submit: submit.left,
      approve: approve.left,
      contract: read.left,
    });
    assert.equal(contract.status, 200, `release ${n}: ${contract.body}`);
    assert.equal(
      contract.json.theme.effective.light.roles["brand.accent"],
      color,
    );
  }
  const seconds = (list) =>
    (list.reduce((sum, ms) => sum + ms, 0) / list.length / 1000).toFixed(2);
  t.diagnostic(
    `seconds per release: first ten ${seconds(times.slice(0, 10))}, last ten ${seconds(times.slice(-10))}`,
  );
  t.diagnostic(`metadata bytes left: ${JSON.stringify([...budgets])}`);
  // A release adds its own version to some lists; it must not add the history before it, as
  // it did until DG-547: this allowance then ran out in the nineteenth proposal.
  for (const what of ["submit", "approve", "contract"])
    assert.ok(
      budgets.get(RELEASES)[what] > 8_000_000,
      `${what}: ${budgets.get(RELEASES)[what]} bytes left at release ${RELEASES}`,
    );
  const { rows } = await w.db.query(
    "SELECT count(*)::int AS n FROM publications WHERE document_id=$1",
    [(await d.packageRecord()).id],
  );
  assert.equal(rows[0].n, RELEASES);
  assert.equal((await d.packageVersions()).at(-1), `1.${RELEASES - 1}.0`);
  assert.equal(
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM publications WHERE document_id=$1",
        [ids.theme],
      )
    ).rows[0].n,
    RELEASES,
  );
});
