import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  authorizeAssetSharing,
  authorizeOwnerChange,
  evaluatePolicy,
  principalReadsDocument,
} from "../../server/managed/policy.mjs";
import {
  mayBelong,
  mayOwnDocuments,
  outOfTrash,
  ownedByParentMessage,
  ownedRefusal,
  requireOpenParent,
} from "../../server/managed/owned-charts.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { contentRepositories } from "../../server/managed/repositories/content.mjs";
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

/** The complete list says that no table of document `id` lies in the Trash on its own. */
const noneTrashed = ({ facts }, id) => {
  facts.complete.trashedTables = true;
  facts.trashedTables = { [id]: [] };
};

test("a document moves with its charts, and their drafts count as its own", () => {
  const f = owned();
  f.facts.complete.subtrees = true;
  f.facts.complete.ownedCharts = true;
  f.facts.ownedCharts = { shared: ["owned", "unused"] };
  noneTrashed(f, "shared");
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

// DG-593: a table that belongs to a chart. The document above the chart
// decides for it, or the chart itself when that is a chart of the library.

/** `owned()` with the table `data` of one of its charts. */
function withTable(parentKind = "doc", chartId = "owned", id = "data") {
  const f = owned(parentKind),
    { documents, revisions } = f.facts,
    parent = documents[chartId];
  documents[id] = {
    ...structuredClone(parent),
    id,
    kind: "table",
    headRevisionId: "t1",
    publicationId: null,
    parentDocumentId: chartId,
  };
  revisions.t1 = {
    ...structuredClone(revisions.draft),
    id: "t1",
    documentId: id,
    actorId: "bob",
    reviewBasePublicationId: null,
  };
  f.facts.history[id] = ["t1"];
  f.facts.publicationHistory[id] = [];
  f.facts.deletionReferences[id] = {
    complete: true,
    hasRetainedForeignPublication: false,
  };
  return f;
}
const table = (id = "data") => d(id, "t1");
const TRASHED = "2026-12-07T00:00:00.000Z";
const grantFor = (f, who, role = "contributor") => ({
  id: "g",
  role,
  principal: { tenantId: "T", type: "user", objectId: f.actors[who].objectId },
});
const readsAs = (f, who, documentId) =>
  principalReadsDocument({
    actor: f.actors.dana,
    facts: f.facts,
    now: NOW,
    documentId,
    principal: grantFor(f, who).principal,
  });

for (const parentKind of ["doc", "story", "whiteboard"])
  test(`the table of a chart is read as the ${parentKind} the chart belongs to`, () => {
    const f = withTable(parentKind);
    allowed(decide(f, "bob", "document.read", table()), "contributor");
    denied(decide(f, "alice", "document.read", table()), "forbidden");
    denied(decide(f, "restricted-owner", "document.read", table()));
    // Access to the document given and taken away again.
    f.facts.assetGrants = { shared: [grantFor(f, "restricted-owner")] };
    allowed(decide(f, "restricted-owner", "document.read", table()), "given");
    assert.equal(readsAs(f, "restricted-owner", "data").reads, true);
    f.facts.assetGrants = { shared: [] };
    denied(decide(f, "restricted-owner", "document.read", table()));
    assert.equal(readsAs(f, "restricted-owner", "data").reads, false);
  });

test("a grant on the chart or on its table opens the table to nobody", () => {
  for (const planted of ["owned", "data"]) {
    const f = withTable();
    f.facts.assetGrants = { [planted]: [grantFor(f, "restricted-owner")] };
    denied(decide(f, "restricted-owner", "document.read", table()), null);
    denied(
      decide(f, "restricted-owner", "document.write", table(), {
        expectedRevisionId: "t1",
        contentValidated: true,
      }),
      null,
    );
    assert.equal(readsAs(f, "restricted-owner", "data").reads, false, planted);
  }
});

test("the table of a chart of the library is decided as that chart", () => {
  const f = withTable();
  f.facts.documents.owned.parentDocumentId = null;
  allowed(decide(f, "bob", "document.read", table()), "contributor");
  f.facts.assetGrants = { shared: [grantFor(f, "restricted-owner")] };
  denied(decide(f, "restricted-owner", "document.read", table()), null);
  f.facts.assetGrants = { owned: [grantFor(f, "restricted-owner")] };
  allowed(decide(f, "restricted-owner", "document.read", table()), "chart");
  f.facts.assetGrants = { data: [grantFor(f, "restricted-owner")] };
  denied(decide(f, "restricted-owner", "document.read", table()), null);
});

test("a chart's table whose chain is longer, looped, broken or disagrees is read by nobody", () => {
  const documents = (f) => f.facts.documents;
  const broken = {
    "a fourth document above": (f) => {
      documents(f).above = {
        ...structuredClone(documents(f).shared),
        id: "above",
        publicationId: null,
      };
      documents(f).shared.parentDocumentId = "above";
    },
    "a chart that belongs to its own table": (f) =>
      (documents(f).owned.parentDocumentId = "data"),
    "a chart that belongs to itself": (f) =>
      (documents(f).owned.parentDocumentId = "owned"),
    "a table that belongs to itself": (f) =>
      (documents(f).data.parentDocumentId = "data"),
    "a chart that belongs to a chart": (f) =>
      (documents(f).shared.kind = "chart"),
    "a chart in a workbook": (f) => (documents(f).shared.kind = "workbook"),
    "no chart loaded": (f) => delete documents(f).owned,
    "no document loaded": (f) => delete documents(f).shared,
    "the chart in the Trash": (f) => (documents(f).owned.deletedAt = TRASHED),
    "the document in the Trash": (f) =>
      (documents(f).shared.deletedAt = TRASHED),
  };
  for (const id of ["data", "owned", "shared"])
    Object.assign(broken, {
      [`${id} in another folder`]: (f) =>
        (documents(f)[id].folderId = "sibling"),
      [`${id} of another owner`]: (f) => (documents(f)[id].ownerId = "dana"),
      [`${id} private`]: (f) =>
        Object.assign(documents(f)[id], {
          visibility: "private",
          authorId: "carol",
        }),
    });
  allowed(decide(withTable(), "bob", "document.read", table()), "control");
  for (const [label, change] of Object.entries(broken)) {
    const f = withTable();
    change(f);
    for (const who of ["alice", "bob", "carol", "dana"])
      denied(decide(f, who, "document.read", table()), null, label);
  }
});

test("the table of a chart in a private document is its author's alone", () => {
  const f = withTable("doc", "unused"),
    { documents, revisions } = f.facts;
  Object.assign(documents.shared, { publicationId: null });
  for (const id of ["shared", "unused", "data"])
    Object.assign(documents[id], { visibility: "private", authorId: "alice" });
  revisions.t1.actorId = "alice";
  allowed(decide(f, "alice", "document.read", table()), "author");
  for (const who of ["bob", "carol", "dana", "erin"])
    denied(decide(f, who, "document.read", table()), null, who);
  // Another author at any one level: nobody's.
  for (const id of ["shared", "unused", "data"]) {
    documents[id].authorId = "bob";
    for (const who of ["alice", "bob"])
      denied(decide(f, who, "document.read", table()), null, `${id} ${who}`);
    documents[id].authorId = "alice";
  }
});

test("a chart's table is never trashed, moved, handed over or shared alone", () => {
  const CODE = "owned-by-parent",
    f = withTable(),
    ask = (who) => ({
      actor: f.actors[who],
      facts: f.facts,
      now: NOW,
      documentId: "data",
    });
  for (const [who, code] of [
    ["dana", CODE],
    ["alice", "forbidden"],
  ]) {
    denied(decide(f, who, "document.delete", table()), code, "delete");
    denied(
      decide(f, who, "resource.move", table(), {
        movePhase: "preview",
        destinationFolderId: "sibling",
      }),
      code,
      "move",
    );
    denied(authorizeOwnerChange(ask(who)), code, "owner");
    denied(authorizeAssetSharing(ask(who)), code, "sharing");
  }
  allowed(
    decide(f, "dana", "document.delete", table(), { withParent: true }),
    "with its chart",
  );
  // Control (DG-587): the table of a document still goes to the Trash alone.
  f.facts.documents.data.parentDocumentId = "shared";
  allowed(decide(f, "dana", "document.delete", table()), "table of a document");
});

test("a document moves with the tables of its charts, and with no other chart's", () => {
  const f = withTable();
  Object.assign(f.facts.complete, { subtrees: true, ownedCharts: true });
  f.facts.ownedCharts = { shared: ["owned", "unused", "data"] };
  noneTrashed(f, "shared");
  f.facts.history.unused = ["u1"];
  f.facts.publicationHistory.unused = [];
  const preview = () =>
    decide(f, "dana", "resource.move", d("shared", "draft"), {
      movePhase: "preview",
      destinationFolderId: "sibling",
    });
  allowed(preview(), "with the table");
  f.facts.ownedCharts = { shared: ["unused", "data"] };
  denied(preview(), "invalid-scope", "a table without its chart");
});

test("DG-593: a chart of the library moves with its own table, and only with the complete list", () => {
  const f = withTable("doc", "unused"),
    { documents, history, publicationHistory } = f.facts;
  // `unused` as a chart of the library, its draft Dana's own; the table's is Bob's.
  documents.unused.parentDocumentId = null;
  f.facts.assetGrants.unused = [];
  f.facts.revisions.u1.actorId = "dana";
  history.unused = ["u1"];
  publicationHistory.unused = [];
  Object.assign(f.facts.complete, { subtrees: true, ownedCharts: true });
  noneTrashed(f, "unused");
  const list = (ids) => (f.facts.ownedCharts = { unused: ids });
  const move = (operation = {}) =>
    decide(f, "dana", "resource.move", d("unused", "u1"), {
      movePhase: "preview",
      destinationFolderId: "sibling",
      ...operation,
    });
  list(["data"]);
  allowed(move(), "with its table");
  list([]);
  allowed(move(), "without a table");

  // Alice reads here and would contribute in the destination.
  f.facts.grants.sibling.find(
    (grant) => grant.principal.objectId === f.actors.alice.objectId,
  ).role = "contributor";
  const commit = () =>
    move({
      movePhase: "commit",
      acknowledgeExposure: true,
      preview: {
        actorId: "dana",
        policyVersion: f.facts.policyVersion,
        resourceId: "unused",
        resourceKind: "document",
        resourceVersion: documents.unused.version,
        destinationFolderId: "sibling",
        destinationVersion: f.facts.folders.sibling.version,
        complete: true,
        expiresAt: NOW + 1000,
      },
    });
  const { gained } = move().exposure;
  assert.equal(gained.length, 1);
  allowed(commit(), "the chart alone");
  list(["data"]);
  assert.deepEqual(move().exposure, {
    broadensAccess: true,
    blockedRestrictedHistory: true,
    opensDrafts: false,
    gained,
  });
  denied(commit(), "exposure-blocked");
  f.facts.revisions.t1.actorId = "dana";
  assert.equal(move().exposure.opensDrafts, true);
  allowed(commit(), "her own draft of the table");

  documents.data.parentDocumentId = "owned";
  denied(move(), "invalid-scope", "the table of another chart");
  documents.data.parentDocumentId = null;
  denied(move(), "invalid-scope", "a table of the library");
  documents.data.parentDocumentId = "unused";
  allowed(move(), "its own again");
  for (const [facts, label] of [
    [history, "history"],
    [publicationHistory, "publications"],
  ]) {
    const kept = facts.data;
    delete facts.data;
    denied(move(), null, `the table's ${label}`);
    facts.data = kept;
  }
  list("data");
  denied(move(), null, "no list");
  f.facts.ownedCharts = {};
  denied(move(), null, "no list for this chart");
  delete f.facts.ownedCharts;
  denied(move(), null, "no lists");
  list(["data"]);
  f.facts.complete.ownedCharts = false;
  denied(move(), null, "incomplete list");
});

/** The chart's table in the Trash, by itself. */
function trashedTable(id = "data") {
  const f = withTable("doc", "owned", id);
  f.facts.documents[id].deletedAt = TRASHED;
  return f;
}
const ALONE = { trashedAlone: true };
const RECOVERY = ["document.deleted.read", "document.restore"];

test("a chart's table comes back by itself only when it went to the Trash alone", () => {
  const f = trashedTable();
  for (const action of RECOVERY) {
    allowed(decide(f, "dana", action, table(), ALONE), action);
    // Its owner restores it too; a reader and a contributor do not.
    allowed(decide(f, "carol", action, table(), ALONE), action);
    for (const who of ["alice", "bob"])
      denied(decide(f, who, action, table(), ALONE), "forbidden", who);
    // Without the evidence, or with anything but true, it is the chart's.
    for (const operation of [
      {},
      { trashedAlone: false },
      { trashedAlone: "true" },
      { trashedAlone: 1 },
    ])
      denied(decide(f, "dana", action, table(), operation), "owned-by-parent");
  }
  // The evidence lifts nothing for a chart in the Trash.
  f.facts.documents.owned.deletedAt = TRASHED;
  denied(
    decide(f, "dana", "document.restore", chart(), ALONE),
    "owned-by-parent",
  );
});

test("a chart's table trashed alone comes back whatever has become of the chart, but not without its record", () => {
  for (const gone of [["owned"], ["owned", "shared"]]) {
    const f = trashedTable();
    for (const id of gone) f.facts.documents[id].deletedAt = TRASHED;
    for (const action of RECOVERY) {
      allowed(decide(f, "dana", action, table(), ALONE), `${gone} in Trash`);
      denied(decide(f, "alice", action, table(), ALONE), "forbidden");
    }
    // With its chart it does not come back before the chart does.
    denied(
      decide(f, "dana", "document.restore", table(), { withParent: true }),
      "not-found",
    );
  }
  const f = trashedTable();
  delete f.facts.documents.owned;
  for (const action of RECOVERY)
    denied(decide(f, "dana", action, table(), ALONE), "not-found", "purged");
});

test("a private table trashed alone comes back for its author and nobody else", () => {
  const f = trashedTable(),
    { documents, revisions } = f.facts;
  for (const id of ["shared", "owned", "data"])
    Object.assign(documents[id], { visibility: "private", authorId: "alice" });
  revisions.t1.actorId = "alice";
  for (const action of RECOVERY) {
    allowed(decide(f, "alice", action, table(), ALONE), action);
    for (const who of ["bob", "carol", "dana", "erin"])
      denied(decide(f, who, action, table(), ALONE), null, who);
  }
});

test("a grant opens no restore of a chart's table, wherever it is planted", () => {
  const f = trashedTable();
  for (const planted of ["shared", "owned", "data"]) {
    f.facts.assetGrants = {
      [planted]: [grantFor(f, "restricted-owner", "folder-owner")],
    };
    for (const action of RECOVERY)
      denied(decide(f, "restricted-owner", action, table(), ALONE), null);
  }
});

test("a chart's table restored alone loses the grants found on it, in the same transaction", async () => {
  const restore = async ({ parentKind, grants, trashedAlone = true }) => {
    const id = randomUUID(),
      parent = randomUUID(),
      statements = [];
    const row = (values) => ({
      batch_found: true,
      batch_title_bytes: "1",
      batch_format_bytes: null,
      version: "3",
      deleted_at: null,
      ...values,
    });
    let live = false;
    const tx = {
      write() {},
      policyWrite() {},
      audit: { append: async () => {} },
      outbox: { enqueue() {} },
      async query(text, values) {
        if (/^(UPDATE|DELETE|INSERT)/.test(text)) {
          statements.push({ text, values });
          if (text.startsWith("UPDATE documents")) live = true;
          if (text.startsWith("DELETE FROM asset_grants"))
            return {
              rows: Array.from({ length: grants }, () => ({ tenant_id: "T" })),
            };
          return { rows: [] };
        }
        if (values?.[0] === parent)
          return { rows: [row({ id: parent, kind: parentKind })] };
        return {
          rows: [
            row({
              id,
              kind: "table",
              parent_document_id: parent,
              trashed_alone: trashedAlone,
              deleted_at: live ? null : TRASHED,
            }),
          ],
        };
      },
    };
    await contentRepositories(tx).documents.restoreDeleted({
      id,
      expectedVersion: "3",
      audit: { actorId: "a", action: "document.restore", requestId: "r" },
    });
    return {
      left: statements[0].text.includes("parent_document_id=NULL"),
      after: statements.slice(1).map(({ text, values }) => {
        assert.equal(values[0], id);
        return text.split(" ").slice(0, 3).join(" ");
      }),
    };
  };
  assert.deepEqual(await restore({ parentKind: "chart", grants: 2 }), {
    left: true,
    after: ["DELETE FROM asset_grants", "INSERT INTO asset_access"],
  });
  assert.deepEqual(await restore({ parentKind: "chart", grants: 0 }), {
    left: true,
    after: ["DELETE FROM asset_grants"],
  });
  // The table of a workbook goes back into it; one trashed with its chart too.
  for (const other of [
    { parentKind: "workbook", grants: 0 },
    { parentKind: "chart", grants: 0, trashedAlone: false },
  ])
    assert.deepEqual(await restore(other), { left: false, after: [] });
});

/** A repository over stored rows given by ID, and the writes it made. */
function stored(rows) {
  const writes = [];
  const tx = {
    write() {},
    policyWrite() {},
    audit: { append: async () => {} },
    outbox: { enqueue() {} },
    async query(text, values) {
      if (/^(UPDATE|DELETE|INSERT)/.test(text)) {
        writes.push(text);
        return { rows: [] };
      }
      const found = rows[values?.[0]];
      return {
        rows: found
          ? [
              {
                batch_found: true,
                batch_title_bytes: "1",
                batch_format_bytes: null,
                version: "3",
                deleted_at: null,
                id: values[0],
                ...found,
              },
            ]
          : [],
      };
    },
  };
  return { documents: contentRepositories(tx).documents, writes };
}

test("a chart's table does not leave its chart to stand alone", async () => {
  const id = randomUUID(),
    parent = randomUUID();
  const leave = async (parentKind, kind = "table") => {
    const { documents, writes } = stored({
      [id]: { kind, parent_document_id: parent },
      [parent]: { kind: parentKind, title: "Revenue" },
    });
    let error = null;
    try {
      await documents.leaveParent({
        id,
        expectedVersion: "3",
        audit: { actorId: "a", action: "x", requestId: "r" },
      });
    } catch (caught) {
      error = caught;
    }
    return { error, writes: writes.length };
  };
  const { error, writes } = await leave("chart");
  assert.equal(error?.code, "owned-by-parent");
  assert.equal(writes, 0);
  const answer = writeError(error);
  assert.equal(answer.status, 409);
  assert.equal(
    answer.message,
    "This table holds the data of Revenue, so it is moved and shared only with that chart.",
  );
  // A workbook's table and a document's chart still leave.
  for (const args of [["workbook"], ["doc", "chart"]])
    assert.deepEqual(await leave(...args), { error: null, writes: 1 });
});

test("no write of a new document puts a table under a chart unless the code says so", async () => {
  const parent = randomUUID();
  const create = async (parentKind, extra = {}) => {
    const { documents, writes } = stored({ [parent]: { kind: parentKind } });
    let error = null;
    try {
      await documents.createWithRevision({
        folderId: randomUUID(),
        ownerId: randomUUID(),
        title: "Data",
        kind: "table",
        visibility: "shared",
        parentDocumentId: parent,
        ...extra,
      });
    } catch (caught) {
      error = caught;
    }
    return { refusal: error?.refusal ?? null, wrote: writes.length > 0 };
  };
  const closed = { refusal: "chart-table", wrote: false };
  assert.deepEqual(await create("chart"), closed);
  // Only `true` opens it, not what a request could carry.
  for (const chartTable of ["true", 1, {}, null])
    assert.deepEqual(await create("chart", { chartTable }), closed);
  const open = { refusal: null, wrote: true };
  assert.deepEqual(await create("chart", { chartTable: true }), open);
  assert.deepEqual(await create("doc"), open);
});

/** `restoreDeleted` of a chart's table over stored rows given as doubles. */
async function restoreAs(who, { stored, locked = stored, input = {}, change }) {
  const id = randomUUID(),
    TENANT = randomUUID(),
    f = trashedTable(id),
    calls = [];
  change?.(f.facts);
  const retenant = (value) =>
    value === "T"
      ? TENANT
      : Array.isArray(value)
        ? value.map(retenant)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value).map(([k, v]) => [k, retenant(v)]),
            )
          : value;
  const facts = retenant(f.facts),
    actor = { ...retenant(f.actors[who]), sessionId: randomUUID() };
  const tx = {
    policyEpoch: 1,
    canWrite: () => true,
    write() {},
    policyWrite() {},
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: actor.id }),
    },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({
            id,
            tenantId: TENANT,
            objectId: actor.objectId,
          }),
        },
      }),
    },
    documents: {
      get: async () => (calls.push("get"), { id, trashedAlone: stored }),
      ownedIds: async () => [],
      lockMany: async () => {
        calls.push("lock");
        return [{ id, version: "3", trashedAlone: locked }];
      },
    },
  };
  const services = createDeletionServices({
    store: { transaction: (fn) => fn(tx) },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader: {
      load: async (_tx, { action }) => {
        calls.push(action);
        return { ...structuredClone(facts), readRemaining: {} };
      },
    },
  });
  let error = null;
  try {
    await services.restoreDeleted({
      actor,
      documentId: id,
      input,
      ifMatch: aggregateEtag({
        tenantId: TENANT,
        kind: "document",
        id,
        version: "3",
      }),
      requestId: randomUUID(),
    });
  } catch (caught) {
    error = caught;
  }
  return { error, calls };
}

