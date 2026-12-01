// DG-506: the inherited rows of the folder grants GET and the document access GET and PUT are a
// display read. A group only a folder above names is inspected apart from the caller's own
// selections and never refuses the request: a group the directory refuses is left out of
// `inherited`, groups past the inspection bound are left out, and a directory outage leaves the
// field out. Before DG-506 these requests never asked the directory about such a group, so none
// of these may fail now. The services run against a fake transaction and an injected facts
// loader; every decision comes from the real policy evaluator over the shared fixture.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const TENANT = randomUUID();
const PEOPLE = ["alice", "bob", "carol", "dana", "erin", "restricted-owner"];
// Only inherited folders: "restricted" is also an access mode, which the ID
// remapping below must leave alone.
const FOLDERS = ["root", "team", "broadened"];
const ids = new Map([["T", TENANT]]);
for (const key of [
  ...PEOPLE,
  ...PEOPLE.map((who) => `entra-${who}`),
  ...FOLDERS,
])
  ids.set(key, randomUUID());
const remap = (value) => {
  if (typeof value === "string") return ids.get(value) ?? value;
  if (Array.isArray(value)) return value.map(remap);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [ids.get(k) ?? k, remap(v)]),
    );
  return value;
};
const id = (key) => ids.get(key);
const DOC = randomUUID();
const group = (objectId, role = "reader") => ({
  principal: { tenantId: "T", type: "group", objectId },
  role,
});

/**
 * The fixture's tree (root, team below it, broadened below team), the shared document in team,
 * and `extra` grants on root and team. The Public and Personal folders are not under test.
 */
function world({ rootGroups = [], teamGroups = [], inspectGroup }) {
  const f = fixture();
  for (const key of Object.keys(f.facts.folders))
    if (!FOLDERS.includes(key)) {
      delete f.facts.folders[key];
      delete f.facts.grants[key];
      delete f.facts.personalAreas[key];
    }
  f.facts.publicAreas = {};
  f.facts.grants.root.push(...rootGroups);
  f.facts.grants.team.push(...teamGroups);
  // The shared document under its own UUID ("shared" is also a visibility,
  // which the ID remapping below must leave alone).
  f.facts.documents = { [DOC]: { ...f.facts.documents.shared, id: DOC } };
  f.facts.history = { [DOC]: f.facts.history.shared };
  f.facts.publicationHistory = { [DOC]: f.facts.publicationHistory.shared };
  f.facts.assetGrants = { [DOC]: [] };
  f.facts.complete.assetGrants = true;
  const facts = remap(f.facts);
  for (const key of FOLDERS) facts.folders[id(key)].name = `Folder ${key}`;
  // Stored grants carry their row ID (the Grant DTO's `id`).
  for (const grants of Object.values(facts.grants))
    for (const g of grants) g.id = randomUUID();
  const people = Object.fromEntries(
    PEOPLE.map((who) => [
      who,
      { ...facts.subjects[id(who)], sessionId: randomUUID() },
    ]),
  );
  const bySession = new Map(Object.values(people).map((a) => [a.sessionId, a]));
  const subject = (subjectId) => {
    const actor = Object.values(people).find((a) => a.id === subjectId);
    return actor
      ? {
          id: subjectId,
          tenantId: TENANT,
          objectId: actor.objectId,
          displayName: `Person ${subjectId}`,
        }
      : null;
  };
  const byObject = (objectId) => {
    const actor = Object.values(people).find((a) => a.objectId === objectId);
    return actor ? subject(actor.id) : null;
  };
  const audit = [];
  const tx = (writable) => ({
    policyEpoch: 1,
    canWrite() {
      return Boolean(writable);
    },
    write() {
      if (!writable) throw new StoreError("read-only-transaction");
    },
    policyWrite() {
      if (!writable) throw new StoreError("read-only-transaction");
    },
    async query(sql) {
      if (sql.startsWith("INSERT INTO asset_access"))
        return { rows: [{ version: 2 }] };
      return { rows: [] };
    },
    sessions: {
      getValid: async ({ id: sessionId }) => ({
        id: sessionId,
        subjectId: bySession.get(sessionId).id,
      }),
    },
    subjects: { get: async (subjectId) => subject(subjectId) },
    audit: { append: async (row) => audit.push(row) },
    outbox: { enqueue: () => {} },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id: subjectId }) => subject(subjectId),
          findByObject: async ({ objectId }) => byObject(objectId),
        },
      }),
    },
  });
  const directory = {
    operationTimeoutMs: 5000,
    async inspect() {
      throw new Error("no person is inspected here");
    },
    inspectGroup,
  };
  const services = createFolderServices({
    store: {
      read: (fn) => fn(tx(false)),
      transaction: (fn) => fn(tx(true)),
    },
    clock: () => NOW,
    tenantId: TENANT,
    directory,
    administratorEvidence: { configured: false },
    factsLoader: {
      load: async () => ({ ...structuredClone(facts), readRemaining: {} }),
    },
  });
  return { services, people, audit };
}

