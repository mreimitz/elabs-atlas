import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import {
  createGroupAdministratorEvidence,
  bindAdministratorEvidence,
} from "../../server/managed/facts.mjs";
import { administratorEvidenceFrom } from "../../server/managed/composition.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import {
  fixture,
  NOW,
  documentResource as d,
  deepFreeze,
} from "./managed-policy-fixtures.mjs";

// G-RESTRICTED-ADMIN: root bootstrap and orphan-owner recovery need checked
// administrator evidence; that evidence grants no content or folder access.
const evidence = (f, id = "erin", changes = {}) => ({
  tenantId: "T",
  subjectId: id,
  objectId: f.actors[id].objectId,
  identityVersion: f.actors[id].identityVersion,
  administrator: true,
  complete: true,
  source: "administrator-group",
  verifiedAt: NOW - 10,
  expiresAt: NOW + 1000,
  ...changes,
});
const run = (f, action, resource, actor = "erin", operation = {}) =>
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
  if (code) assert.equal(decision.code, code, JSON.stringify(decision));
};
const rootOperation = (f, owner = "bob") => ({
  accessMode: "restricted",
  ownerIds: [owner],
  grants: [f.grant(owner, "folder-owner")],
});
const ROOT = { kind: "root" };
function offboard(f, id, changes = {}) {
  f.facts.subjects[id] = {
    id,
    tenantId: "T",
    objectId: f.actors[id].objectId,
    eligible: false,
    complete: true,
    verifiedAt: NOW - 5,
    expiresAt: NOW + 60,
    ...changes,
  };
}
const recovery = (f, folderId = "restricted", owner = "bob", former = []) => ({
  accessMode: f.facts.folders[folderId].accessMode,
  ownerIds: [owner],
  grants: [
    ...f.facts.grants[folderId].filter(
      (g) =>
        !(
          g.role === "folder-owner" &&
          g.principal.type === "user" &&
          former.some((id) => f.actors[id].objectId === g.principal.objectId)
        ),
    ),
    f.grant(owner, "folder-owner"),
  ],
});
function orphaned() {
  const f = fixture();
  f.facts.administrator = evidence(f);
  offboard(f, "restricted-owner");
  return f;
}

test("root bootstrap: checked administrator evidence creates a top-level folder", () => {
  const f = fixture();
  f.facts.administrator = evidence(f);
  allowed(run(f, "folder.create", ROOT, "erin", rootOperation(f)));
  // An administrator may also name themselves owner of a new, empty folder.
  allowed(run(f, "folder.create", ROOT, "erin", rootOperation(f, "erin")));
  allowed(
    run(f, "folder.create", ROOT, "erin", {
      ...rootOperation(f),
      accessMode: "inherited",
    }),
  );
});

test("root bootstrap: non-administrators and unproven administrators are refused", () => {
  // No evidence at all: ordinary owners, a platform-administrator title and
  // open gate facts never create a root.
  const f = fixture();
  f.facts.gates = { restrictedAdministration: true, rootBootstrap: true };
  for (const actor of ["dana", "erin", "alice"])
    denied(
      run(f, "folder.create", ROOT, actor, {
        ...rootOperation(f),
        rootBootstrap: true,
      }),
      "gate-closed",
    );
  // Evidence that does not bind to this actor or is not current.
  for (const change of [
    { subjectId: "dana" },
    { objectId: "entra-dana" },
    { identityVersion: "2" },
    { tenantId: "other" },
    { administrator: false },
    { administrator: "true" },
    { complete: false },
    { source: "" },
    { expiresAt: NOW },
    { verifiedAt: NOW + 1 },
    { verifiedAt: undefined },
  ]) {
    const g = fixture();
    g.facts.administrator = evidence(g, "erin", change);
    denied(
      run(g, "folder.create", ROOT, "erin", rootOperation(g)),
      "forbidden",
    );
  }
  // Evidence for erin presented by dana.
  const h = fixture();
  h.facts.administrator = evidence(h);
  denied(run(h, "folder.create", ROOT, "dana", rootOperation(h)), "forbidden");
  // An unauthenticated actor is refused before administrator evidence.
  denied(
    evaluatePolicy({
      actor: null,
      facts: h.facts,
      now: NOW,
      action: "folder.create",
      resource: ROOT,
      operation: rootOperation(h),
    }),
  );
});

test("root bootstrap: owners must be eligible, accountable and granted; legacy flags stay closed", () => {
  const ineligible = fixture();
  ineligible.facts.administrator = evidence(ineligible);
  offboard(ineligible, "bob");
  denied(
    run(ineligible, "folder.create", ROOT, "erin", rootOperation(ineligible)),
    "ineligible-owner",
  );
  const f = fixture();
  f.facts.administrator = evidence(f);
  for (const operation of [
    { ...rootOperation(f), grants: [] },
    { ...rootOperation(f), ownerIds: [] },
    { ...rootOperation(f), accessMode: "public" },
    {
      ...rootOperation(f),
      grants: [f.grant("bob", "folder-owner"), f.grant("bob", "reader")],
    },
    {
      ...rootOperation(f),
      grants: [
        f.grant("bob", "folder-owner"),
        f.grant("alice", "folder-owner"),
      ],
    },
  ])
    denied(run(f, "folder.create", ROOT, "erin", operation));
  denied(
    run(
      f,
      "folder.create",
      { kind: "root", id: "x" },
      "erin",
      rootOperation(f),
    ),
  );
  // Child creation keeps its own rule: administrator evidence is no parent
  // ownership, and the old operation flags remain gate-closed.
  denied(
    run(f, "folder.create", { kind: "folder", id: "team" }, "erin", {
      ...rootOperation(f),
    }),
  );
  denied(
    run(f, "folder.create", { kind: "folder", id: "team" }, "dana", {
      ...rootOperation(f, "dana"),
      rootBootstrap: true,
    }),
    "gate-closed",
  );
});