test("restoring a chart's table alone takes the right to add to the folder", async () => {
  // Carol owns the table and is a reader of its folder: she may restore what
  // she owns, and may add nothing there.
  const f = trashedTable();
  allowed(decide(f, "carol", "document.restore", table(), ALONE), "restore");
  denied(
    decide(
      f,
      "carol",
      "document.create",
      { kind: "folder", id: "team" },
      { contentValidated: true },
    ),
    "forbidden",
  );
  const refused = await restoreAs("carol", { stored: true });
  assert.equal(refused.error?.code, "owned-chart-refused");
  assert.equal(refused.error?.refusal, "table-folder");
  assert.equal(refused.calls.includes("lock"), false);
  // Control: as a contributor she gets as far as the row.
  const reached = await restoreAs("carol", {
    stored: true,
    change: (facts) =>
      (facts.grants.team.find(
        (g) => g.principal.objectId === f.actors.carol.objectId,
      ).role = "contributor"),
  });
  assert.equal(reached.calls.includes("lock"), true);
});

test("whether a chart's table was trashed alone is read from its row, never from the request", async () => {
  // The stored row says no: refused, as any tombstone that may not come back.
  const kept = await restoreAs("dana", { stored: false });
  assert.equal(kept.error?.code, "not-found");
  assert.equal(kept.calls.includes("lock"), false);
  // No field of the request reaches the decision.
  for (const input of [
    { trashedAlone: true },
    { withParent: true },
    { operation: { trashedAlone: true } },
  ]) {
    const sent = await restoreAs("dana", { stored: false, input });
    assert.equal(sent.error?.code, "invalid-input");
    assert.deepEqual(sent.calls, []);
  }
  // Changed between the decision and the lock: nothing is restored.
  const raced = await restoreAs("dana", { stored: true, locked: false });
  // (the version sent is the row's own, so only the row's mark can refuse it)
  assert.equal(raced.error?.code, "precondition-failed");
  assert.equal(raced.calls.at(-1), "lock");
});

