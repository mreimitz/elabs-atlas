import assert from "node:assert/strict";
import test from "node:test";
import {
  authorizeAssetSharing,
  authorizeOwnerChange,
  evaluatePolicy,
  principalReadsDocument,
} from "../../server/managed/policy.mjs";
import {
  outOfTrash,
  ownedByParentMessage,
  ownedRefusal,
} from "../../server/managed/owned-charts.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import {
  fixture,
  NOW,
  HASH,
  documentResource as d,
} from "./managed-policy-fixtures.mjs";

// DG-574: a chart that belongs to one document, story or whiteboard is
// decided as that parent. No decision reads a permission of the chart's own,
// and a reader of the parent's publications reads exactly the chart
// revisions published with them.

/**
 * The fixture's `shared` (publications p7 and p8, then an unpublished draft)
 * as a Markdown document with two charts of its own: `owned`, published with
 * p7 (o1) and with p8 (o2) and changed since (o3), and `unused`, taken out of
 * the document before any publication.
 */
function owned(parentKind = "doc") {
  const f = fixture(),
    { documents, revisions, publications, proposals } = f.facts;
  documents.shared.kind = parentKind;
  for (const id of ["r7", "r8", "draft"]) {
    revisions[id].dependencies = [];
    revisions[id].assetIds = [];
  }
  const chart = (id, headRevisionId, publicationId) => ({
    ...structuredClone(documents.shared),
    id,
    kind: "chart",
    authorId: "bob",
    headRevisionId,
    publicationId,
    parentDocumentId: "shared",
  });
  documents.owned = chart("owned", "o3", "op2");
  documents.unused = chart("unused", "u1", null);
  const rev = (id, documentId, base = null) => {
    revisions[id] = {
      ...structuredClone(revisions.draft),
      id,
      documentId,
      actorId: "bob",
      contentHash: HASH,
      reviewBasePublicationId: base,
    };
  };
  rev("o1", "owned");
  rev("o2", "owned", "op1");
  rev("o3", "owned", "op2");
  rev("u1", "unused");
  const published = (id, revisionId, expectedPublicationId) => {
    proposals[`${id}-q`] = {
      ...structuredClone(proposals.q7),
      id: `${id}-q`,
      targetDocumentId: "owned",
      submittedDocumentId: "owned",
      submittedRevisionId: revisionId,
      authorId: "bob",
      expectedPublicationId,
    };
    publications[id] = {
      ...structuredClone(publications.p7),
      id,
      documentId: "owned",
      revisionDocumentId: "owned",
      revisionId,
      proposalId: `${id}-q`,
      authorId: "bob",
    };
  };
  published("op1", "o1", null);
  published("op2", "o2", "op1");
  f.facts.history.owned = ["o1", "o2", "o3"];
  f.facts.publicationHistory.owned = ["op1", "op2"];
  f.facts.complete.deletionReferences = true;
  f.facts.deletionReferences = Object.fromEntries(
    ["shared", "owned", "unused"].map((id) => [
      id,
      { complete: true, hasRetainedForeignPublication: false },
    ]),
  );
  return f;
}
const decide = (f, who, action, resource, operation = {}) =>
  evaluatePolicy({
    actor: f.actors[who],
    facts: f.facts,
    now: NOW,
    action,
    resource,
    operation,
  });
const allowed = (decision, label) =>
  assert.equal(decision.allowed, true, `${label}: ${JSON.stringify(decision)}`);
const denied = (decision, code, label = code) => {
  assert.equal(decision.allowed, false, label);
  if (code) assert.equal(decision.code, code, label);
};
const chart = (revisionId) => d("owned", revisionId);
const publication = (id) => ({ kind: "publication", id });

for (const parentKind of ["doc", "story", "whiteboard"])
  test(`a reader of a ${parentKind} reads the chart revisions published with it, and no other`, () => {
    const f = owned(parentKind);
    // The parent's own publications, the older one included: the rule for
    // the chart is the rule for the parent.
    for (const id of ["p7", "p8"])
      allowed(decide(f, "alice", "publication.read", publication(id)), id);
    for (const id of ["op1", "op2"])
      allowed(decide(f, "alice", "publication.read", publication(id)), id);
    for (const action of ["document.read", "history.read"]) {
      for (const id of ["o1", "o2"])
        allowed(decide(f, "alice", action, chart(id)), `${action} ${id}`);
      denied(decide(f, "alice", action, chart("o3")), "forbidden");
      denied(decide(f, "alice", action, d("unused", "u1")), "forbidden");
      // A published revision never opens an unpublished one beside it.
      denied(
        decide(f, "alice", action, chart("o2"), { compareRevisionId: "o3" }),
        "forbidden",
      );
    }
    // Control: a contributor of the parent's folder reads the drafts.
    allowed(decide(f, "bob", "document.read", chart("o3")), "draft");
    allowed(decide(f, "bob", "document.read", d("unused", "u1")), "unused");
  });

