// DG-320 (RS-27 concept §2.1 and §2.3): the Design area is a curated root
// like Public and Catalog, with three fixed sections. Everyone signed in
// reads it; administrators own it; a person an administrator names as a
// co-owner of the Design root owns the whole area, and one named on a
// section owns only that section. Only an administrator changes the grants
// of the root and the sections.
import test from "node:test";
import assert from "node:assert/strict";
import {
  designAreaViewer,
  evaluatePolicy,
  storedFolderRole,
} from "../../server/managed/policy.mjs";
import {
  DESIGN_AREA_CHILDREN,
  DESIGN_ROOT_SLOT,
  DESIGN_SECTION_SLOTS,
  curatedRootSlot,
  designSlot,
} from "../../server/managed/area-slots.mjs";
import { fixture, NOW, deepFreeze } from "./managed-policy-fixtures.mjs";
import {
  personalAdapter,
  personalRoutes,
} from "../../server/managed/routes/personal.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const EVERYONE = {
  principal: { tenantId: "T", type: "everyone-signed-in", objectId: "T" },
  role: "reader",
};
const admin = (f, id = "erin") => ({
  tenantId: "T",
  subjectId: id,
  objectId: f.actors[id].objectId,
  identityVersion: f.actors[id].identityVersion,
  administrator: true,
  complete: true,
  source: "administrator-group",
  verifiedAt: NOW - 10,
  expiresAt: NOW + 1000,
});
/**
 * The Design root (dana's first visit as an administrator made it: dana is
 * its owner of record through the marked provisioning grant, migration 081;
 * bob is a whole-area design owner), its three sections (dana's provisioning
 * grant again; carol a design owner of Themes alone), and Brand, an ordinary
 * folder below Themes with no grant of its own beyond dana's.
 */
function designFixture() {
  const f = fixture();
  const base = f.facts.folders["public-team"];
  const add = (id, parentId, ownerIds, extra = {}) => {
    f.facts.folders[id] = { ...base, id, parentId, ownerIds, ...extra };
    f.facts.grants[id] = ownerIds.map((who) => ({
      ...f.grant(who, "folder-owner"),
      ...(who === "dana" && extra.slot && { provisioned: true }),
    }));
    f.facts.personalAreas[id] = null;
  };
  add("design", null, ["dana", "bob"], {
    accessMode: "restricted",
    slot: "design-root",
  });
  f.facts.grants.design.push(EVERYONE);
  add("design-themes", "design", ["dana", "carol"], { slot: "design-themes" });
  add("design-stories", "design", ["dana"], { slot: "design-stories" });
  add("design-documents", "design", ["dana"], { slot: "design-documents" });
  add("design-brand", "design-themes", ["dana"]);
  return f;
}
const run = (f, action, resource, actor, operation = {}) =>
  evaluatePolicy({
    actor: f.actors[actor],
    facts: f.facts,
    now: NOW,
    action,
    resource:
      typeof resource === "string"
        ? { kind: "folder", id: resource }
        : resource,
    operation,
  });
const allowed = (decision) =>
  assert.equal(decision.allowed, true, decision.code);
const denied = (decision, code = "forbidden") => {
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, code);
};
const CREATE = { contentValidated: true };
const ALL = [
  "design",
  "design-themes",
  "design-stories",
  "design-documents",
  "design-brand",
];

test("the Design root is a curated root with three fixed sections", () => {
  assert.equal(DESIGN_ROOT_SLOT, "design-root");
  assert.equal(curatedRootSlot("design-root"), true);
  assert.deepEqual(DESIGN_AREA_CHILDREN, {
    "design-themes": "Themes",
    "design-stories": "Story designs",
    "design-documents": "Document designs",
  });
  assert.deepEqual(DESIGN_SECTION_SLOTS, Object.keys(DESIGN_AREA_CHILDREN));
  assert.ok(Object.isFrozen(DESIGN_AREA_CHILDREN));
  for (const slot of ["design-root", ...DESIGN_SECTION_SLOTS])
    assert.equal(designSlot(slot), true, slot);
  for (const slot of ["public-root", "catalog-root", "design-artwork", null])
    assert.equal(designSlot(slot), false, String(slot));
  for (const slot of DESIGN_SECTION_SLOTS)
    assert.equal(curatedRootSlot(slot), false, slot);
});

test("everyone signed in reads the whole Design area and writes nothing", () => {
  const f = designFixture();
  deepFreeze(f.facts);
  for (const id of ALL) {
    allowed(run(f, "folder.read", id, "alice"));
    denied(run(f, "document.create", id, "alice", CREATE));
  }
});

