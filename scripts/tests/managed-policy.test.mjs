import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  evaluatePolicy,
  effectiveFolderAccess,
  provePublicationAudience,
  POLICY_ACTIONS,
  ADMINISTRATION_ACTIONS,
  authorizePublicationApprover,
  authorizeOwnerChange,
} from "../../server/managed/policy.mjs";
import { approvalHint } from "../../server/managed/read-services.mjs";
import { API_KEY_ACTIONS } from "../../server/managed/api-keys.mjs";
import { SCHEDULER_ACTIONS } from "../../server/managed/scheduler-trigger.mjs";
import { SETUP_ACTIONS } from "../../server/managed/setup.mjs";
import { SCIM_ACTIONS } from "../../server/managed/identity-port/scim.mjs";
import {
  fixture,
  NOW,
  documentResource as d,
  deepFreeze,
} from "./managed-policy-fixtures.mjs";
const schema = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const run = (f, action, resource, actor = "alice", operation = {}) =>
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
  assert.deepEqual(Object.keys(decision).sort(), [
    "allowed",
    "code",
    "policyVersion",
  ]);
};
/** GitHub #16: marks folders as in the Trash under the entry `root`. */
const trashed = (f, root, ids = [root]) => {
  for (const id of ids)
    Object.assign(f.facts.folders[id], {
      deletedAt: NOW,
      deletedRootId: root,
      deletedBy: "dana",
    });
  return f;
};
const cases = {
  "reader-published": (f) => run(f, "document.read", d()),
  "reader-shared-draft": (f) => run(f, "document.read", d("shared", "draft")),
  "folder-owner-private-history": (f) =>
    run(f, "history.read", d("copy", "r2"), "dana"),
  "private-author-source-revoked": (f) => {
    f.facts.documents.shared.folderId = "restricted";
    return run(f, "document.read", d("copy", "r3"));
  },
  "parent-owner-restricted-child": (f) =>
    run(f, "folder.read", { kind: "folder", id: "restricted" }, "dana"),
  "diagram-owner-self-approval": (f) =>
    run(f, "publication.approve", { kind: "proposal", id: "self" }, "carol"),
  "admin-private-content": (f) => {
    f.facts.grants.team.push(f.grant("erin", "folder-owner"));
    f.facts.folders.team.ownerIds.push("erin");
    return run(f, "document.read", d("copy", "r3"), "erin");
  },
  "reviewer-private-snapshot": (f) =>
    run(f, "proposal.read", { kind: "proposal", id: "q" }, "dana"),
  "stale-publication": (f) => {
    f.facts.documents.shared.publicationId = "p7";
    return run(
      f,
      "publication.approve",
      { kind: "proposal", id: "self" },
      "carol",
    );
  },
  "reader-export": (f) =>
    run(f, "export.create", d(), "alice", { acknowledgeUngoverned: true }),
  // GitHub #16: a folder goes to the Trash only when every item inside may
  // be deleted. Its owner may not delete another author's private draft
  // inside it, so that draft blocks the folder (the service decides it).
  "folder-owner-delete-hidden-content": (f) =>
    run(f, "document.delete", d("copy", "r4"), "dana"),
};
for (const contract of schema["x-authorization-cases"])
  test(contract.id, () => {
    assert.ok(cases[contract.id]);
    const value = cases[contract.id](fixture());
    assert.equal(
      value.allowed,
      contract.expected === "allow",
      JSON.stringify(value),
    );
  });
test("registry keys and exact semantic case IDs stay exhaustive", () => {
  // The contract registry is the content actions plus the administration
  // actions, which only evaluateAdministration decides, plus the API key
  // action, which the key services decide (own keys, browser session only),
  // plus the scheduler trigger's action, which its job token decides (DG-403),
  // plus the setup wizard's actions, which the setup route decides before any
  // person exists (DG-401), plus the SCIM routes' action, which a provisioning
  // token decides (DG-400).
  assert.deepEqual(
    [
      ...POLICY_ACTIONS,
      ...ADMINISTRATION_ACTIONS,
      ...API_KEY_ACTIONS,
      ...SCHEDULER_ACTIONS,
      ...SETUP_ACTIONS,
      ...SCIM_ACTIONS,
    ].sort(),
    Object.keys(schema["x-authorization-actions"]).sort(),
  );
  assert.deepEqual(
    Object.keys(cases).sort(),
    schema["x-authorization-cases"].map((c) => c.id).sort(),
  );
});
const actionRequests = {
  "health.public": [null],
  "version.public": [null],
  "session.read": [null],
  "folder.list": [{ kind: "folder", id: "team" }],
  "folder.read": [{ kind: "folder", id: "team" }],
  "folder.create": [
    { kind: "folder", id: "team" },
    "dana",
    { accessMode: "inherited", ownerIds: ["dana"], grants: "owners" },
  ],
  "folder.manage": [
    { kind: "folder", id: "team" },
    "dana",
    { accessMode: "inherited", ownerIds: ["dana"], grants: "owners" },
  ],
  "folder.delete": [{ kind: "folder", id: "sibling" }, "dana"],
  "resource.move": [
    d(),
    "dana",
    { destinationFolderId: "sibling", movePhase: "preview" },
  ],
  "document.read": [d()],
  "document.create": [
    { kind: "folder", id: "team" },
    "bob",
    { contentValidated: true },
  ],
  "document.write": [d(), "bob"],
  "table.rows.write": [d(), "bob", { rows: { change: "contributors" } }],
  "table.download": [d(), "bob", { downloadAllowed: true }],
  "table.download.manage": [d(), "dana"],
  "form.answer": [d(), "alice", { publicationId: "p8" }],
  "form.answers.read": [d(), "bob"],
  "document.delete": [d(), "carol"],
  "document.deleted.read": [d(), "carol"],
  "document.restore": [d(), "carol"],
  "document.owner.manage": [d(), "dana", { ownerId: "bob" }],
  "copy.create": [
    { kind: "publication", id: "p7" },
    "alice",
    { authorId: "alice", destinationFolderId: "alice-personal" },
  ],
  "proposal.submit": [{ kind: "proposal", id: "q" }],
  "proposal.read": [{ kind: "proposal", id: "q" }, "dana"],
  "proposal.decide": [
    { kind: "proposal", id: "q" },
    "dana",
    { decision: "reject" },
  ],
  "publication.approve": [{ kind: "proposal", id: "self" }, "carol"],
  "publication.read": [{ kind: "publication", id: "p7" }],
  "history.read": [d()],
  "history.restore": [d(), "bob"],
  "asset.read": [
    { kind: "asset", id: "asset", documentId: "shared", revisionId: "r7" },
  ],
  "asset.write": [d(), "bob", { uploadValidated: true }],
  "export.create": [d(), "alice", { acknowledgeUngoverned: true }],
  "export.download": [
    { kind: "export", id: "download" },
    "alice",
    { view: "direct" },
  ],
  "event.subscribe": [d()],
  "audit.read": [
    { kind: "folder", id: "team" },
    "dana",
    { view: "boundary", privateDetailsExcluded: true },
  ],
  "recovery.reassign": [{ kind: "folder", id: "team" }, "erin"],
  "reference.read": [d("component", "c1")],
  "component.write": [
    d("component", "c1"),
    "bob",
    { targets: [d()], references: [d("catalog", "k1")] },
  ],
  "catalog.write": [d("catalog", "k1"), "bob"],
  "spec.evaluate": [
    null,
    "alice",
    {
      callerTextOnly: true,
      byteLength: 20,
      references: [d("component", "c1")],
    },
  ],
  "mcp.connect": [null],
};
for (const action of POLICY_ACTIONS)
  test(`action boundary: ${action}`, () => {
    const f = fixture();
    f.facts.complete.deletionReferences = true;
    f.facts.deletionReferences = {
      shared: { complete: true, hasRetainedForeignPublication: false },
    };
    // DG-584, DG-591: the table actions are decided on a table document.
    // DG-590: answering is decided on the form, reading the answers on the table.
    if (action === "form.answer") f.facts.documents.shared.kind = "form";
    if (action.startsWith("table.") || action === "form.answers.read")
      f.facts.documents.shared = { ...f.facts.documents.shared, kind: "table" };
    let [resource, actor = "alice", operation = {}] = actionRequests[action];
    operation = { ...operation };
    if (operation.grants === "owners")
      operation.grants = [f.grant("dana", "folder-owner")];
    const expected = ![
      "mcp.connect",
      "recovery.reassign",
      "document.deleted.read",
      "document.restore",
    ].includes(action);
    assert.equal(
      run(f, action, resource, actor, operation).allowed,
      expected,
      action,
    );
    if (!["health.public", "version.public"].includes(action))
      denied(
        evaluatePolicy({
          action,
          resource,
          operation,
          facts: f.facts,
          actor: null,
          now: NOW,
        }),
      );
  });
