import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  OPERATOR_EXPORT_LIMITS,
  collectHistoryPages,
  historyRevisionPath,
} from "../../server/managed/operator-export-services.mjs";

const doc = "44444444-4444-4444-8444-444444444444",
  actor = "22222222-2222-4222-8222-222222222222";
const code = (c) => (e) => e.code === c;
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const revisionId = (n) =>
  `55555555-5555-4555-8555-${n.toString(16).padStart(12, "0")}`;
const fact = (n) => {
  const bytes = Buffer.from(`revision ${n}\n`);
  return {
    actorId: actor,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
    contentHash: sha(bytes),
    bytes,
  };
};
// A history of `count` revisions (1 is the oldest), read newest first in pages
// of `size`, as the export reads it one transaction per page.
function pagedHistory(count, size, hidden = new Set()) {
  const calls = [];
  const readPage = async (position) => {
    calls.push(position);
    const start = position === null ? count : position;
    const entries = [];
    for (let n = start; n > Math.max(0, start - size); n--)
      entries.push({
        revisionId: revisionId(n),
        revision: hidden.has(n) ? null : fact(n),
      });
    const next = start - size;
    return { entries, nextPosition: next > 0 ? next : null };
  };
  return { readPage, calls };
}

test("a history longer than 1,000 revisions is paged completely", async () => {
  const count = 2501,
    size = OPERATOR_EXPORT_LIMITS.revisionsPerTransaction,
    { readPage, calls } = pagedHistory(count, size);
  const revisions = await collectHistoryPages({
    documentId: doc,
    headRevisionId: revisionId(count),
    readPage,
  });
  assert.equal(calls.length, Math.ceil(count / size));
  assert.equal(revisions.length, count);
  revisions.forEach((r, i) => {
    assert.equal(r.index, i);
    assert.equal(r.revisionId, revisionId(i + 1));
    assert.equal(r.parentRevisionId, i ? revisionId(i) : null);
    assert.equal(r.path, historyRevisionPath(doc, i, revisionId(i + 1)));
    assert.ok(r.bytes.equals(fact(i + 1).bytes));
  });
  assert.equal("maxRevisionsPerDocument" in OPERATOR_EXPORT_LIMITS, false);
});

test("paged history omits unreadable revisions and needs the head newest", async () => {
  const { readPage } = pagedHistory(60, 25, new Set([1, 30]));
  const revisions = await collectHistoryPages({
    documentId: doc,
    headRevisionId: revisionId(60),
    readPage,
  });
  assert.equal(revisions.length, 58);
  assert.equal(revisions[0].revisionId, revisionId(2));
  // The parent of revision 31 is 29: the omitted revision is never named.
  const after = revisions.find((r) => r.revisionId === revisionId(31));
  assert.equal(after.parentRevisionId, revisionId(29));
  // A head that is not the newest readable revision means the document
  // changed while it was being planned.
  await assert.rejects(
    collectHistoryPages({
      documentId: doc,
      headRevisionId: revisionId(59),
      readPage: pagedHistory(60, 25).readPage,
    }),
    code("precondition-failed"),
  );
  await assert.rejects(
    collectHistoryPages({
      documentId: doc,
      headRevisionId: revisionId(60),
      readPage: pagedHistory(60, 25, new Set([60])).readPage,
    }),
    code("precondition-failed"),
  );
});
