import test from "node:test";
import assert from "node:assert/strict";
import { platformRepositories } from "../../server/managed/repositories/platform.mjs";
import { restoreHistoryRepositories } from "../../server/managed/repositories/restore-history.mjs";

/**
 * DG-610 (migration 178): the design a proposal's Public copy is redrawn with is written with
 * the proposal; a proposal without one is the statement of an older schema.
 */
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function recording() {
  const calls = [];
  return {
    calls,
    write() {},
    async query(text, values) {
      calls.push({ text, values });
      return { rows: [{ id: id(1), version: 1 }], rowCount: 1 };
    },
  };
}
/** The value the INSERT into proposals gives `column`, or undefined when it does not name it. */
function inserted(calls, column) {
  const call = calls.find((c) => /^INSERT INTO proposals\(/.test(c.text));
  if (!call) return undefined;
  const [, columns, values] = /\(([^)]*)\) VALUES\(([^)]*)\)/.exec(call.text);
  const at = columns.split(",").indexOf(column);
  if (at === -1) return undefined;
  return call.values[Number(values.split(",")[at].slice(1)) - 1];
}
async function insert(over) {
  const tx = recording();
  // The audit entry behind the insert is another module's; what counts here is the row.
  await platformRepositories(tx)
    .proposals.insert({
      targetDocumentId: id(2),
      submittedDocumentId: id(3),
      submittedRevisionId: id(4),
      authorId: id(5),
      tenantId: id(6),
      submittedTitle: "Plan",
      submittedKind: "doc",
      submissionSummary: "",
      audit: async () => {},
      ...over,
    })
    .catch((error) => {
      if (error?.name === "StoreError") throw error;
    });
  return tx.calls;
}

test("a proposal stores the design its Public copy is redrawn with", async () => {
  const calls = await insert({ redrawDesign: "corporate" });
  assert.equal(inserted(calls, "redraw_design"), "corporate");
  assert.equal(inserted(calls, "submitted_revision_id"), id(4));
  const folder = await insert({
    targetDocumentId: null,
    targetFolderId: id(7),
    redrawDesign: "corporate",
  });
  assert.equal(inserted(folder, "redraw_design"), "corporate");
});

test("a proposal without a redraw does not name the column", async () => {
  for (const over of [{}, { redrawDesign: null }]) {
    const calls = await insert(over);
    assert.equal(inserted(calls, "submitted_revision_id"), id(4));
    assert.equal(inserted(calls, "redraw_design"), undefined);
  }
  const reseal = await insert({ resealedRevisionId: id(8) });
  assert.equal(inserted(reseal, "resealed_revision_id"), id(8));
});

test("a name that is no design, or a redraw of a reseal, is refused with nothing written", async () => {
  for (const over of [
    { redrawDesign: "Not a name" },
    { redrawDesign: "follow" },
    { redrawDesign: 7 },
    { redrawDesign: "corporate", resealedRevisionId: id(8) },
  ])
    await assert.rejects(insert(over), { code: "invalid-input" });
});

test("a restored proposal keeps its redraw", async () => {
  for (const redrawDesign of ["corporate", null]) {
    const tx = recording();
    await restoreHistoryRepositories(tx)
      .restoreHistory.insertProposal({
        record: {
          proposalId: id(1),
          targetDocumentId: id(2),
          targetFolderId: null,
          submittedDocumentId: id(3),
          submittedRevisionId: id(4),
          expectedPublicationId: null,
          resealedRevisionId: null,
          redrawDesign,
          authorId: id(5),
          comment: "",
          createdAt: "2026-12-01T10:00:00.000Z",
          title: "Plan",
          kind: "doc",
          summary: "",
          reviewedStories: [],
          packageMembers: [],
        },
        tenantId: id(6),
        audit: async () => {},
      })
      .catch((error) => {
        if (error?.name === "StoreError") throw error;
      });
    assert.equal(inserted(tx.calls, "redraw_design"), redrawDesign);
    assert.ok(inserted(tx.calls, "created_at"));
  }
});