test("folder.delete: current owners only, never a Personal root, contents decided item by item", () => {
  const folder = (id) => ({ kind: "folder", id });
  const decide = (id, actor, f = fixture(), operation = {}) =>
    run(f, "folder.delete", folder(id), actor, operation);
  // The owner of a team folder, a team root and a subfolder of their own
  // Personal area. GitHub #16: what the folder holds is no fact of this
  // decision; the service decides every item inside on its own.
  allowed(decide("sibling", "dana"));
  allowed(decide("root", "dana"));
  allowed(decide("alice-projects", "alice"));
  // The owner of a restricted child; its parent's owner has no authority.
  allowed(decide("restricted", "restricted-owner"));
  denied(decide("restricted", "dana"), "forbidden");
  // Readers and contributors are refused.
  for (const actor of ["alice", "bob", "carol", "erin"])
    denied(decide("sibling", actor), "forbidden");
  // A Personal root is permanent, even for its owner; anyone else is
  // refused as for any folder they do not own.
  denied(decide("alice-personal", "alice"), "personal-root");
  denied(decide("alice-personal", "dana"), "forbidden");
  // Root bootstrap and recovery never ride on a deletion.
  for (const operation of [{ rootBootstrap: true }, { recovery: true }])
    denied(decide("sibling", "dana", fixture(), operation), "gate-closed");
  // Unknown folder: the same refusal as any missing resource.
  denied(decide("missing", "dana"), "not-found");

  // GitHub #16: a folder in the Trash is gone for every action, below it
  // too, except folder.delete of that Trash entry (list, read, restore).
  const inTrash = () => trashed(fixture(), "sibling");
  denied(decide("sibling", "dana", inTrash()), "not-found");
  denied(run(inTrash(), "folder.read", folder("sibling"), "dana"), "not-found");
  allowed(decide("sibling", "dana", inTrash(), { trashRootId: "sibling" }));
  // Never under another entry, never a live folder, and only for its owner.
  denied(
    decide("sibling", "dana", inTrash(), { trashRootId: "root" }),
    "not-found",
  );
  denied(
    decide("sibling", "dana", fixture(), { trashRootId: "sibling" }),
    "not-found",
  );
  denied(
    decide("sibling", "alice", inTrash(), { trashRootId: "sibling" }),
    "forbidden",
  );
  denied(
    decide("sibling", "dana", fixture(), { trashRootId: 7 }),
    "invalid-scope",
  );
  // A folder inside a Trash entry: decided under that entry only.
  const nested = trashed(fixture(), "root", ["root", "sibling"]);
  allowed(decide("sibling", "dana", nested, { trashRootId: "root" }));
  denied(
    decide("sibling", "dana", nested, { trashRootId: "sibling" }),
    "not-found",
  );
  // A folder deleted before the folder it was in stays its own Trash
  // entry: listed, read and restorable under its own entry (the restore
  // then waits for the folder it was in), still gone for anything else.
  const earlier = trashed(trashed(fixture(), "sibling"), "root");
  allowed(decide("sibling", "dana", earlier, { trashRootId: "sibling" }));
  denied(
    decide("sibling", "dana", earlier, { trashRootId: "root" }),
    "not-found",
  );
  denied(decide("sibling", "dana", earlier), "not-found");
  denied(run(earlier, "folder.read", folder("sibling"), "dana"), "not-found");
  allowed(decide("root", "dana", earlier, { trashRootId: "root" }));
});
test("identity is tenant/object bound, complete, current and session-version bound", () => {
  for (const mutate of [
    (a) => {
      a.tenantId = "foreign";
    },
    (a) => {
      a.complete = false;
    },
    (a) => {
      a.eligible = false;
    },
    (a) => {
      a.expiresAt = NOW;
    },
    (a) => {
      a.verifiedAt = NOW + 1;
    },
    (a) => {
      a.sessionVersion = "2";
    },
    (a) => {
      a.identityVersion = "2";
    },
    (a) => {
      a.groupIds = ["unverified"];
    },
    (a) => {
      a.revoked = true;
    },
  ]) {
    const f = fixture();
    const actor = structuredClone(f.actors.alice);
    mutate(actor);
    denied(
      evaluatePolicy({
        actor,
        action: "session.read",
        facts: f.facts,
        now: NOW,
      }),
    );
  }
  const f = fixture();
  delete f.facts.subjects.alice;
  denied(run(f, "session.read"));
  denied(run(f, "unknown", d()));
  denied(run(f, "publication.read", d()));
  allowed(evaluatePolicy({ action: "health.public" }));
  denied(evaluatePolicy({ action: "health.public", resource: d() }));
  allowed(
    evaluatePolicy({
      actor: f.actors.bob,
      action: "session.read",
      facts: {
        tenantId: "T",
        policyVersion: "1",
        subjects: f.facts.subjects,
        complete: { subjects: true },
      },
      now: NOW,
    }),
  );
});
test("folder union, restricted inheritance, exact grants and offboarded-owner availability", () => {
  const f = fixture();
  const access = (id, actor = "alice") =>
    effectiveFolderAccess({
      actor: f.actors[actor],
      folderId: id,
      facts: f.facts,
      now: NOW,
    });
  assert.equal(access("team", "bob").role, "contributor");
  assert.equal(access("team", "dana").role, "folder-owner");
  assert.equal(
    access("grandchild", "restricted-owner").boundaryId,
    "restricted",
  );
  assert.equal(access("grandchild", "dana").allowed, false);
  f.facts.subjects.dana.eligible = false;
  allowed(run(f, "document.read", d()));
  f.facts.grants.team.push(f.grant("alice", "folder-owner"));
  assert.equal(access("team").allowed, false);
});
test("hierarchy malformed, dangling, cyclic, wrong tenant, incomplete and excessive depth deny", () => {
  for (const mutate of [
    (f) => {
      f.facts.folders.team.parentId = "absent";
    },
    (f) => {
      f.facts.folders.root.parentId = "team";
    },
    (f) => {
      f.facts.folders.team.tenantId = "foreign";
    },
    (f) => {
      f.facts.complete.grants = false;
    },
    (f) => {
      f.facts.limits.maxFolderDepth = 1;
    },
    (f) => {
      f.facts.folders.team.ownerIds = [];
    },
    (f) => {
      delete f.facts.grants.team;
    },
    (f) => {
      delete f.facts.limits;
    },
  ]) {
    const f = fixture();
    mutate(f);
    denied(run(f, "folder.read", { kind: "folder", id: "team" }));
  }
});
test("authorship, independent ownership, assignment eligibility and management gates", () => {
  const f = fixture();
  allowed(run(f, "document.write", d("copy", "r4")));
  denied(run(f, "document.write", d("shared", "draft"), "carol"));
  allowed(
    run(f, "publication.approve", { kind: "proposal", id: "self" }, "carol"),
  );
  denied(
    run(f, "document.owner.manage", d("copy", "r4"), "dana", {
      ownerId: "bob",
    }),
  );
  denied(run(f, "document.owner.manage", d(), "dana", { ownerId: "erin" }));
  f.facts.subjects.bob.eligible = false;
  denied(run(f, "document.owner.manage", d(), "dana", { ownerId: "bob" }));
  for (const operation of [
    { accessMode: "restricted" },
    { accessMode: "inherited", ownerIds: [], grants: [] },
    {
      accessMode: "inherited",
      ownerIds: ["bob"],
      grants: [f.grant("bob", "folder-owner")],
    },
  ])
    denied(
      run(
        f,
        "folder.manage",
        { kind: "folder", id: "team" },
        "dana",
        operation,
      ),
    );
  denied(run(f, "document.write", d("copy", "r4"), "alice", { detach: true }));
  denied(run(f, "document.delete", d(), "dana", { permanent: true }));
  f.facts.grants.team = f.facts.grants.team.filter(
    (g) => g.principal.objectId !== "entra-carol",
  );
  denied(
    run(f, "publication.approve", { kind: "proposal", id: "self" }, "carol"),
  );
});
test("DG-276: a shared document's own owner hands it over, in a shared folder and in Public", () => {
  const owner = (f, actor, documentId = "shared") =>
    authorizeOwnerChange({
      actor: f.actors[actor],
      documentId,
      facts: f.facts,
      now: NOW,
    });
  // carol owns "shared" but only reads its folder: she may hand it to bob.
  const f = fixture();
  allowed(run(f, "document.owner.manage", d(), "carol", { ownerId: "bob" }));
  allowed(owner(f, "carol"));
  // A plain reader who is not its owner may not, nor search for an owner.
  denied(run(f, "document.owner.manage", d(), "alice", { ownerId: "bob" }));
  denied(owner(f, "alice"));
  // The assignee checks still hold for the owner: someone who cannot read the folder.
  denied(run(f, "document.owner.manage", d(), "carol", { ownerId: "erin" }));
  // After the handover the former owner has no say any more.
  f.facts.documents.shared.ownerId = "bob";
  denied(run(f, "document.owner.manage", d(), "carol", { ownerId: "alice" }));
  denied(owner(f, "carol"));
  allowed(run(f, "document.owner.manage", d(), "bob", { ownerId: "alice" }));

  // In Public (Diagrams), where everyone signed in reads and only dana manages: the owner
  // (a reader there) hands over to another reader.
  const p = fixture();
  p.facts.documents.shared.folderId = "public-diagrams";
  allowed(run(p, "document.owner.manage", d(), "carol", { ownerId: "alice" }));
  allowed(owner(p, "carol"));
  denied(run(p, "document.owner.manage", d(), "alice", { ownerId: "bob" }));
  denied(owner(p, "alice"));

  // A private draft is never handed over, not even by its own owner.
  const c = fixture();
  denied(
    run(c, "document.owner.manage", d("copy", "r4"), "dana", {
      ownerId: "alice",
    }),
  );
  denied(owner(c, "dana", "copy"));
});
test("exact proposal submitted/base scope excludes adjacent private revisions, direct routes and unrelated assets", () => {
  const f = fixture();
  const op = { view: "proposal-snapshot", proposalId: "q" };
  allowed(run(f, "document.read", d("copy", "r3"), "dana", op));
  allowed(run(f, "document.read", d("shared", "r8"), "dana", op));
  for (const id of ["r2", "r4"])
    denied(run(f, "document.read", d("copy", id), "dana", op));
  denied(run(f, "history.read", d("copy", "r3"), "dana"));
  denied(run(f, "document.read", d("copy", "r3"), "dana"));
  allowed(
    run(
      f,
      "asset.read",
      {
        kind: "asset",
        id: "private-asset",
        documentId: "copy",
        revisionId: "r3",
      },
      "dana",
      op,
    ),
  );
  denied(
    run(
      f,
      "asset.read",
      {
        kind: "asset",
        id: "private-asset",
        documentId: "copy",
        revisionId: "r4",
      },
      "dana",
      op,
    ),
  );
  denied(
    run(f, "document.read", d("copy", "r3"), "dana", {
      ...op,
      proposalId: "self",
    }),
  );
  f.facts.grants.team = f.facts.grants.team.filter(
    (g) => g.principal.objectId !== "entra-carol",
  );
  denied(run(f, "proposal.read", { kind: "proposal", id: "q" }, "carol"));
});
test("approved private snapshot has publication scope only and current source revocation", () => {
  const f = fixture();
  f.facts.proposals.q.status = "approved";
  f.facts.publications.pp = {
    id: "pp",
    tenantId: "T",
    documentId: "shared",
    revisionDocumentId: "copy",
    revisionId: "r3",
    proposalId: "q",
    authorId: "alice",
  };
  allowed(run(f, "publication.read", { kind: "publication", id: "pp" }, "bob"));
  allowed(
    run(f, "document.read", d("copy", "r3"), "bob", {
      view: "publication",
      publicationId: "pp",
    }),
  );
  denied(
    run(f, "document.read", d("copy", "r4"), "bob", {
      view: "publication",
      publicationId: "pp",
    }),
  );
  denied(run(f, "document.read", d("copy", "r3"), "bob"));
  f.facts.documents.catalog.folderId = "restricted";
  denied(run(f, "publication.read", { kind: "publication", id: "pp" }, "bob"));
});
test("transitive revocation protects copies, history/compare/restore, assets, exports, queued retrieval, events and references", () => {
  const f = fixture();
  f.facts.documents.catalog.folderId = "restricted";
  for (const [action, resource, actor, op] of [
    ["document.read", d("copy", "r3"), "alice"],
    ["history.read", d("copy", "r2"), "alice"],
    [
      "asset.read",
      { kind: "asset", id: "asset", documentId: "shared", revisionId: "r7" },
      "alice",
    ],
    ["export.create", d(), "alice", { acknowledgeUngoverned: true }],
    [
      "export.download",
      { kind: "export", id: "download" },
      "alice",
      { view: "direct" },
    ],
    ["event.subscribe", d(), "alice"],
    ["reference.read", d("component", "c1"), "alice"],
    ["proposal.read", { kind: "proposal", id: "q" }, "dana"],
    ["publication.approve", { kind: "proposal", id: "self" }, "carol"],
  ])
    denied(run(f, action, resource, actor, op));
  // Owner decision 2026-11-01 (DG-301): an editor still saves and restores a
  // diagram whose pinned part they lost; the part's check is skipped, never
  // reported, and every read of the part above stays denied.
  for (const [action, resource, actor] of [
    ["document.write", d("copy", "r4"), "alice"],
    ["history.restore", d(), "bob"],
  ]) {
    const own = run(f, action, resource, actor);
    allowed(own);
    assert.equal(own.unavailableParts, undefined);
  }
});
test("closure cycles, invalid hashes/tuples, deleted/missing sources, incomplete manifests and bounded expansion deny", () => {
  for (const mutate of [
    (f) => {
      f.facts.revisions.k1.dependencies.push(f.pin("component", "c1"));
    },
    (f) => {
      f.facts.revisions.c1.catalogSnapshots[0].sources[0].contentHash = `sha256:${"2".repeat(64)}`;
    },
    (f) => {
      f.facts.revisions.c1.catalogSnapshots[0].sources[0].documentId = "shared";
    },
    (f) => {
      f.facts.documents.catalog.deletedAt = "deleted";
    },
    (f) => {
      delete f.facts.revisions.k1;
    },
    (f) => {
      f.facts.revisions.c1.closureComplete = false;
    },
    (f) => {
      f.facts.revisions.c1.assetIds = ["absent"];
    },
    (f) => {
      f.facts.limits.maxClosureDepth = 1;
    },
    (f) => {
      f.facts.limits.maxClosureNodes = 1;
    },
    (f) => {
      f.facts.limits.maxClosureBytes = 20;
    },
    (f) => {
      f.facts.revisions.r3.lineage = null;
    },
  ]) {
    const f = fixture();
    mutate(f);
    denied(run(f, "document.read", d("copy", "r3")));
  }
});
test("full audience proof uses exact principal containment including nested sources and child grants", () => {
  const proof = (f) =>
    provePublicationAudience({
      targetDocumentId: "shared",
      revisionId: "r3",
      facts: f.facts,
    });
  allowed(proof(fixture()));
  for (const mutate of [
    (f) => {
      f.facts.documents.shared.folderId = "broadened";
    },
    (f) => {
      f.facts.documents.catalog.folderId = "root";
    },
    (f) => {
      f.facts.publications.kp.revisionId = "c1";
    },
    (f) => {
      f.facts.documents.catalog.visibility = "private";
      f.facts.documents.catalog.authorId = "alice";
    },
    (f) => {
      f.facts.grants.team.push({
        principal: { tenantId: "T", type: "group", objectId: "group-A" },
        role: "reader",
      });
      f.facts.documents.catalog.folderId = "sibling";
      f.facts.grants.sibling.push({
        principal: { tenantId: "T", type: "group", objectId: "group-B" },
        role: "reader",
      });
      f.facts.subjects.carol.groupIds = ["group-A", "group-B"];
    },
  ]) {
    const f = fixture();
    mutate(f);
    denied(proof(f));
  }
});
test("workflow author withdrawal, reviewer rejection, exact current base and origin P7 with independent P8 base", () => {
  const f = fixture();
  allowed(run(f, "proposal.submit", { kind: "proposal", id: "q" }));
  allowed(
    run(f, "proposal.decide", { kind: "proposal", id: "q" }, "alice", {
      decision: "withdraw",
    }),
  );
  denied(
    run(f, "proposal.decide", { kind: "proposal", id: "q" }, "dana", {
      decision: "withdraw",
    }),
  );
  denied(
    run(f, "proposal.decide", { kind: "proposal", id: "q" }, "alice", {
      decision: "reject",
    }),
  );
  allowed(
    run(f, "proposal.decide", { kind: "proposal", id: "q" }, "carol", {
      decision: "request-changes",
    }),
  );
  f.facts.proposals.q.expectedPublicationId = "p7";
  denied(run(f, "proposal.submit", { kind: "proposal", id: "q" }));
  f.facts.proposals.q.expectedPublicationId = "cp";
  f.facts.revisions.r3.reviewBasePublicationId = "cp";
  denied(run(f, "proposal.submit", { kind: "proposal", id: "q" }));
});
test("restore requires source read and independent current target write", () => {
  const f = fixture();
  allowed(run(f, "history.restore", d(), "bob"));
  denied(run(f, "history.restore", d()));
  denied(
    run(f, "history.restore", d("copy", "r3"), "dana", {
      view: "proposal-snapshot",
      proposalId: "q",
    }),
  );
  denied(run(f, "history.read", d(), "alice", { compareRevisionId: "draft" }));
});
test("exports require exact acknowledgment, requester binding, expiry and scope binding", () => {
  const f = fixture();
  for (const acknowledgment of [undefined, false, "true", 1])
    denied(
      run(f, "export.create", d(), "alice", {
        acknowledgeUngoverned: acknowledgment,
      }),
    );
  denied(
    run(f, "export.download", { kind: "export", id: "download" }, "bob", {
      view: "direct",
    }),
  );
  denied(
    run(f, "export.download", { kind: "export", id: "download" }, "alice", {
      view: "publication",
      publicationId: "p7",
    }),
  );
  f.facts.exports.download.expiresAt = NOW;
  denied(
    run(f, "export.download", { kind: "export", id: "download" }, "alice", {
      view: "direct",
    }),
  );
});
test("component writes require all targets; spec evaluation resolves only authorized references", () => {
  const f = fixture();
  denied(
    run(f, "component.write", d("component", "c1"), "bob", {
      targets: [d("copy", "r3")],
      references: [],
    }),
  );
  denied(
    run(f, "spec.evaluate", null, "alice", {
      callerTextOnly: true,
      byteLength: 1,
      references: [d("shared", "draft")],
    }),
  );
  denied(
    run(f, "spec.evaluate", null, "alice", {
      callerTextOnly: false,
      byteLength: 1,
      references: [],
    }),
  );
});
test("move preview and commit bind current authority, epoch/version/expiry and report widening", () => {
  const f = fixture();
  const op = {
    destinationFolderId: "sibling",
    movePhase: "commit",
    preview: {
      actorId: "dana",
      policyVersion: "9",
      resourceId: "shared",
      resourceKind: "document",
      resourceVersion: "1",
      destinationFolderId: "sibling",
      destinationVersion: "1",
      complete: true,
      expiresAt: NOW + 10,
    },
  };
  const same = run(f, "resource.move", d(), "dana", op);
  allowed(same);
  assert.deepEqual(same.exposure, {
    broadensAccess: false,
    blockedRestrictedHistory: false,
    opensDrafts: false,
    gained: [],
  });
  for (const mutate of [
    (o) => {
      o.preview.policyVersion = "8";
    },
    (o) => {
      o.preview.expiresAt = NOW;
    },
    (o) => {
      o.preview.actorId = "alice";
    },
    (o) => {
      o.preview.resourceVersion = "0";
    },
  ]) {
    const changed = structuredClone(op);
    mutate(changed);
    denied(run(f, "resource.move", d(), "dana", changed));
  }
  // Broadened adds Erin as a reader: allowed, reported, and committed only
  // with an acknowledgement. Carol's draft stays hidden from a new reader.
  const wide = run(f, "resource.move", d(), "dana", {
    ...op,
    destinationFolderId: "broadened",
    movePhase: "preview",
  });
  allowed(wide);
  assert.deepEqual(wide.exposure, {
    broadensAccess: true,
    blockedRestrictedHistory: false,
    opensDrafts: false,
    gained: [{ type: "user", objectId: "entra-erin", role: "reader" }],
  });
  const wideCommit = {
    ...op,
    destinationFolderId: "broadened",
    preview: { ...op.preview, destinationFolderId: "broadened" },
  };
  denied(
    run(f, "resource.move", d(), "dana", wideCommit),
    "exposure-unacknowledged",
  );
  denied(
    run(f, "resource.move", d(), "dana", {
      ...wideCommit,
      acknowledgeExposure: false,
    }),
    "exposure-unacknowledged",
  );
  denied(
    run(f, "resource.move", d(), "dana", {
      ...wideCommit,
      acknowledgeExposure: "yes",
    }),
    "invalid-scope",
  );
  allowed(
    run(f, "resource.move", d(), "dana", {
      ...wideCommit,
      acknowledgeExposure: true,
    }),
  );
  // Acknowledging a move that does not widen is harmless.
  allowed(
    run(f, "resource.move", d(), "dana", { ...op, acknowledgeExposure: true }),
  );
  delete f.facts.history.shared;
  denied(run(f, "resource.move", d(), "dana", op));
});
test("move authority: owner of the moved content, may add to the destination", () => {
  const f = fixture();
  f.facts.complete.subtrees = true;
  f.facts.subtrees = {
    broadened: {
      complete: true,
      folderIds: ["broadened"],
      documentIds: [],
      trashedFolderIds: [],
      trashedFolderDocumentIds: [],
    },
  };
  // Bob contributes to Team but owns nothing: he may not move from it.
  for (const actor of ["alice", "bob", "carol"])
    denied(
      run(f, "resource.move", d(), actor, {
        destinationFolderId: "sibling",
        movePhase: "preview",
      }),
      "forbidden",
    );
  // Dana owns Team; a destination where she only contributes accepts a
  // document (as document.create) but not a folder (as folder.create).
  f.facts.folders.target = {
    ...f.facts.folders.sibling,
    id: "target",
    parentId: null,
    accessMode: "restricted",
    ownerIds: ["alice"],
  };
  f.facts.grants.target = [
    ...f.facts.grants.team
      .filter((g) => g.principal.objectId !== f.actors.dana.objectId)
      .map((g) => structuredClone(g)),
    f.grant("dana", "contributor"),
  ];
  f.facts.grants.target.find(
    (g) => g.principal.objectId === f.actors.alice.objectId,
  ).role = "folder-owner";
  f.facts.personalAreas.target = null;
  const toTarget = { destinationFolderId: "target", movePhase: "preview" };
  allowed(run(f, "resource.move", d(), "dana", toTarget));
  denied(
    run(
      f,
      "resource.move",
      { kind: "folder", id: "broadened" },
      "dana",
      toTarget,
    ),
    "forbidden",
  );
  // A reader of the destination may add nothing.
  f.facts.grants.target.find(
    (g) => g.principal.objectId === f.actors.dana.objectId,
  ).role = "reader";
  denied(run(f, "resource.move", d(), "dana", toTarget), "forbidden");
});
test("folder moves require a complete inherited subtree, all descendant authority and safe audiences", () => {
  const f = fixture();
  f.facts.complete.subtrees = true;
  f.facts.subtrees = {
    broadened: {
      complete: true,
      folderIds: ["broadened"],
      documentIds: [],
      trashedFolderIds: [],
      trashedFolderDocumentIds: [],
    },
  };
  allowed(
    run(f, "resource.move", { kind: "folder", id: "broadened" }, "dana", {
      destinationFolderId: "sibling",
      movePhase: "preview",
    }),
  );
  denied(
    run(f, "resource.move", { kind: "folder", id: "broadened" }, "dana", {
      destinationFolderId: "broadened",
      movePhase: "preview",
    }),
  );
  f.facts.subtrees.broadened.complete = false;
  denied(
    run(f, "resource.move", { kind: "folder", id: "broadened" }, "dana", {
      destinationFolderId: "sibling",
      movePhase: "preview",
    }),
  );
});
test("deterministic immutable inputs; irrelevant collections may be omitted; denial carries no resource metadata", () => {
  const f = fixture();
  const actor = structuredClone(f.actors.alice);
  const before = JSON.stringify(f.facts);
  deepFreeze(f.facts);
  deepFreeze(actor);
  const request = {
    actor,
    action: "document.read",
    resource: d("copy", "r3"),
    facts: f.facts,
    now: NOW,
  };
  allowed(evaluatePolicy(request));
  assert.deepEqual(evaluatePolicy(request), evaluatePolicy(request));
  assert.equal(JSON.stringify(f.facts), before);
  const foldersOnly = {
    tenantId: "T",
    policyVersion: "9",
    limits: f.facts.limits,
    complete: { subjects: true, folders: true, grants: true },
    subjects: f.facts.subjects,
    folders: f.facts.folders,
    grants: f.facts.grants,
  };
  allowed(
    evaluatePolicy({
      actor,
      action: "folder.read",
      resource: { kind: "folder", id: "team" },
      facts: foldersOnly,
      now: NOW,
    }),
  );
  const decision = evaluatePolicy({
    ...request,
    resource: d("copy", "unknown"),
  });
  denied(decision);
  assert.ok(!JSON.stringify(decision).includes("copy"));
});

