// DG-400 S2: the SCIM plugin's identity hook (identity-port/scim-deactivation.mjs)
// over an in-memory store. PostgreSQL evidence (the block's triggers, the
// deferred session check, the engine's 500 on an Atlas failure) lives in
// scripts/integration/managed-scim.test.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import {
  SCIM_USER_AUDIT_ACTIONS,
  createScimIdentityHooks,
} from "../../server/managed/identity-port/scim-deactivation.mjs";
import { scimRequestContext } from "../../server/managed/identity-port/scim.mjs";
import {
  setRequestId,
  withRequestIdScope,
} from "../../server/managed/request-id.mjs";

const TENANT = randomUUID();
const NOW = Date.parse("2026-12-19T10:00:00Z");

function fixture() {
  const subjectId = randomUUID();
  const userId = randomUUID();
  const tokenId = randomUUID();
  const creator = randomUUID();
  const state = {
    blocked: new Set(),
    writes: [],
    audit: [],
    outbox: [],
    deleted: [],
    commits: 0,
    options: [],
  };
  const subjects = new Map([[userId.toLowerCase(), subjectId]]);
  const store = {
    async transaction(fn, options) {
      state.options.push(options);
      const pending = { writes: [], audit: [], outbox: [], blocked: null };
      const tx = {
        directoryBlocks: {
          lockSubject: async ({ tenantId, objectId }) => {
            assert.equal(tenantId, TENANT);
            const id = subjects.get(objectId);
            return id ? { id, blocked: state.blocked.has(id) } : null;
          },
          block: async (input) => {
            pending.writes.push(["block", input]);
            pending.blocked = ["add", input.subjectId];
            return true;
          },
          lift: async (input) => {
            pending.writes.push(["lift", input]);
            pending.blocked = ["delete", input.subjectId];
            return true;
          },
        },
        provisioningTokens: {
          creator: async ({ tenantId, id }) =>
            tenantId === TENANT && id === tokenId ? creator : null,
        },
        apiKeys: {
          revokeAll: async (input) => {
            pending.writes.push(["apiKeys.revokeAll", input]);
            return 2;
          },
        },
        sessions: {
          revokeAll: async (input) => {
            pending.writes.push(["sessions.revokeAll", input]);
            return 2;
          },
        },
        audit: { append: async (row) => pending.audit.push(row) },
        outbox: { enqueue: (row) => pending.outbox.push(row) },
      };
      const result = await fn(tx);
      // Committed only when the callback returned: a throw changes nothing.
      state.writes.push(...pending.writes);
      state.audit.push(...pending.audit);
      state.outbox.push(...pending.outbox);
      if (pending.blocked)
        state.blocked[pending.blocked[0]](pending.blocked[1]);
      state.commits++;
      return result;
    },
  };
  const database = {
    deleteMany: async (input) => {
      state.deleted.push(input);
      return 1;
    },
  };
  const hooks = createScimIdentityHooks({
    store,
    tenantId: TENANT,
    clock: () => NOW,
  });
  const run = (active, { token = tokenId, requestId = "scim-req-1" } = {}) =>
    withRequestIdScope(() => {
      setRequestId(requestId);
      return scimRequestContext.run(Object.freeze({ tokenId: token }), () =>
        hooks.reconcileUser({ userId, active, sources: [] }, { database }),
      );
    });
  return { state, run, subjectId, userId, tokenId, creator, database, hooks };
}

test("the hook refuses to build without a store, tenant or clock", () => {
  const store = { transaction: async () => {} };
  assert.throws(() =>
    createScimIdentityHooks({ tenantId: TENANT, clock: Date.now }),
  );
  assert.throws(() =>
    createScimIdentityHooks({ store, tenantId: "x", clock: Date.now }),
  );
  assert.throws(() => createScimIdentityHooks({ store, tenantId: TENANT }));
  assert.throws(() =>
    createScimIdentityHooks({
      store,
      tenantId: TENANT,
      clock: Date.now,
      credentialRevocations: {},
    }),
  );
});

test("outside a verified SCIM request the hook throws and writes nothing", async () => {
  const f = fixture();
  await assert.rejects(
    f.hooks.reconcileUser(
      { userId: f.userId, active: false, sources: [] },
      { database: f.database },
    ),
    /No verified SCIM request/,
  );
  assert.deepEqual(f.state.deleted, []);
  assert.equal(f.state.commits, 0);
});

test("a deactivation ends the engine membership, revokes everything, blocks and audits once", async () => {
  const f = fixture();
  await f.run(false);
  assert.deepEqual(f.state.deleted, [
    { model: "atlasSsoMember", where: [{ field: "userId", value: f.userId }] },
  ]);
  assert.deepEqual(f.state.options, [{ policyMutation: true }]);
  const at = new Date(NOW);
  assert.deepEqual(f.state.writes, [
    [
      "apiKeys.revokeAll",
      { subjectId: f.subjectId, now: at, reason: "suspension" },
    ],
    ["sessions.revokeAll", { subjectId: f.subjectId, now: at }],
    [
      "block",
      { tenantId: TENANT, subjectId: f.subjectId, tokenId: f.tokenId, at },
    ],
  ]);
  assert.deepEqual(f.state.audit, [
    {
      actorId: f.creator,
      action: SCIM_USER_AUDIT_ACTIONS.deactivate,
      resourceId: TENANT,
      requestId: "scim-req-1",
      details: { subjectId: f.subjectId, tokenId: f.tokenId },
    },
  ]);
  assert.deepEqual(f.state.outbox, [
    {
      type: "access.revoked",
      resourceId: f.subjectId,
      requestId: "scim-req-1",
    },
  ]);
  assert.ok(f.state.blocked.has(f.subjectId));
});

