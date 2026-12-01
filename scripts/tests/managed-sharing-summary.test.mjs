import assert from "node:assert/strict";
import test from "node:test";
import {
  documentSharing,
  folderSharing,
  nameSharing,
} from "../../server/managed/sharing-summary.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

// DG-508 (owner decision 4, 2026-11-30): a listed item's sharing summary,
// present only for whoever may change its sharing, counted from the grants
// its own policy check loaded, and named from one people read per listing
// (DG-510: per 200 people the listing picks).

const group = { tenantId: "T", type: "group", objectId: "group-1" };
const everyone = { tenantId: "T", type: "everyone-signed-in", objectId: "T" };

/**
 * The policy fixture with alice's Personal root shared with carol (Reader)
 * and its subfolder `alice-projects` with bob (Reader) and a group on its
 * own; `plan` a shared diagram there with erin's own grant, `draft` alice's
 * private copy.
 */
function shared() {
  const f = fixture();
  const { facts, grant } = f;
  facts.grants["alice-personal"].push(grant("carol", "reader"));
  facts.grants["alice-projects"].push(grant("bob", "reader"), {
    principal: group,
    role: "reader",
  });
  const doc = (id, visibility) => ({
    ...structuredClone(facts.documents.shared),
    id,
    folderId: "alice-projects",
    ownerId: "alice",
    authorId: "alice",
    visibility,
  });
  facts.documents.plan = doc("plan", "shared");
  facts.documents.draft = doc("draft", "private");
  facts.assetGrants = {
    plan: [
      { id: "g-erin", role: "reader", principal: grant("erin").principal },
    ],
    draft: [],
  };
  return f;
}
const folderOf = (f, actor, folderId) =>
  folderSharing({ facts: f.facts, actor: f.actors[actor], now: NOW, folderId });
const documentOf = (f, actor, documentId) =>
  documentSharing({
    facts: f.facts,
    actor: f.actors[actor],
    now: NOW,
    documentId,
  });

test("a private Personal folder says nobody else, and its owner's grant never counts", () => {
  const f = fixture();
  assert.deepEqual(folderOf(f, "alice", "alice-projects"), {
    people: 0,
    everyone: false,
    own: 0,
    inherited: false,
  });
});

test("a folder counts its own and its inherited people, a group once, own as +N", () => {
  const f = shared();
  assert.deepEqual(folderOf(f, "alice", "alice-personal"), {
    people: 1,
    everyone: false,
    own: 1,
    inherited: false,
  });
  assert.deepEqual(folderOf(f, "alice", "alice-projects"), {
    people: 3,
    everyone: false,
    own: 2,
    inherited: true,
  });
});

test("Everyone signed in is a flag, not a person", () => {
  const f = shared();
  f.facts.grants["alice-projects"].push({
    principal: everyone,
    role: "reader",
  });
  const s = folderOf(f, "alice", "alice-projects");
  assert.equal(s.everyone, true);
  assert.equal(s.people, 3);
  assert.equal(s.own, 3);
});

test("a restricted boundary stops the inherited walk", () => {
  const f = fixture();
  // restricted-owner manages `restricted` below the shared team folder.
  assert.deepEqual(folderOf(f, "restricted-owner", "restricted"), {
    people: 0,
    everyone: false,
    own: 0,
    inherited: false,
  });
  assert.equal(folderOf(f, "restricted-owner", "grandchild").inherited, false);
});

test("nobody who cannot change the sharing gets a summary", () => {
  const f = shared();
  assert.equal(folderOf(f, "bob", "alice-projects"), undefined);
  assert.equal(folderOf(f, "carol", "alice-personal"), undefined);
  assert.equal(documentOf(f, "bob", "plan"), undefined);
  // A folder nobody knows is no summary either (fail closed).
  assert.equal(folderOf(f, "alice", "missing"), undefined);
});

test("a shared document counts its own grants and its folder's people; a private copy has none", () => {
  const f = shared();
  assert.deepEqual(documentOf(f, "alice", "plan"), {
    people: 4,
    everyone: false,
    own: 1,
    inherited: true,
  });
  assert.equal(documentOf(f, "alice", "draft"), undefined);
});

