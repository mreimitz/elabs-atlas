/**
 * component_list's reads (component-services.mjs `summaries`): several at
 * once, in input order, and none started after the call's deadline (owner
 * report 2026-10-21: fifty reads one after another outran the MCP socket
 * timeout on every call). The store here answers each read transaction
 * directly; the reads' own policy checks are covered on PostgreSQL in
 * scripts/integration/managed-components.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createComponentServices } from "../../server/managed/component-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const TENANT = "00000000-0000-4000-8000-000000000001";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { id: ID(100) };

function services({ store, clock, seam }) {
  return createComponentServices({
    store,
    tenantId: TENANT,
    clock,
    contentServices: { preparedCommands: { prepareSave() {} } },
    catalog: { readAll: async () => ({ entries: [] }) },
    loadEngine: async () => ({
      diagramKind: ({ kind }) => kind ?? "architecture",
      componentUses: (kind) => [{ kind, element: "node", use: "link" }],
    }),
    readServices: { scan() {} },
    publicError: (error) => error,
    componentReadSeam: seam,
  });
}

const readOf = (documentId) => ({
  status: { documentId, title: `Part ${documentId.slice(-2)}` },
  fields: { valid: true, kind: "architecture", description: "A part." },
});

/**
 * A store whose read transactions run their callback with a fresh `tx`, counting how many run
 * at once, and a seam that authenticates and reads each component's status in it.
 */
function harness({ readStatus, onTransaction = () => {} }) {
  const transactions = [],
    authenticated = [];
  let active = 0,
    most = 0;
  const store = {
    read: async (fn) => {
      const tx = { n: transactions.length };
      transactions.push(tx);
      active++;
      most = Math.max(most, active);
      onTransaction(tx);
      try {
        return await fn(tx);
      } finally {
        active--;
      }
    },
  };
  const seam = {
    authenticate: async (tx) => {
      authenticated.push(tx);
      return { tx };
    },
    readStatus: async (tx, actor, state, documentId) => {
      assert.equal(state.tx, tx);
      return readStatus(tx, documentId);
    },
  };
  return {
    store,
    seam,
    transactions,
    authenticated,
    most: () => most,
  };
}

test("summaries reads in one transaction, authenticated once, in input order, skipping gone ones", async () => {
  const perTransaction = new Map();
  const h = harness({
    readStatus: async (tx, documentId) => {
      perTransaction.set(tx.n, (perTransaction.get(tx.n) ?? 0) + 1);
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (documentId === ID(5)) throw new StoreError("not-found");
      return readOf(documentId);
    },
  });
  const ids = Array.from({ length: 10 }, (_, i) => ID(i + 1));
  const { items, complete } = await services({
    store: h.store,
    seam: h.seam,
    clock: () => 0,
  }).summaries({ actor, documentIds: ids });
  // DG-343: one transaction for all ten components, one person and key read.
  assert.equal(h.most(), 1);
  assert.equal(h.transactions.length, 1);
  assert.deepEqual(h.authenticated, h.transactions);
  assert.equal(
    [...perTransaction.values()].reduce((a, b) => a + b, 0),
    ids.length,
  );
  assert.equal(complete, true);
  assert.deepEqual(
    items.map((item) => item.status.documentId),
    ids.filter((id) => id !== ID(5)),
  );
  assert.deepEqual(items[0].uses, [
    { kind: "architecture", element: "node", use: "link" },
  ]);
});

test("summaries starts no read at or after the deadline and says the list is incomplete", async () => {
  // Each component read takes one second of the clock as it starts.
  let now = 0;
  const started = [];
  const h = harness({
    readStatus: async (tx, documentId) => {
      started.push(documentId);
      now += 1000;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return readOf(documentId);
    },
  });
  const ids = Array.from({ length: 10 }, (_, i) => ID(i + 1));
  const { items, complete } = await services({
    store: h.store,
    seam: h.seam,
    clock: () => now,
  }).summaries({ actor, documentIds: ids, deadline: 2500 });
  assert.deepEqual(started, ids.slice(0, 3));
  assert.equal(complete, false);
  assert.deepEqual(
    items.map((item) => item.status.documentId),
    ids.slice(0, 3),
  );
  // Without a deadline every component is read.
  started.length = 0;
  now = 0;
  const all = await services({
    store: h.store,
    seam: h.seam,
    clock: () => now,
  }).summaries({
    actor,
    documentIds: ids,
  });
  assert.equal(started.length, ids.length);
  assert.equal(all.complete, true);
});

test("a transaction that reaches the read budget after a component stops there; at its first it fails", async () => {
  // DG-332: the components of one transaction share its read budget.
  const ids = Array.from({ length: 8 }, (_, i) => ID(i + 1));
  const h = harness({
    readStatus: async (tx, documentId) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (documentId === ID(6)) throw new StoreError("read-budget-exceeded");
      return readOf(documentId);
    },
  });
  const { items, complete } = await services({
    store: h.store,
    seam: h.seam,
    clock: () => 0,
  }).summaries({ actor, documentIds: ids });
  assert.equal(complete, false);
  // The components after the refused one go on in a second transaction.
  assert.equal(h.transactions.length, 2);
  // The refused component is missing; the others are read.
  assert.deepEqual(
    items.map((item) => item.status.documentId),
    ids.filter((id) => id !== ID(6)),
  );
  // A budget refusal of a transaction's first component fails the call.
  const first = harness({
    readStatus: async (tx, documentId) => {
      if (documentId === ID(1)) throw new StoreError("read-budget-exceeded");
      await new Promise((resolve) => setTimeout(resolve, 5));
      return readOf(documentId);
    },
  });
  await assert.rejects(
    services({
      store: first.store,
      seam: first.seam,
      clock: () => 0,
    }).summaries({ actor, documentIds: ids }),
    (error) => error.code === "read-budget-exceeded",
  );
});