test("a repeated deactivation writes nothing in Atlas and audits nothing", async () => {
  const f = fixture();
  await f.run(false);
  await f.run(false, { requestId: "scim-req-2" });
  assert.equal(f.state.writes.length, 3);
  assert.equal(f.state.audit.length, 1);
  assert.equal(f.state.outbox.length, 1);
  // The engine membership delete is idempotent and runs again.
  assert.equal(f.state.deleted.length, 2);
});

test("a reactivation lifts the block and audits it on the tenant", async () => {
  const f = fixture();
  await f.run(false);
  await f.run(true, { requestId: "scim-req-3" });
  assert.equal(f.state.blocked.has(f.subjectId), false);
  assert.deepEqual(f.state.writes.at(-1), [
    "lift",
    { tenantId: TENANT, subjectId: f.subjectId },
  ]);
  assert.deepEqual(f.state.audit.at(-1), {
    actorId: f.creator,
    action: SCIM_USER_AUDIT_ACTIONS.reactivate,
    resourceId: TENANT,
    requestId: "scim-req-3",
    details: { subjectId: f.subjectId, tokenId: f.tokenId },
  });
  // A reactivation never touches the engine membership.
  assert.equal(f.state.deleted.length, 1);
  // Nothing more to lift: a second reactivation writes nothing.
  await f.run(true);
  assert.equal(f.state.audit.length, 2);
});

test("an active person who was never blocked: nothing written", async () => {
  const f = fixture();
  await f.run(true);
  assert.deepEqual(f.state.writes, []);
  assert.deepEqual(f.state.audit, []);
  assert.deepEqual(f.state.deleted, []);
});

test("a person Atlas has never seen: nothing written in Atlas", async () => {
  const f = fixture();
  const other = randomUUID();
  await withRequestIdScope(() =>
    scimRequestContext.run({ tokenId: f.tokenId }, () =>
      f.hooks.reconcileUser(
        { userId: other, active: false, sources: [] },
        { database: f.database },
      ),
    ),
  );
  assert.deepEqual(f.state.writes, []);
  assert.deepEqual(f.state.audit, []);
  assert.equal(f.state.deleted[0].where[0].value, other);
});

test("a token that is not the tenant's fails the deactivation and commits nothing", async () => {
  const f = fixture();
  await assert.rejects(
    f.run(false, { token: randomUUID() }),
    /not this tenant/,
  );
  assert.deepEqual(f.state.writes, []);
  assert.deepEqual(f.state.audit, []);
  assert.equal(f.state.blocked.size, 0);
});

test("the composition's revocation registry ends the API keys when given", async () => {
  const f = fixture();
  const calls = [];
  const hooks = createScimIdentityHooks({
    store: {
      transaction: (fn) =>
        fn({
          directoryBlocks: {
            lockSubject: async () => ({ id: f.subjectId, blocked: false }),
            block: async () => true,
          },
          provisioningTokens: { creator: async () => f.creator },
          apiKeys: {
            revokeAll: async () => assert.fail("bypassed the registry"),
          },
          sessions: { revokeAll: async () => 0 },
          audit: { append: async () => {} },
          outbox: { enqueue: () => {} },
        }),
    },
    tenantId: TENANT,
    clock: () => NOW,
    credentialRevocations: {
      revokeAll: async (_tx, input) => calls.push(input),
    },
  });
  await scimRequestContext.run({ tokenId: f.tokenId }, () =>
    hooks.reconcileUser(
      { userId: f.userId, active: false, sources: [] },
      { database: f.database },
    ),
  );
  assert.deepEqual(calls, [
    { subjectId: f.subjectId, now: new Date(NOW), reason: "suspension" },
  ]);
});

test("without a request ID scope the audit still carries a fresh request ID", async () => {
  const f = fixture();
  const audit = [];
  const hooks = createScimIdentityHooks({
    store: {
      transaction: (fn) =>
        fn({
          directoryBlocks: {
            lockSubject: async () => ({ id: f.subjectId, blocked: false }),
            block: async () => true,
          },
          provisioningTokens: { creator: async () => f.creator },
          apiKeys: { revokeAll: async () => 0 },
          sessions: { revokeAll: async () => 0 },
          audit: { append: async (row) => audit.push(row) },
          outbox: { enqueue: () => {} },
        }),
    },
    tenantId: TENANT,
    clock: () => NOW,
  });
  await scimRequestContext.run({ tokenId: f.tokenId }, () =>
    hooks.reconcileUser(
      { userId: f.userId, active: false, sources: [] },
      { database: f.database },
    ),
  );
  assert.match(audit[0].requestId, /^[0-9a-f-]{36}$/);
});
