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
const DOCUMENT = "55555555-5555-4555-8555-555555555555";
const INBOX_METHODS = ["list", "unread", "markRead", "markAllRead"];
// DG-335 E2a: the person's own notification choices.
const CHOICE_METHODS = ["watch", "setWatch", "settings", "setSettings"];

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
    ...CHOICE_METHODS,
  ]);
  const paging = { pagination: { begin() {}, page() {} }, tenantId: "t" };
  const http = inboxAdapter({ inbox: services, ...paging });
  const mcp = mcpInboxAdapter({ inbox: services, ...paging });
  for (const adapter of [http, mcp]) {
    await adapter.list({ actor: ACTOR, position: null, limit: 5 });
    await adapter.unread({ actor: ACTOR });
    await adapter.markRead({ actor: ACTOR, entryId: ENTRY });
    await adapter.markAllRead({ actor: ACTOR });
    await adapter.watch({ actor: ACTOR, documentId: DOCUMENT });
    await adapter.setWatch({
      actor: ACTOR,
      documentId: DOCUMENT,
      state: "mute",
    });
    await adapter.settings({ actor: ACTOR });
    await adapter.setSettings({ actor: ACTOR, offEvents: ["mention"] });
  }
  assert.deepEqual(calls, [
    ["list", { actor: ACTOR, position: null, limit: 5 }],
    ["unread", { actor: ACTOR }],
    ["markRead", { actor: ACTOR, entryId: ENTRY }],
    ["markAllRead", { actor: ACTOR }],
    ["watch", { actor: ACTOR, documentId: DOCUMENT }],
    ["setWatch", { actor: ACTOR, documentId: DOCUMENT, state: "mute" }],
    ["settings", { actor: ACTOR }],
    ["setSettings", { actor: ACTOR, offEvents: ["mention"] }],
    ["list", { actor: ACTOR, position: null, limit: 5, apiKey: true }],
    ["unread", { actor: ACTOR, apiKey: true }],
    ["markRead", { actor: ACTOR, entryId: ENTRY, apiKey: true }],
    ["markAllRead", { actor: ACTOR, apiKey: true }],
    ["watch", { actor: ACTOR, documentId: DOCUMENT, apiKey: true }],
    [
      "setWatch",
      { actor: ACTOR, documentId: DOCUMENT, state: "mute", apiKey: true },
    ],
    ["settings", { actor: ACTOR, apiKey: true }],
    ["setSettings", { actor: ACTOR, offEvents: ["mention"], apiKey: true }],
  ]);
  assert.deepEqual(Object.keys(mcp).sort(), [
    "list",
    "markAllRead",
    "markRead",
    "pagination",
    "setSettings",
    "setWatch",
    "settings",
    "tenantId",
    "unread",
    "watch",
  ]);
  // Without the choice services the MCP adapter offers the inbox alone (its
  // choice verbs then answer service-unavailable); it never invents them.
  const inboxOnly = Object.fromEntries(
    INBOX_METHODS.map((name) => [name, services[name]]),
  );
  assert.deepEqual(
    Object.keys(mcpInboxAdapter({ inbox: inboxOnly, ...paging })).sort(),
    ["list", "markAllRead", "markRead", "pagination", "tenantId", "unread"],
  );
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

test("the watch and notification settings services admit an API key only with the explicit option", async () => {
  const statements = [];
  const tx = {
    query: async (sql, params) => {
      // The schema probe (no person in it) answers a migrated database.
      if (sql.includes("pg_attribute"))
        return { rows: [{ notification_email: true }], rowCount: 1 };
      statements.push(params);
      return { rows: [{ off_events: [], email_mode: "each" }], rowCount: 1 };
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
  const notFound = { name: "StoreError", code: "not-found" };
  // A key without the option, and any credential but a key with it: refused
  // before any statement, exactly like the browser-only routes.
  for (const call of [
    (actor, extra) => inbox.watch({ actor, documentId: DOCUMENT, ...extra }),
    (actor, extra) =>
      inbox.setWatch({ actor, documentId: DOCUMENT, state: "mute", ...extra }),
    (actor, extra) => inbox.settings({ actor, ...extra }),
    (actor, extra) => inbox.setSettings({ actor, offEvents: [], ...extra }),
  ]) {
    await assert.rejects(async () => call(ACTOR, {}), notFound);
    await assert.rejects(
      async () => call({ ...ACTOR, credential: "other" }, { apiKey: true }),
      notFound,
    );
    await assert.rejects(async () => call(ACTOR, { apiKey: "yes" }), {
      name: "StoreError",
      code: "invalid-input",
    });
  }
  assert.deepEqual(statements, []);
  // Admitted: the key's own person reads and replaces only their own settings.
  assert.deepEqual(await inbox.settings({ actor: ACTOR, apiKey: true }), {
    offEvents: [],
    email: "each",
    emailAvailable: false,
  });
  await inbox.setSettings({ actor: ACTOR, offEvents: [], apiKey: true });
  for (const params of statements) assert.equal(params[0], PERSON);
});
