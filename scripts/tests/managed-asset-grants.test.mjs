import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluatePolicy,
  effectiveDocumentAccess,
  authorizeAssetSharing,
  principalReadsDocument,
  ASSET_ROLES,
} from "../../server/managed/policy.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { assembleRenderSnapshot } from "../../server/managed/snapshot-assembly.mjs";
import { projectRenderSnapshot } from "../../server/managed/projections.mjs";
import { assetShareEmail } from "../../server/managed/atlas-email.mjs";
import { createHash, randomUUID } from "node:crypto";
import {
  fixture,
  NOW,
  documentResource as d,
  deepFreeze,
} from "./managed-policy-fixtures.mjs";

// DG-301 (owner decision 2026-11-01, slice E of the free folder structure
// plan): one diagram or document shared on its own. An asset grant only adds
// to what the document's folder gives (the policy reads the union); it never
// opens the rest of the folder; Public, the Catalog and private copies refuse
// asset grants; a missing, foreign or revoked grant fails closed.

const run = (f, action, resource, actor, operation = {}) =>
  evaluatePolicy({
    actor: f.actors[actor],
    facts: f.facts,
    now: NOW,
    action,
    resource,
    operation,
  });
const allowed = (decision) =>
  assert.equal(decision.allowed, true, JSON.stringify(decision));
const denied = (decision, code) => {
  assert.equal(decision.allowed, false, JSON.stringify(decision));
  if (code) assert.equal(decision.code, code);
};
const user = (f, id) => ({
  tenantId: "T",
  type: "user",
  objectId: f.actors[id].objectId,
});
const everyone = { tenantId: "T", type: "everyone-signed-in", objectId: "T" };
/**
 * The policy fixture plus a private boundary (`restricted`, owned by
 * restricted-owner alone, which alice, bob and carol cannot read) holding the
 * shared document `solo` (an unpublished draft) and its neighbour `hidden`;
 * the Public Catalog with an entry; and `solo`'s own grants: alice Reader,
 * bob Contributor, carol Co-owner.
 */
function assetFixture(grants) {
  const f = fixture();
  const { facts } = f;
  const doc = (id, head, options = {}) => ({
    ...structuredClone(facts.documents.shared),
    id,
    headRevisionId: head,
    publicationId: null,
    folderId: "restricted",
    ownerId: "restricted-owner",
    authorId: "restricted-owner",
    ...options,
  });
  const rev = (id, documentId, options = {}) => ({
    ...structuredClone(facts.revisions.draft),
    id,
    documentId,
    actorId: "restricted-owner",
    reviewBasePublicationId: null,
    dependencies: [],
    ...options,
  });
  facts.documents.solo = doc("solo", "s1");
  facts.documents.hidden = doc("hidden", "h1");
  facts.revisions.s1 = rev("s1", "solo");
  facts.revisions.h1 = rev("h1", "hidden");
  facts.history.solo = ["s1"];
  facts.history.hidden = ["h1"];
  // Public › Catalog and one entry there; Public › Diagrams' team folder.
  facts.folders["public-catalog"] = {
    ...structuredClone(facts.folders["public-diagrams"]),
    id: "public-catalog",
    slot: "public-catalog",
  };
  facts.grants["public-catalog"] = [f.grant("dana", "folder-owner")];
  facts.personalAreas["public-catalog"] = null;
  // A vendor folder in the Catalog, which dana co-owns (DG-134).
  facts.folders["catalog-aws"] = {
    ...structuredClone(facts.folders["public-team"]),
    id: "catalog-aws",
    parentId: "public-catalog",
  };
  facts.grants["catalog-aws"] = [f.grant("dana", "folder-owner")];
  facts.personalAreas["catalog-aws"] = null;
  // A private boundary of dana's alone, for a part nobody else reads.
  facts.folders.vault = {
    ...structuredClone(facts.folders.restricted),
    id: "vault",
    parentId: "root",
    ownerIds: ["dana"],
  };
  facts.grants.vault = [f.grant("dana", "folder-owner")];
  facts.personalAreas.vault = null;
  facts.publicAreas.vault = false;
  facts.documents.entry = doc("entry", "e1", {
    folderId: "catalog-aws",
    ownerId: "dana",
    authorId: "dana",
  });
  facts.revisions.e1 = rev("e1", "entry", { actorId: "dana" });
  facts.documents.open = doc("open", "o1", {
    folderId: "public-team",
    ownerId: "dana",
    authorId: "dana",
  });
  facts.revisions.o1 = rev("o1", "open", { actorId: "dana" });
  facts.history.entry = ["e1"];
  // document.delete's service-loaded reference facts.
  facts.complete.deletionReferences = true;
  facts.deletionReferences = {
    solo: { complete: true, hasRetainedForeignPublication: false },
  };
  facts.history.open = ["o1"];
  facts.assetGrants = {
    solo: grants ?? [
      { id: "g-alice", role: "reader", principal: user(f, "alice") },
      { id: "g-bob", role: "contributor", principal: user(f, "bob") },
      { id: "g-carol", role: "co-owner", principal: user(f, "carol") },
    ],
  };
  return f;
}
const solo = () => d("solo", "s1");