test("scoped references and assets prove membership in the submitted/base closure, not an arbitrary readable revision", () => {
  const f = fixture();
  const op = { view: "proposal-snapshot", proposalId: "q" };
  allowed(run(f, "reference.read", d("component", "c1"), "dana", op));
  allowed(
    run(
      f,
      "asset.read",
      { kind: "asset", id: "asset", documentId: "shared", revisionId: "r7" },
      "dana",
      op,
    ),
  );
  denied(run(f, "reference.read", d("shared", "draft"), "dana", op));
  f.facts.revisions.draft.assetIds = ["outsider"];
  f.facts.assets.outsider = {
    ...f.facts.assets.asset,
    id: "outsider",
    owners: [{ documentId: "shared", revisionId: "draft" }],
  };
  denied(
    run(
      f,
      "asset.read",
      {
        kind: "asset",
        id: "outsider",
        documentId: "shared",
        revisionId: "draft",
      },
      "dana",
      op,
    ),
  );
});
test("incomplete required scope facts deny; stale cursors/decisions are never reusable outputs", () => {
  const f = fixture();
  f.facts.complete.publications = false;
  denied(run(f, "document.read", d()));
  f.facts.complete.publications = true;
  allowed(run(f, "document.read", d()));
  f.facts.policyVersion = "10";
  f.facts.documents.catalog.folderId = "restricted";
  denied(run(f, "document.read", d()));
});

