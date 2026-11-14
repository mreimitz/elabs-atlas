// DG-299 (owner decision 2026-11-01): the Catalog is its own top-level area
// beside Public. Its root (slot catalog-root) is curated like the Public
// root: administrators own everything, an ordinary person owns a Catalog
// folder only through their own folder-owner grant on it (inherited
// downward), everyone signed in reads it, and a catalog entry belongs
// anywhere in its tree.
import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { catalogPlace } from "../../server/managed/catalog-documents.mjs";
import { assetKind } from "../../server/managed/asset-kinds.mjs";
import { curatedRootSlot } from "../../server/managed/area-slots.mjs";
import { fixture, NOW, deepFreeze } from "./managed-policy-fixtures.mjs";

const EVERYONE = {
  principal: { tenantId: "T", type: "everyone-signed-in", objectId: "T" },
  role: "reader",
};
/**
 * The Catalog root (dana, its administrator-made owner), Vendors below it
 * co-owned by carol, Cloud nested below Vendors with no grant of its own,
 * and Other below the root owned by bob.
 */
function catalogFixture() {
  const f = fixture();
  const base = f.facts.folders["public-team"];
  const add = (id, parentId, ownerIds, extra = {}) => {
    f.facts.folders[id] = { ...base, id, parentId, ownerIds, ...extra };
    f.facts.grants[id] = ownerIds.map((who) => f.grant(who, "folder-owner"));
    f.facts.personalAreas[id] = null;
  };
  add("catalog", null, ["dana"], {
    accessMode: "restricted",
    slot: "catalog-root",
  });
  f.facts.grants.catalog.push(EVERYONE);
  add("catalog-vendors", "catalog", ["dana", "carol"]);
  add("catalog-cloud", "catalog-vendors", ["dana"]);
  f.facts.grants["catalog-cloud"] = [f.grant("dana", "folder-owner")];
  add("catalog-other", "catalog", ["bob"]);
  return f;
}
const run = (f, action, id, actor, operation = {}) =>
  evaluatePolicy({
    actor: f.actors[actor],
    facts: f.facts,
    now: NOW,
    action,
    resource: { kind: "folder", id },
    operation,
  });
const allowed = (decision) =>
  assert.equal(decision.allowed, true, decision.code);
const denied = (decision, code = "forbidden") => {
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, code);
};
const CREATE = { contentValidated: true };

test("the Catalog root is a curated root like Public", () => {
  assert.equal(curatedRootSlot("catalog-root"), true);
  assert.equal(curatedRootSlot("public-root"), true);
  assert.equal(curatedRootSlot("public-catalog"), false);
  assert.equal(curatedRootSlot(null), false);
});

test("the owner of a Catalog subfolder may file and edit entries there and below", () => {
  const f = catalogFixture();
  deepFreeze(f.facts);
  for (const id of ["catalog-vendors", "catalog-cloud"]) {
    allowed(run(f, "document.create", id, "carol", CREATE));
    allowed(run(f, "folder.read", id, "carol"));
  }
  // A co-owner with their own grant on the subfolder holds it alike.
  for (const id of ["catalog-vendors", "catalog-cloud"])
    allowed(run(f, "document.create", id, "dana", CREATE));
});

test("a reader of the Catalog reads every folder but files nothing: they propose", () => {
  const f = catalogFixture();
  deepFreeze(f.facts);
  for (const id of [
    "catalog",
    "catalog-vendors",
    "catalog-cloud",
    "catalog-other",
  ]) {
    allowed(run(f, "folder.read", id, "alice"));
    denied(run(f, "document.create", id, "alice", CREATE));
  }
  // A catalog-entry proposal goes to any Catalog folder (DG-299) and its
  // owners decide; the Public sections take none.
  assert.deepEqual(assetKind("catalog-entry").proposalSlots, ["catalog-root"]);
  for (const slot of ["public-assets", "public-templates", "public-examples"])
    assert.ok(!assetKind("catalog-entry").proposalSlots.includes(slot), slot);
});

test("the owner of another Catalog folder gains nothing outside it", () => {
  const f = catalogFixture();
  deepFreeze(f.facts);
  allowed(run(f, "document.create", "catalog-other", "bob", CREATE));
  for (const id of ["catalog", "catalog-vendors", "catalog-cloud"]) {
    allowed(run(f, "folder.read", id, "bob"));
    denied(run(f, "document.create", id, "bob", CREATE));
  }
  // Carol's grant on Vendors gives her nothing at the root or in Other.
  for (const id of ["catalog", "catalog-other"])
    denied(run(f, "document.create", id, "carol", CREATE));
});

/** A transaction whose area-slot walk answers from a folder table. */
function slotWalk(folders) {
  const tx = {
    readModels: {
      withMetadataBudget: () => ({
        folders: {
          areaSlots: ({ id }) => {
            const slots = [];
            for (let at = folders[id]; at; at = folders[at.parentId])
              if (at.slot) slots.push(at.slot);
            return Promise.resolve(slots);
          },
        },
        metadataConsumption: () => ({ total: 0 }),
      }),
    },
  };
  const c = { settings: { tenantId: "T", limits: { maxFolderDepth: 64 } } };
  const state = () => ({ readBudget: { metadataBytes: "1000000" } });
  return (id) => catalogPlace(tx, c, state(), id);
}

test("an entry in a nested Catalog subfolder is in the Catalog; Public is not", async () => {
  const f = catalogFixture();
  const place = slotWalk(f.facts.folders);
  for (const id of [
    "catalog",
    "catalog-vendors",
    "catalog-cloud",
    "catalog-other",
  ])
    assert.equal(await place(id), "catalog", id);
  for (const id of ["public", "public-diagrams", "public-team"])
    assert.equal(await place(id), "public", id);
  for (const id of ["team", "alice-projects"])
    assert.equal(await place(id), "other", id);
});

test("doc, image and presentation kinds refuse the Catalog through its new slot", () => {
  for (const kind of ["doc", "image", "story"]) {
    const refused = assetKind(kind).refusedSlots;
    assert.ok(refused.includes("catalog-root"), kind);
    assert.ok(!refused.includes("public-catalog"), kind);
  }
});