test("a person who cannot read the parent reads none of its charts", () => {
  const f = owned();
  denied(decide(f, "restricted-owner", "document.read", d()));
  for (const id of ["o1", "o2", "o3"])
    denied(decide(f, "restricted-owner", "document.read", chart(id)));
  for (const id of ["op1", "op2"])
    denied(
      decide(f, "restricted-owner", "publication.read", publication(id)),
      null,
    );
});

test("the parent's own sharing decides its charts; a grant on the chart gives nothing", () => {
  const f = owned(),
    grant = {
      id: "g",
      role: "reader",
      principal: {
        tenantId: "T",
        type: "user",
        objectId: f.actors["restricted-owner"].objectId,
      },
    };
  const reads = (documentId) =>
    principalReadsDocument({
      actor: f.actors.dana,
      facts: f.facts,
      now: NOW,
      documentId,
      principal: grant.principal,
    });
  f.facts.assetGrants = { owned: [grant] };
  denied(decide(f, "restricted-owner", "document.read", chart("o3")));
  assert.equal(reads("owned").allowed, true);
  assert.equal(reads("owned").reads, false);
  f.facts.assetGrants = { shared: [grant] };
  allowed(decide(f, "restricted-owner", "document.read", d("shared", "draft")));
  allowed(decide(f, "restricted-owner", "document.read", chart("o3")));
  assert.equal(reads("shared").reads, true);
  assert.equal(reads("owned").reads, true);
  // A Reader of the parent does not write its charts; a Contributor does.
  const write = () =>
    decide(f, "restricted-owner", "document.write", chart("o3"), {
      expectedRevisionId: "o3",
      contentValidated: true,
    });
  denied(write());
  f.facts.assetGrants = { owned: [{ ...grant, role: "contributor" }] };
  denied(write());
});

test("the charts of a document in the Trash are read by nobody", () => {
  const f = owned();
  f.facts.documents.shared.deletedAt = "2026-12-07T00:00:00.000Z";
  for (const who of ["alice", "bob", "carol", "dana"])
    for (const id of ["o1", "o2", "o3"])
      denied(decide(f, who, "document.read", chart(id)), "not-found", who);
});

test("a published document still shows the chart of a document in the Trash to those who could read it", () => {
  // The question the resolvers, the picker and the inbox ask about a part in
  // the Trash that a publication pins: could this person read it otherwise?
  const trashed = () => {
    const f = owned();
    for (const id of ["shared", "owned", "unused"])
      f.facts.documents[id].deletedAt = "2026-01-01T00:00:00.000Z";
    return f;
  };
  const withdrawn = (who, id, publicationId) => {
    const f = trashed();
    f.facts.documents = outOfTrash(f.facts.documents, id);
    return decide(f, who, "publication.read", publication(publicationId));
  };
  allowed(withdrawn("alice", "shared", "p8"), "the document");
  allowed(withdrawn("alice", "owned", "op2"), "its chart");
  denied(
    withdrawn("restricted-owner", "owned", "op2"),
    null,
    "no access to the document",
  );
  // Nothing else leaves the Trash, and the facts asked about stay as they were.
  const { documents } = trashed().facts,
    before = structuredClone(documents),
    live = outOfTrash(documents, "owned");
  assert.deepEqual(
    Object.keys(live).filter((id) => live[id] !== documents[id]),
    ["shared", "owned"],
  );
  assert.deepEqual(documents, before);
  assert.notEqual(outOfTrash(documents, "shared").owned.deletedAt, null);
});