test("administrator evidence grants no folder, document, history, export or event access", () => {
  const f = fixture();
  f.facts.administrator = evidence(f);
  offboard(f, "restricted-owner");
  for (const [action, resource, operation] of [
    ["folder.read", { kind: "folder", id: "team" }],
    ["folder.list", { kind: "folder", id: "restricted" }],
    ["folder.manage", { kind: "folder", id: "restricted" }, recovery(f)],
    ["document.read", d()],
    ["document.read", d("shared", "draft")],
    ["document.read", d("copy", "r4")],
    ["history.read", d("shared", "r8")],
    ["publication.read", { kind: "publication", id: "p7" }],
    ["proposal.read", { kind: "proposal", id: "q" }],
    ["export.create", d(), { acknowledgeUngoverned: true }],
    ["event.subscribe", { kind: "folder", id: "restricted" }],
    [
      "audit.read",
      { kind: "folder", id: "restricted" },
      { view: "boundary", privateDetailsExcluded: true },
    ],
    [
      "asset.read",
      { kind: "asset", id: "asset", documentId: "shared", revisionId: "r7" },
    ],
  ])
    denied(run(f, action, resource, "erin", operation));
});

test("orphan recovery: replaces only the ineligible owners of a restricted boundary", () => {
  const f = orphaned();
  allowed(
    run(
      f,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      recovery(f, "restricted", "bob", ["restricted-owner"]),
    ),
  );
  // Revoked evidence is equally conclusive.
  const g = fixture();
  g.facts.administrator = evidence(g);
  offboard(g, "restricted-owner", { eligible: true, revoked: true });
  allowed(
    run(
      g,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      recovery(g, "restricted", "bob", ["restricted-owner"]),
    ),
  );
});

test("orphan recovery: refused while an eligible or unproven owner remains", () => {
  const f = fixture();
  f.facts.administrator = evidence(f);
  // Current owner still eligible.
  denied(
    run(
      f,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      recovery(f, "restricted", "bob", ["restricted-owner"]),
    ),
    "owner-present",
  );
  // Ineligibility not proven fresh and complete: fail closed.
  for (const change of [
    { complete: false },
    { expiresAt: NOW },
    { verifiedAt: NOW + 1 },
    { eligible: undefined },
  ]) {
    const g = orphaned();
    offboard(g, "restricted-owner", change);
    denied(
      run(
        g,
        "recovery.reassign",
        { kind: "folder", id: "restricted" },
        "erin",
        recovery(g, "restricted", "bob", ["restricted-owner"]),
      ),
      "policy-unavailable",
    );
  }
  // A group holding folder-owner can still recover through ordinary rights.
  const grouped = orphaned();
  grouped.facts.grants.restricted.push({
    principal: { tenantId: "T", type: "group", objectId: "owners-group" },
    role: "folder-owner",
  });
  denied(
    run(
      grouped,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      recovery(grouped, "restricted", "bob", ["restricted-owner"]),
    ),
    "owner-present",
  );
  // An inherited folder whose boundary still has an eligible owner is not
  // orphaned even when its own explicit owner left.
  const inherited = fixture();
  inherited.facts.administrator = evidence(inherited);
  inherited.facts.subjects.gone = {
    ...inherited.actors.alice,
    id: "gone",
    objectId: "entra-gone",
  };
  offboard(inherited, "gone");
  inherited.facts.folders.grandchild.ownerIds = ["gone"];
  inherited.facts.grants.grandchild = [inherited.grant("gone", "folder-owner")];
  denied(
    run(
      inherited,
      "recovery.reassign",
      { kind: "folder", id: "grandchild" },
      "erin",
      recovery(inherited, "grandchild", "bob", ["gone"]),
    ),
    "owner-present",
  );
  offboard(inherited, "restricted-owner");
  allowed(
    run(
      inherited,
      "recovery.reassign",
      { kind: "folder", id: "grandchild" },
      "erin",
      recovery(inherited, "grandchild", "bob", ["gone"]),
    ),
  );
});