test("asset roles: Reader opens, Contributor edits, Co-owner renames and restores", () => {
  assert.deepEqual(ASSET_ROLES, ["reader", "contributor", "co-owner"]);
  const f = deepFreeze(assetFixture());
  // Without the asset grant none of them reads the restricted folder.
  for (const actor of ["alice", "bob", "carol"])
    allowed(run(f, "document.read", solo(), actor));
  // Reader: opens the current (unpublished) version, changes nothing.
  denied(run(f, "document.write", solo(), "alice"), "forbidden");
  denied(run(f, "history.restore", solo(), "alice"), "forbidden");
  // Contributor: edits and saves, but neither renames nor restores.
  allowed(run(f, "document.write", solo(), "bob"));
  denied(
    run(f, "document.write", solo(), "bob", { rename: true }),
    "forbidden",
  );
  denied(run(f, "history.restore", solo(), "bob"), "forbidden");
  // Co-owner: also renames and restores a version.
  allowed(run(f, "document.write", solo(), "carol", { rename: true }));
  allowed(run(f, "history.restore", solo(), "carol"));
  // Moving and trashing stay with the folder's owners and the document's
  // owner: no asset role trashes it.
  for (const actor of ["alice", "bob", "carol"])
    denied(run(f, "document.delete", solo(), actor), "forbidden");
  allowed(run(f, "document.delete", solo(), "restricted-owner"));
  // The folder's own owner keeps every right, the grants change nothing.
  allowed(
    run(f, "document.write", solo(), "restricted-owner", { rename: true }),
  );
});

test("an asset grant never opens the rest of its folder", () => {
  const f = deepFreeze(assetFixture());
  for (const actor of ["alice", "bob", "carol"]) {
    denied(
      run(f, "folder.read", { kind: "folder", id: "restricted" }, actor),
      "forbidden",
    );
    denied(
      run(f, "folder.list", { kind: "folder", id: "restricted" }, actor),
      "forbidden",
    );
    denied(run(f, "document.read", d("hidden", "h1"), actor), "forbidden");
    denied(run(f, "document.write", d("hidden", "h1"), actor), "forbidden");
    denied(
      run(f, "document.create", { kind: "folder", id: "restricted" }, actor, {
        contentValidated: true,
      }),
      "forbidden",
    );
  }
});

