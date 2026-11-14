/**
 * DG-76 step 5 in the browser: finding the author's private copy of a stale proposal, the
 * plain reading of a conflict, and the strict reader of the server's reconcile answer.
 * No network, no rendering.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: model } = await runnerImport(
  `${root}src/managed/proposal-reconcile-model.ts`,
);
const { module: client } = await runnerImport(`${root}src/managed/client.ts`);
const { findProposalCopy, conflictPath, conflictSide, RECONCILE_LABELS } =
  model;
const { parseProposalReconciliation } = client;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const copy = (n, sourceId) => ({
  id: id(n),
  lineage: sourceId
    ? {
        sourceDocumentId: sourceId,
        sourcePublicationId: id(50),
        sourceRevisionId: id(51),
      }
    : null,
  headRevisionId: id(n + 1000),
});
const proposal = { targetDocumentId: id(1), submittedRevisionId: id(77) };

/** A fake client: `pages` are lists of documents, `holds` the document that has the revision. */
function fake(pages, holds) {
  const asked = [];
  return {
    asked,
    listDocuments: async ({ view, cursor }) => {
      const index = cursor === null ? 0 : Number(cursor);
      assert.equal(view, "mine");
      return {
        items: pages[index],
        nextCursor: index + 1 < pages.length ? String(index + 1) : null,
      };
    },
    getRevision: async (documentId, revisionId) => {
      asked.push(documentId);
      assert.equal(revisionId, proposal.submittedRevisionId);
      if (documentId !== holds) throw new Error("not found");
      return {};
    },
  };
}

test("the copy is the author's document of the target that has the submitted revision", async () => {
  const c = fake(
    [
      [copy(2, id(9)), copy(3, null)],
      [copy(4, id(1)), copy(5, id(1))],
    ],
    id(5),
  );
  const found = await findProposalCopy(c, proposal);
  assert.equal(found?.id, id(5));
  // Unrelated documents (other originals, no lineage) are never asked about.
  assert.deepEqual(c.asked, [id(4), id(5)]);
});

test("no copy holds the revision: null", async () => {
  assert.equal(
    await findProposalCopy(fake([[copy(2, id(1))]], id(99)), proposal),
    null,
  );
});

test("a conflict reads as a short path and one-line sides", () => {
  assert.equal(conflictPath(["zones", 0, "title"]), "zones › 0 › title");
  assert.equal(conflictPath([]), "(whole file)");
  assert.equal(conflictSide(null), RECONCILE_LABELS.none);
  assert.equal(conflictSide("a\n  b"), "a b");
  assert.equal(conflictSide("x".repeat(500)).length, 118);
});

test("the reconcile answer is read strictly", () => {
  const clean = {
    proposalId: id(1),
    outcome: "reconciled",
    documentId: id(2),
    revisionId: id(3),
    ancestorPublicationId: id(4),
    currentPublicationId: id(5),
    conflicts: [],
    conflictsTruncated: false,
    requiresSubmission: true,
  };
  assert.equal(parseProposalReconciliation(clean).documentId, id(2));
  const conflicted = {
    ...clean,
    outcome: "conflicts",
    revisionId: null,
    conflicts: [{ path: ["title"], base: "a", ours: "b", theirs: "c" }],
  };
  assert.equal(parseProposalReconciliation(conflicted).conflicts.length, 1);
  assert.throws(() =>
    parseProposalReconciliation({ ...conflicted, revisionId: id(3) }),
  );
  assert.throws(() => parseProposalReconciliation({ ...clean, extra: 1 }));
});