test("orphan recovery: an owner admitted by an invitation is present, and an invited assignee qualifies (DG-130)", () => {
  // Invitation evidence (owner decision 2026-10-11) is eligible evidence
  // like group evidence: the service confirmed the active invitation in the
  // deciding transaction, so the folder is not orphaned.
  const f = orphaned();
  offboard(f, "restricted-owner", {
    eligible: true,
    eligibilityBasis: "invitation",
    groupIds: [],
    identityVersion: "invitation-1",
  });
  denied(
    run(
      f,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      recovery(f, "restricted", "bob", ["restricted-owner"]),
    ),
    "owner-present",
  );
  // An invited person outside the groups can be the new owner.
  const g = orphaned();
  g.facts.subjects.bob = {
    ...g.facts.subjects.bob,
    eligibilityBasis: "invitation",
    groupIds: [],
  };
  allowed(
    run(
      g,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      recovery(g, "restricted", "bob", ["restricted-owner"]),
    ),
  );
});

test("orphan recovery: the Public area never needs a new owner (DG-126)", () => {
  // Dana provisioned Public and left; every administrator still owns it.
  const f = orphaned();
  offboard(f, "dana");
  for (const id of ["public", "public-diagrams", "public-team"])
    denied(
      run(
        f,
        "recovery.reassign",
        { kind: "folder", id },
        "erin",
        recovery(f, id, "bob", ["dana"]),
      ),
      "owner-present",
    );
  // A team boundary whose owner left is still recovered.
  allowed(
    run(
      f,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      recovery(f, "restricted", "bob", ["restricted-owner"]),
    ),
  );
});

test("orphan recovery: assignee must be an eligible employee other than the administrator", () => {
  for (const [owner, prepare, code] of [
    ["bob", (f) => offboard(f, "bob"), "ineligible-owner"],
    ["bob", (f) => (f.facts.subjects.bob.expiresAt = NOW), "ineligible-owner"],
    ["erin", () => {}, "forbidden"],
    ["restricted-owner", () => {}, "forbidden"],
  ]) {
    const f = orphaned();
    prepare(f);
    denied(
      run(
        f,
        "recovery.reassign",
        { kind: "folder", id: "restricted" },
        "erin",
        recovery(f, "restricted", owner, ["restricted-owner"]),
      ),
      code,
    );
  }
});

test("orphan recovery: the proposal cannot change inheritance or slip in other grants", () => {
  const f = orphaned();
  const base = recovery(f, "restricted", "bob", ["restricted-owner"]);
  for (const operation of [
    { ...base, accessMode: "inherited" },
    { ...base, ownerIds: ["bob", "alice"] },
    { ...base, ownerIds: [] },
    { ...base, grants: [...base.grants, f.grant("erin", "reader")] },
    { ...base, grants: [...base.grants, f.grant("dana", "reader")] },
    { ...base, grants: [f.grant("bob", "reader")] },
    {
      ...base,
      grants: [...base.grants, f.grant("restricted-owner", "folder-owner")],
    },
    { ...base, grants: [] },
    { ...base, grants: undefined },
  ])
    denied(
      run(
        f,
        "recovery.reassign",
        { kind: "folder", id: "restricted" },
        "erin",
        operation,
      ),
    );
  // Retained ordinary grants must be kept as they are.
  const g = orphaned();
  g.facts.grants.restricted.push(g.grant("alice", "reader"));
  const kept = recovery(g, "restricted", "bob", ["restricted-owner"]);
  allowed(
    run(
      g,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      kept,
    ),
  );
  denied(
    run(g, "recovery.reassign", { kind: "folder", id: "restricted" }, "erin", {
      ...kept,
      grants: kept.grants.filter((x) => x.role !== "reader"),
    }),
    "invalid-scope",
  );
  // An existing ordinary grant of the assignee is upgraded, not duplicated.
  const h = orphaned();
  h.facts.grants.restricted.push(h.grant("bob", "reader"));
  allowed(
    run(h, "recovery.reassign", { kind: "folder", id: "restricted" }, "erin", {
      accessMode: "restricted",
      ownerIds: ["bob"],
      grants: [h.grant("bob", "folder-owner")],
    }),
  );
});

test("orphan recovery: non-administrators, parent owners and wrong resources are refused", () => {
  const f = orphaned();
  const operation = recovery(f, "restricted", "bob", ["restricted-owner"]);
  delete f.facts.administrator;
  for (const actor of ["dana", "erin", "bob"])
    denied(
      run(
        f,
        "recovery.reassign",
        { kind: "folder", id: "restricted" },
        actor,
        operation,
      ),
      "gate-closed",
    );
  f.facts.administrator = evidence(f);
  denied(
    run(
      f,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "dana",
      operation,
    ),
    "forbidden",
  );
  denied(run(f, "recovery.reassign", d(), "erin", operation), "invalid-scope");
  denied(
    run(
      f,
      "recovery.reassign",
      { kind: "folder", id: "missing" },
      "erin",
      operation,
    ),
    "not-found",
  );
  // Recovery flags on ordinary folder management stay gate-closed.
  denied(
    run(f, "folder.manage", { kind: "folder", id: "team" }, "dana", {
      accessMode: "inherited",
      ownerIds: ["dana"],
      grants: [f.grant("dana", "folder-owner")],
      recovery: true,
    }),
    "gate-closed",
  );
});