test("the policy reads the union of the folder's access and the asset's own grants", () => {
  const f = assetFixture();
  // Alice reads `team` (Reader there). Her asset Contributor grant on a team
  // document lets her edit it; bob's folder Contributor role outranks his
  // asset Reader grant, which never takes access away.
  f.facts.assetGrants.shared = [
    { id: "g1", role: "contributor", principal: user(f, "alice") },
    { id: "g2", role: "reader", principal: user(f, "bob") },
  ];
  deepFreeze(f);
  denied(run(f, "document.write", d("component", "c1"), "alice"), "forbidden");
  allowed(run(f, "document.write", d(), "alice"));
  allowed(run(f, "document.write", d(), "bob"));
  // Carol, a folder Reader without a grant on it, still only reads.
  denied(run(f, "document.write", d(), "carol"), "forbidden");
  const value = (actor, documentId) =>
    effectiveDocumentAccess({
      actor: f.actors[actor],
      documentId,
      facts: f.facts,
      now: NOW,
    });
  assert.deepEqual(
    {
      ...value("alice", "shared"),
      policyVersion: undefined,
    },
    {
      allowed: true,
      code: "allow",
      policyVersion: undefined,
      role: "contributor",
      boundaryId: "root",
      personalDrafts: true,
      assetRole: "contributor",
      folderRole: "reader",
    },
  );
  const bob = value("bob", "shared");
  assert.equal(bob.role, "contributor");
  assert.equal(bob.folderRole, "contributor");
  assert.equal(bob.assetRole, "reader");
  // Asset roles map onto the folder scale: Co-owner edits like a
  // contributor, it never becomes a folder owner.
  const carol = value("carol", "solo");
  assert.equal(carol.role, "contributor");
  assert.equal(carol.folderRole, null);
  assert.equal(carol.assetRole, "co-owner");
  // Someone neither the folder nor the asset reaches is denied outright.
  const dana = value("dana", "solo");
  assert.equal(dana.allowed, false);
  assert.equal(dana.role, null);
  assert.equal(dana.assetRole, null);
});

test("a group grant and Everyone signed in (Reader only) count for their members", () => {
  const f = assetFixture([
    {
      id: "g-group",
      role: "contributor",
      principal: { tenantId: "T", type: "group", objectId: "group-1" },
    },
    { id: "g-all", role: "reader", principal: everyone },
  ]);
  f.actors.dana.groupIds = ["group-1"];
  f.facts.subjects.dana.groupIds = ["group-1"];
  deepFreeze(f);
  allowed(run(f, "document.write", solo(), "dana"));
  allowed(run(f, "document.read", solo(), "erin"));
  denied(run(f, "document.write", solo(), "erin"), "forbidden");
  // Everyone signed in is a Reader grant only: a stored Contributor one is
  // an inconsistent fact and fails closed.
  const bad = assetFixture([
    { id: "g-all", role: "contributor", principal: everyone },
  ]);
  denied(run(bad, "document.read", solo(), "erin"), "policy-unavailable");
});

test("Public, the Catalog and private copies ignore stored asset grants", () => {
  const f = assetFixture();
  f.facts.assetGrants.open = [
    { id: "g1", role: "contributor", principal: user(f, "alice") },
  ];
  f.facts.assetGrants.entry = [
    { id: "g2", role: "co-owner", principal: user(f, "alice") },
  ];
  // Carol reads team as a Reader, never alice's private copy.
  f.facts.assetGrants.copy = [
    { id: "g3", role: "co-owner", principal: user(f, "carol") },
  ];
  deepFreeze(f);
  // Everyone signed in reads Public: alice stays a reader there.
  denied(run(f, "document.write", d("open", "o1"), "alice"), "forbidden");
  denied(run(f, "document.write", d("entry", "e1"), "alice"), "forbidden");
  denied(run(f, "document.read", d("copy", "r4"), "carol"), "forbidden");
  denied(run(f, "document.write", d("copy", "r4"), "carol"), "forbidden");
  for (const [actor, documentId] of [
    ["alice", "open"],
    ["alice", "entry"],
    ["carol", "copy"],
  ])
    assert.equal(
      effectiveDocumentAccess({
        actor: f.actors[actor],
        documentId,
        facts: f.facts,
        now: NOW,
      }).assetRole,
      null,
    );
});

