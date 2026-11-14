// DG-228 D3: the republish of a shipped brand template writes only over what the starter
// itself wrote (`starterTemplateState`).
import assert from "node:assert/strict";
import test from "node:test";
import {
  republishSummary,
  starterTemplateState,
} from "../../server/managed/starter-seed.mjs";

const DOC = "00000000-0000-4000-8000-000000000001";
const delivered = { outcome: "published", documentId: DOC };
const rev = (id, parentRevisionId, summary = "") => ({
  id,
  documentId: DOC,
  parentRevisionId,
  summary,
});
// The seed's 1.0.0 (the document's first revision).
const seed = rev("r1", null);
const state = (overrides) =>
  starterTemplateState({
    delivery: delivered,
    chain: [seed],
    documentId: DOC,
    publicationRevisionId: "r1",
    versions: new Map(),
    shipped: "1.1.0",
    headIsShipped: false,
    ...overrides,
  });

test("DG-228: the seed's own publication at the head is the starter's", () => {
  assert.equal(state({}), "starter");
});

test("DG-228: an earlier republish over the seed is the starter's too", () => {
  const republished = rev("r2", "r1", republishSummary("1.1.0"));
  assert.equal(
    state({
      chain: [republished, seed],
      publicationRevisionId: "r2",
      versions: new Map([["r2", "1.1.0"]]),
      shipped: "1.2.0",
    }),
    "starter",
  );
});

test("DG-228: an administrator's published 1.0.1 over the seed is edited", () => {
  const custom = rev("r2", "r1", "Our colours.");
  assert.equal(
    state({
      chain: [custom, seed],
      publicationRevisionId: "r2",
      versions: new Map(),
    }),
    "edited",
  );
  // The marker summary with another version than the revision's own is not the starter's.
  const mimic = rev("r2", "r1", republishSummary("1.1.0"));
  assert.equal(
    state({
      chain: [mimic, seed],
      publicationRevisionId: "r2",
      versions: new Map([["r2", "1.0.1"]]),
    }),
    "edited",
  );
});

test("DG-228: an unpublished draft over the seed's 1.0.0 is edited", () => {
  const draft = rev("r2", "r1", "");
  assert.equal(state({ chain: [draft, seed] }), "edited");
  // Also when it carries the shipped text but not the starter's summary.
  assert.equal(state({ chain: [draft, seed], headIsShipped: true }), "edited");
});

test("DG-228: the starter's own shipped draft over its publication is resumable", () => {
  const draft = rev("r2", "r1", republishSummary("1.1.0"));
  assert.equal(
    state({ chain: [draft, seed], headIsShipped: true }),
    "resumable",
  );
  // Not when its text differs from the shipped text, or when the publication is not the starter's.
  assert.equal(state({ chain: [draft, seed] }), "edited");
  assert.equal(
    state({
      chain: [draft, seed],
      headIsShipped: true,
      delivery: { outcome: "existing", documentId: DOC },
    }),
    "edited",
  );
});

test("DG-228: the starter's shipped draft whose proposal someone decided is edited, not resumable", () => {
  const draft = rev("r2", "r1", republishSummary("1.1.0"));
  // Rejected, sent back for changes or withdrawn: a person decided, the republish never overrides.
  assert.equal(
    state({ chain: [draft, seed], headIsShipped: true, decided: true }),
    "edited",
  );
  assert.equal(
    state({ chain: [draft, seed], headIsShipped: true, decided: false }),
    "resumable",
  );
});

test("DG-228: a document the starter found, another document or a cut ancestry is edited", () => {
  assert.equal(
    state({ delivery: { outcome: "existing", documentId: DOC } }),
    "edited",
  );
  assert.equal(state({ delivery: null }), "edited");
  assert.equal(
    state({
      delivery: {
        outcome: "published",
        documentId: "00000000-0000-4000-8000-000000000002",
      },
    }),
    "edited",
  );
  // The lineage read stops at 64 revisions: a chain whose last one has a parent is not proof.
  assert.equal(state({ chain: [rev("r1", "r0")] }), "edited");
  assert.equal(state({ chain: [] }), "edited");
});