test("a chart that disagrees with its parent is read by nobody", () => {
  const broken = {
    "another folder": (f) => (f.facts.documents.owned.folderId = "sibling"),
    "another owner": (f) => (f.facts.documents.owned.ownerId = "dana"),
    "another visibility": (f) =>
      Object.assign(f.facts.documents.owned, {
        visibility: "private",
        authorId: "carol",
      }),
    "no parent loaded": (f) => delete f.facts.documents.shared,
    "a parent that cannot own charts": (f) =>
      (f.facts.documents.shared.kind = "diagram"),
    "a parent that is owned itself": (f) =>
      (f.facts.documents.shared.parentDocumentId = "component"),
    "a kind that cannot be owned": (f) =>
      (f.facts.documents.owned.kind = "diagram"),
  };
  for (const [label, change] of Object.entries(broken)) {
    const f = owned();
    change(f);
    for (const who of ["alice", "bob", "carol", "dana"])
      for (const id of ["o1", "o3"])
        denied(decide(f, who, "document.read", chart(id)), null, label);
  }
});

test("the charts of a private document are its author's alone", () => {
  const f = owned();
  const { documents, revisions } = f.facts;
  Object.assign(documents.shared, {
    visibility: "private",
    authorId: "alice",
    publicationId: null,
  });
  Object.assign(documents.unused, { visibility: "private", authorId: "alice" });
  revisions.u1.actorId = "alice";
  allowed(decide(f, "alice", "document.read", d("unused", "u1")), "author");
  for (const who of ["bob", "carol", "dana", "erin"])
    denied(decide(f, who, "document.read", d("unused", "u1")), null, who);
  // Written by someone else: it is not that person's document.
  documents.unused.authorId = "bob";
  for (const who of ["alice", "bob"])
    denied(decide(f, who, "document.read", d("unused", "u1")), null, who);
});

test("an owned chart is never trashed, restored, moved, handed over, shared, copied or proposed alone", () => {
  const CODE = "owned-by-parent";
  const f = owned(),
    move = { movePhase: "preview", destinationFolderId: "sibling" };
  const each = (g, who, code) => {
    denied(decide(g, who, "document.delete", chart()), code, "delete");
    denied(decide(g, who, "resource.move", chart(), move), code, "move");
    denied(
      decide(g, who, "document.owner.manage", chart(), { ownerId: "bob" }),
      code,
      "owner",
    );
    const asked = {
      actor: g.actors[who],
      facts: g.facts,
      now: NOW,
      documentId: "owned",
    };
    denied(authorizeOwnerChange(asked), code, "owner inspection");
    denied(authorizeAssetSharing(asked), code, "sharing");
  };
  each(f, "dana", CODE);
  // Whoever may not do it to the parent learns nothing about the chart.
  each(f, "alice", "forbidden");
  // Trashed and restored only together with the parent.
  allowed(
    decide(f, "dana", "document.delete", chart(), { withParent: true }),
    "delete with parent",
  );
  const trashed = owned();
  trashed.facts.documents.owned.deletedAt = "2026-12-07T00:00:00.000Z";
  for (const action of ["document.deleted.read", "document.restore"]) {
    denied(decide(trashed, "dana", action, chart()), CODE, action);
    denied(decide(trashed, "alice", action, chart()), "forbidden", action);
  }
  allowed(
    decide(trashed, "dana", "document.restore", chart(), { withParent: true }),
    "restore with parent",
  );
  // A copy of the chart alone.
  denied(
    decide(f, "alice", "copy.create", publication("op2"), {
      authorId: "alice",
      destinationFolderId: "alice-personal",
    }),
    CODE,
    "copy",
  );
  // A proposal of the chart alone, submitted or approved.
  f.facts.proposals.alone = {
    ...structuredClone(f.facts.proposals.self),
    id: "alone",
    targetDocumentId: "owned",
    submittedDocumentId: "owned",
    submittedRevisionId: "o3",
    authorId: "bob",
    expectedPublicationId: "op2",
  };
  const proposal = { kind: "proposal", id: "alone" };
  denied(decide(f, "bob", "proposal.submit", proposal), CODE, "submit");
  denied(decide(f, "dana", "publication.approve", proposal), CODE, "approve");
  allowed(
    decide(f, "bob", "proposal.submit", proposal, { withParent: true }),
    "submit with parent",
  );
});

