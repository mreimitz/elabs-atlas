import test from "node:test";
import assert from "node:assert/strict";
import {
  draftAccess,
  effectiveFolderAccess,
  evaluatePolicy,
} from "../../server/managed/policy.mjs";
import { personalAdapter } from "../../server/managed/routes/personal.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

// DG-75 owner decision (batch 5): Personal and Shared areas. Pure policy
// fixtures; the PostgreSQL behaviour is in
// scripts/integration/managed-personal-areas.test.mjs.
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
  if (code) assert.equal(decision.code, code, JSON.stringify(decision));
};
const PERSONAL = { kind: "personal-root" };
const own = (f, id) => ({
  accessMode: "restricted",
  ownerIds: [id],
  grants: [f.grant(id, "folder-owner")],
});
const folder = (id) => ({ kind: "folder", id });
const administrator = (f, id = "erin") => ({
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
/** Bob becomes co-owner of Alice's Personal root. */
function coOwned() {
  const f = fixture();
  f.facts.folders["alice-personal"].ownerIds = ["alice", "bob"];
  f.facts.grants["alice-personal"].push(f.grant("bob", "folder-owner"));
  return f;
}

test("Personal root: only the actor's own, owned by the actor alone", () => {
  const f = fixture();
  for (const actor of ["alice", "bob", "dana", "erin"])
    allowed(run(f, "folder.create", PERSONAL, actor, own(f, actor)));
  // Someone else's area, extra owners or grants, or an inherited root.
  denied(
    run(f, "folder.create", PERSONAL, "bob", own(f, "alice")),
    "forbidden",
  );
  denied(
    run(f, "folder.create", PERSONAL, "bob", {
      ...own(f, "bob"),
      ownerIds: ["bob", "alice"],
      grants: [
        f.grant("bob", "folder-owner"),
        f.grant("alice", "folder-owner"),
      ],
    }),
    "forbidden",
  );
  denied(
    run(f, "folder.create", PERSONAL, "bob", {
      ...own(f, "bob"),
      grants: [f.grant("bob", "folder-owner"), f.grant("carol", "reader")],
    }),
    "forbidden",
  );
  denied(
    run(f, "folder.create", PERSONAL, "bob", {
      ...own(f, "bob"),
      accessMode: "inherited",
    }),
    "forbidden",
  );
  denied(
    run(f, "folder.create", { ...PERSONAL, id: "x" }, "bob", own(f, "bob")),
    "invalid-scope",
  );
  denied(
    run(f, "folder.create", PERSONAL, "bob", {
      ...own(f, "bob"),
      rootBootstrap: true,
    }),
    "gate-closed",
  );
  // Administrator evidence neither helps nor is needed.
  const g = fixture();
  g.facts.administrator = administrator(g);
  denied(run(g, "folder.create", PERSONAL, "erin", own(g, "bob")), "forbidden");
  // An unauthenticated actor is refused.
  denied(
    evaluatePolicy({
      actor: { ...f.actors.bob, sessionVersion: "2" },
      facts: f.facts,
      now: NOW,
      action: "folder.create",
      resource: PERSONAL,
      operation: own(f, "bob"),
    }),
    "authentication-required",
  );
});

test("Personal area is private until shared; sharing follows the normal grants", () => {
  const f = fixture();
  allowed(run(f, "folder.read", folder("alice-personal"), "alice"));
  allowed(run(f, "folder.read", folder("alice-projects"), "alice"));
  for (const actor of ["bob", "carol", "dana", "erin"]) {
    denied(run(f, "folder.read", folder("alice-personal"), actor));
    denied(run(f, "folder.read", folder("alice-projects"), actor));
  }
  // Share the subfolder with Bob as reader: he reads it, not the root.
  f.facts.grants["alice-projects"].push(f.grant("bob", "reader"));
  allowed(run(f, "folder.read", folder("alice-projects"), "bob"));
  denied(run(f, "folder.read", folder("alice-personal"), "bob"));
  denied(
    run(f, "folder.create", folder("alice-projects"), "bob", own(f, "bob")),
    "forbidden",
  );
  // Revocation removes it again.
  f.facts.grants["alice-projects"].pop();
  denied(run(f, "folder.read", folder("alice-projects"), "bob"));
});

/**
 * Owner decision 2026-10-24: a reader of a shared Personal folder reads the
 * shared drafts in it and its subfolders, and changes nothing. Alice's
 * "shared" document moves into her Personal area; its "draft" head was never
 * published.
 */
function sharedPersonal() {
  const f = fixture();
  f.facts.folders["alice-sub"] = {
    ...f.facts.folders["alice-projects"],
    id: "alice-sub",
    parentId: "alice-projects",
  };
  f.facts.grants["alice-sub"] = [f.grant("alice", "folder-owner")];
  f.facts.personalAreas["alice-sub"] = "alice";
  f.facts.grants["alice-projects"].push(f.grant("bob", "reader"));
  Object.assign(f.facts.documents.shared, {
    folderId: "alice-sub",
    ownerId: "alice",
    authorId: "alice",
  });
  Object.assign(f.facts.documents.copy, { folderId: "alice-projects" });
  return f;
}
const read = (f, actor, id = "shared", revisionId = "draft") =>
  run(f, "document.read", { kind: "document", id, revisionId }, actor);

test("a reader of a shared Personal folder reads its drafts, changes nothing", () => {
  const f = sharedPersonal();
  allowed(read(f, "bob"));
  allowed(read(f, "bob", "shared", "r8"));
  for (const action of ["document.write", "document.delete"])
    denied(
      run(
        f,
        action,
        { kind: "document", id: "shared", revisionId: "draft" },
        "bob",
      ),
      "forbidden",
    );
  // A private copy stays its author's, even in the shared folder.
  denied(read(f, "bob", "copy", "r4"), "forbidden");
  // Nobody else gains anything, and revocation removes it again.
  denied(read(f, "carol"));
  f.facts.grants["alice-projects"].pop();
  denied(read(f, "bob"));
});

test("a restricted Personal subfolder shares drafts only with Personal evidence", () => {
  const f = sharedPersonal();
  f.facts.grants["alice-projects"].pop();
  Object.assign(f.facts.folders["alice-sub"], { accessMode: "restricted" });
  f.facts.publicAreas["alice-sub"] = false;
  f.facts.grants["alice-sub"].push(f.grant("bob", "reader"));
  allowed(read(f, "bob"));
  // Without the walk to the root the reader keeps the published-only rule.
  delete f.facts.personalAreas["alice-sub"];
  denied(read(f, "bob"), "forbidden");
});

test("team and Public readers still see published revisions only", () => {
  const f = fixture();
  denied(read(f, "carol"), "forbidden");
  allowed(read(f, "carol", "shared", "r8"));
  const access = effectiveFolderAccess({
    actor: f.actors.carol,
    folderId: "team",
    facts: f.facts,
    now: NOW,
  });
  assert.equal(access.personalDrafts, false);
  assert.equal(draftAccess(access, f.facts.documents.shared, "carol"), null);
});

test("draftAccess names who reads a draft and who may author it", () => {
  const f = sharedPersonal();
  const at = (actor, folderId) =>
    effectiveFolderAccess({
      actor: f.actors[actor],
      folderId,
      facts: f.facts,
      now: NOW,
    });
  const { shared, copy } = f.facts.documents;
  assert.equal(at("bob", "alice-sub").personalDrafts, true);
  assert.equal(draftAccess(at("bob", "alice-sub"), shared, "bob"), "reader");
  assert.equal(draftAccess(at("bob", "alice-projects"), copy, "bob"), null);
  assert.equal(
    draftAccess(at("alice", "alice-sub"), shared, "alice"),
    "author",
  );
  assert.equal(
    draftAccess(at("alice", "alice-projects"), copy, "alice"),
    "author",
  );
  assert.equal(draftAccess(at("carol", "alice-sub"), shared, "carol"), null);
});

test("the owner structures the area and shares it like any folder", () => {
  const f = fixture();
  for (const accessMode of ["inherited", "restricted"]) {
    allowed(
      run(f, "folder.create", folder("alice-personal"), "alice", {
        ...own(f, "alice"),
        accessMode,
      }),
    );
    allowed(
      run(f, "folder.create", folder("alice-projects"), "alice", {
        ...own(f, "alice"),
        accessMode,
      }),
    );
  }
  allowed(
    run(f, "folder.manage", folder("alice-personal"), "alice", {
      ...own(f, "alice"),
      grants: [f.grant("alice", "folder-owner"), f.grant("bob", "contributor")],
    }),
  );
  allowed(
    run(f, "folder.manage", folder("alice-projects"), "alice", {
      ...own(f, "alice"),
      accessMode: "restricted",
      grants: [f.grant("alice", "folder-owner"), f.grant("carol", "reader")],
    }),
  );
});

test("the owner can never lose or be fenced out of their own Personal area", () => {
  const f = coOwned();
  // Removing Alice from her root, even by a co-owner, is refused.
  denied(
    run(f, "folder.manage", folder("alice-personal"), "bob", own(f, "bob")),
    "forbidden",
  );
  denied(
    run(f, "folder.manage", folder("alice-personal"), "alice", own(f, "bob")),
    "forbidden",
  );
  // The root stays restricted.
  denied(
    run(f, "folder.manage", folder("alice-personal"), "alice", {
      ...own(f, "alice"),
      accessMode: "inherited",
    }),
    "forbidden",
  );
  // A co-owner cannot create or make a restricted folder without Alice.
  denied(
    run(f, "folder.create", folder("alice-personal"), "bob", own(f, "bob")),
    "forbidden",
  );
  denied(
    run(f, "folder.manage", folder("alice-projects"), "bob", own(f, "bob")),
    "forbidden",
  );
  // Inherited children of a co-owner, or restricted ones keeping Alice, are fine.
  allowed(
    run(f, "folder.create", folder("alice-personal"), "bob", {
      ...own(f, "bob"),
      accessMode: "inherited",
    }),
  );
  allowed(
    run(f, "folder.create", folder("alice-personal"), "bob", {
      accessMode: "restricted",
      ownerIds: ["alice", "bob"],
      grants: [
        f.grant("alice", "folder-owner"),
        f.grant("bob", "folder-owner"),
      ],
    }),
  );
  // Team folders keep their ordinary rules.
  allowed(
    run(f, "folder.create", folder("team"), "dana", {
      ...own(f, "dana"),
      accessMode: "restricted",
    }),
  );
});

test("missing or malformed Personal evidence fails closed", () => {
  for (const change of [
    (f) => delete f.facts.personalAreas,
    (f) => delete f.facts.complete.personalAreas,
    (f) => delete f.facts.personalAreas["alice-personal"],
    (f) => (f.facts.personalAreas["alice-personal"] = 7),
  ]) {
    const f = fixture();
    change(f);
    denied(
      run(
        f,
        "folder.create",
        folder("alice-personal"),
        "alice",
        own(f, "alice"),
      ),
      "policy-unavailable",
    );
  }
  const f = fixture();
  f.facts.folders["alice-personal"].personalOwnerId = 7;
  denied(
    run(f, "folder.manage", folder("alice-personal"), "alice", own(f, "alice")),
    "policy-unavailable",
  );
});

test("administrators gain nothing over Personal areas", () => {
  const f = fixture();
  f.facts.administrator = administrator(f);
  // Alice is offboarded, so her area would otherwise be an orphan.
  f.facts.subjects.alice = {
    id: "alice",
    tenantId: "T",
    objectId: f.actors.alice.objectId,
    eligible: false,
    complete: true,
    verifiedAt: NOW - 5,
    expiresAt: NOW + 60,
  };
  for (const id of ["alice-personal", "alice-projects"])
    denied(
      run(f, "recovery.reassign", folder(id), "erin", {
        accessMode: f.facts.folders[id].accessMode,
        ownerIds: ["carol"],
        grants: [f.grant("carol", "folder-owner")],
      }),
      "forbidden",
    );
  denied(run(f, "folder.read", folder("alice-personal"), "erin"));
  denied(
    run(f, "folder.create", folder("alice-personal"), "erin", own(f, "erin")),
  );
  denied(
    run(f, "folder.manage", folder("alice-personal"), "erin", own(f, "erin")),
  );
});

test("copies land only in a Personal folder the copier owns", () => {
  const f = fixture();
  const copy = (actor, destinationFolderId) =>
    run(f, "copy.create", { kind: "publication", id: "p7" }, actor, {
      authorId: actor,
      destinationFolderId,
    });
  allowed(copy("alice", "alice-personal"));
  allowed(copy("alice", "alice-projects"));
  // A shared team folder, even one the copier can write, is refused.
  denied(copy("alice", "team"), "forbidden");
  denied(copy("dana", "team"), "forbidden");
  // Someone else's Personal folder is refused, even as co-owner.
  const g = coOwned();
  denied(
    run(g, "copy.create", { kind: "publication", id: "p7" }, "bob", {
      authorId: "bob",
      destinationFolderId: "alice-personal",
    }),
    "forbidden",
  );
  // A Personal subfolder the owner no longer owns (restricted, reader only).
  const h = fixture();
  h.facts.folders["alice-projects"] = {
    ...h.facts.folders["alice-projects"],
    accessMode: "restricted",
    ownerIds: ["bob"],
  };
  h.facts.grants["alice-projects"] = [
    h.grant("bob", "folder-owner"),
    h.grant("alice", "reader"),
  ];
  h.facts.publicAreas["alice-projects"] = false;
  denied(
    run(h, "copy.create", { kind: "publication", id: "p7" }, "alice", {
      authorId: "alice",
      destinationFolderId: "alice-projects",
    }),
    "forbidden",
  );
  // Source lineage is still enforced: no source access, no copy.
  const r = fixture();
  r.facts.grants.team = r.facts.grants.team.filter(
    (grant) => grant.principal.objectId !== r.actors.alice.objectId,
  );
  r.facts.grants.sibling = r.facts.grants.team;
  denied(
    run(r, "copy.create", { kind: "publication", id: "p7" }, "alice", {
      authorId: "alice",
      destinationFolderId: "alice-personal",
    }),
  );
});

test("personal route adapter provisions only on the first page", async () => {
  const calls = [];
  const pagination = { begin() {}, page() {} };
  const adapter = personalAdapter({
    folderServices: {
      async ensurePersonalArea(input) {
        calls.push(["ensure", input.actor.id, typeof input.requestId]);
        return { value: { id: "root" }, children: {} };
      },
      async ensurePublicArea(input) {
        calls.push(["ensure-public", input.actor.id, typeof input.requestId]);
        if (input.actor.id === "a") throw new StoreError("forbidden");
        if (input.actor.id === "down") throw new StoreError("unavailable");
        return { value: { id: "public" }, children: {} };
      },
    },
    readServices: {
      async personal(input) {
        calls.push(["personal", input.position, input.limit]);
        return { root: {}, items: [] };
      },
      async shared(input) {
        calls.push(["shared", input.position, input.limit]);
        return { items: [] };
      },
      async public(input) {
        calls.push(["public", input.position, input.limit]);
        return { root: {}, items: [] };
      },
    },
    pagination,
    tenantId: "T",
  });
  assert.equal(Object.isFrozen(adapter), true);
  await adapter.personal({ actor: { id: "a" }, position: null, limit: 5 });
  await adapter.personal({ actor: { id: "a" }, position: "p", limit: 5 });
  await adapter.listShared({ actor: { id: "a" }, position: null, limit: 1 });
  // Public: a non-administrator's refusal is swallowed, the read answers;
  // an administrator provisions; any other failure propagates.
  await adapter.public({ actor: { id: "a" }, position: null, limit: 3 });
  await adapter.public({ actor: { id: "admin" }, position: null, limit: 3 });
  await adapter.public({ actor: { id: "admin" }, position: "q", limit: 3 });
  await assert.rejects(
    adapter.public({ actor: { id: "down" }, position: null, limit: 3 }),
    { code: "unavailable" },
  );
  assert.deepEqual(calls, [
    ["ensure", "a", "string"],
    ["personal", null, 5],
    ["personal", "p", 5],
    ["shared", null, 1],
    ["ensure-public", "a", "string"],
    ["public", null, 3],
    ["ensure-public", "admin", "string"],
    ["public", null, 3],
    ["public", "q", 3],
    ["ensure-public", "down", "string"],
  ]);
  for (const broken of [
    {},
    { folderServices: {}, readServices: {}, pagination, tenantId: "T" },
    {
      folderServices: { ensurePersonalRoot() {} },
      readServices: { personal() {}, shared() {}, public() {} },
      pagination,
      tenantId: "T",
    },
    {
      folderServices: { ensurePersonalArea() {}, ensurePublicArea() {} },
      readServices: { personal() {}, shared() {} },
      pagination,
      tenantId: "T",
    },
    {
      folderServices: { ensurePersonalArea() {}, ensurePublicArea() {} },
      readServices: { personal() {}, shared() {}, public() {} },
      pagination,
      tenantId: "",
    },
  ])
    assert.throws(() => personalAdapter(broken), /Invalid managed personal/);
});

test("DG-337: the Shared page places its folders inside its own read transaction", async () => {
  const calls = [];
  const tx = { name: "the read transaction" };
  const page = { items: [{ id: "f1" }, { id: "f2" }], next: "n" };
  let failPlacement = false;
  const adapter = personalAdapter({
    folderServices: {
      async ensurePersonalArea() {},
      async ensurePublicArea() {},
    },
    readServices: {
      async personal() {},
      async public() {},
      async shared(input, { withinRead } = {}) {
        calls.push(["shared", input.limit, typeof withinRead]);
        await withinRead(tx, input.actor, "now", page);
        return page;
      },
    },
    pagination: { begin() {}, page() {} },
    tenantId: "T",
    arrangement: {
      async place() {
        calls.push(["place"]);
      },
      async placeWithin(within, actor, items) {
        calls.push(["placeWithin", within === tx, actor.id, items.length]);
        if (failPlacement) throw new StoreError("unavailable");
        return items.map((item) => ({ ...item, sharedPlacement: "placed" }));
      },
    },
  });
  const answer = await adapter.listShared({
    actor: { id: "a" },
    position: null,
    limit: 2,
  });
  assert.deepEqual(answer, {
    items: [
      { id: "f1", sharedPlacement: "placed" },
      { id: "f2", sharedPlacement: "placed" },
    ],
    next: "n",
  });
  // A placement that fails fails the read, as the second transaction did.
  failPlacement = true;
  await assert.rejects(
    adapter.listShared({ actor: { id: "a" }, position: null, limit: 2 }),
    { code: "unavailable" },
  );
  assert.deepEqual(calls, [
    ["shared", 2, "function"],
    ["placeWithin", true, "a", 2],
    ["shared", 2, "function"],
    ["placeWithin", true, "a", 2],
  ]);
  // An arrangement that cannot place inside the read is refused at start.
  assert.throws(
    () =>
      personalAdapter({
        folderServices: {
          ensurePersonalArea() {},
          ensurePublicArea() {},
        },
        readServices: { personal() {}, shared() {}, public() {} },
        pagination: { begin() {}, page() {} },
        tenantId: "T",
        arrangement: { place() {} },
      }),
    /Invalid managed personal/,
  );
});

/** Moves: extra Personal folders for Bob and Dana, a co-owned subfolder. */
function moveFixture() {
  const f = fixture();
  const add = (id, parentId, accessMode, ownerIds, area, personalOwnerId) => {
    f.facts.folders[id] = {
      id,
      tenantId: "T",
      parentId,
      accessMode,
      ownerIds,
      version: "1",
      ...(personalOwnerId ? { personalOwnerId } : {}),
    };
    f.facts.grants[id] = ownerIds.map((o) => f.grant(o, "folder-owner"));
    f.facts.personalAreas[id] = area;
  };
  add("bob-personal", null, "restricted", ["bob"], "bob", "bob");
  add("dana-personal", null, "restricted", ["dana"], "dana", "dana");
  // Alice shares a subfolder with Bob as co-owner.
  add("alice-shared", "alice-personal", "inherited", ["alice", "bob"], "alice");
  f.facts.complete.subtrees = true;
  f.facts.subtrees = Object.fromEntries(
    ["alice-shared", "alice-projects", "broadened"].map((id) => [
      id,
      {
        complete: true,
        folderIds: [id],
        documentIds: [],
        trashedFolderIds: [],
        trashedFolderDocumentIds: [],
      },
    ]),
  );
  return f;
}
const move = (f, id, actor, destinationFolderId) =>
  run(f, "resource.move", folder(id), actor, {
    destinationFolderId,
    movePhase: "preview",
  });

test("only a Personal area's owner moves content out of or into it", () => {
  const f = moveFixture();
  // Bob co-owns Alice's subfolder and owns his own root: the move would
  // narrow the audience, yet it would take Alice's content away. Refused.
  denied(move(f, "alice-shared", "bob", "bob-personal"), "forbidden");
  // Pushing team content into someone else's area is refused too, even for
  // a co-owner of that area.
  f.facts.folders["alice-personal"].ownerIds.push("dana");
  f.facts.grants["alice-personal"].push(f.grant("dana", "folder-owner"));
  denied(move(f, "broadened", "dana", "alice-personal"), "forbidden");
  // Within one area the ordinary folder rules apply: moving the unshared
  // folder under the shared one broadens it (Bob gains it), which only an
  // acknowledged commit may do.
  const broadening = move(f, "alice-projects", "alice", "alice-shared");
  assert.equal(broadening.allowed, true, JSON.stringify(broadening));
  assert.equal(broadening.exposure.broadensAccess, true);
  // A co-owner of the whole area may reorganise within it.
  allowed(move(f, "alice-shared", "dana", "alice-projects"));
  // A team owner may move team content into their own Personal area when
  // the existing narrowing rule allows it (documented existing behaviour).
  allowed(move(f, "broadened", "dana", "dana-personal"));
  // Missing area evidence fails closed.
  delete f.facts.personalAreas["bob-personal"];
  denied(move(f, "alice-shared", "bob", "bob-personal"), "policy-unavailable");
});

const leaverEvidence = (f, id, changes = {}) => ({
  id,
  tenantId: "T",
  objectId: f.actors[id].objectId,
  eligible: false,
  complete: true,
  verifiedAt: NOW - 5,
  expiresAt: NOW + 60,
  ...changes,
});
const keepOwners = (f, owners, extra = []) => ({
  accessMode: "restricted",
  ownerIds: owners,
  grants: [...owners.map((o) => f.grant(o, "folder-owner")), ...extra],
});

test("leaver rule: co-owners manage a shared Personal folder of an ineligible owner", () => {
  const f = coOwned();
  // While Alice is eligible her listing needs her current evidence, which
  // the fixture has, so Bob can manage.
  allowed(
    run(
      f,
      "folder.manage",
      folder("alice-personal"),
      "bob",
      keepOwners(f, ["alice", "bob"], [f.grant("carol", "reader")]),
    ),
  );
  // Alice leaves: fresh, complete ineligibility evidence. Bob still manages
  // access and Alice stays listed without eligibility evidence.
  f.facts.subjects.alice = leaverEvidence(f, "alice");
  for (const extra of [[f.grant("carol", "reader")], []])
    allowed(
      run(
        f,
        "folder.manage",
        folder("alice-personal"),
        "bob",
        keepOwners(f, ["alice", "bob"], extra),
      ),
    );
  // Bob can still not remove her.
  denied(
    run(f, "folder.manage", folder("alice-personal"), "bob", own(f, "bob")),
    "forbidden",
  );
  // Unknown standing (stale or incomplete evidence, as during an outage) is
  // not ineligibility.
  for (const changes of [
    { expiresAt: NOW },
    { complete: false },
    { verifiedAt: NOW + 1 },
  ]) {
    const g = coOwned();
    g.facts.subjects.alice = leaverEvidence(g, "alice", changes);
    denied(
      run(
        g,
        "folder.manage",
        folder("alice-personal"),
        "bob",
        keepOwners(g, ["alice", "bob"]),
      ),
    );
  }
  // The rule covers only the area's owner: an ineligible co-owner listed as
  // owner still needs current eligibility.
  const h = coOwned();
  h.facts.folders["alice-personal"].ownerIds.push("carol");
  h.facts.grants["alice-personal"].push(h.grant("carol", "folder-owner"));
  h.facts.subjects.carol = leaverEvidence(h, "carol");
  denied(
    run(
      h,
      "folder.manage",
      folder("alice-personal"),
      "bob",
      keepOwners(h, ["alice", "bob", "carol"]),
    ),
  );
  // A team folder gains no leaver exception.
  const t = fixture();
  t.facts.folders.root.ownerIds = ["dana", "bob"];
  t.facts.grants.root.push(t.grant("bob", "folder-owner"));
  t.facts.subjects.dana = leaverEvidence(t, "dana");
  denied(
    run(
      t,
      "folder.manage",
      folder("root"),
      "bob",
      keepOwners(t, ["dana", "bob"]),
    ),
  );
  allowed(
    run(t, "folder.manage", folder("root"), "bob", keepOwners(t, ["bob"])),
  );
});

test("leaver rule: unshared Personal content stays locked; administrators gain nothing", () => {
  const f = fixture();
  f.facts.subjects.alice = leaverEvidence(f, "alice");
  f.facts.administrator = administrator(f);
  for (const actor of ["bob", "carol", "dana", "erin"]) {
    denied(run(f, "folder.read", folder("alice-personal"), actor));
    denied(
      run(
        f,
        "folder.manage",
        folder("alice-personal"),
        actor,
        keepOwners(f, ["alice", actor]),
      ),
    );
  }
  denied(
    run(f, "recovery.reassign", folder("alice-personal"), "erin", {
      accessMode: "restricted",
      ownerIds: ["carol"],
      grants: [f.grant("carol", "folder-owner")],
    }),
    "forbidden",
  );
});