test("restricted child recovery gives parent owners and the administrator nothing", () => {
  const f = orphaned();
  const operation = recovery(f, "restricted", "bob", ["restricted-owner"]);
  allowed(
    run(
      f,
      "recovery.reassign",
      { kind: "folder", id: "restricted" },
      "erin",
      operation,
    ),
  );
  // Apply the committed result to the facts.
  f.facts.folders.restricted.ownerIds = ["bob"];
  f.facts.grants.restricted = operation.grants;
  deepFreeze(f.facts);
  allowed(run(f, "folder.read", { kind: "folder", id: "restricted" }, "bob"));
  allowed(run(f, "folder.read", { kind: "folder", id: "grandchild" }, "bob"));
  for (const actor of ["dana", "erin", "alice"]) {
    denied(run(f, "folder.read", { kind: "folder", id: "restricted" }, actor));
    denied(run(f, "folder.read", { kind: "folder", id: "grandchild" }, actor));
  }
  assert.equal(f.facts.folders.restricted.accessMode, "restricted");
});

test("group administrator evidence seam fails closed and binds to the verified actor", async () => {
  const tenantId = "00000000-0000-4000-8000-000000000001",
    group = "00000000-0000-4000-8000-0000000000aa",
    actor = {
      id: "00000000-0000-4000-8000-000000000002",
      objectId: "00000000-0000-4000-8000-000000000003",
      tenantId,
      eligible: true,
      complete: true,
      identityVersion: "v",
      groupIds: [group],
      verifiedAt: NOW - 1,
      expiresAt: NOW + 10,
      deploymentRole: "platform-administrator",
    };
  // No group configured (the current state until G-IDENTITY).
  for (const seam of [
    createGroupAdministratorEvidence({ tenantId }),
    createGroupAdministratorEvidence({ tenantId, groupObjectId: "admins" }),
    createGroupAdministratorEvidence({}),
    administratorEvidenceFrom({ tenantId }),
  ]) {
    assert.equal(seam.configured ?? false, false);
    assert.equal(await seam.check({ actor, now: NOW }), null);
  }
  const seam = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: group,
  });
  assert.equal(seam.configured, true);
  assert.deepEqual(await seam.check({ actor, now: NOW }), {
    tenantId,
    subjectId: actor.id,
    objectId: actor.objectId,
    identityVersion: "v",
    administrator: true,
    complete: true,
    source: "administrator-group",
    verifiedAt: NOW - 1,
    expiresAt: NOW + 10,
  });
  for (const change of [
    { groupIds: [] },
    { groupIds: undefined },
    { eligible: false },
    { complete: false },
    { revoked: true },
    { expiresAt: NOW },
    { verifiedAt: NOW + 1 },
    { tenantId: "00000000-0000-4000-8000-000000000009" },
    { identityVersion: undefined },
  ])
    assert.equal(
      await seam.check({ actor: { ...actor, ...change }, now: NOW }),
      null,
    );
  assert.equal(await seam.check({ actor: null, now: NOW }), null);
  assert.equal(await seam.check({ actor }), null);
  const injected = { check: async () => ({}) };
  assert.equal(
    administratorEvidenceFrom({
      tenantId,
      seams: { administratorEvidence: injected },
    }),
    injected,
  );
});

test("administrator evidence binds only to bootstrap/recovery facts and copies known fields", () => {
  const facts = {};
  assert.throws(
    () =>
      bindAdministratorEvidence(facts, { action: "folder.read", evidence: {} }),
    (e) => e.code === "invalid-input",
  );
  bindAdministratorEvidence(facts, {
    action: "recovery.reassign",
    evidence: null,
  });
  assert.equal(facts.administrator, undefined);
  bindAdministratorEvidence(facts, {
    action: "folder.create",
    evidence: { administrator: true, contentAccess: true, subjectId: "s" },
  });
  assert.equal(Object.isFrozen(facts.administrator), true);
  assert.equal(facts.administrator.contentAccess, undefined);
  assert.equal(facts.administrator.subjectId, "s");
});

test("folder services refuse malformed recovery and administrator self-assignment before any store or directory work", async () => {
  let touched = 0;
  const tenantId = "00000000-0000-4000-8000-000000000001";
  const services = createFolderServices({
    tenantId,
    store: {
      read: async () => {
        touched++;
        throw Object.assign(new Error("store"), { code: "should-not-run" });
      },
      transaction: async () => {
        touched++;
      },
    },
    directory: {
      inspect: async () => {
        touched++;
      },
    },
  });
  assert.equal(typeof services.reassignOrphanOwner, "function");
  // Invalid recovery input is refused before any store or directory call.
  for (const input of [
    {},
    { reason: "r", ticketReference: "t", newOwnerId: "nope" },
    { reason: "r\u0000", ticketReference: "t", newOwnerId: tenantId },
    { reason: "r", ticketReference: "t", newOwnerId: tenantId, admin: true },
  ])
    await assert.rejects(
      services.reassignOrphanOwner({
        actor: { id: tenantId },
        folderId: tenantId,
        input,
        ifMatch: `"${"a".repeat(43)}"`,
        requestId: "r",
      }),
      (e) => e.code === "invalid-input",
    );
  await assert.rejects(
    services.reassignOrphanOwner({
      actor: { id: tenantId },
      folderId: tenantId,
      input: { reason: "r", ticketReference: "t", newOwnerId: tenantId },
      requestId: "r",
    }),
    (e) => e.code === "precondition-required",
  );
  await assert.rejects(
    services.reassignOrphanOwner({
      actor: { id: tenantId },
      folderId: tenantId,
      input: { reason: "r", ticketReference: "t", newOwnerId: tenantId },
      ifMatch: `"${"a".repeat(43)}"`,
      requestId: "r",
    }),
    (e) => e.code === "forbidden",
  );
  assert.equal(touched, 0);
});

