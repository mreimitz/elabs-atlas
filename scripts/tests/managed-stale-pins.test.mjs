import test from "node:test";
import assert from "node:assert/strict";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { proposalAdapter } from "../../server/managed/routes/proposals.mjs";

/**
 * DG-469: a document revision's stale pins. The revision references answer lists, for a person
 * who may save the document, each pin whose target's head for them (its current publication they
 * may read, else its head draft they may author) is another revision; a target they cannot read
 * has no row; anyone who may not save the document gets no list. A proposal's review lists the
 * pins older than their head. Over a fake store: the authorization and the probes are the
 * resolver's own, with `sources.selected` and `context.decide` standing in for the policy.
 */
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ROOT = id(1);
const ROOT_REVISION = id(2);
const PROPOSAL = id(3);
const doc = (...lines) => `# Doc\n\n${lines.join("\n\n")}\n`;
const diagram = (n) => `::diagram{ref=ws/${id(n)}}`;
const at = (day) => new Date(Date.UTC(2026, 10, day)).toISOString();

/** A publication pin of diagram `n` at revision `revision`, publication `publication`. */
const publicationPin = (n, revision, publication) => ({
  reference: `ws/${id(n)}`,
  kind: "diagram",
  documentId: id(n),
  revisionId: id(revision),
  contentHash: "h",
  authority: {
    type: "publication",
    publicationId: id(publication),
    targetDocumentId: id(n),
  },
});
/** A direct pin of diagram `n` at revision `revision`. */
const directPin = (n, revision) => ({
  reference: `ws/${id(n)}`,
  kind: "diagram",
  documentId: id(n),
  revisionId: id(revision),
  contentHash: "h",
  authority: { type: "direct" },
});

/**
 * Targets: 10 published, its publication moved from revision 110 (pin, publication 210) to 111
 * (publication 211); 11 a draft the reader may author, head 121 past the pinned 120; 12 current
 * (pinned at its head 130); 13 unreadable (its head 141 moved past the pin 140, but every read
 * of it is refused); 14 a private draft, head 151 past the pin 150.
 */
function fixture({
  writable = true,
  visibility = "shared",
  reversed = false,
  refusedRevision = null,
} = {}) {
  const pins = [
    publicationPin(10, 110, 210),
    directPin(11, 120),
    directPin(12, 130),
    directPin(13, 140),
    directPin(14, 150),
  ];
  if (reversed) pins.reverse();
  const text = doc(...[10, 11, 12, 13, 14].map(diagram));
  const rows = {
    [id(10)]: { publicationId: id(211), headRevisionId: id(111) },
    [id(11)]: { publicationId: null, headRevisionId: id(121) },
    [id(12)]: { publicationId: null, headRevisionId: id(130) },
    [id(13)]: { publicationId: null, headRevisionId: id(141) },
    [id(14)]: {
      publicationId: null,
      headRevisionId: id(151),
      visibility: "private",
    },
  };
  // When each revision was saved: every head on the 29th, every pin on the 22nd.
  const times = Object.fromEntries(
    [110, 111, 120, 121, 130, 140, 141, 150, 151].map((n) => [
      id(n),
      at([111, 121, 141, 151].includes(n) ? 29 : 22),
    ]),
  );
  const facts = {
    documents: {
      [ROOT]: { id: ROOT, kind: "doc", visibility },
    },
    revisions: {
      [ROOT_REVISION]: {
        id: ROOT_REVISION,
        documentId: ROOT,
        yaml: text,
        dependencies: pins,
      },
    },
    proposals: {
      [PROPOSAL]: {
        id: PROPOSAL,
        submittedDocumentId: ROOT,
        submittedRevisionId: ROOT_REVISION,
      },
    },
  };
  const decided = [];
  const tx = {
    documents: {
      get: async (documentId) => {
        const row = rows[documentId];
        if (!row) throw new StoreError("not-found");
        return {
          id: documentId,
          kind: "diagram",
          deletedAt: null,
          visibility: "shared",
          ...row,
        };
      },
    },
    revisions: {
      get: async (revisionId) => {
        if (revisionId === ROOT_REVISION)
          return { ...facts.revisions[ROOT_REVISION] };
        if (revisionId === refusedRevision) throw new StoreError("forbidden");
        if (!times[revisionId]) throw new StoreError("not-found");
        return { id: revisionId, createdAt: new Date(times[revisionId]) };
      },
    },
  };
  const context = {
    store: { read: (fn) => fn(tx) },
    authenticate: async () => ({ now: new Date(0) }),
    load: async () => facts,
    decide: (_facts, _actor, _now, action) => {
      decided.push(action);
      if (action === "document.write" && !writable)
        throw new StoreError("forbidden");
    },
  };
  const revisionOf = (revisionId) => ({
    id: revisionId,
    yaml: "diagram: x\n",
    dependencies: [],
    createdAt: new Date(times[revisionId]),
  });
  const sources = {
    selected: async (_tx, _actor, _state, source) => {
      if (source.type === "publication") {
        const n = [10].find(
          (k) => rows[id(k)].publicationId === source.publicationId,
        );
        if (n === undefined) throw new StoreError("not-found");
        return {
          p: { id: source.publicationId, documentId: id(n) },
          r: revisionOf(rows[id(n)].headRevisionId),
          f: facts,
        };
      }
      // Diagram 13 is unreadable; diagram 10 is only published (no authoring).
      if ([id(13), id(10)].includes(source.documentId))
        throw new StoreError("not-found");
      return {
        d: { id: source.documentId, title: "Draft" },
        r: revisionOf(source.revisionId),
        f: facts,
      };
    },
  };
  const resolution = createDocumentResolution({ context, sources });
  return { resolution, decided };
}