test("asset sharing: folder owners and Co-owners; Public, Catalog and private copies refuse, everyone else is denied", () => {
  const f = deepFreeze(assetFixture());
  const sharing = (actor, documentId, grants) =>
    authorizeAssetSharing({
      actor: f.actors[actor],
      documentId,
      facts: f.facts,
      now: NOW,
      ...(grants === undefined ? {} : { grants }),
    });
  // An owner of the document's folder manages; an asset Co-owner may too.
  const owner = sharing("restricted-owner", "solo");
  allowed(owner);
  assert.equal(owner.manages, true);
  const coOwner = sharing("carol", "solo");
  allowed(coOwner);
  assert.equal(coOwner.manages, false);
  // Reader and Contributor through the asset, and a stranger: denied
  // (`forbidden`, which the service answers as 404).
  for (const actor of ["alice", "bob", "dana"]) {
    const decision = sharing(actor, "solo");
    denied(decision, "forbidden");
    assert.equal(decision.manages, false);
  }
  // Refusals (`gate-closed`, the service's 409 asset-grants-refused) only to
  // someone who could otherwise manage the document: Public's and the
  // Catalog's owner, the private copy's author and its folder's owner.
  denied(sharing("dana", "open"), "gate-closed");
  denied(sharing("dana", "entry"), "gate-closed");
  denied(sharing("alice", "copy"), "gate-closed");
  denied(sharing("dana", "copy"), "gate-closed");
  // Everyone else learns nothing: 404, not why.
  denied(sharing("alice", "open"), "forbidden");
  denied(sharing("bob", "open"), "forbidden");
  denied(sharing("carol", "entry"), "forbidden");
  denied(sharing("bob", "copy"), "forbidden");
  denied(sharing("carol", "copy"), "forbidden");
  // Proposed grants: this tenant, each principal once, an asset role,
  // Everyone signed in as Reader only.
  allowed(
    sharing("carol", "solo", [
      { role: "co-owner", principal: user(f, "dana") },
      { role: "reader", principal: everyone },
    ]),
  );
  for (const grants of [
    [{ role: "contributor", principal: everyone }],
    [{ role: "reader", principal: { ...user(f, "dana"), tenantId: "U" } }],
    [{ role: "folder-owner", principal: user(f, "dana") }],
    [
      { role: "reader", principal: user(f, "dana") },
      { role: "co-owner", principal: user(f, "dana") },
    ],
    "not-a-list",
  ])
    denied(sharing("carol", "solo", grants), "invalid-scope");
  // A Contributor may not even propose grants.
  denied(
    sharing("bob", "solo", [{ role: "reader", principal: user(f, "dana") }]),
    "forbidden",
  );
});

test("the 409 refusal carries its reason; a denial stays 404", () => {
  const refused = (reason) => {
    const error = new StoreError("asset-grants-refused");
    if (reason) error.reason = reason;
    return writeError(error);
  };
  const messages = new Set();
  // DG-320 fix round 1: the Design area has its own reason.
  for (const reason of ["private-copy", "catalog", "public", "design"]) {
    const error = refused(reason);
    assert.equal(error.status, 409);
    assert.equal(error.code, "conflict");
    messages.add(error.message);
  }
  assert.equal(messages.size, 4);
  assert.match(refused("design").message, /Design area/);
  assert.equal(refused().status, 409);
  assert.equal(writeError(new StoreError("not-found")).status, 404);
});

test("another tenant's or a malformed stored grant fails closed; a revoked grant denies", () => {
  const foreign = assetFixture([
    {
      id: "g",
      role: "reader",
      principal: { ...user(fixture(), "alice"), tenantId: "U" },
    },
  ]);
  denied(run(foreign, "document.read", solo(), "alice"), "policy-unavailable");
  denied(
    run(foreign, "document.read", solo(), "restricted-owner"),
    "policy-unavailable",
  );
  const f = fixture();
  for (const grants of [
    [{ id: "g", role: "folder-owner", principal: user(f, "alice") }],
    [
      { id: "g1", role: "reader", principal: user(f, "alice") },
      { id: "g2", role: "contributor", principal: user(f, "alice") },
    ],
    [{ id: "g", role: "reader", principal: null }],
    "not-a-list",
  ])
    denied(
      run(assetFixture(grants), "document.read", solo(), "alice"),
      "policy-unavailable",
    );
  // A map that is not an object of lists fails closed too.
  const listMap = assetFixture();
  listMap.facts.assetGrants = [];
  denied(run(listMap, "document.read", solo(), "alice"), "policy-unavailable");
  // Revoked: the grant is gone from the facts, so the read is denied.
  const revoked = assetFixture([
    { id: "g-bob", role: "contributor", principal: user(f, "bob") },
  ]);
  deepFreeze(revoked);
  denied(run(revoked, "document.read", solo(), "alice"), "forbidden");
  allowed(run(revoked, "document.write", solo(), "bob"));
  // Facts loaded without any asset grants never widen a decision.
  for (const strip of [
    (facts) => delete facts.assetGrants,
    (facts) => delete facts.assetGrants.solo,
  ]) {
    const none = assetFixture();
    strip(none.facts);
    for (const actor of ["alice", "bob", "carol"])
      denied(run(none, "document.read", solo(), actor), "forbidden");
  }
  // A suspended person loses their asset access with every other.
  const suspended = assetFixture();
  suspended.facts.subjects.bob.suspended = true;
  denied(run(suspended, "document.read", solo(), "bob"));
});