// The Public area (DG-126, owner decision 2026-10-10): everyone signed in
// reads it, only an administrator with bound evidence changes it, and its
// fixed folders are permanent.
const PUBLIC = { kind: "folder", id: "public" };
const PUBLIC_DIAGRAMS = { kind: "folder", id: "public-diagrams" };
const PUBLIC_TEAM = { kind: "folder", id: "public-team" };
const childOperation = (f, owner = "dana", accessMode = "inherited") => ({
  accessMode,
  ownerIds: [owner],
  grants: [f.grant(owner, "folder-owner")],
});
const everyoneReader = {
  principal: { tenantId: "T", type: "everyone-signed-in", objectId: "T" },
  role: "reader",
};
const publicRootOperation = (f, owner = "erin") => ({
  accessMode: "restricted",
  ownerIds: [owner],
  grants: [f.grant(owner, "folder-owner"), everyoneReader],
});
test("everyone signed in reads the Public area and nobody but an administrator changes it", () => {
  const f = fixture();
  deepFreeze(f.facts);
  for (const who of ["alice", "bob", "carol", "dana", "restricted-owner"]) {
    allowed(run(f, "folder.read", PUBLIC, who));
    allowed(run(f, "folder.read", PUBLIC_DIAGRAMS, who));
    allowed(run(f, "folder.list", PUBLIC_TEAM, who));
  }
  // Dana is the recorded owner of the root and the fixed Diagrams folder:
  // grants on the area's fixed folders lift nobody above reader.
  denied(
    run(f, "folder.create", PUBLIC_DIAGRAMS, "dana", childOperation(f)),
    "forbidden",
  );
  denied(
    run(f, "folder.create", PUBLIC, "dana", childOperation(f)),
    "forbidden",
  );
  // Bob is a contributor of the team folder below Diagrams: inside Public a
  // contributor grant counts for nothing above reader.
  denied(
    run(f, "document.create", PUBLIC_TEAM, "bob", {
      contentValidated: true,
    }),
    "forbidden",
  );
  // Erin is an administrator by group, but this snapshot binds no evidence.
  denied(
    run(f, "folder.create", PUBLIC_DIAGRAMS, "erin", childOperation(f)),
    "forbidden",
  );
});
// DG-134 (owner decision 2026-10-12): a person's co-owner grant on an
// ordinary Public folder makes them owner of that folder and everything
// below it, and of nothing else in Public.
function coOwnerFixture() {
  const f = fixture();
  // Carol is a co-owner of the team folder next to its creator, dana; the
  // team folder has a subfolder only dana owns, and Diagrams a sibling.
  f.facts.folders["public-team"].ownerIds = ["dana", "carol"];
  f.facts.grants["public-team"] = [
    f.grant("dana", "folder-owner"),
    f.grant("carol", "folder-owner"),
    f.grant("bob", "contributor"),
    {
      principal: { tenantId: "T", type: "group", objectId: "g-team" },
      role: "folder-owner",
    },
  ];
  f.actors.alice.groupIds = ["g-team"];
  for (const [id, parentId] of [
    ["public-team-sub", "public-team"],
    ["public-sibling", "public-diagrams"],
  ]) {
    f.facts.folders[id] = {
      ...f.facts.folders["public-team"],
      id,
      parentId,
      ownerIds: ["dana"],
    };
    f.facts.grants[id] = [f.grant("dana", "folder-owner")];
    f.facts.personalAreas[id] = null;
  }
  return f;
}
const PUBLIC_TEAM_SUB = { kind: "folder", id: "public-team-sub" };
const PUBLIC_SIBLING = { kind: "folder", id: "public-sibling" };
const coOwners = (f, ...ids) => ({
  accessMode: "inherited",
  ownerIds: ids,
  grants: ids.map((id) => f.grant(id, "folder-owner")),
});
test("a co-owner of an ordinary Public folder owns it and everything below it", () => {
  const f = coOwnerFixture();
  deepFreeze(f.facts);
  for (const who of ["carol", "dana"]) {
    allowed(run(f, "folder.create", PUBLIC_TEAM, who, childOperation(f, who)));
    allowed(
      run(f, "document.create", PUBLIC_TEAM, who, { contentValidated: true }),
    );
    allowed(
      run(f, "folder.manage", PUBLIC_TEAM, who, coOwners(f, "dana", "carol")),
    );
    // Inherited below: carol holds no grant on the subfolder.
    allowed(run(f, "folder.manage", PUBLIC_TEAM_SUB, who, coOwners(f, "dana")));
    allowed(
      run(f, "document.create", PUBLIC_TEAM_SUB, who, {
        contentValidated: true,
      }),
    );
  }
  // The co-owner may hand the folder on: add bob, then leave.
  allowed(
    run(f, "folder.manage", PUBLIC_TEAM, "carol", coOwners(f, "carol", "bob")),
  );
  allowed(run(f, "folder.manage", PUBLIC_TEAM, "carol", coOwners(f, "bob")));
});
test("a Public co-owner gains nothing outside their folder", () => {
  const f = coOwnerFixture();
  deepFreeze(f.facts);
  // Carol's grant is on the team folder only: its parent, its sibling, the
  // fixed folders and the root stay read-only for her.
  for (const target of [PUBLIC, PUBLIC_DIAGRAMS, PUBLIC_SIBLING]) {
    allowed(run(f, "folder.read", target, "carol"));
    denied(
      run(f, "folder.create", target, "carol", childOperation(f, "carol")),
      "forbidden",
    );
    denied(
      run(f, "document.create", target, "carol", { contentValidated: true }),
      "forbidden",
    );
  }
  denied(
    run(f, "folder.manage", PUBLIC_SIBLING, "carol", coOwners(f, "carol")),
    "forbidden",
  );
  denied(
    run(f, "folder.manage", PUBLIC_DIAGRAMS, "carol", coOwners(f, "carol")),
    "forbidden",
  );
  // A group's co-owner grant and a contributor grant count for nothing
  // above reader inside Public.
  for (const who of ["alice", "bob"]) {
    allowed(run(f, "folder.read", PUBLIC_TEAM, who));
    denied(
      run(f, "document.create", PUBLIC_TEAM, who, { contentValidated: true }),
      "forbidden",
    );
    denied(
      run(f, "folder.create", PUBLIC_TEAM, who, childOperation(f, who)),
      "forbidden",
    );
  }
  // Nothing changes outside Public.
  denied(
    run(f, "folder.read", { kind: "folder", id: "alice-personal" }, "carol"),
  );
});
test("inside Public only people are made co-owners", () => {
  const f = coOwnerFixture();
  bindAdministratorEvidence(f.facts, {
    action: "folder.manage",
    evidence: evidence(f),
  });
  deepFreeze(f.facts);
  const group = {
    principal: { tenantId: "T", type: "group", objectId: "g-team" },
    role: "folder-owner",
  };
  for (const who of ["carol", "erin"]) {
    const base = coOwners(f, "carol");
    for (const extra of [
      f.grant("bob", "reader"),
      f.grant("bob", "contributor"),
      group,
      everyoneReader,
    ])
      denied(
        run(f, "folder.manage", PUBLIC_TEAM, who, {
          ...base,
          grants: [...base.grants, extra],
        }),
        "forbidden",
      );
    denied(
      run(f, "folder.create", PUBLIC_TEAM, who, {
        ...childOperation(f, who),
        grants: [...childOperation(f, who).grants, f.grant("bob", "reader")],
      }),
      "forbidden",
    );
  }
  // An administrator still manages the fixed folders, with people only.
  allowed(
    run(f, "folder.manage", PUBLIC_DIAGRAMS, "erin", coOwners(f, "dana")),
  );
  denied(
    run(f, "folder.manage", PUBLIC_DIAGRAMS, "erin", {
      ...coOwners(f, "dana"),
      grants: [...coOwners(f, "dana").grants, f.grant("bob", "reader")],
    }),
    "forbidden",
  );
  // The last co-owner cannot be removed, only replaced.
  denied(
    run(f, "folder.manage", PUBLIC_TEAM, "carol", {
      accessMode: "inherited",
      ownerIds: [],
      grants: [],
    }),
  );
});
test("an administrator with bound evidence owns the Public area without any grant", () => {
  const f = fixture();
  bindAdministratorEvidence(f.facts, {
    action: "folder.read",
    evidence: evidence(f),
  });
  deepFreeze(f.facts);
  allowed(run(f, "folder.read", PUBLIC, "erin"));
  allowed(run(f, "folder.create", PUBLIC_DIAGRAMS, "erin", childOperation(f)));
  allowed(
    run(f, "folder.create", PUBLIC_TEAM, "erin", childOperation(f, "erin")),
  );
  allowed(run(f, "folder.manage", PUBLIC_TEAM, "erin", childOperation(f)));
  allowed(
    run(f, "document.create", PUBLIC_TEAM, "erin", {
      contentValidated: true,
    }),
  );
  // Owner request 2026-11-06: a folder below the root may be a hidden Public folder, a
  // restricted boundary whose grants name people only (co-owners or readers); it never lets
  // everyone signed in or a group in, which is what the root is for.
  allowed(
    run(
      f,
      "folder.create",
      PUBLIC_DIAGRAMS,
      "erin",
      childOperation(f, "erin", "restricted"),
    ),
  );
  denied(
    run(f, "folder.create", PUBLIC_DIAGRAMS, "erin", {
      ...childOperation(f, "erin", "restricted"),
      grants: [f.grant("erin", "folder-owner"), everyoneReader],
    }),
    "forbidden",
  );
  denied(
    run(f, "folder.create", PUBLIC_DIAGRAMS, "erin", {
      ...childOperation(f, "erin", "restricted"),
      grants: [f.grant("erin", "folder-owner"), f.grant("bob", "contributor")],
    }),
    "forbidden",
  );
  allowed(
    run(
      f,
      "folder.manage",
      PUBLIC_TEAM,
      "erin",
      childOperation(f, "erin", "restricted"),
    ),
  );
  // The root stays a restricted root everyone signed in reads.
  allowed(run(f, "folder.manage", PUBLIC, "erin", publicRootOperation(f)));
  denied(
    run(f, "folder.manage", PUBLIC, "erin", {
      accessMode: "restricted",
      ownerIds: ["erin"],
      grants: [f.grant("erin", "folder-owner")],
    }),
    "forbidden",
  );
  denied(
    run(f, "folder.manage", PUBLIC, "erin", {
      ...publicRootOperation(f),
      accessMode: "inherited",
    }),
    "forbidden",
  );
  // The evidence grants nothing outside Public.
  denied(run(f, "folder.read", { kind: "folder", id: "team" }, "erin"));
  denied(
    run(f, "folder.read", { kind: "folder", id: "alice-personal" }, "erin"),
  );
  denied(
    run(
      f,
      "folder.create",
      { kind: "folder", id: "team" },
      "erin",
      childOperation(f),
    ),
    "forbidden",
  );
});
test("fixed area folders are never deleted or moved, by anyone", () => {
  const f = fixture();
  bindAdministratorEvidence(f.facts, {
    action: "folder.delete",
    evidence: evidence(f),
  });
  deepFreeze(f.facts);
  denied(run(f, "folder.delete", PUBLIC, "erin"), "fixed-folder");
  denied(run(f, "folder.delete", PUBLIC_DIAGRAMS, "erin"), "fixed-folder");
  allowed(run(f, "folder.delete", PUBLIC_TEAM, "erin"));
  denied(
    run(f, "resource.move", PUBLIC_DIAGRAMS, "erin", {
      destinationFolderId: "public-team",
      movePhase: "preview",
    }),
    "fixed-folder",
  );
  // Nobody else learns anything about the fixed folders' permanence.
  denied(run(f, "folder.delete", PUBLIC_DIAGRAMS, "dana"), "forbidden");
});
test("the Public root is bootstrapped once by an administrator with the exact shape", () => {
  const f = fixture();
  const g = fixture();
  bindAdministratorEvidence(g.facts, {
    action: "folder.create",
    evidence: evidence(g),
  });
  deepFreeze(f.facts);
  deepFreeze(g.facts);
  const PUBLIC_ROOT = { kind: "public-root" };
  allowed(run(g, "folder.create", PUBLIC_ROOT, "erin", publicRootOperation(g)));
  denied(
    run(f, "folder.create", PUBLIC_ROOT, "erin", publicRootOperation(f)),
    "gate-closed",
  );
  denied(
    run(
      f,
      "folder.create",
      PUBLIC_ROOT,
      "dana",
      publicRootOperation(f, "dana"),
    ),
    "gate-closed",
  );
  // Only the exact shape: restricted, the actor as sole owner, the actor's
  // owner grant plus the everyone-signed-in reader grant.
  denied(
    run(g, "folder.create", PUBLIC_ROOT, "erin", {
      ...publicRootOperation(g),
      accessMode: "inherited",
    }),
    "forbidden",
  );
  denied(
    run(g, "folder.create", PUBLIC_ROOT, "erin", {
      ...publicRootOperation(g),
      grants: [g.grant("erin", "folder-owner")],
    }),
    "forbidden",
  );
  denied(
    run(g, "folder.create", PUBLIC_ROOT, "erin", publicRootOperation(g, "bob")),
    "forbidden",
  );
  denied(
    run(
      g,
      "folder.create",
      { kind: "public-root", id: "x" },
      "erin",
      publicRootOperation(g),
    ),
    "invalid-scope",
  );
  denied(run(g, "folder.read", PUBLIC_ROOT, "erin"), "invalid-scope");
});
// DG-298 (migration 063): the Public root's fixed children are Products,
// Assets, Projects, Templates, Examples and Catalog; the former Diagrams,
// Documents and Components sections are ordinary folders below Assets, so
// their slots are unknown ones.
test("an administrator provisions Public › Assets; the former section slots are unknown", () => {
  const f = fixture();
  bindAdministratorEvidence(f.facts, {
    action: "folder.create",
    evidence: evidence(f),
  });
  deepFreeze(f.facts);
  const slot = (slot) => ({ ...childOperation(f, "erin"), slot });
  allowed(run(f, "folder.create", PUBLIC, "erin", slot("public-assets")));
  for (const former of [
    "public-diagrams",
    "public-documents",
    "public-components",
  ])
    denied(
      run(f, "folder.create", PUBLIC, "erin", slot(former)),
      "invalid-scope",
    );
  // Assets, like every fixed child, only directly below the Public root.
  denied(
    run(f, "folder.create", PUBLIC_TEAM, "erin", slot("public-assets")),
    "forbidden",
  );
});
test("fixed children are created only under the matching root, by the right person", () => {
  const f = fixture();
  bindAdministratorEvidence(f.facts, {
    action: "folder.create",
    evidence: evidence(f),
  });
  deepFreeze(f.facts);
  const slot = (operation, slot) => ({ ...operation, slot });
  allowed(
    run(
      f,
      "folder.create",
      PUBLIC,
      "erin",
      slot(childOperation(f, "erin"), "public-templates"),
    ),
  );
  denied(
    run(
      f,
      "folder.create",
      PUBLIC_DIAGRAMS,
      "erin",
      slot(childOperation(f, "erin"), "public-templates"),
    ),
    "forbidden",
  );
  denied(
    run(
      f,
      "folder.create",
      PUBLIC,
      "erin",
      slot(childOperation(f, "erin", "restricted"), "public-templates"),
    ),
    "forbidden",
  );
  denied(
    run(
      f,
      "folder.create",
      PUBLIC,
      "erin",
      slot(childOperation(f, "erin"), "public-root"),
    ),
    "invalid-scope",
  );
  denied(
    run(
      f,
      "folder.create",
      PUBLIC,
      "erin",
      slot(childOperation(f, "erin"), "mystery"),
    ),
    "invalid-scope",
  );
  // DG-297: a Personal area has no fixed children any more. Every former
  // Personal slot is an unknown one (invalid-scope) for the area's owner
  // under their own root, below it, and for an administrator under Public;
  // someone else still cannot create in that root at all (forbidden).
  const ALICE = { kind: "folder", id: "alice-personal" };
  for (const personal of [
    "personal-diagrams",
    "personal-documents",
    "personal-components",
    "personal-catalog",
  ]) {
    denied(
      run(
        f,
        "folder.create",
        ALICE,
        "alice",
        slot(childOperation(f, "alice"), personal),
      ),
      "invalid-scope",
    );
    denied(
      run(
        f,
        "folder.create",
        { kind: "folder", id: "alice-projects" },
        "alice",
        slot(childOperation(f, "alice"), personal),
      ),
      "invalid-scope",
    );
    denied(
      run(
        f,
        "folder.create",
        ALICE,
        "bob",
        slot(childOperation(f, "bob"), personal),
      ),
      "forbidden",
    );
    denied(
      run(
        f,
        "folder.create",
        PUBLIC,
        "erin",
        slot(childOperation(f, "erin"), personal),
      ),
      "invalid-scope",
    );
  }
  // The same ordinary folder without a slot is still the owner's to make.
  allowed(run(f, "folder.create", ALICE, "alice", childOperation(f, "alice")));
});
test("a restricted boundary below a root needs the loaded Public answer, and a Public one caps everyone at reader", () => {
  const f = fixture();
  f.facts.folders["public-team"].accessMode = "restricted";
  f.facts.folders["public-team"].ownerIds = ["dana"];
  denied(run(f, "folder.read", PUBLIC_TEAM, "dana"), "policy-unavailable");
  f.facts.publicAreas["public-team"] = true;
  allowed(run(f, "folder.read", PUBLIC_TEAM, "dana"));
  // Its owner keeps it hidden (owner request 2026-11-06), but never opens it to everyone.
  allowed(
    run(
      f,
      "folder.manage",
      PUBLIC_TEAM,
      "dana",
      childOperation(f, "dana", "restricted"),
    ),
  );
  denied(
    run(f, "folder.manage", PUBLIC_TEAM, "dana", {
      ...childOperation(f, "dana", "restricted"),
      grants: [f.grant("dana", "folder-owner"), everyoneReader],
    }),
    "forbidden",
  );
  denied(
    run(f, "document.create", PUBLIC_TEAM, "bob", { contentValidated: true }),
    "forbidden",
  );
  // Without the everyone reader on this boundary, nobody but an administrator sees it.
  denied(run(f, "folder.read", PUBLIC_TEAM, "alice"), "forbidden");
  bindAdministratorEvidence(f.facts, {
    action: "folder.read",
    evidence: evidence(f),
  });
  allowed(run(f, "folder.read", PUBLIC_TEAM, "erin"));
  // The administrator restores the single-boundary shape.
  allowed(
    run(f, "folder.manage", PUBLIC_TEAM, "erin", childOperation(f, "erin")),
  );
});
test("binding administrator evidence needs an administrative action or Public facts", () => {
  const f = fixture();
  assert.throws(
    () =>
      bindAdministratorEvidence(
        { folders: { team: f.facts.folders.team }, publicAreas: {} },
        { action: "folder.read", evidence: evidence(f) },
      ),
    (e) => e.code === "invalid-input",
  );
  const bound = bindAdministratorEvidence(
    { folders: { public: f.facts.folders.public } },
    { action: "document.create", evidence: evidence(f) },
  );
  assert.equal(bound.administrator.administrator, true);
  const viaBoundary = bindAdministratorEvidence(
    {
      folders: { x: { ...f.facts.folders.restricted } },
      publicAreas: { restricted: true },
    },
    { action: "folder.read", evidence: evidence(f) },
  );
  assert.equal(viaBoundary.administrator.subjectId, "erin");
});
