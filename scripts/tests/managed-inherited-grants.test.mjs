// DG-506: who reaches a folder through the folders above it (inheritedFolderGrants, read from
// the policy walk itself) and the General access choice (derived from the stored access mode
// and the Everyone signed in grant, no column of its own).
import test from "node:test";
import assert from "node:assert/strict";
import {
  applyGeneralAccess,
  curatedBoundary,
  documentGeneralAccess,
  everyoneSignedIn,
  folderGeneralAccess,
  GENERAL_ACCESS,
  inheritedFolderGrants,
} from "../../server/managed/policy.mjs";
import { deepFreeze, fixture } from "./managed-policy-fixtures.mjs";

const user = (id) => ({ tenantId: "T", type: "user", objectId: `entra-${id}` });
const everyone = () => ({ principal: everyoneSignedIn("T"), role: "reader" });
const rows = (f, folderId, includeOwn = false) =>
  inheritedFolderGrants({ facts: f.facts, folderId, includeOwn });
const brief = (found) =>
  found.inherited.map((r) => [r.principal.objectId, r.role, r.throughId]);

test("a folder inherits the grants of the folders above it, not its own", () => {
  const found = rows(fixture(), "team");
  assert.equal(found.allowed, true);
  assert.equal(found.curated, false);
  assert.deepEqual(found.inherited, [
    { principal: user("dana"), role: "folder-owner", throughId: "root" },
  ]);
});

test("the walk stops at the first restricted folder, which it includes", () => {
  const f = fixture();
  // A grant on root never reaches below the restricted folder.
  f.facts.grants.root.push({ principal: user("erin"), role: "reader" });
  assert.deepEqual(brief(rows(f, "grandchild")), [
    ["entra-restricted-owner", "folder-owner", "restricted"],
  ]);
  // A restricted folder inherits nothing.
  assert.deepEqual(rows(f, "restricted").inherited, []);
  // The Personal root is restricted: its subfolder inherits only from it.
  assert.deepEqual(brief(rows(f, "alice-projects")), [
    ["entra-alice", "folder-owner", "alice-personal"],
  ]);
});

test("one row per principal: the highest role on the walk, a tie to the nearest, nearest first", () => {
  const f = fixture();
  f.facts.grants.root.push({ principal: user("alice"), role: "contributor" });
  // broadened -> team -> root: alice is a reader on team and a contributor
  // on root (the higher wins); dana owns both (the tie goes to team).
  assert.deepEqual(brief(rows(f, "broadened")), [
    ["entra-bob", "contributor", "team"],
    ["entra-carol", "reader", "team"],
    ["entra-dana", "folder-owner", "team"],
    ["entra-alice", "contributor", "root"],
  ]);
});

test("includeOwn adds the folder's own grants (a document's dialog)", () => {
  const f = fixture();
  f.facts.grants.root.push(everyone());
  assert.deepEqual(brief(rows(f, "team", true)), [
    ["entra-alice", "reader", "team"],
    ["entra-bob", "contributor", "team"],
    ["entra-carol", "reader", "team"],
    ["entra-dana", "folder-owner", "team"],
    ["T", "reader", "root"],
  ]);
  assert.equal(
    rows(f, "team", true).inherited.at(-1).principal.type,
    "everyone-signed-in",
  );
});

test("inside the Public area nothing is inherited", () => {
  const f = fixture();
  for (const id of ["public", "public-diagrams", "public-team"]) {
    const found = rows(f, id, true);
    assert.equal(found.allowed, true, id);
    assert.equal(found.curated, true, id);
    assert.deepEqual(found.inherited, [], id);
  }
});

test("curatedBoundary answers whether a folder is curated without listing rows", () => {
  const f = fixture();
  for (const id of ["public", "public-diagrams", "public-team"])
    assert.deepEqual(
      [id, curatedBoundary({ facts: f.facts, folderId: id }).curated],
      [id, true],
    );
  for (const id of ["root", "team", "restricted", "alice-projects"]) {
    const found = curatedBoundary({ facts: f.facts, folderId: id });
    assert.equal(found.allowed, true, id);
    assert.equal(found.curated, false, id);
    assert.equal(found.curated, rows(f, id).curated, id);
  }
  // However many rows the folders above carry: the answer lists none.
  for (let i = 0; i < 99; i += 1)
    f.facts.grants.root.push({
      principal: { tenantId: "T", type: "group", objectId: `g-${i}` },
      role: "reader",
    });
  assert.deepEqual(
    Object.keys(curatedBoundary({ facts: f.facts, folderId: "team" })).sort(),
    ["allowed", "code", "curated", "policyVersion"],
  );
  const missing = curatedBoundary({
    facts: f.facts,
    folderId: "no-such-folder",
  });
  assert.equal(missing.allowed, false);
  assert.equal(missing.curated, false);
});

