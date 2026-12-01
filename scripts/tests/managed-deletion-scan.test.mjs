import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { SCAN_EXAMINE_FACTOR } from "../../server/managed/read-services.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

// scanDeleted against a fake read transaction and an injected facts loader;
// decisions come from the real policy evaluator over the shared fixture.
// Restorable (allowed) pages need real projections and are covered on
// PostgreSQL in scripts/integration/managed-deletion-routes.test.mjs.

const TENANT = randomUUID();
const EPOCH = 41;

// The fixture's tenant is "T"; the service requires a UUID tenant.
function retenant(value) {
  if (value === "T") return TENANT;
  if (Array.isArray(value)) return value.map(retenant);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, retenant(v)]),
    );
  return value;
}

function world({ tombstones = 3, folderLoader } = {}) {
  const base = retenant(fixture());
  const ids = Array.from({ length: tombstones }, () => randomUUID()).sort();
  const restricted = randomUUID();
  const calls = { candidates: [], facts: [] };
  const state = { budgetAt: null, unavailableAt: null };
  // Each tombstone is the fixture's shared document (owner carol, folder
  // team) under a new ID; alice is a team reader and may restore none.
  const factsFor = (id) => {
    const facts = structuredClone(base.facts);
    facts.documents[id] = {
      ...facts.documents.shared,
      id,
      deletedAt: new Date(NOW - 5).toISOString(),
    };
    return facts;
  };
  const folderFacts = () => {
    const facts = structuredClone(base.facts);
    facts.folders[restricted] = {
      ...facts.folders.restricted,
      id: restricted,
    };
    facts.grants[restricted] = facts.grants.restricted;
    facts.publicAreas[restricted] = false;
    return facts;
  };
  const factsLoader = {
    async load(_tx, { action, resource }) {
      calls.facts.push({ action, id: resource.id });
      if (action === "folder.read")
        return {
          ...(folderLoader?.(resource.id) ?? folderFacts()),
          readRemaining: {},
        };
      const index = calls.facts.filter(
        (c) => c.action === "document.deleted.read",
      ).length;
      if (state.budgetAt === index)
        throw new StoreError("read-budget-exceeded");
      if (state.unavailableAt === index) return { readRemaining: {} };
      return { ...factsFor(resource.id), readRemaining: {} };
    },
  };
  const tx = {
    policyEpoch: EPOCH,
    canWrite() {
      return false;
    },
    write() {
      throw new StoreError("read-only-transaction");
    },
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: currentActor.id }),
    },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({
            id,
            tenantId: TENANT,
            objectId: currentActor.objectId,
          }),
        },
        documents: {
          // Same contract as read-models `candidates`: ordered by ID after
          // `after`, `limit` rows plus an exhaustion flag.
          async listDeletedCandidates(v) {
            calls.candidates.push(v);
            const rest = ids.filter((id) => v.after === null || id > v.after);
            const selected = rest.slice(0, v.limit);
            const exhausted = rest.length <= v.limit;
            return {
              items: selected.map((id) => ({ id })),
              nextPosition: exhausted ? null : selected.at(-1),
              exhausted,
            };
          },
        },
      }),
    },
  };
  let currentActor = null;
  const services = createDeletionServices({
    store: { read: (fn) => fn(tx) },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader,
  });
  const scan = (who, input = {}) => {
    currentActor = { ...base.actors[who], sessionId: randomUUID() };
    return services.scanDeleted({
      actor: currentActor,
      position: null,
      limit: 1,
      ...input,
    });
  };
  return { ids, restricted, calls, state, scan };
}

test("hidden tombstones never produce a continuation", async () => {
  const w = world({ tombstones: 3 });
  const page = await w.scan("alice", { limit: 1 });
  assert.deepEqual(page, {
    items: [],
    nextPosition: null,
    exhausted: true,
    policyVersion: String(EPOCH),
  });
  // Every denied candidate was examined (and skipped) in this one call.
  assert.equal(
    w.calls.facts.filter((c) => c.action === "document.deleted.read").length,
    3,
  );
  // Candidate batches request limit + 1 for the look-ahead.
  assert.equal(w.calls.candidates[0].limit, 2);
  assert.equal(w.calls.candidates[0].tenantId, TENANT);
});

test("a policy outage is a failure, not a skipped or empty page", async () => {
  const w = world({ tombstones: 2 });
  w.state.unavailableAt = 2;
  await assert.rejects(w.scan("alice"), { code: "unavailable" });
});

test("budget: first candidate fails, later stop continues after last examined", async () => {
  const first = world({ tombstones: 3 });
  first.state.budgetAt = 1;
  await assert.rejects(first.scan("alice"), { code: "read-budget-exceeded" });
  const later = world({ tombstones: 3 });
  later.state.budgetAt = 3;
  const page = await later.scan("alice", { limit: 5 });
  // Residual (same as the live list): a budget stop reports a continuation
  // after the last examined candidate even though nothing was returned.
  assert.deepEqual(page, {
    items: [],
    nextPosition: later.ids[1],
    exhausted: false,
    policyVersion: String(EPOCH),
  });
});

test("examine cap stops the scan with a continuation", async () => {
  const cap = 100 * SCAN_EXAMINE_FACTOR;
  const w = world({ tombstones: cap + 3 });
  const page = await w.scan("alice", { limit: 100 });
  assert.equal(page.items.length, 0);
  assert.equal(page.exhausted, false);
  assert.equal(page.nextPosition, w.ids[cap - 1]);
});

test("folder filter: unreadable and unknown folders are the same not-found", async () => {
  const w = world({ tombstones: 2 });
  const errors = [];
  for (const folderId of [w.restricted, randomUUID()])
    await assert.rejects(
      w.scan("alice", { filters: { folderId } }),
      (error) => {
        errors.push([error.name, error.code, error.message]);
        return true;
      },
    );
  assert.deepEqual(errors[0], ["StoreError", "not-found", "not-found"]);
  assert.deepEqual(errors[0], errors[1]);
  // The folder is authorized before any candidate is read.
  assert.equal(w.calls.candidates.length, 0);
  // A readable folder (alice reads team) scans with the filter.
  const readable = randomUUID();
  const team = world({
    tombstones: 2,
    folderLoader: () => {
      const facts = retenant(fixture()).facts;
      facts.folders[readable] = { ...facts.folders.team, id: readable };
      facts.grants[readable] = facts.grants.team;
      return facts;
    },
  });
  const page = await team.scan("alice", { filters: { folderId: readable } });
  assert.deepEqual(page.items, []);
  assert.equal(page.nextPosition, null);
  assert.equal(team.calls.candidates[0].folderId, readable);
});

test("input validation precedes the transaction", async () => {
  const w = world();
  for (const input of [
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { position: "nope" },
    { filters: { folderId: "nope" } },
    { filters: { ownerId: randomUUID() } },
  ])
    await assert.rejects(w.scan("alice", input));
  assert.equal(w.calls.candidates.length + w.calls.facts.length, 0);
});
