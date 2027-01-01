import assert from "node:assert/strict";
import { test } from "node:test";
import { maySetSamples } from "../../server/managed/design-samples.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { NOW, fixture } from "./managed-policy-fixtures.mjs";

/**
 * DG-552: who may choose the samples of a published design, decided by the real policy. The
 * caller's `authorized` is the one design-impact-services.mjs passes: the resource reaches the
 * policy as it was named, so a request the policy cannot decide shows here.
 *
 * bob owns Themes, erin owns Document designs, alice is signed in and owns no section, and dana
 * holds the Design area as its administrator (a provisioned grant).
 */
function world() {
  const { facts, actors, grant } = fixture();
  const folder = (id, slot, parentId, ownerIds) => {
    facts.folders[id] = {
      ...facts.folders.public,
      id,
      slot,
      parentId,
      ownerIds,
      accessMode: parentId === null ? "restricted" : "inherited",
    };
    facts.personalAreas[id] = null;
  };
  folder("design", "design-root", null, ["dana"]);
  folder("themes", "design-themes", "design", ["bob"]);
  folder("documents", "design-documents", "design", ["erin"]);
  facts.grants.design = structuredClone(facts.grants.public);
  facts.grants.design[0].provisioned = true;
  facts.grants.themes = [grant("bob", "folder-owner")];
  facts.grants.documents = [grant("erin", "folder-owner")];

  const publish = (id, kind, folderId) => {
    facts.documents[id] = {
      ...facts.documents.component,
      id,
      kind,
      folderId,
      headRevisionId: `${id}-r`,
      publicationId: `${id}-p`,
    };
    facts.revisions[`${id}-r`] = {
      ...facts.revisions.k1,
      id: `${id}-r`,
      documentId: id,
    };
    facts.proposals[`${id}-q`] = {
      ...facts.proposals.kq,
      id: `${id}-q`,
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: `${id}-r`,
    };
    facts.publications[`${id}-p`] = {
      ...facts.publications.kp,
      id: `${id}-p`,
      documentId: id,
      revisionDocumentId: id,
      revisionId: `${id}-r`,
      proposalId: `${id}-q`,
    };
    facts.assetGrants[id] = [];
  };
  publish("single", "theme", "themes");
  publish("member", "theme", "themes");
  publish("package", "design-package", "design");

  const authorized = (actor) => async (action, resource) => {
    requireDecision(
      evaluatePolicy({
        facts,
        actor,
        now: NOW,
        action,
        resource,
        operation: {},
      }),
    );
    return facts;
  };
  const tx = {
    designRecords: {
      packageMemberDocuments: async (id) =>
        id === "package"
          ? [{ memberDocumentId: "member", folderId: "themes" }]
          : [],
    },
    presentationTemplates: {
      document: async (id) => {
        const d = facts.documents[id];
        return d
          ? {
              documentId: id,
              kind: d.kind,
              publicationId: d.publicationId,
              deleted: d.deletedAt !== null,
            }
          : null;
      },
    },
  };
  const may = (who, ownerId, decide = authorized(actors[who])) =>
    maySetSamples(tx, {
      actor: actors[who],
      state: { now: NOW },
      ownerId,
      authorized: decide,
    });
  /** Whether `who` reads the published design itself. */
  const reads = (who, id) =>
    authorized(actors[who])("publication.read", {
      kind: "publication",
      id: `${id}-p`,
    }).then(
      () => true,
      () => false,
    );
  return { facts, actors, authorized, may, reads };
}

test("the owner of a section chooses the samples of a design published there on its own", async () => {
  const w = world();
  assert.equal(await w.may("bob", "single"), true);
});

test("someone who reads the design but does not own its section is refused", async () => {
  const w = world();
  for (const who of ["alice", "erin", "dana"]) {
    assert.equal(await w.reads(who, "single"), true, who);
    assert.equal(await w.may(who, "single"), false, who);
  }
});

test("someone who cannot read the design is refused, and so is a design in the Trash or unpublished", async () => {
  const closed = world();
  closed.facts.grants.design = closed.facts.grants.design.slice(0, 1);
  assert.equal(await closed.reads("alice", "single"), false);
  assert.equal(await closed.may("alice", "single"), false);

  const trashed = world();
  trashed.facts.documents.single.deletedAt = NOW - 1;
  assert.equal(await trashed.may("bob", "single"), false);

  const draft = world();
  draft.facts.documents.single.publicationId = null;
  assert.equal(await draft.may("bob", "single"), false);

  assert.equal(await world().may("bob", "missing"), false);
});

test("a later version, published from its author's private draft, is decided by the design's section", async () => {
  const w = world();
  const { documents, revisions, proposals, publications } = w.facts;
  const author = { authorId: "alice" };
  documents.draft = {
    ...documents.single,
    ...author,
    id: "draft",
    ownerId: "alice",
    folderId: "alice-personal",
    visibility: "private",
    headRevisionId: "draft-r",
    publicationId: null,
    lineage: {
      sourceDocumentId: "single",
      sourcePublicationId: "single-p",
      sourceRevisionId: "single-r",
    },
  };
  w.facts.assetGrants.draft = [];
  revisions["draft-r"] = {
    ...revisions["single-r"],
    id: "draft-r",
    documentId: "draft",
    actorId: "alice",
    lineage: documents.draft.lineage,
    reviewBasePublicationId: "single-p",
  };
  proposals["single-q2"] = {
    ...proposals["single-q"],
    ...author,
    id: "single-q2",
    submittedDocumentId: "draft",
    submittedRevisionId: "draft-r",
    expectedPublicationId: "single-p",
  };
  publications["single-p2"] = {
    ...publications["single-p"],
    ...author,
    id: "single-p2",
    revisionDocumentId: "draft",
    revisionId: "draft-r",
    proposalId: "single-q2",
  };
  documents.single.publicationId = "single-p2";
  assert.equal(await w.may("bob", "single"), true);
  // alice wrote that version and owns no section.
  for (const who of ["alice", "carol"])
    assert.equal(await w.may(who, "single"), false, who);
});

test("a design moved to another section after it was published is decided by the section it is in", async () => {
  const w = world();
  // Simplified: only the folder matters here, not which kinds a section takes.
  w.facts.documents.single.folderId = "documents";
  assert.equal(await w.may("bob", "single"), false);
  assert.equal(await w.may("erin", "single"), true);
});

test("an administrator who owns no section chooses the samples, and not without the evidence", async () => {
  const w = world();
  const { id, objectId, identityVersion } = w.actors.alice;
  assert.equal(await w.may("alice", "single"), false);
  w.facts.administrator = {
    tenantId: "T",
    subjectId: id,
    objectId,
    identityVersion,
    administrator: true,
    complete: true,
    source: "administrator-group",
    verifiedAt: NOW - 10,
    expiresAt: NOW + 1000,
  };
  assert.equal(await w.may("alice", "single"), true);
});

test("a package is decided by the sections of its designs", async () => {
  const w = world();
  assert.equal(await w.may("bob", "package"), true);
  for (const who of ["alice", "erin", "dana"])
    assert.equal(await w.may(who, "package"), false, who);
});

test("a fault is thrown, never read as a refusal", async () => {
  const w = world();
  for (const ownerId of ["single", "package"])
    await assert.rejects(
      w.may("bob", ownerId, async () => {
        throw new Error("database");
      }),
      /database/,
    );
  // Facts the policy cannot decide on are an outage too.
  w.facts.complete.grants = false;
  await assert.rejects(w.may("bob", "single"), { code: "unavailable" });
});
