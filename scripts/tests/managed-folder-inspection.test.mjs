import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { identityHarness, tenantId } from "./helpers/identity-harness.mjs";

const tokens = (result) => ({ sessionToken: result.cookies[0].value });

// The harness storage shaped like PostgreSQL for the service context: only
// the session recheck is reachable; any domain write would throw. `extra`
// adds the DG-130 invitation reads (`administration`, subject `upsert` and
// `invited`) for the tests that need them.
function serviceStore(store, extra = {}) {
  const wrap = (tx, writable) => ({
    canWrite() {
      return Boolean(writable);
    },
    write() {
      if (!writable) throw new StoreError("read-only-transaction");
    },
    sessions: { getValid: (input) => tx.sessions.getValid(input) },
    subjects: { get: (id) => tx.subjects.get(id), ...extra.subjects },
    ...(extra.administration ? { administration: extra.administration } : {}),
    readModels: {
      withMetadataBudget: () => ({
        subjects: { get: ({ id }) => tx.subjects.get(id) },
        metadataConsumption: () => ({ total: 0, headers: 0 }),
      }),
    },
  });
  return {
    read: (fn) => store.read((tx) => fn(wrap(tx, false))),
    transaction: (fn) => store.transaction((tx) => fn(wrap(tx, true))),
  };
}

test("the first failed selection stops all further directory inspection and aborts in-flight calls", async () => {
  const h = identityHarness();
  const actor = await h.identity.authenticate(tokens(await h.login()));
  const calls = [];
  let budget;
  const directory = {
    operationTimeoutMs: 5000,
    operationBudget: () =>
      (budget = {
        controller: new AbortController(),
        concurrency: 2,
        maxUserInspections: 100,
      }),
    async inspect(objectId, given) {
      assert.equal(given, budget);
      calls.push(objectId);
      if (calls.length === 1)
        // A definitively ineligible selection (guest/disabled).
        throw new IdentityError("authentication-required");
      // The concurrent call is still in flight when the first one fails;
      // without the stop it would succeed and its worker would continue.
      await new Promise((resolve) => setTimeout(resolve, 20));
      return {
        tenantId,
        objectId,
        eligible: true,
        complete: true,
        verifiedAt: h.store.clock(),
        expiresAt: h.store.clock() + 60000,
      };
    },
    async inspectGroup() {
      throw new Error("not used");
    },
  };
  const services = createFolderServices({
    store: serviceStore(h.store),
    clock: h.store.clock,
    tenantId,
    directory,
    // Root bootstrap is the shortest authorized path to inspection.
    administratorEvidence: { check: async () => ({ administrator: true }) },
  });
  const selections = Array.from({ length: 10 }, () => ({
    type: "user",
    tenantId,
    objectId: randomUUID(),
  }));
  await assert.rejects(
    services.create({
      actor,
      requestId: "r",
      input: {
        parentId: null,
        name: "Root",
        accessMode: "restricted",
        owners: [selections[0]],
        grants: selections.map((principal) => ({
          principal,
          role: principal === selections[0] ? "folder-owner" : "reader",
        })),
      },
    }),
    (error) => error.code === "not-found",
  );
  assert.equal(budget.controller.signal.aborted, true);
  // Let the in-flight call settle: its worker must not start another.
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(calls.length, 2);
});

test("DG-130: only a stored person with an active invitation is inspected as invited, and a cancellation before the decision refuses them", async () => {
  const h = identityHarness();
  const actor = await h.identity.authenticate(tokens(await h.login()));
  const eve = randomUUID(),
    bob = randomUUID(),
    asked = [],
    lookedUp = [],
    confirmed = [];
  const directory = {
    operationTimeoutMs: 5000,
    async inspect(objectId, _budget, { invited = false } = {}) {
      asked.push([objectId, invited]);
      const verifiedAt = h.store.clock();
      return {
        tenantId,
        objectId,
        displayName: objectId === eve ? "Eve" : "Bob",
        groupIds: invited ? [] : ["group"],
        eligible: true,
        complete: true,
        identityVersion: invited ? "invitation-1" : "group-1",
        ...(invited ? { eligibilityBasis: "invitation" } : {}),
        verifiedAt,
        expiresAt: verifiedAt + 60000,
      };
    },
    async inspectGroup() {
      throw new Error("not used");
    },
  };
  const store = serviceStore(h.store, {
    // Eve's invitation is active when the directory is asked ...
    administration: {
      async byObjects({ objectIds }) {
        lookedUp.push(...objectIds);
        return new Map([[eve, { subjectId: `s-${eve}`, invited: true }]]);
      },
    },
    subjects: {
      async upsert({ objectId }) {
        return { id: `s-${objectId}`, suspendedAt: null };
      },
      // ... and cancelled by the time the deciding transaction reads it.
      async invited(id) {
        confirmed.push(id);
        return false;
      },
    },
  });
  const services = createFolderServices({
    store,
    clock: h.store.clock,
    tenantId,
    directory,
    administratorEvidence: { check: async () => ({ administrator: true }) },
  });
  const user = (objectId) => ({ type: "user", tenantId, objectId });
  await assert.rejects(
    services.create({
      actor,
      requestId: "r",
      input: {
        parentId: null,
        name: "Root",
        accessMode: "restricted",
        owners: [user(eve)],
        grants: [
          { principal: user(eve), role: "folder-owner" },
          { principal: user(bob), role: "reader" },
        ],
      },
    }),
    (error) => error.code === "not-found",
  );
  assert.deepEqual(lookedUp.sort(), [bob, eve].sort());
  assert.deepEqual(
    asked.sort(),
    [
      [bob, false],
      [eve, true],
    ].sort(),
  );
  // Only invitation evidence needs the in-transaction read.
  assert.deepEqual(confirmed, [`s-${eve}`]);
});
