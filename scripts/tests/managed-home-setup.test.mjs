// DG-491: Home's setup facts (server/managed/home-setup-services.mjs) and
// their route adapter (server/managed/routes/home-setup.mjs) over a stub
// store: who may read and hide, which transaction each uses, and how the
// stored answer becomes the five facts. The facts against PostgreSQL are the
// DB suite scripts/integration/managed-home-setup.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { createHomeSetup } from "../../server/managed/home-setup-services.mjs";
import { homeSetupAdapter } from "../../server/managed/routes/home-setup.mjs";
import { API_KEY_CREDENTIAL } from "../../server/managed/service-context.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ACTOR = Object.freeze({ id: "33333333-3333-4333-8333-333333333333" });
const KEY_ACTOR = Object.freeze({ ...ACTOR, credential: API_KEY_CREDENTIAL });

/** A setup service whose store records each call and answers `row`. */
function setupWith(row = {}, { fail } = {}) {
  const calls = [];
  const tx = (kind) => ({
    query: async (sql, values) => {
      calls.push({ kind, sql, values });
      return { rows: [row] };
    },
  });
  const context = {
    settings: { tenantId: TENANT },
    authenticate: async (_tx, actor) => {
      calls.push({ kind: "authenticate", actor });
      return { now: Date.parse("2026-12-01T12:00:00Z") };
    },
    store: {
      read: async (run) => {
        if (fail) throw fail;
        return run(tx("read"));
      },
      transaction: async (run) => run(tx("transaction")),
    },
  };
  return { setup: createHomeSetup({ context }), calls };
}

test("the read answers the five facts in one read-only transaction", async () => {
  const { setup, calls } = setupWith({
    has_key: true,
    owns_asset: false,
    follows: true,
    hidden: false,
  });
  assert.deepEqual(await setup.setup({ actor: ACTOR }), {
    signedIn: true,
    hasKey: true,
    ownsAsset: false,
    follows: true,
    hidden: false,
  });
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["authenticate", "read"],
  );
  assert.deepEqual(calls[1].values, [ACTOR.id, TENANT]);
  assert.doesNotMatch(calls[1].sql, /\b(INSERT|UPDATE|DELETE)\b/);
  // A revoked key and a muted watch never count.
  assert.match(calls[1].sql, /k\.revoked_at IS NULL/);
  assert.match(calls[1].sql, /w\.state = 'watch'/);
});

test("a missing or non-boolean fact reads as false", async () => {
  const { setup } = setupWith({ has_key: null, owns_asset: "t" });
  assert.deepEqual(await setup.setup({ actor: ACTOR }), {
    signedIn: true,
    hasKey: false,
    ownsAsset: false,
    follows: false,
    hidden: false,
  });
});

test("a personal API key reads only when the caller says so (the MCP read)", async () => {
  const { setup, calls } = setupWith({});
  assert.throws(() => setup.setup({ actor: KEY_ACTOR }), {
    name: "StoreError",
    code: "not-found",
  });
  assert.throws(() => setup.setup({ actor: ACTOR, apiKey: "yes" }), {
    name: "StoreError",
    code: "invalid-input",
  });
  assert.deepEqual(calls, []);
  await setup.setup({ actor: KEY_ACTOR, apiKey: true });
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["authenticate", "read"],
  );
});

test("the hide is the browser session's alone and inserts at most once", async () => {
  const { setup, calls } = setupWith({});
  assert.throws(() => setup.hide({ actor: KEY_ACTOR }), {
    name: "StoreError",
    code: "not-found",
  });
  assert.deepEqual(calls, []);
  assert.equal(await setup.hide({ actor: ACTOR }), null);
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["authenticate", "transaction"],
  );
  assert.match(calls[1].sql, /INSERT INTO public\.home_setup_hidden/);
  assert.match(calls[1].sql, /ON CONFLICT \(subject_id\) DO NOTHING/);
  assert.deepEqual(calls[1].values, [ACTOR.id]);
});

test("an exhausted read budget is capacity-exceeded", async () => {
  const fail = Object.assign(new Error("budget"), {
    code: "read-budget-exceeded",
  });
  const { setup } = setupWith({}, { fail });
  await assert.rejects(setup.setup({ actor: ACTOR }), {
    name: "StoreError",
    code: "capacity-exceeded",
  });
});

test("the route adapter needs both services and never forwards apiKey", async () => {
  assert.throws(() => homeSetupAdapter({}), /setup services/);
  assert.throws(
    () => homeSetupAdapter({ setup: { setup: () => null } }),
    /setup services/,
  );
  const seen = [];
  const adapter = homeSetupAdapter({
    setup: {
      setup: (input) => seen.push(["setup", input]),
      hide: (input) => seen.push(["hide", input]),
    },
  });
  adapter.setup({ actor: ACTOR, apiKey: true });
  adapter.hide({ actor: ACTOR, apiKey: true });
  assert.deepEqual(seen, [
    ["setup", { actor: ACTOR }],
    ["hide", { actor: ACTOR }],
  ]);
});