test("malformed or missing facts fail closed with no rows", () => {
  const f = fixture();
  const missing = rows(f, "no-such-folder");
  assert.equal(missing.allowed, false);
  assert.deepEqual(missing.inherited, []);
  delete f.facts.grants.root;
  const broken = rows(f, "team");
  assert.equal(broken.allowed, false);
  assert.equal(broken.code, "policy-unavailable");
  assert.deepEqual(broken.inherited, []);
  assert.equal(
    inheritedFolderGrants({ facts: null, folderId: "team" }).allowed,
    false,
  );
});

test("the facts are read, never changed", () => {
  const f = fixture();
  deepFreeze(f.facts);
  assert.equal(rows(f, "broadened", true).allowed, true);
});

test("General access reads the Everyone signed in grant first, then the access mode", () => {
  const owner = { principal: user("dana"), role: "folder-owner" };
  assert.deepEqual(GENERAL_ACCESS, ["listed", "everyone", "parent"]);
  assert.equal(
    folderGeneralAccess({ accessMode: "restricted", grants: [owner] }),
    "listed",
  );
  assert.equal(
    folderGeneralAccess({ accessMode: "inherited", grants: [owner] }),
    "parent",
  );
  for (const accessMode of ["restricted", "inherited"])
    assert.equal(
      folderGeneralAccess({ accessMode, grants: [owner, everyone()] }),
      "everyone",
    );
  assert.equal(documentGeneralAccess([]), "parent");
  assert.equal(documentGeneralAccess([owner, everyone()]), "everyone");
});

test("applyGeneralAccess stores what each choice stands for", () => {
  const owner = { principal: user("dana"), role: "folder-owner" };
  const base = { tenantId: "T", parentId: "root" };
  assert.deepEqual(
    applyGeneralAccess({
      ...base,
      generalAccess: "listed",
      accessMode: "inherited",
      grants: [owner, everyone()],
    }),
    { accessMode: "restricted", grants: [owner] },
  );
  assert.deepEqual(
    applyGeneralAccess({
      ...base,
      generalAccess: "parent",
      accessMode: "restricted",
      grants: [everyone(), owner],
    }),
    { accessMode: "inherited", grants: [owner] },
  );
  // A root has no parent to share access with.
  assert.equal(
    applyGeneralAccess({
      ...base,
      parentId: null,
      generalAccess: "parent",
      accessMode: "restricted",
      grants: [owner],
    }),
    null,
  );
  // Everyone keeps the access mode and adds the reader grant once.
  for (const accessMode of ["restricted", "inherited"]) {
    assert.deepEqual(
      applyGeneralAccess({
        ...base,
        generalAccess: "everyone",
        accessMode,
        grants: [owner],
      }),
      { accessMode, grants: [owner, everyone()] },
    );
    assert.deepEqual(
      applyGeneralAccess({
        ...base,
        generalAccess: "everyone",
        accessMode,
        grants: [everyone(), owner],
      }),
      { accessMode, grants: [everyone(), owner] },
    );
  }
  assert.equal(
    applyGeneralAccess({
      ...base,
      generalAccess: "restricted",
      accessMode: "restricted",
      grants: [owner],
    }),
    null,
  );
});

test("the mapping is lossless: every stored state reads back to itself", () => {
  const owner = { principal: user("dana"), role: "folder-owner" };
  for (const accessMode of ["restricted", "inherited"])
    for (const grants of [[owner], [owner, everyone()]]) {
      const generalAccess = folderGeneralAccess({ accessMode, grants });
      assert.deepEqual(
        applyGeneralAccess({
          generalAccess,
          accessMode,
          parentId: "root",
          tenantId: "T",
          grants,
        }),
        { accessMode, grants },
        `${accessMode} ${grants.length}`,
      );
    }
});