const references = (resolution, view = "live") =>
  resolution.revisionReferences({
    actor: {},
    documentId: ROOT,
    revisionId: ROOT_REVISION,
    view,
  });

test("a writer gets each pin whose readable head moved, with ids and times; an unreadable target has no row", async () => {
  const { resolution, decided } = fixture();
  const answer = await references(resolution);
  assert.ok(decided.includes("document.write"));
  assert.deepEqual(answer.stalePins, [
    {
      reference: `ws/${id(10)}`,
      documentId: id(10),
      kind: "diagram",
      pinned: {
        revisionId: id(110),
        publicationId: id(210),
        createdAt: at(22),
      },
      head: {
        status: "published",
        revisionId: id(111),
        publicationId: id(211),
        createdAt: at(29),
      },
    },
    {
      reference: `ws/${id(11)}`,
      documentId: id(11),
      kind: "diagram",
      pinned: { revisionId: id(120), publicationId: null, createdAt: at(22) },
      head: {
        status: "draft",
        revisionId: id(121),
        publicationId: null,
        createdAt: at(29),
      },
    },
  ]);
  // Neither the unreadable target nor the private draft a shared document cannot pin is named.
  const text = JSON.stringify(answer.stalePins);
  assert.ok(!text.includes(id(13)) && !text.includes(id(141)));
  assert.ok(!text.includes(id(14)) && !text.includes(id(151)));
  // The pinned view lists the same stale pins: they belong to the revision, not to the view.
  assert.deepEqual(
    (await references(resolution, "pinned")).stalePins,
    answer.stalePins,
  );
});

test("the stale pins are listed by target document id, whatever order the revision stored them in", async () => {
  const { resolution } = fixture({ reversed: true });
  assert.deepEqual(
    (await references(resolution)).stalePins.map((row) => row.documentId),
    [id(10), id(11)],
  );
});

test("a pinned revision whose read is refused leaves out its row, and the other rows remain", async () => {
  // Target 11's pinned revision 120 cannot be read; its head 121 still can.
  const { resolution } = fixture({ refusedRevision: id(120) });
  assert.deepEqual(
    (await references(resolution)).stalePins.map((row) => row.documentId),
    [id(10)],
  );
});

test("a private document can pin its author's private draft, so that draft's newer head is listed", async () => {
  const { resolution } = fixture({ visibility: "private" });
  const answer = await references(resolution);
  assert.deepEqual(
    answer.stalePins.map((row) => row.documentId),
    [id(10), id(11), id(14)],
  );
});

test("a person who may read the revision but not save the document gets no stale-pin list", async () => {
  const { resolution, decided } = fixture({ writable: false });
  const answer = await references(resolution);
  assert.ok(decided.includes("document.write"));
  assert.equal(Object.hasOwn(answer, "stalePins"), false);
  // The rest of the answer is unchanged.
  assert.equal(answer.embeds.length, 5);
});

test("a proposal's review lists the pins older than their head, authorized as the review", async () => {
  const { resolution, decided } = fixture({ writable: false });
  const rows = await resolution.proposalStalePins({
    actor: {},
    proposalId: PROPOSAL,
  });
  assert.ok(decided.includes("proposal.read"));
  assert.ok(!decided.includes("document.write"));
  assert.deepEqual(
    rows.map((row) => [
      row.documentId,
      row.pinned.revisionId,
      row.head.revisionId,
    ]),
    [
      [id(10), id(110), id(111)],
      [id(11), id(120), id(121)],
      [id(14), id(150), id(151)],
    ],
  );
  for (const row of rows) validateManagedModel("StalePin", row);
});

test("the review answer carries the stale pins only when there are some", async () => {
  const stale = [{ reference: `ws/${id(10)}` }];
  const adapter = (rows) =>
    proposalAdapter({
      reviewServices: {
        submit() {},
        decide() {},
        approve() {},
        proposal: async () => ({ etag: '"e"' }),
      },
      readServices: {
        review: async () => ({ proposal: {} }),
        publication() {},
        publishedDocument() {},
        publicationSnapshot() {},
        scan() {},
        search() {},
      },
      pagination: { begin() {}, page() {} },
      tenantId: "t",
      resolution: { proposalStalePins: async () => rows },
    });
  const listed = await adapter(stale).getReview({
    actor: {},
    proposalId: PROPOSAL,
  });
  assert.deepEqual(listed.value.stalePins, stale);
  const none = await adapter([]).getReview({ actor: {}, proposalId: PROPOSAL });
  assert.equal(Object.hasOwn(none.value, "stalePins"), false);
});