test("exact user/group audience predicates cannot be substituted by membership evidence", () => {
  const f = fixture();
  f.facts.documents.catalog.folderId = "sibling";
  f.facts.grants.sibling = f.facts.grants.sibling.filter(
    (g) => g.principal.objectId !== "entra-alice",
  );
  f.facts.grants.sibling.push({
    principal: { tenantId: "T", type: "group", objectId: "all-users" },
    role: "reader",
  });
  f.facts.subjects.alice.groupIds = ["all-users"];
  allowed(run(f, "document.read", d()));
  denied(
    provePublicationAudience({
      targetDocumentId: "shared",
      revisionId: "r3",
      facts: f.facts,
    }),
    "audience-unproven",
  );
});
test("malformed publication/proposal and duplicate immutable links deny", () => {
  for (const mutate of [
    (f) => {
      f.facts.proposals.q7.expectedPublicationId = "cp";
    },
    (f) => {
      f.facts.proposals.q7.authorId = "alice";
    },
    (f) => {
      f.facts.proposals.q7.status = "submitted";
    },
    (f) => {
      f.facts.revisions.r7.dependencies.push(
        structuredClone(f.facts.revisions.r7.dependencies[0]),
      );
    },
    (f) => {
      f.facts.revisions.r7.assetIds.push("asset");
    },
    (f) => {
      f.facts.revisions.c1.catalogSnapshots[0].sources[0].role = "parts";
    },
    (f) => {
      delete f.facts.revisions.c1.catalogSnapshots[0].metadataHash;
    },
  ]) {
    const f = fixture();
    mutate(f);
    denied(run(f, "publication.read", { kind: "publication", id: "p7" }));
  }
});
test("mcp.connect: only an actor authenticated with a personal API key connects", () => {
  const f = fixture();
  const decide = (actor, resource = null) =>
    evaluatePolicy({
      actor,
      facts: f.facts,
      now: NOW,
      action: "mcp.connect",
      resource,
    });
  // Owner decision 2026-10-04: a key acts as its person, whoever that is.
  for (const name of ["alice", "bob", "erin"]) {
    const keyActor = { ...f.actors[name], credential: "api-key" };
    allowed(decide(keyActor));
    allowed(decide(keyActor, { kind: "session" }));
    denied(decide(keyActor, { kind: "folder", id: "team" }), "invalid-scope");
  }
  // A browser session (no credential) or any other credential never does.
  denied(decide(f.actors.alice), "forbidden");
  denied(decide(f.actors.erin, { kind: "session" }), "forbidden");
  denied(decide({ ...f.actors.alice, credential: "session" }), "forbidden");
  denied(decide(null));
  // The key's actor must still be the subject the facts describe.
  denied(
    decide({ ...f.actors.alice, credential: "api-key", sessionVersion: "9" }),
    "authentication-required",
  );
});
test("untrusted open gate flags do not enable protected detachment, recovery, bootstrap or MCP", () => {
  const f = fixture();
  f.facts.gates = {
    recovery: true,
    restrictedAdministration: true,
    protectedDetach: true,
    hostedMcp: true,
  };
  denied(run(f, "recovery.reassign", { kind: "folder", id: "team" }, "erin"));
  denied(run(f, "mcp.connect", null));
  denied(
    run(f, "folder.create", { kind: "folder", id: "team" }, "dana", {
      accessMode: "restricted",
      rootBootstrap: true,
      ownerIds: ["dana"],
      grants: [f.grant("dana", "folder-owner")],
    }),
  );
  denied(
    run(f, "copy.create", { kind: "publication", id: "p7" }, "alice", {
      authorId: "alice",
      destinationFolderId: "alice-personal",
      detach: true,
    }),
  );
});

test("stored approval retry checks current authority before stale workflow preconditions", () => {
  const f = fixture();
  f.facts.proposals.self.status = "approved";
  f.facts.revisions.r9 = {
    ...f.facts.revisions.draft,
    id: "r9",
    reviewBasePublicationId: "p8",
  };
  f.facts.proposals.q9 = {
    ...f.facts.proposals.self,
    id: "q9",
    submittedRevisionId: "r9",
  };
  f.facts.publications.p9 = {
    ...f.facts.publications.p8,
    id: "p9",
    revisionId: "r9",
    proposalId: "q9",
  };
  f.facts.documents.shared.publicationId = "p9";
  const authority = () =>
    authorizePublicationApprover({
      actor: f.actors.carol,
      proposalId: "self",
      facts: f.facts,
      now: NOW,
    });
  allowed(authority());
  denied(
    run(f, "publication.approve", { kind: "proposal", id: "self" }, "carol"),
  );
  f.facts.grants.team = f.facts.grants.team.filter(
    (g) => g.principal.objectId !== "entra-carol",
  );
  denied(authority());
  const sourceRevoked = fixture();
  sourceRevoked.facts.proposals.q.status = "approved";
  sourceRevoked.facts.documents.catalog.folderId = "restricted";
  denied(
    authorizePublicationApprover({
      actor: sourceRevoked.actors.carol,
      proposalId: "q",
      facts: sourceRevoked.facts,
      now: NOW,
    }),
  );
});