test("principalReadsDocument: folder grants or the document's own, never a private copy", () => {
  const f = deepFreeze(assetFixture());
  const reads = (principal, documentId = "solo") =>
    principalReadsDocument({
      actor: f.actors["restricted-owner"],
      facts: f.facts,
      now: NOW,
      documentId,
      principal,
    }).reads;
  assert.equal(reads(user(f, "alice")), true);
  assert.equal(reads(user(f, "restricted-owner")), true);
  assert.equal(reads(user(f, "dana")), false);
  assert.equal(reads(user(f, "dana"), "hidden"), false);
  assert.equal(reads(user(f, "alice"), "hidden"), false);
  // A private copy is nobody's to read through grants.
  assert.equal(
    principalReadsDocument({
      actor: f.actors.alice,
      facts: f.facts,
      now: NOW,
      documentId: "copy",
      principal: user(f, "carol"),
    }).reads,
    false,
  );
});

test("principalReadsDocument: a folder Reader outside Personal reads published versions only", () => {
  const f = assetFixture();
  // `shared` lies in `team` (alice and carol Readers, bob Contributor); its
  // head `draft` is unpublished, r8 is published as p8.
  f.facts.assetGrants.shared = [
    { id: "g-carol", role: "reader", principal: user(f, "carol") },
  ];
  // A Personal area folder of alice's with carol as a Reader, holding an
  // unpublished draft.
  f.facts.grants["alice-projects"] = [
    f.grant("alice", "folder-owner"),
    f.grant("carol", "reader"),
  ];
  f.facts.documents.plan = {
    ...structuredClone(f.facts.documents.shared),
    id: "plan",
    folderId: "alice-projects",
    headRevisionId: "pl1",
    publicationId: null,
    ownerId: "alice",
    authorId: "alice",
  };
  f.facts.revisions.pl1 = {
    ...structuredClone(f.facts.revisions.draft),
    id: "pl1",
    documentId: "plan",
    actorId: "alice",
    reviewBasePublicationId: null,
  };
  f.facts.history.plan = ["pl1"];
  deepFreeze(f);
  const reads = (principal, documentId, revisionId) =>
    principalReadsDocument({
      actor: f.actors.dana,
      facts: f.facts,
      now: NOW,
      documentId,
      principal,
      ...(revisionId ? { revisionId } : {}),
    }).reads;
  // A team Reader does not read the unpublished head, only the published r8.
  assert.equal(reads(user(f, "alice"), "shared"), false);
  assert.equal(reads(user(f, "alice"), "shared", "draft"), false);
  assert.equal(reads(user(f, "alice"), "shared", "r8"), true);
  // A Contributor and the folder's owner read drafts.
  assert.equal(reads(user(f, "bob"), "shared", "draft"), true);
  assert.equal(reads(user(f, "dana"), "shared", "draft"), true);
  // An asset grant reads the current version, whatever its role.
  assert.equal(reads(user(f, "carol"), "shared", "draft"), true);
  // In Public, everyone reads a published version only; dana co-owns the
  // team folder there and reads its drafts.
  assert.equal(reads(everyone, "open"), false);
  assert.equal(reads(user(f, "erin"), "open"), false);
  assert.equal(reads(user(f, "dana"), "open"), true);
  // A Reader inside someone's Personal area reads its shared drafts.
  assert.equal(reads(user(f, "carol"), "plan"), true);
  assert.equal(reads(user(f, "bob"), "plan"), false);
});