test("a chart revision saved before the chart's last publication is published with its parent, and only with it", () => {
  const f = owned(),
    { documents, revisions, proposals } = f.facts;
  // Saved on op1, while op2 was made from an earlier revision.
  revisions.o3.reviewBasePublicationId = "op1";
  const propose = (id, targetDocumentId, revisionId, expected) => {
    proposals[id] = {
      ...structuredClone(proposals.self),
      id,
      targetDocumentId,
      submittedDocumentId: targetDocumentId,
      submittedRevisionId: revisionId,
      authorId: "bob",
      expectedPublicationId: expected,
    };
    return { kind: "proposal", id };
  };
  const late = propose("late", "owned", "o3", "op1");
  const approve = (resource, operation, who = "dana") =>
    decide(f, who, "publication.approve", resource, operation);
  denied(approve(late), "stale-base");
  allowed(approve(late, { withParent: true }), "with its parent");
  // The evidence replaces neither the approver's authority nor the base the
  // revision records.
  denied(approve(late, { withParent: true }, "alice"), "forbidden");
  proposals.late.expectedPublicationId = "op2";
  denied(approve(late, { withParent: true }), "invalid-scope");
  // A document that belongs to nothing is held to its base with or without it.
  proposals.late.expectedPublicationId = "op1";
  for (const id of ["owned", "unused"]) documents[id].parentDocumentId = null;
  denied(approve(late, { withParent: true }), "stale-base");
});

test("a document moves with its charts, and their drafts count as its own", () => {
  const f = owned();
  f.facts.complete.subtrees = true;
  f.facts.complete.ownedCharts = true;
  f.facts.ownedCharts = { shared: ["owned", "unused"] };
  f.facts.history.unused = ["u1"];
  f.facts.publicationHistory.unused = [];
  // Alice reads here and would contribute in the destination.
  f.facts.grants.sibling.find(
    (grant) => grant.principal.objectId === f.actors.alice.objectId,
  ).role = "contributor";
  const preview = () =>
    decide(f, "dana", "resource.move", d("shared", "draft"), {
      movePhase: "preview",
      destinationFolderId: "sibling",
    });
  // The document's draft is Dana's own; the charts' drafts are Bob's.
  f.facts.revisions.draft.actorId = "dana";
  const blocked = preview();
  allowed(blocked, "preview");
  assert.equal(blocked.exposure.blockedRestrictedHistory, true);
  f.facts.revisions.o3.actorId = "dana";
  assert.equal(preview().exposure.blockedRestrictedHistory, true, "u1");
  f.facts.revisions.u1.actorId = "dana";
  assert.equal(preview().exposure.blockedRestrictedHistory, false);
  // Without the complete list of its charts nothing is decided.
  const { ownedCharts } = f.facts;
  f.facts.ownedCharts = {};
  denied(preview(), null, "no list for this document");
  f.facts.ownedCharts = ownedCharts;
  f.facts.complete.ownedCharts = false;
  denied(preview(), null, "incomplete list");
  f.facts.complete.ownedCharts = true;
  f.facts.documents.unused.parentDocumentId = null;
  denied(preview(), null, "a chart of the library in the list");
});

test("the refusal names its cause to whoever may act on the parent", () => {
  assert.throws(
    () => requireDecision({ allowed: false, code: "owned-by-parent" }),
    (error) => {
      assert.equal(error.code, "owned-by-parent");
      const answer = writeError(error);
      assert.equal(answer.status, 409);
      assert.equal(answer.code, "conflict");
      assert.match(answer.message, /Move it to the library first/);
      return true;
    },
  );
  // Through a service the sentence names the parent, and the Trash if asked.
  const facts = {
    documents: {
      chart: { parentDocumentId: "parent" },
      parent: { title: "Quarterly report" },
    },
  };
  for (const [action, sentence] of [
    [
      "document.delete",
      "This chart belongs to Quarterly report. Move it to the library first, then move it to the Trash.",
    ],
    [
      "document.move",
      "This chart belongs to Quarterly report. Move it to the library first.",
    ],
  ])
    assert.throws(
      () =>
        requireDecision(
          { allowed: false, code: "owned-by-parent" },
          { refusal: () => ownedRefusal(facts, action, "chart") },
        ),
      (error) => {
        assert.equal(writeError(error).message, sentence);
        return true;
      },
    );
  assert.equal(
    ownedByParentMessage({ parentTitle: "a\u0000b" }),
    "This chart belongs to the document, story or whiteboard it was made in. Move it to the library first.",
  );
  // A tombstone stays the one not-found.
  assert.throws(
    () =>
      requireDecision(
        { allowed: false, code: "owned-by-parent" },
        { tombstone: true },
      ),
    { code: "not-found" },
  );
});