test("DG-610: a review says stale-base only to someone who may otherwise approve", () => {
  const proposal = { kind: "proposal", id: "self" };
  const hint = (f, actor) =>
    approvalHint(f.facts, f.actors[actor], NOW, proposal.id);
  const current = fixture();
  assert.deepEqual(hint(current, "carol"), {
    allowed: true,
    reason: "allowed",
  });
  assert.equal(hint(current, "alice").reason, "forbidden");
  // Another version was published since: the policy refuses both with the same code.
  const stale = fixture();
  stale.facts.documents.shared.publicationId = "p7";
  for (const actor of ["carol", "alice"])
    denied(run(stale, "publication.approve", proposal, actor), "stale-base");
  assert.deepEqual(hint(stale, "carol"), {
    allowed: false,
    reason: "stale-base",
  });
  assert.deepEqual(hint(stale, "alice"), {
    allowed: false,
    reason: "forbidden",
  });
  // The author of a proposal who may not approve it is anyone else here.
  const own = fixture();
  const author = own.facts.proposals.q.authorId;
  const ofAuthor = (f) => approvalHint(f.facts, f.actors[author], NOW, "q");
  assert.deepEqual(ofAuthor(own), { allowed: false, reason: "forbidden" });
  own.facts.documents.shared.publicationId = "p7";
  denied(
    run(own, "publication.approve", { kind: "proposal", id: "q" }, author),
  );
  assert.deepEqual(ofAuthor(own), { allowed: false, reason: "forbidden" });
  // A decided proposal is not waiting for an approval, out of date or not.
  for (const f of [current, stale]) {
    const decided = structuredClone(f.facts);
    decided.proposals.self.status = "rejected";
    assert.deepEqual(approvalHint(decided, f.actors.carol, NOW, proposal.id), {
      allowed: false,
      reason: "forbidden",
    });
  }
  // Nobody signed in is told so before anything about the proposal.
  assert.equal(
    approvalHint(stale.facts, null, NOW, proposal.id).reason,
    approvalHint(current.facts, null, NOW, proposal.id).reason,
  );
  // An approver whose role ended is told what anyone else is.
  stale.facts.grants.team = stale.facts.grants.team.filter(
    (g) => g.principal.objectId !== "entra-carol",
  );
  assert.equal(hint(stale, "carol").reason, "forbidden");
});

test("current folder owners can create and restrict a child with eligible explicit owners", () => {
  const f = fixture();
  const operation = {
    accessMode: "restricted",
    ownerIds: ["restricted-owner"],
    grants: [f.grant("restricted-owner", "folder-owner")],
  };
  allowed(
    run(f, "folder.create", { kind: "folder", id: "team" }, "dana", operation),
  );
  allowed(
    run(
      f,
      "folder.manage",
      { kind: "folder", id: "broadened" },
      "dana",
      operation,
    ),
  );
  f.facts.folders.broadened.accessMode = operation.accessMode;
  f.facts.folders.broadened.ownerIds = operation.ownerIds;
  f.facts.grants.broadened = operation.grants;
  // A new restricted boundary below a root needs the service-loaded answer
  // whether it lies in the Public area; without it the policy fails closed.
  denied(
    run(
      f,
      "folder.read",
      { kind: "folder", id: "broadened" },
      "restricted-owner",
    ),
    "policy-unavailable",
  );
  f.facts.publicAreas.broadened = false;
  allowed(
    run(
      f,
      "folder.read",
      { kind: "folder", id: "broadened" },
      "restricted-owner",
    ),
  );
  denied(run(f, "folder.read", { kind: "folder", id: "broadened" }, "dana"));
  denied(
    run(
      f,
      "folder.manage",
      { kind: "folder", id: "broadened" },
      "dana",
      operation,
    ),
  );
});
test("explicit restricted-boundary owner can manage it and create inherited or restricted descendants", () => {
  const f = fixture();
  const grants = [
    f.grant("restricted-owner", "folder-owner"),
    f.grant("alice", "reader"),
  ];
  const operation = {
    accessMode: "restricted",
    ownerIds: ["restricted-owner"],
    grants,
  };
  allowed(
    run(
      f,
      "folder.manage",
      { kind: "folder", id: "restricted" },
      "restricted-owner",
      operation,
    ),
  );
  allowed(
    run(
      f,
      "folder.manage",
      { kind: "folder", id: "restricted" },
      "restricted-owner",
      { ...operation, accessMode: "inherited" },
    ),
  );
  for (const accessMode of ["inherited", "restricted"])
    allowed(
      run(
        f,
        "folder.create",
        { kind: "folder", id: "restricted" },
        "restricted-owner",
        { ...operation, accessMode },
      ),
    );
  for (const action of ["folder.create", "folder.manage"])
    denied(
      run(f, action, { kind: "folder", id: "restricted" }, "dana", operation),
    );
  denied(
    run(
      f,
      "folder.manage",
      { kind: "folder", id: "restricted" },
      "erin",
      operation,
    ),
  );
});
test("restricted owner mutations reject ineligible owners, invalid grants, ownerless replacement and exceptional recovery", () => {
  for (const mutate of [
    (f, o) => {
      o.ownerIds = [];
      o.grants = [];
    },
    (f, _o) => {
      f.facts.subjects["restricted-owner"].eligible = false;
    },
    (f, o) => {
      o.grants = [f.grant("alice", "reader")];
    },
    (f, o) => {
      o.grants.push(structuredClone(o.grants[0]));
    },
    (f, o) => {
      o.recovery = true;
    },
    (f, o) => {
      o.accessMode = "unknown";
    },
  ]) {
    const f = fixture();
    const op = {
      accessMode: "restricted",
      ownerIds: ["restricted-owner"],
      grants: [f.grant("restricted-owner", "folder-owner")],
    };
    mutate(f, op);
    denied(run(f, "folder.create", { kind: "folder", id: "team" }, "dana", op));
    denied(run(f, "folder.manage", { kind: "folder", id: "team" }, "dana", op));
  }
});

const movePreview = (resourceId, resourceKind, destinationFolderId) => ({
  actorId: "dana",
  policyVersion: "9",
  resourceId,
  resourceKind,
  resourceVersion: "1",
  destinationFolderId,
  destinationVersion: "1",
  complete: true,
  expiresAt: NOW + 10,
});
test("document moves block reader-to-contributor exposure of another person's retained drafts", () => {
  const f = fixture();
  f.facts.grants.sibling.find(
    (grant) => grant.principal.objectId === f.actors.alice.objectId,
  ).role = "contributor";
  denied(run(f, "document.read", d("shared", "draft")));
  const operation = { destinationFolderId: "sibling", movePhase: "preview" };
  // Carol's unpublished draft: the preview reports the block, and no
  // acknowledgement unlocks the commit.
  const previewed = run(
    f,
    "resource.move",
    d("shared", "draft"),
    "dana",
    operation,
  );
  allowed(previewed);
  assert.equal(previewed.exposure.blockedRestrictedHistory, true);
  assert.equal(previewed.exposure.broadensAccess, true);
  for (const acknowledgeExposure of [false, true])
    denied(
      run(f, "resource.move", d("shared", "draft"), "dana", {
        ...operation,
        movePhase: "commit",
        acknowledgeExposure,
        preview: movePreview("shared", "document", "sibling"),
      }),
      "exposure-blocked",
    );
  // The mover's own unpublished draft may be exposed, with acknowledgement.
  f.facts.revisions.draft.actorId = "dana";
  const own = run(f, "resource.move", d("shared", "draft"), "dana", operation);
  allowed(own);
  assert.deepEqual(own.exposure, {
    broadensAccess: true,
    blockedRestrictedHistory: false,
    opensDrafts: true,
    gained: [{ type: "user", objectId: "entra-alice", role: "contributor" }],
  });
  const commit = {
    ...operation,
    movePhase: "commit",
    preview: movePreview("shared", "document", "sibling"),
  };
  denied(
    run(f, "resource.move", d("shared", "draft"), "dana", commit),
    "exposure-unacknowledged",
  );
  allowed(
    run(f, "resource.move", d("shared", "draft"), "dana", {
      ...commit,
      acknowledgeExposure: true,
    }),
  );
});
test("an older unpublished revision of the mover behind a published version is opened by a move too", () => {
  const f = fixture();
  f.facts.grants.sibling.find(
    (grant) => grant.principal.objectId === f.actors.alice.objectId,
  ).role = "contributor";
  f.facts.revisions.draft.actorId = "dana";
  f.facts.documents.shared.headRevisionId = "r8";
  const opens = () => {
    const decision = run(f, "resource.move", d(), "dana", {
      destinationFolderId: "sibling",
      movePhase: "preview",
    });
    allowed(decision);
    assert.equal(decision.exposure.broadensAccess, true);
    return decision.exposure.opensDrafts;
  };
  assert.ok(f.facts.history.shared.includes("draft"));
  assert.equal(opens(), true);
  // Without it everything there is was published.
  f.facts.history.shared = f.facts.history.shared.filter(
    (id) => id !== "draft",
  );
  assert.equal(opens(), false);
});
function folderMoveFixture() {
  const f = fixture();
  f.facts.folders.leaf = {
    ...f.facts.folders.broadened,
    id: "leaf",
    parentId: "broadened",
  };
  f.facts.grants.leaf = [f.grant("dana", "folder-owner")];
  f.facts.documents.shared.folderId = "leaf";
  f.facts.complete.subtrees = true;
  f.facts.subtrees = {
    broadened: {
      complete: true,
      folderIds: ["broadened", "leaf"],
      documentIds: ["shared"],
      trashedFolderIds: [],
      trashedFolderDocumentIds: [],
    },
  };
  return f;
}
test("folder moves block reader-to-contributor exposure in retained descendant shared drafts", () => {
  const f = folderMoveFixture();
  f.facts.grants.sibling.find(
    (grant) => grant.principal.objectId === f.actors.alice.objectId,
  ).role = "contributor";
  denied(run(f, "document.read", d("shared", "draft")));
  const previewed = run(
    f,
    "resource.move",
    { kind: "folder", id: "broadened" },
    "dana",
    { destinationFolderId: "sibling", movePhase: "preview" },
  );
  allowed(previewed);
  assert.equal(previewed.exposure.blockedRestrictedHistory, true);
  denied(
    run(f, "resource.move", { kind: "folder", id: "broadened" }, "dana", {
      destinationFolderId: "sibling",
      movePhase: "commit",
      acknowledgeExposure: true,
      preview: movePreview("broadened", "folder", "sibling"),
    }),
    "exposure-blocked",
  );
});
test("document and subtree moves allow equal draft roles or a contributor-to-reader reduction", () => {
  for (const makeFixture of [fixture, folderMoveFixture]) {
    for (const reduce of [false, true]) {
      const f = makeFixture();
      if (reduce)
        f.facts.grants.sibling.find(
          (grant) => grant.principal.objectId === f.actors.bob.objectId,
        ).role = "reader";
      const resource =
        makeFixture === fixture ? d() : { kind: "folder", id: "broadened" };
      allowed(
        run(f, "resource.move", resource, "dana", {
          destinationFolderId: "sibling",
          movePhase: "preview",
        }),
      );
    }
  }
});
test("move role containment never grants a folder owner access to another private author", () => {
  const f = fixture();
  f.facts.grants.team.find(
    (grant) => grant.principal.objectId === f.actors.alice.objectId,
  ).role = "folder-owner";
  f.facts.folders.team.ownerIds.push("alice");
  denied(run(f, "document.read", d("copy", "r4"), "dana"));
  denied(
    run(f, "resource.move", d("copy", "r4"), "dana", {
      destinationFolderId: "sibling",
      movePhase: "preview",
    }),
    "forbidden",
  );
});