test("a partial render read marks an unreadable part instead of failing", () => {
  const f = assetFixture();
  // solo pins `component`, which now lies in `vault` (dana's alone): alice
  // reads solo through her asset grant, not the component.
  f.facts.documents.component.folderId = "vault";
  f.facts.revisions.s1.dependencies = [f.pin("component", "c1", "parts/one")];
  deepFreeze(f);
  // A render read that does not ask to degrade still fails closed.
  denied(
    run(f, "history.read", solo(), "alice", { render: true }),
    "forbidden",
  );
  const decision = run(f, "history.read", solo(), "alice", {
    render: true,
    partial: true,
  });
  allowed(decision);
  assert.deepEqual(decision.unavailableParts, [
    {
      kind: "component",
      reference: "parts/one",
      documentId: "component",
      revisionId: "c1",
    },
  ]);
  // Opening the diagram degrades the same way when it asks; without asking
  // it still fails closed.
  denied(run(f, "document.read", solo(), "alice"), "forbidden");
  const open = run(f, "document.read", solo(), "alice", { partial: true });
  allowed(open);
  assert.equal(open.unavailableParts.length, 1);
  // Owner decision 2026-11-01: a Contributor saves, a Co-owner renames and
  // restores without being able to read the part; nothing of it is reported,
  // and a write still refuses to be asked for a partial result.
  for (const [action, actor, op] of [
    ["document.write", "bob", {}],
    ["document.write", "carol", { rename: true }],
    ["history.restore", "carol", {}],
  ]) {
    const own = run(f, action, solo(), actor, op);
    allowed(own);
    assert.equal(own.unavailableParts, undefined);
  }
  denied(run(f, "document.write", solo(), "bob", { partial: true }));
  // The folder's owner does not read `vault` either: the same mark.
  const owner = run(f, "history.read", solo(), "restricted-owner", {
    partial: true,
  });
  allowed(owner);
  assert.equal(owner.unavailableParts.length, 1);
  // Someone who reads every part gets an empty list.
  const readable = assetFixture();
  readable.facts.revisions.s1.dependencies = [
    readable.pin("component", "c1", "parts/one"),
  ];
  const full = run(readable, "history.read", solo(), "bob", { partial: true });
  allowed(full);
  assert.deepEqual(full.unavailableParts, []);
  // Only render reads degrade.
  denied(
    run(f, "document.write", solo(), "bob", { partial: true }),
    "invalid-scope",
  );
});

test("a partial read still fails closed on an inconsistent part and never reads the root it cannot", () => {
  const f = assetFixture();
  f.facts.documents.component.folderId = "vault";
  // The pin's hash does not match the stored revision: a defect, not a
  // denial, so the whole read fails.
  f.facts.revisions.s1.dependencies = [
    { ...f.pin("component", "c1"), contentHash: `sha256:${"2".repeat(64)}` },
  ];
  deepFreeze(f);
  denied(
    run(f, "history.read", solo(), "alice", { partial: true }),
    "policy-unavailable",
  );
  // The document itself must be readable: a partial read is no way in.
  denied(
    run(f, "history.read", solo(), "dana", { partial: true }),
    "forbidden",
  );
});

test("the render snapshot leaves an unreadable part out and marks it once, sorted", () => {
  const yaml = "diagram: 1\n",
    contentHash = `sha256:${createHash("sha256").update(yaml).digest("hex")}`,
    docId = randomUUID(),
    hiddenDoc = randomUUID(),
    hiddenRev = randomUUID();
  const pin = (reference) => ({
    documentId: hiddenDoc,
    revisionId: hiddenRev,
    reference,
    kind: "diagram",
    hashMeaning: "yaml-bytes",
    contentHash,
  });
  const root = {
    id: randomUUID(),
    documentId: docId,
    yaml,
    contentHash,
    closureComplete: true,
    schemaVersion: "1",
    rendererVersion: "fixture",
    valid: false,
    diagnostics: [],
    dependencies: [pin("parts/b"), pin("parts/a")],
    catalogSnapshots: [],
    assetIds: [],
    lineage: null,
    reviewBasePublicationId: null,
    manifestVersion: 1,
  };
  // The reader's facts never hold the part they cannot read.
  const facts = {
    revisions: { [root.id]: root },
    assets: {},
    publications: {},
  };
  const assemble = (unavailable) =>
    assembleRenderSnapshot({
      scope: { type: "revision", documentId: docId, revisionId: root.id },
      selectedRoot: root,
      authorizedClosure: facts,
      ...(unavailable === undefined ? {} : { unavailable }),
    });
  // Without the policy's marks the missing part is a defect, as before.
  assert.throws(() => assemble());
  const mark = (reference) => ({
    kind: "component",
    reference,
    documentId: hiddenDoc,
    revisionId: hiddenRev,
  });
  const model = assemble([mark("parts/b"), mark("parts/a"), mark("parts/b")]);
  assert.deepEqual(model.components, []);
  assert.deepEqual(model.unavailable, [
    { reference: "parts/a", kind: "component" },
    { reference: "parts/b", kind: "component" },
  ]);
  const out = projectRenderSnapshot(model);
  assert.deepEqual(out.components, [
    { reference: "parts/a", unavailable: true },
    { reference: "parts/b", unavailable: true },
  ]);
  assert.ok(!JSON.stringify(out).includes(hiddenDoc));
  assert.ok(!JSON.stringify(out).includes(hiddenRev));
  // A read with nothing unavailable carries no marks at all.
  const plain = { ...root, dependencies: [] };
  const none = assembleRenderSnapshot({
    scope: { type: "revision", documentId: docId, revisionId: plain.id },
    selectedRoot: plain,
    authorizedClosure: { ...facts, revisions: { [plain.id]: plain } },
    unavailable: [],
  });
  assert.equal(Object.hasOwn(none, "unavailable"), false);
});