test("a whole-area design owner writes in every section and below", () => {
  const f = designFixture();
  deepFreeze(f.facts);
  for (const id of ALL) allowed(run(f, "document.create", id, "bob", CREATE));
});

test("a per-section design owner writes only in that section", () => {
  const f = designFixture();
  deepFreeze(f.facts);
  for (const id of ["design-themes", "design-brand"])
    allowed(run(f, "document.create", id, "carol", CREATE));
  for (const id of ["design", "design-stories", "design-documents"]) {
    allowed(run(f, "folder.read", id, "carol"));
    denied(run(f, "document.create", id, "carol", CREATE));
  }
});

test("opening the area names nobody: the provisioning owner of record is no design owner", () => {
  // Dana opened the area as an administrator and has since left the
  // administrators group: her marked grants on the root and the sections
  // leave her a reader there, and her own unmarked grant on Brand (an
  // ordinary folder) still owns Brand alone.
  const SLOTS = ALL.filter((id) => id !== "design-brand");
  const f = designFixture();
  deepFreeze(f.facts);
  for (const id of SLOTS) {
    allowed(run(f, "folder.read", id, "dana"));
    denied(run(f, "document.create", id, "dana", CREATE));
    denied(
      run(f, "folder.create", id, "dana", {
        accessMode: "inherited",
        ownerIds: ["dana"],
        grants: [f.grant("dana", "folder-owner")],
      }),
    );
    const stored = storedFolderRole({
      actor: f.actors.alice,
      facts: f.facts,
      now: NOW,
      folderId: id,
      objectId: f.actors.dana.objectId,
    });
    assert.equal(stored.allowed, true, stored.code);
    assert.equal(stored.role, "reader", id);
  }
  allowed(run(f, "document.create", "design-brand", "dana", CREATE));
  // The mark alone decides: the same grant unmarked (an administrator
  // removed dana and named her again) is a whole-area design owner.
  const named = designFixture();
  named.facts.grants.design = named.facts.grants.design.map((g) => {
    const { provisioned, ...rest } = g;
    void provisioned;
    return rest;
  });
  deepFreeze(named.facts);
  allowed(run(named, "document.create", "design-stories", "dana", CREATE));
  // With administrator evidence dana writes everywhere, as every
  // administrator does: as an administrator, not as a design owner.
  const asAdmin = designFixture();
  asAdmin.facts.administrator = admin(asAdmin, "dana");
  deepFreeze(asAdmin.facts);
  for (const id of SLOTS)
    allowed(run(asAdmin, "document.create", id, "dana", CREATE));
});

test("the area works with no design owner at all", () => {
  // An administrator removed bob and carol: only the owner of record is left.
  const withoutOwners = () => {
    const f = designFixture();
    f.facts.folders.design.ownerIds = ["dana"];
    f.facts.grants.design = f.facts.grants.design.filter(
      (g) => g.principal.objectId !== f.actors.bob.objectId,
    );
    f.facts.folders["design-themes"].ownerIds = ["dana"];
    f.facts.grants["design-themes"] = f.facts.grants["design-themes"].filter(
      (g) => g.principal.objectId !== f.actors.carol.objectId,
    );
    return f;
  };
  const f = withoutOwners();
  deepFreeze(f.facts);
  for (const who of ["alice", "bob", "carol", "dana"])
    for (const id of ALL.filter((id) => id !== "design-brand")) {
      allowed(run(f, "folder.read", id, who));
      denied(run(f, "document.create", id, who, CREATE));
    }
  // An administrator still writes everywhere and names the next owner.
  const a = withoutOwners();
  a.facts.administrator = admin(a);
  deepFreeze(a.facts);
  for (const id of ALL) allowed(run(a, "document.create", id, "erin", CREATE));
  allowed(
    run(a, "folder.manage", "design", "erin", {
      accessMode: "restricted",
      ownerIds: ["dana", "alice"],
      grants: [
        a.grant("dana", "folder-owner"),
        a.grant("alice", "folder-owner"),
        EVERYONE,
      ],
    }),
  );
});