test("one people read names every summary of a listing: first two people, own first, groups never", async () => {
  const f = shared();
  const listing = [
    folderOf(f, "alice", "alice-personal"),
    folderOf(f, "alice", "alice-projects"),
    documentOf(f, "alice", "plan"),
    folderOf(f, "bob", "alice-projects"), // no summary
  ];
  const calls = [];
  const people = new Map([
    ["entra-bob", "Bob Baker"],
    ["entra-carol", "Carol Chen"],
    ["entra-erin", "Erin Ek"],
  ]);
  await nameSharing(listing, async (ids) => {
    calls.push(ids);
    return people;
  });
  assert.equal(calls.length, 1);
  assert.deepEqual([...calls[0]].sort(), [
    "entra-bob",
    "entra-carol",
    "entra-erin",
  ]);
  assert.deepEqual(listing[0].names, ["Carol Chen"]);
  // bob (own), then carol (inherited): the group is skipped, never named.
  assert.deepEqual(listing[1].names, ["Bob Baker", "Carol Chen"]);
  assert.deepEqual(listing[2].names, ["Erin Ek", "Bob Baker"]);
  assert.equal(listing[1].people, 3);
});

test("nothing to name reads nothing; a failed read keeps the counts", async () => {
  let reads = 0;
  await nameSharing([folderOf(fixture(), "alice", "alice-projects")], () => {
    reads++;
    return new Map();
  });
  assert.equal(reads, 0);
  const f = shared();
  const listing = [folderOf(f, "alice", "alice-projects")];
  await nameSharing(listing, async () => {
    throw new Error("down");
  });
  assert.deepEqual(listing[0], {
    people: 3,
    everyone: false,
    own: 2,
    inherited: true,
  });
});

test("a person the read does not know is left out, and the picks never reach a response", async () => {
  const f = shared();
  const listing = [folderOf(f, "alice", "alice-projects")];
  assert.deepEqual(Object.keys(listing[0]), [
    "people",
    "everyone",
    "own",
    "inherited",
  ]);
  await nameSharing(listing, async () => new Map([["entra-carol", "Carol"]]));
  assert.deepEqual(listing[0].names, ["Carol"]);
  assert.deepEqual(JSON.parse(JSON.stringify(listing[0])), {
    people: 3,
    everyone: false,
    own: 2,
    inherited: true,
    names: ["Carol"],
  });
});

// DG-510: a Personal area page (its root and up to 100 children) can pick
// more people than one names read takes (the read model refuses more than
// 200 ids), so the names go in batches and every shared item keeps them.
test("more than 100 shared items on one page are all named, at most 200 people a read; a failed read is logged", async () => {
  const f = shared();
  const person = (n) => ({
    principal: { tenantId: "T", type: "user", objectId: `p-${n}` },
    role: "reader",
  });
  const own = f.facts.grants["alice-projects"];
  const listing = [];
  for (let i = 0; i < 101; i++) {
    f.facts.grants["alice-projects"] = [
      person(2 * i),
      person(2 * i + 1),
      ...own,
    ];
    listing.push(folderOf(f, "alice", "alice-projects"));
  }
  f.facts.grants["alice-projects"] = own;
  const calls = [];
  const logged = [];
  // As `subjects.displayNames` does: more than 200 ids is refused.
  const readNames = async (ids) => {
    if (ids.length > 200) throw new TypeError("objectIds");
    calls.push(ids.length);
    return new Map(ids.map((id) => [id, `Name ${id}`]));
  };
  await nameSharing(listing, readNames, { log: (e) => logged.push(e) });
  assert.deepEqual(calls, [200, 2]);
  assert.deepEqual(logged, []);
  assert.equal(listing.length, 101);
  listing.forEach((summary, i) =>
    assert.deepEqual(summary.names, [`Name p-${2 * i}`, `Name p-${2 * i + 1}`]),
  );

  // A failed batch is logged (no id, no name) and leaves its items unnamed;
  // the other batch still names its own.
  const again = listing.map(() => null);
  for (let i = 0; i < 101; i++) {
    f.facts.grants["alice-projects"] = [
      person(2 * i),
      person(2 * i + 1),
      ...own,
    ];
    again[i] = folderOf(f, "alice", "alice-projects");
  }
  f.facts.grants["alice-projects"] = own;
  let read = 0;
  await nameSharing(
    again,
    async (ids) => {
      if (read++ === 1) throw Object.assign(new Error("down"), { code: "X1" });
      return readNames(ids);
    },
    { log: (e) => logged.push(e) },
  );
  assert.deepEqual(logged, [
    { level: "warn", event: "sharing-names-failed", code: "X1", people: 2 },
  ]);
  assert.deepEqual(again[0].names, ["Name p-0", "Name p-1"]);
  assert.equal(again[100].names, undefined);
  assert.equal(again[100].people, 5);
});