test("published-only move and publication audience proof retain read-principal semantics", () => {
  const f = fixture();
  f.facts.grants.sibling.find(
    (grant) => grant.principal.objectId === f.actors.alice.objectId,
  ).role = "contributor";
  f.facts.documents.shared.headRevisionId = "r8";
  f.facts.history.shared = ["r7", "r8"];
  allowed(
    run(f, "resource.move", d(), "dana", {
      destinationFolderId: "sibling",
      movePhase: "preview",
    }),
  );
  f.facts.documents.shared.folderId = "sibling";
  allowed(
    provePublicationAudience({
      targetDocumentId: "shared",
      revisionId: "r8",
      facts: f.facts,
    }),
  );
});

for (const action of ["document.deleted.read", "document.restore"])
  test(`${action} rejects active records through tombstone-only paths`, () => {
    const f = fixture();
    for (const actor of ["alice", "bob", "carol", "dana", "erin"])
      for (const id of ["shared", "copy"])
        denied(run(f, action, d(id), actor), "not-found");
    allowed(run(f, "document.read", d("copy", "r3"), "alice"));
    denied(run(f, "document.read", d("copy", "r3"), "dana"));
  });

test("directory assignee eligibility is independent of login evidence while actor validation retains sessions", () => {
  const f = fixture();
  delete f.facts.subjects.bob.sessionVersion;
  const input = {
    actor: f.actors.dana,
    facts: f.facts,
    now: NOW,
    action: "document.owner.manage",
    resource: d(),
    operation: { ownerId: "bob" },
  };
  assert.equal(evaluatePolicy(input).allowed, true);
  for (const changed of [
    { eligible: false },
    { complete: false },
    { identityVersion: "" },
    { expiresAt: NOW },
    { verifiedAt: NOW + 1 },
    { revoked: true },
    { groupIds: ["group", "group"] },
    { tenantId: "foreign" },
    { objectId: null },
  ]) {
    const facts = structuredClone(f.facts);
    Object.assign(facts.subjects.bob, changed);
    assert.equal(evaluatePolicy({ ...input, facts }).allowed, false);
  }
  assert.equal(
    evaluatePolicy({
      ...input,
      actor: f.facts.subjects.bob,
      action: "session.read",
      resource: { kind: "session" },
    }).code,
    "authentication-required",
  );
  const folder = {
    ...input,
    action: "folder.manage",
    resource: { kind: "folder", id: "team" },
    operation: {
      accessMode: "restricted",
      ownerIds: ["bob"],
      grants: [f.grant("bob", "folder-owner")],
    },
  };
  assert.equal(evaluatePolicy(folder).allowed, true);
});

test("move proofs traverse current and retained foreign publications with exact authority and require complete enumeration", () => {
  for (const current of [true, false]) {
    const f = fixture();
    for (const id of f.facts.history.shared)
      f.facts.revisions[id].dependencies = [];
    f.facts.proposals.q.status = "approved";
    f.facts.publications.p9 = {
      ...f.facts.publications.p8,
      id: "p9",
      revisionDocumentId: "copy",
      revisionId: "r3",
      proposalId: "q",
      authorId: "alice",
    };
    f.facts.publicationHistory.shared.push("p9");
    if (current) f.facts.documents.shared.publicationId = "p9";
    const op = { movePhase: "preview", destinationFolderId: "sibling" };
    // Dana manages the shared target but is not the private submission author.
    denied(run(f, "revision.read", d("copy", "r3"), "dana"));
    allowed(run(f, "resource.move", d(), "dana", op));
    f.facts.revisions.r3.dependencies = [f.pin("component", "c1")];
    f.facts.documents.component.folderId = "restricted";
    denied(run(f, "resource.move", d(), "dana", op));
    delete f.facts.publicationHistory.shared;
    denied(run(f, "resource.move", d(), "dana", op));
  }
  const f = fixture();
  f.facts.complete.publicationHistory = false;
  denied(
    run(f, "resource.move", d(), "dana", {
      movePhase: "preview",
      destinationFolderId: "sibling",
    }),
  );
});
/**
 * DG-128: alice proposes her Personal diagram into Public/Diagrams. Public is
 * owned by administrators through their role (erin, with `admin`), never by a
 * folder-owner grant such as dana's. `approved` adds the document the approval created, its revision 1 and
 * publication 1, and the original's `publishedAs` link to it.
 */
const folderProposal = (approved = false) => {
  const f = fixture();
  const { documents, revisions, proposals, publications } = f.facts;
  documents.mine = {
    ...documents.shared,
    id: "mine",
    folderId: "alice-projects",
    ownerId: "alice",
    authorId: "alice",
    headRevisionId: "m1",
    publicationId: null,
    publishedAs: approved ? "made" : null,
  };
  revisions.m1 = {
    ...revisions.k1,
    id: "m1",
    documentId: "mine",
    actorId: "alice",
    reviewTargetId: "mine",
  };
  proposals.fq = {
    id: "fq",
    tenantId: "T",
    targetDocumentId: null,
    targetFolderId: "public-diagrams",
    submittedDocumentId: "mine",
    submittedRevisionId: "m1",
    authorId: "alice",
    status: approved ? "approved" : "submitted",
    expectedPublicationId: null,
    createdDocumentId: approved ? "made" : null,
    createdRevisionId: approved ? "made1" : null,
  };
  if (approved) {
    documents.made = {
      ...documents.shared,
      id: "made",
      folderId: "public-diagrams",
      ownerId: "erin",
      authorId: "erin",
      headRevisionId: "made1",
      publicationId: "fp",
    };
    revisions.made1 = {
      ...revisions.k1,
      id: "made1",
      documentId: "made",
      actorId: "alice",
    };
    publications.fp = {
      id: "fp",
      tenantId: "T",
      documentId: "made",
      revisionDocumentId: "made",
      revisionId: "made1",
      proposalId: "fq",
      authorId: "alice",
    };
  }
  return f;
};
const FQ = { kind: "proposal", id: "fq" };
/** `run` as erin with current administrator evidence bound to her. */
const admin = (f, action, resource, operation = {}) =>
  run(
    {
      ...f,
      facts: {
        ...f.facts,
        administrator: {
          tenantId: "T",
          subjectId: "erin",
          objectId: f.actors.erin.objectId,
          identityVersion: f.actors.erin.identityVersion,
          administrator: true,
          complete: true,
          source: "administrator-group",
          verifiedAt: NOW - 10,
          expiresAt: NOW + 1000,
        },
      },
    },
    action,
    resource,
    "erin",
    operation,
  );
test("DG-276: an administrator, who owns all of Public, hands a Public diagram to a reader there", () => {
  const p = fixture();
  p.facts.documents.shared.folderId = "public-diagrams";
  // The assignee's access is their own: erin's administrator evidence does not stand for alice.
  allowed(admin(p, "document.owner.manage", d(), { ownerId: "alice" }));
  // Without that evidence erin only reads Public and does not own the diagram.
  denied(run(p, "document.owner.manage", d(), "erin", { ownerId: "alice" }));
});
test("folder proposal (DG-128): the target folder's owners review, its author submits and withdraws", () => {
  const f = folderProposal();
  allowed(run(f, "proposal.submit", FQ));
  allowed(run(f, "proposal.read", FQ));
  allowed(run(f, "proposal.decide", FQ, "alice", { decision: "withdraw" }));
  denied(run(f, "publication.approve", FQ), "forbidden");
  denied(run(f, "proposal.decide", FQ, "alice", { decision: "reject" }));
  denied(run(f, "proposal.read", FQ, "alice", { reviewer: true }));
  allowed(admin(f, "proposal.read", FQ, { reviewer: true }));
  allowed(admin(f, "proposal.decide", FQ, { decision: "reject" }));
  allowed(admin(f, "publication.approve", FQ));
  // A folder-owner grant inside Public reviews nothing, and a reader of
  // Public is neither author nor reviewer; nor is erin without evidence.
  denied(run(f, "proposal.read", FQ, "dana", { reviewer: true }));
  denied(run(f, "publication.approve", FQ, "dana"));
  denied(run(f, "proposal.read", FQ, "bob"));
  denied(run(f, "publication.approve", FQ, "bob"));
  denied(run(f, "publication.approve", FQ, "erin"));
  assert.equal(
    provePublicationAudience({
      targetFolderId: "public-diagrams",
      revisionId: "m1",
      facts: f.facts,
    }).allowed,
    true,
  );
});
test("folder proposal (DG-128): the author must read the target folder; copies and foreign revisions deny", () => {
  const unreadable = folderProposal();
  unreadable.facts.proposals.fq.targetFolderId = "restricted";
  denied(run(unreadable, "proposal.submit", FQ));
  denied(run(unreadable, "proposal.read", FQ));
  allowed(run(unreadable, "proposal.read", FQ, "restricted-owner"));
  const variants = {
    private: (f) => (f.facts.documents.mine.visibility = "private"),
    lineage: (f) =>
      (f.facts.documents.mine.lineage = {
        sourceDocumentId: "shared",
        sourcePublicationId: "p7",
        sourceRevisionId: "r7",
      }),
    foreignRevision: (f) => (f.facts.revisions.m1.actorId = "carol"),
    otherTarget: (f) => (f.facts.revisions.m1.reviewTargetId = "shared"),
    base: (f) => (f.facts.proposals.fq.expectedPublicationId = "p8"),
    createdBeforeApproval: (f) =>
      (f.facts.proposals.fq.createdDocumentId = "shared"),
  };
  for (const [name, change] of Object.entries(variants)) {
    const f = folderProposal();
    change(f);
    for (const decision of [
      run(f, "proposal.read", FQ),
      run(f, "proposal.submit", FQ),
      admin(f, "proposal.read", FQ, { reviewer: true }),
      admin(f, "publication.approve", FQ),
    ])
      assert.equal(decision.allowed, false, name);
  }
  // DG-129 lifts phase C's refusal of catalog entries: the policy treats one
  // like any other kind, and the review service places it (directly in
  // Public/Catalog, nowhere else in Public).
  const catalog = folderProposal();
  catalog.facts.documents.mine.kind = "catalog-entry";
  allowed(run(catalog, "proposal.read", FQ));
  allowed(run(catalog, "proposal.submit", FQ));
});
test("folder proposal (DG-128): a deleted target folder leaves only the author's read and withdrawal; an earlier publication into Public is stale", () => {
  const f = folderProposal();
  f.facts.proposals.fq.targetFolderId = "gone";
  allowed(run(f, "proposal.read", FQ));
  allowed(run(f, "proposal.decide", FQ, "alice", { decision: "withdraw" }));
  denied(run(f, "proposal.read", FQ, "alice", { reviewer: true }), "not-found");
  denied(run(f, "proposal.submit", FQ), "stale-base");
  denied(admin(f, "proposal.read", FQ), "not-found");
  denied(admin(f, "proposal.decide", FQ, { decision: "reject" }), "not-found");
  denied(admin(f, "publication.approve", FQ), "stale-base");
  denied(
    authorizePublicationApprover({
      actor: f.actors.erin,
      proposalId: "fq",
      facts: f.facts,
      now: NOW,
    }),
    "not-found",
  );
  const published = folderProposal();
  published.facts.documents.mine.publishedAs = "shared";
  denied(run(published, "proposal.submit", FQ), "stale-base");
  denied(admin(published, "publication.approve", FQ), "stale-base");
  allowed(run(published, "proposal.read", FQ));
});
test("folder proposal (DG-128): once approved, the created document is the target and its publication 1 reads like any other", () => {
  const f = folderProposal(true);
  allowed(run(f, "proposal.read", FQ));
  allowed(admin(f, "proposal.read", FQ, { reviewer: true }));
  denied(admin(f, "publication.approve", FQ));
  allowed(run(f, "publication.read", { kind: "publication", id: "fp" }, "bob"));
  allowed(run(f, "document.read", d("made", "made1"), "bob"));
  // The original's next proposal targets the Public document.
  assert.equal(
    provePublicationAudience({
      targetDocumentId: "made",
      revisionId: "m1",
      facts: f.facts,
    }).allowed,
    true,
  );
  const unlinked = folderProposal(true);
  unlinked.facts.documents.mine.publishedAs = null;
  denied(run(unlinked, "proposal.read", FQ));
  const wrongRevision = folderProposal(true);
  wrongRevision.facts.proposals.fq.createdRevisionId = "m1";
  denied(
    run(wrongRevision, "publication.read", { kind: "publication", id: "fp" }),
  );
});