test("a provisioning mark anywhere but a person's grant on a Design slot fails closed", () => {
  for (const [folder, grant] of [
    // On an ordinary folder below a section.
    [
      "design-brand",
      (f) => ({ ...f.grant("dana", "folder-owner"), provisioned: true }),
    ],
    // On a group grant of the Design root.
    [
      "design",
      () => ({
        principal: { tenantId: "T", type: "group", objectId: "g-design" },
        role: "reader",
        provisioned: true,
      }),
    ],
    // Not a boolean.
    ["design", (f) => ({ ...f.grant("alice", "reader"), provisioned: "yes" })],
    // On a Public folder.
    ["public", (f) => ({ ...f.grant("alice", "reader"), provisioned: true })],
  ]) {
    const f = designFixture();
    f.facts.grants[folder] = [...f.facts.grants[folder], grant(f)];
    deepFreeze(f.facts);
    denied(run(f, "folder.read", folder, "alice"), "policy-unavailable");
  }
});

test("a group or contributor grant on the Design root gives nobody more than reading", () => {
  const f = designFixture();
  f.facts.grants.design.push(f.grant("alice", "contributor"));
  deepFreeze(f.facts);
  for (const id of ALL) {
    allowed(run(f, "folder.read", id, "alice"));
    denied(run(f, "document.create", id, "alice", CREATE));
  }
});

test("only an administrator changes the grants of the Design root and its sections", () => {
  const f = designFixture();
  const section = (id, owners) => ({
    accessMode: "inherited",
    ownerIds: owners,
    grants: owners.map((who) => f.grant(who, "folder-owner")),
  });
  const naming = section("design-stories", ["dana", "carol"]);
  // Bob owns the whole area, yet he may not name another design owner.
  denied(run(f, "folder.manage", "design-stories", "bob", naming));
  denied(
    run(f, "folder.manage", "design", "bob", {
      accessMode: "restricted",
      ownerIds: ["dana", "bob", "carol"],
      grants: [
        ...["dana", "bob", "carol"].map((who) => f.grant(who, "folder-owner")),
        EVERYONE,
      ],
    }),
  );
  // An ordinary folder below a section stays its owners' to manage.
  allowed(
    run(
      f,
      "folder.manage",
      "design-brand",
      "bob",
      section("design-brand", ["dana", "bob"]),
    ),
  );
  f.facts.administrator = admin(f);
  deepFreeze(f.facts);
  allowed(run(f, "folder.manage", "design-stories", "erin", naming));
});

test("the Design sections are created only below the Design root, the root only by an administrator", () => {
  const f = designFixture();
  const operation = (slot) => ({
    accessMode: "inherited",
    ownerIds: ["erin"],
    grants: [f.grant("erin", "folder-owner")],
    slot,
  });
  const root = {
    accessMode: "restricted",
    ownerIds: ["erin"],
    grants: [f.grant("erin", "folder-owner"), EVERYONE],
  };
  denied(
    run(f, "folder.create", { kind: "design-root" }, "erin", root),
    "gate-closed",
  );
  // A whole-area design owner owns the root, yet only an administrator
  // provisions a section there (fix round 1, N1).
  const byBob = (slot) => ({
    accessMode: "inherited",
    ownerIds: ["bob"],
    grants: [f.grant("bob", "folder-owner")],
    slot,
  });
  for (const slot of DESIGN_SECTION_SLOTS)
    denied(run(f, "folder.create", "design", "bob", byBob(slot)));
  f.facts.administrator = admin(f);
  deepFreeze(f.facts);
  allowed(run(f, "folder.create", { kind: "design-root" }, "erin", root));
  for (const slot of DESIGN_SECTION_SLOTS) {
    allowed(run(f, "folder.create", "design", "erin", operation(slot)));
    denied(run(f, "folder.create", "public", "erin", operation(slot)));
    denied(run(f, "folder.create", "design-themes", "erin", operation(slot)));
  }
});