test("DG-593: what follows a stored table knows a chart's table; what offers tables does not", () => {
  // Every caller of `mayOwnDocuments` answers a person, so a chart stays out of all of them.
  assert.equal(mayOwnDocuments("chart"), false);
  for (const kind of ["doc", "story", "whiteboard", "workbook"]) {
    assert.equal(mayOwnDocuments(kind), true, kind);
    assert.equal(mayBelong(kind, "table"), true, kind);
  }
  assert.equal(mayBelong("chart", "table"), true);
  for (const [parent, kind] of [
    ["chart", "chart"],
    ["chart", "doc"],
    ["table", "table"],
    ["table", "chart"],
    [undefined, "table"],
  ])
    assert.equal(mayBelong(parent, kind), false, `${kind} in ${parent}`);
});

test("DG-593: the gate refuses a table under a chart unless the code itself opens it", () => {
  const refused = (error) =>
    error.code === "owned-chart-refused" && error.refusal === "chart-table";
  for (const options of [
    undefined,
    {},
    { chartTable: false },
    { chartTable: "true" },
    { chartTable: 1 },
  ])
    assert.throws(() => requireOpenParent("chart", "table", options), refused);
  assert.doesNotThrow(() =>
    requireOpenParent("chart", "table", { chartTable: true }),
  );
  for (const [parent, kind] of [
    ["doc", "chart"],
    ["doc", "table"],
    ["workbook", "table"],
    [undefined, "table"],
  ])
    assert.doesNotThrow(() => requireOpenParent(parent, kind));
});