/**
 * DG-573: the theme `brand` with three releases, the second and third each a private copy of the
 * one before, and alice's own copy `mine` of the third. The facts are as the loader answers them
 * after `publications.sourceRun`: the passed-over releases are named but not loaded.
 */
function designReleases() {
  const f = fixture();
  const { documents, revisions, proposals, publications } = f.facts;
  const of = (model, id, rest) => ({
    ...model,
    id,
    dependencies: [],
    assetIds: [],
    catalogSnapshots: [],
    ...rest,
  });
  const lineage = {
    sourceDocumentId: "brand",
    sourcePublicationId: "b3",
    sourceRevisionId: "t3",
  };
  documents.brand = {
    ...documents.shared,
    id: "brand",
    kind: "theme",
    headRevisionId: "t1",
    publicationId: "b3",
  };
  revisions.t1 = of(revisions.r7, "t1", { documentId: "brand" });
  proposals.bq1 = {
    ...proposals.q7,
    id: "bq1",
    targetDocumentId: "brand",
    submittedDocumentId: "brand",
    submittedRevisionId: "t1",
  };
  publications.b1 = {
    ...publications.p7,
    id: "b1",
    documentId: "brand",
    revisionDocumentId: "brand",
    revisionId: "t1",
    proposalId: "bq1",
  };
  documents.mine = {
    ...documents.copy,
    id: "mine",
    kind: "theme",
    headRevisionId: "m1",
    lineage,
  };
  revisions.m1 = of(revisions.r4, "m1", {
    documentId: "mine",
    lineage,
    reviewBasePublicationId: "b3",
  });
  f.facts.sourceRuns = {
    b3: { documentId: "brand", revisionId: "t3", publicationId: "b1" },
  };
  return f;
}
test("DG-573: the releases between a copy's source and the design's first are passed over, and the design still decides", () => {
  const read = (f, actor) => run(f, "document.read", d("mine", "m1"), actor);
  const f = designReleases();
  f.facts.limits.maxClosureDepth = 1;
  allowed(read(f));
  denied(read(f, "bob"));
  const changes = {
    "no proof": (g) => delete g.facts.sourceRuns,
    "a proof of another source": (g) => {
      g.facts.sourceRuns = { b2: g.facts.sourceRuns.b3 };
    },
    "a kind whose revisions name other content": (g) => {
      g.facts.documents.mine.kind = "diagram";
      g.facts.documents.brand.kind = "diagram";
    },
    "another document": (g) => {
      g.facts.sourceRuns.b3.documentId = "shared";
    },
    "another revision": (g) => {
      g.facts.sourceRuns.b3.revisionId = "t2";
    },
    "a first release of another document": (g) => {
      g.facts.sourceRuns.b3.publicationId = "p7";
    },
    "a first release that was not loaded": (g) => {
      g.facts.sourceRuns.b3.publicationId = "b0";
    },
    "no first release": (g) => {
      g.facts.sourceRuns.b3.publicationId = null;
    },
    "access to the design withdrawn": (g) => {
      g.facts.documents.brand.folderId = "restricted";
    },
    "the design in the Trash": (g) => {
      g.facts.documents.brand.deletedAt = NOW;
    },
  };
  for (const [what, change] of Object.entries(changes)) {
    const g = designReleases();
    change(g);
    assert.equal(read(g).allowed, false, what);
  }
});
test("DG-573: a decided proposal's base counts by the document its record names", () => {
  const read = (f) =>
    run(f, "publication.read", { kind: "publication", id: "p8" });
  const f = fixture();
  delete f.facts.publications.p7;
  denied(read(f));
  f.facts.proposals.q8.expectedPublicationDocumentId = "shared";
  allowed(read(f));
  f.facts.proposals.q8.expectedPublicationDocumentId = "component";
  denied(read(f));
});

/**
 * DG-542 C2: a whiteboard's own copy is decided on the board's head, which its copier must read
 * directly, with the destination rules of a publication copy and the same read check of
 * everything the head pins.
 */
test("copy.create of a whiteboard: the head its copier reads, into their own Personal area", () => {
  const board = () => {
    const f = fixture();
    f.facts.documents.shared.kind = "whiteboard";
    // Alice writes in the team folder, so she reads its shared drafts.
    f.facts.grants.team = f.facts.grants.team.map((g) =>
      g.principal.objectId === "entra-alice"
        ? f.grant("alice", "contributor")
        : g,
    );
    return f;
  };
  const head = { kind: "document", id: "shared", revisionId: "draft" };
  const into = (destinationFolderId = "alice-personal", extra = {}) => ({
    authorId: "alice",
    destinationFolderId,
    ...extra,
  });
  allowed(run(board(), "copy.create", head, "alice", into()));
  allowed(run(board(), "copy.create", head, "alice", into("alice-projects")));
  // Only the head, and only of a whiteboard.
  denied(
    run(board(), "copy.create", d("shared", "r8"), "alice", into()),
    "invalid-scope",
  );
  const diagram = board();
  diagram.facts.documents.shared.kind = "diagram";
  denied(run(diagram, "copy.create", head, "alice", into()), "invalid-scope");
  // The copier's own Personal area, as the copier, never a design draft.
  denied(run(board(), "copy.create", head, "alice", into("team")), "forbidden");
  denied(
    run(board(), "copy.create", head, "alice", { ...into(), authorId: "bob" }),
    "forbidden",
  );
  denied(
    run(
      board(),
      "copy.create",
      head,
      "alice",
      into(undefined, { designDraft: true }),
    ),
    "forbidden",
  );
  // A reader of the publication alone does not read the head: she copies the publication.
  const reader = board();
  reader.facts.grants.team = fixture().facts.grants.team;
  denied(run(reader, "copy.create", head, "alice", into()), "forbidden");
  // Bob writes in the team folder but has no Personal area of his own here.
  denied(
    run(board(), "copy.create", head, "bob", { ...into(), authorId: "bob" }),
    "forbidden",
  );
  // Whatever the head pins and its copier may not read refuses the copy.
  const pinned = board();
  pinned.facts.revisions.draft.dependencies = [pinned.pin("component", "c1")];
  allowed(run(pinned, "copy.create", head, "alice", into()));
  pinned.facts.documents.component.folderId = "restricted";
  denied(run(pinned, "copy.create", head, "alice", into()));
});

// DG-584: table.rows.write decides by the table's own `rows.change`. On the
// team folder dana is the folder owner, bob a contributor, alice a reader;
// the table's head is its published revision, so a reader reads it.
test("table.rows.write: each rows.change value allows exactly its roles", () => {
  const table = () => {
    const f = fixture();
    f.facts.documents.shared = {
      ...f.facts.documents.shared,
      kind: "table",
      headRevisionId: "r8",
    };
    return f;
  };
  const decide = (actor, rows, ownRows) =>
    run(table(), "table.rows.write", d(), actor, {
      rows,
      ...(ownRows === undefined ? {} : { ownRows }),
    }).allowed;
  const expect = {
    owners: { dana: true, bob: false, alice: false },
    contributors: { dana: true, bob: true, alice: false },
    readers: { dana: true, bob: true, alice: true },
    chosen: { dana: true, bob: false, alice: true },
  };
  for (const [change, roles] of Object.entries(expect))
    for (const [actor, allow] of Object.entries(roles))
      assert.equal(
        decide(actor, { change, people: ["alice"] }),
        allow,
        `${change}: ${actor}`,
      );
  // Unset is contributors.
  assert.equal(decide("bob", {}), true);
  assert.equal(decide("alice", {}), false);
  // own: true holds those below owner level to their own rows; the folder
  // owner writes every row.
  const own = { change: "contributors", own: true };
  assert.equal(decide("bob", own, false), false);
  assert.equal(decide("bob", own), false);
  assert.equal(decide("bob", own, true), true);
  assert.equal(decide("alice", own, true), false);
  assert.equal(decide("dana", own, false), true);
  denied(
    run(table(), "table.rows.write", d(), "bob", {
      rows: { change: "everyone" },
    }),
    "invalid-scope",
  );
});
/**
 * The fixture's `shared`, a document of Carol's, with a chart (`figure`) that
 * has a table (`data`): each has the folder, the owner, the visibility and
 * the author of the one above it, as the database keeps them (DG-593).
 */
