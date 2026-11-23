// DG-335: the inbox services' API-key admission, which only the MCP inbox
// adapter opens; the HTTP /api/v1/me/inbox adapter never passes it. Kept apart
// from the facade tests so it imports only the services and the inbox routes.
import assert from "node:assert/strict";
import test from "node:test";
import {
  inboxAdapter,
  mcpInboxAdapter,
} from "../../server/managed/routes/inbox.mjs";
import { createInbox } from "../../server/managed/notification-services.mjs";

const PERSON = "33333333-3333-4333-8333-333333333333";
const ACTOR = Object.freeze({ id: PERSON, credential: "api-key" });
const ENTRY = "44444444-4444-4444-8444-444444444444";
const INBOX_METHODS = ["list", "unread", "markRead", "markAllRead"];

function recorder(names) {
  const calls = [];
  const adapter = Object.fromEntries(
    names.map((name) => [
      name,
      async (input) => {
        calls.push([name, input]);
        return { name };
      },
    ]),
  );
  return { adapter, calls };
}

test("only the MCP inbox adapter opens the API-key admission", async () => {
  const { adapter: services, calls } = recorder([
    ...INBOX_METHODS,
    "watch",
    "setWatch",
    "settings",
    "setSettings",
  ]);
  const paging = { pagination: { begin() {}, page() {} }, tenantId: "t" };
  const http = inboxAdapter({ inbox: services, ...paging });
  const mcp = mcpInboxAdapter({ inbox: services, ...paging });
  for (const adapter of [http, mcp]) {
    await adapter.list({ actor: ACTOR, position: null, limit: 5 });
    await adapter.unread({ actor: ACTOR });
    await adapter.markRead({ actor: ACTOR, entryId: ENTRY });
    await adapter.markAllRead({ actor: ACTOR });
  }
  assert.deepEqual(calls, [
    ["list", { actor: ACTOR, position: null, limit: 5 }],
    ["unread", { actor: ACTOR }],
    ["markRead", { actor: ACTOR, entryId: ENTRY }],
    ["markAllRead", { actor: ACTOR }],
    ["list", { actor: ACTOR, position: null, limit: 5, apiKey: true }],
    ["unread", { actor: ACTOR, apiKey: true }],
    ["markRead", { actor: ACTOR, entryId: ENTRY, apiKey: true }],
    ["markAllRead", { actor: ACTOR, apiKey: true }],
  ]);
  assert.deepEqual(Object.keys(mcp).sort(), [
    "list",
    "markAllRead",
    "markRead",
    "pagination",
    "tenantId",
    "unread",
  ]);
  for (const name of INBOX_METHODS) {
    const inbox = { ...services };
    delete inbox[name];
    assert.throws(
      () => mcpInboxAdapter({ inbox, ...paging }),
      /MCP inbox requires/,
    );
  }
});

test("the inbox services admit an API key only with the explicit option", async () => {
  const statements = [];
  const tx = {
    query: async (sql, params) => {
      statements.push(params);
      return { rows: [{ id: params[0], unread: false }], rowCount: 0 };
    },
  };
  const context = {
    store: {
      transaction: async (work) => work(tx),
      read: async (work) => work(tx),
    },
    authenticate: async () => ({ now: 0 }),
  };
  const inbox = createInbox({ context, sources: {} });
  const session = Object.freeze({ id: PERSON });
  const notFound = { name: "StoreError", code: "not-found" };
  for (const actor of [ACTOR, { ...ACTOR, credential: "other" }])
    for (const call of [
      () => inbox.markRead({ actor, entryId: ENTRY }),
      () => inbox.markAllRead({ actor }),
      () => inbox.unread({ actor }),
      () => inbox.list({ actor }),
    ])
      await assert.rejects(async () => call(), notFound);
  for (const actor of [
    { ...ACTOR, credential: "other" },
    { id: PERSON, credential: null },
  ])
    await assert.rejects(
      async () => inbox.markRead({ actor, entryId: ENTRY, apiKey: true }),
      notFound,
    );
  for (const apiKey of ["yes", 1, null])
    await assert.rejects(
      async () => inbox.markRead({ actor: ACTOR, entryId: ENTRY, apiKey }),
      { name: "StoreError", code: "invalid-input" },
    );
  assert.deepEqual(statements, []);
  // Admitted: the key's own person, the same statements as a session.
  await inbox.markRead({ actor: ACTOR, entryId: ENTRY, apiKey: true });
  await inbox.markRead({ actor: session, entryId: ENTRY });
  await inbox.markAllRead({ actor: ACTOR, apiKey: true });
  assert.deepEqual(statements, [[ENTRY, PERSON], [ENTRY, PERSON], [PERSON]]);
});