test("the asset sharing email names the asset, its kind and the role, escaped", () => {
  const base = {
    sharerName: "Gail <Admin>",
    assetName: "Payments & <Risk>",
    noun: "diagram",
    role: "contributor",
    origin: "https://atlas.example.test",
  };
  const message = assetShareEmail(base);
  assert.equal(
    message.subject,
    "Gail <Admin> shared the diagram “Payments & <Risk>” with you",
  );
  assert.ok(!message.html.includes("<Risk>"));
  assert.ok(!message.html.includes("<Admin>"));
  assert.match(message.html, /Payments &amp; &lt;Risk&gt;/);
  assert.match(
    message.html,
    /shared this Atlas diagram with you; nothing else in its folder/,
  );
  assert.match(
    message.html,
    /As a Contributor you can open it, comment and edit it\./,
  );
  assert.match(message.html, /href="https:\/\/atlas\.example\.test\/"/);
  const expected = {
    reader: "As a Reader you can open it and comment.",
    "co-owner":
      "As a Co-owner you can also rename it, restore earlier versions and share it with others.",
  };
  for (const [role, sentence] of Object.entries(expected))
    assert.ok(assetShareEmail({ ...base, role }).html.includes(sentence), role);
  for (const noun of ["component", "document", "item"])
    assert.match(
      assetShareEmail({ ...base, noun }).html,
      new RegExp(`shared this Atlas ${noun} with you`),
    );
  // A long name falls back to a subject with the right article.
  const long = "x".repeat(300);
  assert.equal(
    assetShareEmail({ ...base, assetName: long, noun: "item" }).subject,
    "An item was shared with you in Atlas",
  );
  assert.equal(
    assetShareEmail({ ...base, assetName: long }).subject,
    "A diagram was shared with you in Atlas",
  );
  assert.match(
    assetShareEmail({ ...base, noun: "item" }).html,
    /shared an item with you in Atlas/,
  );
  // Folder roles and unknown kinds are refused.
  assert.throws(() => assetShareEmail({ ...base, role: "folder-owner" }));
  assert.throws(() => assetShareEmail({ ...base, noun: "folder" }));
});

test("grants travel with the asset: after a move they still apply, unless it lands in Public", () => {
  const f = assetFixture();
  f.facts.documents.solo.folderId = "vault";
  deepFreeze(f);
  allowed(run(f, "document.read", solo(), "alice"));
  allowed(run(f, "document.write", solo(), "bob"));
  allowed(run(f, "document.write", solo(), "carol", { rename: true }));
  // The old folder's owner no longer reaches it; vault's owner does.
  denied(run(f, "document.read", solo(), "restricted-owner"), "forbidden");
  allowed(run(f, "document.read", solo(), "dana"));
  const intoPublic = assetFixture();
  intoPublic.facts.documents.solo.folderId = "public-team";
  deepFreeze(intoPublic);
  // In Public everyone reads what is published; the stored grants give
  // nothing more, not even its unpublished draft.
  denied(run(intoPublic, "document.read", solo(), "alice"), "forbidden");
  denied(run(intoPublic, "document.write", solo(), "carol"), "forbidden");
});