test("the Design area route provisions on the first page only and swallows a non-administrator's refusal", async () => {
  const calls = [];
  const services = (withDesign) => ({
    folderServices: {
      async ensurePersonalArea() {},
      async ensurePublicArea() {},
      ...(withDesign && {
        async ensureDesignArea(input) {
          calls.push(["ensure-design", input.actor.id, typeof input.requestId]);
          if (input.actor.id === "a") throw new StoreError("forbidden");
          if (input.actor.id === "down") throw new StoreError("unavailable");
          return { value: { id: "design" }, children: {} };
        },
      }),
    },
    readServices: {
      async personal() {},
      async shared() {},
      async public() {},
      ...(withDesign && {
        async designArea(input) {
          calls.push(["design", input.actor.id, input.position, input.limit]);
          return { root: {}, items: [] };
        },
      }),
    },
    pagination: { begin() {}, page() {} },
    tenantId: "T",
  });
  const adapter = personalAdapter(services(true));
  await adapter.designArea({ actor: { id: "a" }, position: null, limit: 3 });
  await adapter.designArea({
    actor: { id: "admin" },
    position: null,
    limit: 3,
  });
  await adapter.designArea({ actor: { id: "admin" }, position: "q", limit: 3 });
  await assert.rejects(
    adapter.designArea({ actor: { id: "down" }, position: null, limit: 3 }),
    { code: "unavailable" },
  );
  assert.deepEqual(calls, [
    ["ensure-design", "a", "string"],
    ["design", "a", null, 3],
    ["ensure-design", "admin", "string"],
    ["design", "admin", null, 3],
    ["design", "admin", "q", 3],
    ["ensure-design", "down", "string"],
  ]);
  // A composition without the Design area's services answers 503.
  await assert.rejects(
    personalAdapter(services(false)).designArea({
      actor: { id: "a" },
      position: null,
      limit: 3,
    }),
    { code: "unavailable" },
  );
  const route = personalRoutes.find((r) => r.name === "design-area-get");
  assert.equal(`${route?.method} ${route?.path}`, "GET /api/v1/design-area");
});

// DG-325: the Design area page offers "New draft" only where the caller may change things and
// "Set as default" only to an administrator; the page's viewer hint says which, and names each
// section's design owners for the "Only design owners can change this" notice.
test("the Design area viewer names who may change which section", () => {
  const f = designFixture();
  deepFreeze(f.facts);
  const sections = ["design-themes", "design-stories", "design-documents"];
  const view = (who, facts = f.facts) =>
    designAreaViewer({
      actor: f.actors[who],
      facts,
      now: NOW,
      sectionIds: sections,
    });
  const reader = view("alice");
  assert.equal(reader.allowed, true);
  assert.equal(reader.administrator, false);
  assert.deepEqual(reader.changes, []);
  const objectId = (who) => f.actors[who].objectId;
  // bob owns the whole area through the root; carol only Themes; dana's provisioning grant
  // names nobody.
  assert.deepEqual(reader.owners, {
    "design-themes": [objectId("bob"), objectId("carol")].sort(),
    "design-stories": [objectId("bob")],
    "design-documents": [objectId("bob")],
  });
  assert.deepEqual(view("bob").changes, sections);
  assert.deepEqual(view("carol").changes, ["design-themes"]);
  assert.equal(view("carol").administrator, false);
  assert.deepEqual(view("dana").changes, []);
  const withAdmin = structuredClone(f.facts);
  withAdmin.administrator = admin(f);
  const erin = view("erin", withAdmin);
  assert.equal(erin.administrator, true);
  assert.deepEqual(erin.changes, sections);
});

/**
 * A proposal for `shared` once it lies in `folderId`, owned of record by `ownerId`. The fixture's
 * `self` proposal (author carol, submitted, against `p8`) is the proposal under review.
 */
function designProposal(folderId, ownerId) {
  const f = designFixture();
  f.facts.documents.shared.folderId = folderId;
  f.facts.documents.shared.ownerId = ownerId;
  return f;
}
const APPROVE = { kind: "proposal", id: "self" };

test("DG-326: a design owner approves a proposal in their section, also their own", () => {
  const f = designProposal("design-themes", "dana");
  allowed(run(f, "publication.approve", APPROVE, "carol"));
  allowed(run(f, "publication.approve", APPROVE, "bob"));
});

test("DG-326: a reader cannot approve, and the design's owner of record is no reviewer", () => {
  const f = designProposal("design-themes", "alice");
  denied(run(f, "publication.approve", APPROVE, "alice"));
  denied(run(f, "publication.approve", APPROVE, "dana"));
  const stories = designProposal("design-stories", "carol");
  denied(run(stories, "publication.approve", APPROVE, "carol"));
  const decision = run(stories, "proposal.decide", APPROVE, "carol", {
    decision: "reject",
  });
  denied(decision);
  allowed(run(stories, "publication.approve", APPROVE, "bob"));
});

test("DG-326: an assigned owner outside the Design area still reviews", () => {
  const f = fixture();
  denied(run(f, "proposal.read", APPROVE, "alice", { reviewer: true }));
  f.facts.documents.shared.ownerId = "alice";
  const decision = run(f, "proposal.read", APPROVE, "alice", {
    reviewer: true,
  });
  allowed(decision);
});

const PERSONAL = { authorId: "alice", destinationFolderId: "alice-home" };
const DRAFT = { publication: { kind: "publication", id: "p8" } };