/** Fresh directory evidence for a group of the test tenant. */
const groupEvidence = (objectId) => ({
  tenantId: TENANT,
  objectId,
  displayName: `Group ${objectId}`,
  complete: true,
  verifiedAt: NOW - 1,
  expiresAt: NOW + 60000,
});
const inheritedGroups = (page) =>
  page.inherited
    .filter((r) => r.principal.type === "group")
    .map((r) => r.principal.objectId)
    .sort();

/** The three reads a manager of team (dana) makes, each with its answer. */
async function threeReads(w) {
  const dana = w.people.dana;
  const folder = await w.services.inspectGrants({
    actor: dana,
    folderId: id("team"),
  });
  const document = await w.services.getAssetGrants({
    actor: dana,
    documentId: DOC,
  });
  const put = await w.services.setAssetGrants({
    actor: dana,
    documentId: DOC,
    input: { grants: [] },
    ifMatch: document.etag,
    requestId: "r-put",
  });
  return { folder, document: document.value, put: put.value };
}

test("a group the directory refuses, named only by a folder above, is left out of inherited and refuses nothing", async () => {
  const kept = randomUUID(),
    refused = randomUUID(),
    asked = [];
  const w = world({
    rootGroups: [group(kept), group(refused)],
    async inspectGroup(objectId) {
      asked.push(objectId);
      // A deleted group, or one outside the directory's reach.
      if (objectId === refused)
        throw new IdentityError("authentication-required");
      return groupEvidence(objectId);
    },
  });
  const { folder, document, put } = await threeReads(w);
  assert.ok(asked.includes(refused));
  for (const page of [folder, document, put]) {
    assert.deepEqual(inheritedGroups(page), [kept]);
    assert.equal(page.generalAccess, "parent");
  }
  // The people rows stay: dana owns root; team's own grants reach the document.
  assert.ok(
    folder.inherited.some(
      (r) =>
        r.principal.objectId === w.people.dana.objectId &&
        r.through.folderId === id("root"),
    ),
  );
  assert.ok(
    document.inherited.some(
      (r) =>
        r.principal.objectId === w.people.bob.objectId &&
        r.through.folderId === id("team"),
    ),
  );
  assert.equal(w.audit.length, 1);
});

test("a directory outage while inspecting a folder above's groups leaves inherited out, nothing more", async () => {
  const above = randomUUID();
  const w = world({
    rootGroups: [group(above)],
    async inspectGroup() {
      throw new Error("directory unavailable");
    },
  });
  const { folder, document, put } = await threeReads(w);
  for (const page of [folder, document, put]) {
    assert.equal(Object.hasOwn(page, "inherited"), false);
    assert.equal(page.generalAccess, "parent");
  }
  assert.deepEqual(folder.items.length, 4);
  assert.equal(w.audit.length, 1);
});

test("more than 100 groups named only by folders above: the reads answer, past the bound left out", async () => {
  const rootGroups = Array.from({ length: 60 }, () => group(randomUUID())),
    teamGroups = Array.from({ length: 60 }, () => group(randomUUID()));
  const w = world({
    rootGroups,
    teamGroups,
    async inspectGroup(objectId) {
      return groupEvidence(objectId);
    },
  });
  const { document, put } = await threeReads(w);
  for (const page of [document, put])
    assert.equal(inheritedGroups(page).length, 100);
  // broadened inherits from team and root: the same 120 groups, 100 shown.
  const broadened = await w.services.inspectGrants({
    actor: w.people.dana,
    folderId: id("broadened"),
  });
  assert.equal(inheritedGroups(broadened).length, 100);
});