const chain = (change = {}) => {
  const f = fixture(),
    { documents, revisions } = f.facts;
  Object.assign(documents.shared, { kind: "doc", ...change });
  const inside = (id, kind, parentDocumentId, headRevisionId) => {
    documents[id] = {
      ...structuredClone(documents.shared),
      id,
      kind,
      parentDocumentId,
      headRevisionId,
      publicationId: null,
    };
    revisions[headRevisionId] = {
      ...structuredClone(revisions.draft),
      id: headRevisionId,
      documentId: id,
      dependencies: [],
      assetIds: [],
      reviewBasePublicationId: null,
    };
    f.facts.history[id] = [headRevisionId];
    f.facts.publicationHistory[id] = [];
  };
  inside("figure", "chart", "shared", "figure-1");
  inside("data", "table", "figure", "data-1");
  return f;
};
const DATA = d("data", "data-1");
const FIGURE = d("figure", "figure-1");
const takes = (f, who, downloadAllowed) =>
  run(f, "table.download", DATA, who, { downloadAllowed });
const sets = (f, who, resource) =>
  run(f, "table.download.manage", resource, who);
const coOwner = (f, who, id) => {
  f.facts.assetGrants = {
    [id]: [
      {
        id: "g",
        role: "co-owner",
        principal: {
          tenantId: "T",
          type: "user",
          objectId: f.actors[who].objectId,
        },
      },
    ],
  };
  return f;
};

test("DG-591 the table of a document's chart: downloads follow the document", () => {
  const f = chain();
  // Bob may open it: the switch decides. Dana owns the folder.
  allowed(takes(f, "bob", true));
  denied(takes(f, "bob", false), "forbidden");
  allowed(takes(f, "dana", false));
  allowed(takes(chain({ ownerId: "bob" }), "bob", false));
  denied(takes(f, "restricted-owner", true));
  // A Co-owner of the document is one of its table; a grant below it counts for nothing.
  allowed(takes(coOwner(chain(), "bob", "shared"), "bob", false));
  for (const id of ["figure", "data"]) {
    denied(takes(coOwner(chain(), "bob", id), "bob", false), "forbidden");
    denied(
      takes(coOwner(chain(), "restricted-owner", id), "restricted-owner", true),
    );
  }
});

test("DG-591 the switch is set on the document, not on its chart or the chart's table", () => {
  const f = chain();
  for (const who of ["carol", "dana"]) {
    allowed(sets(f, who, d()));
    for (const resource of [FIGURE, DATA])
      denied(sets(f, who, resource), "owned-by-parent");
  }
  for (const resource of [d(), FIGURE, DATA])
    denied(sets(f, "bob", resource), "forbidden");
  const shared = coOwner(chain(), "bob", "shared");
  allowed(sets(shared, "bob", d()));
  denied(sets(shared, "bob", DATA), "owned-by-parent");
  denied(sets(coOwner(chain(), "bob", "data"), "bob", DATA), "forbidden");
  // A chart of the library has the switch for its table.
  const library = chain();
  library.facts.documents.figure.parentDocumentId = null;
  allowed(sets(library, "dana", FIGURE));
  denied(sets(library, "dana", DATA), "owned-by-parent");
});

test("DG-591 the table of a chart in a private document is its author's alone", () => {
  const f = chain({ visibility: "private", authorId: "bob", ownerId: "bob" });
  allowed(takes(f, "bob", false));
  denied(takes(f, "dana", true));
  denied(sets(f, "bob", DATA), "owned-by-parent");
  denied(sets(f, "dana", DATA));
});

/** DG-590: `shared` is a form published as p8 (draft above it), `table` its table elsewhere. */
const formFixture = (role = null, principal = {}) => {
  const f = fixture();
  const { documents, revisions, history, publicationHistory, assetGrants } =
    f.facts;
  documents.shared.kind = "form";
  for (const id of ["r7", "r8"])
    Object.assign(revisions[id], { dependencies: [], assetIds: [] });
  documents.table = {
    ...documents.shared,
    id: "table",
    kind: "table",
    folderId: "restricted",
    ownerId: "restricted-owner",
    authorId: "restricted-owner",
    headRevisionId: "table-1",
    publicationId: null,
  };
  revisions["table-1"] = {
    ...structuredClone(revisions.draft),
    id: "table-1",
    documentId: "table",
    reviewBasePublicationId: null,
  };
  history.table = ["table-1"];
  publicationHistory.table = [];
  assetGrants.table = [];
  // Erin has no right in the folder; she is named on the form alone.
  if (role)
    assetGrants.shared = [
      {
        id: "g",
        role,
        principal: {
          tenantId: "T",
          type: "user",
          objectId: f.actors.erin.objectId,
          ...principal,
        },
      },
    ];
  return f;
};
const answers = (f, who, publicationId) =>
  run(f, "form.answer", d("shared", "draft"), who, { publicationId });

test("DG-590 form.answer: readers of the publication and people named on the form", () => {
  const f = formFixture();
  for (const who of ["alice", "bob", "carol", "dana"])
    allowed(answers(f, who, "p8"));
  denied(answers(f, "restricted-owner", "p8"), "forbidden");
  denied(answers(f, "erin", "p8"), "forbidden");
  // Sent to chosen people: a right in the folder is no invitation, its owner's neither.
  for (const who of ["alice", "bob", "carol", "dana", "erin"])
    denied(answers(f, who, null), "forbidden");
  for (const role of ["reader", "contributor", "co-owner"])
    for (const publicationId of [null, "p8"])
      allowed(answers(formFixture(role), "erin", publicationId));
  // A group by name counts; everyone signed in is nobody by name.
  const group = formFixture("reader", { type: "group", objectId: "staff" });
  denied(answers(group, "erin", null), "forbidden");
  group.actors.erin.groupIds = ["staff"];
  allowed(answers(group, "erin", null));
  const everyone = { type: "everyone-signed-in", objectId: "T" };
  denied(answers(formFixture("reader", everyone), "erin", null), "forbidden");
});

test("DG-590 form.answer needs the stored publication, a shared form, and a form", () => {
  const named = formFixture("reader");
  for (const operation of [{}, { publicationId: "" }, { publicationId: 1 }])
    denied(
      run(named, "form.answer", d("shared", "draft"), "erin", operation),
      "invalid-scope",
    );
  // An earlier publication is not the one the form is out with.
  denied(answers(formFixture(), "alice", "p7"), "invalid-scope");
  const draft = formFixture("reader");
  draft.facts.documents.shared.visibility = "private";
  denied(answers(draft, "erin", null), "forbidden");
  // Nor through the publication, for somebody who reads it.
  allowed(answers(formFixture(), "alice", "p8"));
  denied(answers(draft, "alice", "p8"), "forbidden");
  const other = formFixture("reader");
  other.facts.documents.shared.kind = "table";
  denied(answers(other, "erin", null), "invalid-scope");
  const trash = formFixture("reader");
  trash.facts.documents.shared.deletedAt = NOW;
  denied(answers(trash, "erin", null));
});

test("DG-590 form.answers.read is decided on the table, and answering gives nothing there", () => {
  const f = formFixture("co-owner");
  const TABLE = d("table", "table-1");
  allowed(run(f, "form.answers.read", TABLE, "restricted-owner"));
  for (const who of ["alice", "bob", "carol", "dana", "erin"])
    for (const action of [
      "form.answers.read",
      "document.read",
      "history.read",
      "document.write",
    ])
      denied(run(f, action, TABLE, who), "forbidden");
  denied(
    run(f, "form.answers.read", d("shared", "draft"), "erin"),
    "invalid-scope",
  );
});

test("DG-590 form.answers.read: a publication of the table never opens the answers", () => {
  const f = fixture();
  f.facts.documents.shared.kind = "table";
  for (const id of ["r7", "r8"])
    Object.assign(f.facts.revisions[id], { dependencies: [], assetIds: [] });
  // Everybody signed in reads what is published; only the folder's readers read the head.
  f.facts.documents.shared.folderId = "public";
  const P8 = { kind: "publication", id: "p8" };
  allowed(run(f, "publication.read", P8, "restricted-owner"));
  for (const revision of ["draft", "r8"])
    denied(
      run(f, "form.answers.read", d("shared", revision), "restricted-owner"),
    );
  const team = fixture();
  team.facts.documents.shared.kind = "table";
  for (const publicationId of ["p8", "p7", null])
    denied(
      run(team, "form.answers.read", d(), "bob", { publicationId }),
      "invalid-scope",
    );
});

test("DG-590 a form's text is for whoever may change it; a list still names the form", () => {
  const P8 = { kind: "publication", id: "p8" },
    HEAD = d("shared", "draft"),
    R8 = d("shared", "r8"),
    card = { identityOnly: true };
  const reads = (f, who, head) => {
    denied(run(f, "document.read", head, who), "forbidden");
    denied(run(f, "history.read", head, who), "forbidden");
    denied(
      run(f, "export.create", head, who, { acknowledgeUngoverned: true }),
      "forbidden",
    );
    allowed(run(f, "document.read", head, who, card));
    // Only the two reads a list makes take the flag.
    denied(run(f, "history.read", head, who, card), "invalid-scope");
  };
  const f = formFixture("reader");
  reads(f, "erin", HEAD);
  reads(f, "alice", R8);
  denied(run(f, "publication.read", P8, "alice"), "forbidden");
  allowed(run(f, "publication.read", P8, "alice", card));
  denied(
    run(f, "history.read", R8, "alice", {
      view: "publication",
      publicationId: "p8",
    }),
    "forbidden",
  );
  denied(
    run(f, "copy.create", P8, "alice", {
      authorId: "alice",
      destinationFolderId: "alice-personal",
    }),
    "forbidden",
  );
  // The flag opens nothing: no right, no card.
  denied(run(f, "document.read", HEAD, "restricted-owner", card), "forbidden");
  // Contributor, folder owner, and a named Contributor read it.
  for (const who of ["bob", "dana"]) {
    allowed(run(f, "history.read", HEAD, who));
    allowed(run(f, "publication.read", P8, who));
  }
  allowed(run(formFixture("contributor"), "history.read", HEAD, "erin"));
  // Its owner reads what is published, as a reader of the folder does today.
  allowed(run(f, "publication.read", P8, "carol"));
  // Any other kind answers as before, with the flag and without it.
  const diagram = fixture();
  for (const operation of [{}, card])
    allowed(run(diagram, "publication.read", P8, "alice", operation));
});