function draftFixture(folderId) {
  const f = designProposal(folderId, "dana");
  const base = f.facts.folders["public-team"];
  for (const [id, owner] of [
    ["alice-home", "alice"],
    ["bob-home", "bob"],
    ["carol-home", "carol"],
    ["erin-home", "erin"],
  ]) {
    f.facts.folders[id] = {
      ...base,
      id,
      parentId: null,
      slot: null,
      accessMode: "restricted",
      ownerIds: [owner],
      personalOwnerId: owner,
    };
    f.facts.grants[id] = [f.grant(owner, "folder-owner")];
    f.facts.personalAreas[id] = owner;
  }
  return f;
}
const draftBy = (f, who, designDraft = true) =>
  run(f, "copy.create", DRAFT.publication, who, {
    ...PERSONAL,
    authorId: who,
    destinationFolderId: `${who}-home`,
    ...(designDraft ? { designDraft } : {}),
  });

test("DG-326: a draft of a design only by whoever may change its section", () => {
  const f = draftFixture("design-themes");
  allowed(draftBy(f, "carol"));
  allowed(draftBy(f, "bob"));
  denied(draftBy(f, "alice"));
  const stories = draftFixture("design-stories");
  denied(draftBy(stories, "carol"));
  allowed(draftBy(stories, "bob"));
});

test("DG-326: an administrator drafts everywhere", () => {
  for (const section of [
    "design-themes",
    "design-stories",
    "design-documents",
  ]) {
    const f = draftFixture(section);
    f.facts.administrator = admin(f);
    // The fixture's publication depends on a part of the team folder.
    f.facts.grants.team.push(f.grant("erin", "reader"));
    allowed(draftBy(f, "erin"));
  }
});

test("DG-326: an ordinary copy of a design stays open to every reader", () => {
  const f = draftFixture("design-themes");
  allowed(draftBy(f, "alice", false));
});

test("DG-326: nothing outside the Design area is drafted", () => {
  const f = draftFixture("public-team");
  denied(draftBy(f, "carol"));
});

/**
 * DG-611 (owner decision 2026-12-19, RS-50): a theme package `shared` in `folderId`, owned of
 * record by `ownerId`; the `self` proposal, authored by `authorId`, changes members in
 * `memberFolderIds`.
 */
function packageProposal(folderId, ownerId, authorId, memberFolderIds) {
  const f = designProposal(folderId, ownerId);
  f.facts.documents.shared.kind = "design-package";
  f.facts.proposals.self.authorId = authorId;
  f.facts.revisions[f.facts.proposals.self.submittedRevisionId].actorId =
    authorId;
  f.facts.proposals.self.memberFolderIds = memberFolderIds;
  return f;
}

test("DG-611: an editor of a folder design system publishes their own version without review", () => {
  // bob is a contributor of the team folder; the package and its member lie there.
  const f = packageProposal("team", "dana", "bob", ["team"]);
  allowed(run(f, "publication.approve", APPROVE, "bob"));
  // The folder's owner too, and the owner of record of a package with no member change.
  allowed(run(f, "publication.approve", APPROVE, "dana"));
  const label = packageProposal("team", "dana", "dana", []);
  allowed(run(label, "publication.approve", APPROVE, "dana"));
  allowed(run(label, "publication.approve", APPROVE, "bob"));
});

test("DG-611: a reader of a folder design system cannot approve its version", () => {
  const f = packageProposal("team", "dana", "alice", ["team"]);
  denied(run(f, "publication.approve", APPROVE, "alice"));
  denied(run(f, "publication.approve", APPROVE, "carol"));
});

test("DG-611: an official package keeps review; an editor there is refused self-approval", () => {
  // A contributor grant on a Design section counts for no more than reading.
  const f = packageProposal("design-themes", "dana", "alice", [
    "design-themes",
  ]);
  f.facts.grants["design-themes"].push(f.grant("alice", "contributor"));
  denied(run(f, "publication.approve", APPROVE, "alice"));
  // The design owners review it exactly as before.
  allowed(run(f, "publication.approve", APPROVE, "carol"));
  allowed(run(f, "publication.approve", APPROVE, "bob"));
  // A team folder's editor whose package has a member in the Design area is refused.
  const mixed = packageProposal("team", "dana", "bob", [
    "team",
    "design-themes",
  ]);
  denied(run(mixed, "publication.approve", APPROVE, "bob"));
  denied(run(mixed, "publication.approve", APPROVE, "dana"));
  // A package or member in the Public area keeps review.
  const pub = packageProposal("public-team", "dana", "bob", ["public-team"]);
  denied(run(pub, "publication.approve", APPROVE, "bob"));
});
