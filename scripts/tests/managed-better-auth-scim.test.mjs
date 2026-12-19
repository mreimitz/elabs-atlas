// DG-400 S1: SCIM through the identity port's engine (better-auth.mjs), the
// real Better Auth engine with `@better-auth/scim` over its in-memory
// database adapter. The SCIM adapter itself (scim.mjs) has its own unit
// file, managed-scim-adapter.test.mjs; this file proves the wiring: the
// route hands everything under the SCIM base to the mount, the engine is
// built with the plugin only with single sign-on and native transactions,
// and the engine's user-creation hook admits the SCIM create route only
// inside a request the adapter verified. The PostgreSQL run is
// scripts/integration/managed-scim.test.mjs. No Docker, no network beyond
// the test OIDC provider on 127.0.0.1.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createAdapterFactory } from "better-auth/adapters";
import { memoryAdapter } from "better-auth/adapters/memory";
import { memoryStore } from "./helpers/identity-harness.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import { startOidcProvider } from "./helpers/oidc-provider.mjs";
import { validateDevelopmentBetterAuthIdentityConfig } from "../../server/managed/identity-config.mjs";
import {
  createScimMount,
  hashProvisioningSecret,
  scimRequestContext,
} from "../../server/managed/identity-port/scim.mjs";
// A namespace import, so a revert of the wiring still loads this file and
// its tests fail on behaviour (revert proofs).
import * as adapter from "../../server/managed/identity-port/better-auth.mjs";

const {
  betterAuthRoutes,
  createBetterAuthEngine,
  createBetterAuthIdentity,
  engineUserCreation,
} = adapter;

const ORIGIN = "http://localhost:4173";
// Literals, not the adapter's exports (revert proofs).
const SCIM_BASE = "/api/identity/better-auth/scim/v2";
const SCIM_ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
const CLIENT = { clientId: "atlas-scim-test", clientSecret: "scim-secret" };
const GROUPS = {
  admissionGroups: ["atlas-users"],
  administratorGroups: ["atlas-admins"],
};
const SECRET = `atlas-scim-${randomBytes(32).toString("base64url")}`;
const HASH = hashProvisioningSecret(SECRET);
const TOKEN_ID = "6f1c1d8e-4d0a-4c55-9d1e-2c7f0d9b1a01";
const activeRow = (overrides = {}) => ({
  id: TOKEN_ID,
  secretHash: HASH,
  expiresAt: null,
  revokedAt: null,
  ...overrides,
});

/** An engine adapter as better-auth builds it, with or without transactions. */
function adapterFactory(transaction) {
  return createAdapterFactory({
    config: { adapterId: "scim-wiring", transaction },
    adapter: () => ({
      create: async ({ data }) => data,
      findOne: async () => null,
      findMany: async () => [],
      count: async () => 0,
      update: async () => null,
      updateMany: async () => 0,
      delete: async () => {},
      deleteMany: async () => 0,
    }),
  });
}

/** The SCIM plugin's own tables, for the in-memory database. */
const SCIM_MODELS = Object.keys(
  createScimMount({
    adapter: adapterFactory(async (callback) => callback(null))({}),
    lookupToken: async () => null,
    engineHandle: async () => new Response(null),
    origin: ORIGIN,
  }).plugin.schema,
);

function fakeRes() {
  return {
    status: 0,
    headers: {},
    body: "",
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    writeHead(status, headers = {}) {
      this.status = status;
      for (const [name, value] of Object.entries(headers))
        this.headers[name.toLowerCase()] = value;
      this.headersSent = true;
    },
    end(body) {
      if (body !== undefined) this.body += Buffer.from(body).toString();
      this.writableEnded = true;
    },
    destroy() {
      this.destroyed = true;
    },
  };
}

/** A SCIM error answer: its media type and body. */
function assertScimError(res, status) {
  assert.equal(res.status, status, res.body);
  assert.equal(res.headers["content-type"], "application/scim+json");
  const body = JSON.parse(res.body);
  assert.deepEqual(body.schemas, [SCIM_ERROR]);
  assert.equal(body.status, String(status));
}

let setups = 0;

/**
 * The identity port over the real engine. `transaction`: the in-memory
 * adapter (native transactions), or a fake adapter with `false`.
 */
async function setup(t, { sso = true, native = true } = {}) {
  setups += 1;
  const provider = sso ? await startOidcProvider(t, CLIENT) : null;
  const db = Object.fromEntries(
    [
      "user",
      "session",
      "account",
      "verification",
      "passkey",
      "atlasSsoMember",
      "atlasAssertedEmail",
      ...SCIM_MODELS,
    ].map((model) => [model, []]),
  );
  const config = validateDevelopmentBetterAuthIdentityConfig(
    betterAuthInput({
      origin: ORIGIN,
      callbackUrl: `${ORIGIN}/api/auth/callback`,
      ...(sso
        ? { sso: { issuer: provider.issuer, ...CLIENT, ...GROUPS } }
        : {}),
    }),
  );
  const lookups = [];
  const logs = [];
  let rowFor = ({ secretHash }) =>
    secretHash.equals(HASH) ? activeRow() : null;
  const engine = createBetterAuthEngine({
    config,
    load: {
      adapter: async () => (native ? memoryAdapter(db) : adapterFactory(false)),
    },
    admission: { admit: async () => false },
    breakGlass: { record: async () => {} },
    scim: {
      lookupToken: async (query) => {
        lookups.push(query);
        return rowFor(query);
      },
      log: (event) => logs.push(event),
    },
  });
  t.after(() => engine.close());
  const identity = createBetterAuthIdentity({
    config,
    store: memoryStore(Date.now),
    readinessCacheMs: 0,
    engine,
  });
  async function call(method, path, { headers = {}, body } = {}) {
    const chunks = body === undefined ? [] : [Buffer.from(body)];
    const lower = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [
        name.toLowerCase(),
        value,
      ]),
    );
    const req = Object.assign(
      (async function* () {
        yield* chunks;
      })(),
      {
        method,
        url: path,
        headers: lower,
        headersDistinct: Object.fromEntries(
          Object.entries(lower).map(([name, value]) => [name, [value]]),
        ),
        socket: { remoteAddress: `198.51.100.${setups}` },
      },
    );
    const res = fakeRes();
    const handled = await betterAuthRoutes.handle({
      req,
      res,
      identity,
      requestId: "req-1",
    });
    return { res, handled };
  }
  return {
    db,
    config,
    lookups,
    logs,
    call,
    setRow: (fn) => {
      rowFor = fn;
    },
  };
}

const bearer = (secret = SECRET) => ({ authorization: `Bearer ${secret}` });
const person = (email) =>
  JSON.stringify({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    userName: email,
    emails: [{ value: email, primary: true }],
  });

test("the route lists the SCIM endpoints under the engine's base", () => {
  const endpoints = betterAuthRoutes.endpoints;
  for (const endpoint of [
    `POST ${SCIM_BASE}/Users`,
    `GET ${SCIM_BASE}/Users/{id}`,
    `GET ${SCIM_BASE}/ServiceProviderConfig`,
  ])
    assert.ok(endpoints.includes(endpoint), endpoint);
});

test("without single sign-on every SCIM path is 404 with the SCIM error body, and no token is looked up", async (t) => {
  const f = await setup(t, { sso: false });
  for (const [method, path] of [
    ["GET", `${SCIM_BASE}/ServiceProviderConfig`],
    ["POST", `${SCIM_BASE}/Users`],
    ["GET", `${SCIM_BASE}/Users/0b6f8a5e-2b1c-4a7e-9f3d-5c1e2d3f4a5b`],
    ["GET", SCIM_BASE],
  ]) {
    const { res, handled } = await f.call(method, path, {
      headers: { ...bearer(), "content-type": "application/scim+json" },
      body: method === "POST" ? person("person@example.test") : undefined,
    });
    assert.equal(handled, true);
    assertScimError(res, 404);
  }
  assert.deepEqual(f.lookups, []);
  assert.deepEqual(f.db.user, []);
});

test("the route itself refuses SCIM without single sign-on, even when an engine would mount it", async () => {
  // The route's own check, apart from the engine's: an identity whose
  // engine would answer SCIM, on a deployment without single sign-on.
  let reached = 0;
  const identity = {
    betterAuth: {
      sso: false,
      engine: {
        scim: async () => {
          reached += 1;
          return true;
        },
      },
    },
  };
  const res = fakeRes();
  const handled = await betterAuthRoutes.handle({
    req: Object.assign((async function* () {})(), {
      method: "GET",
      url: `${SCIM_BASE}/ServiceProviderConfig`,
      headers: { authorization: `Bearer ${SECRET}` },
      headersDistinct: { authorization: [`Bearer ${SECRET}`] },
      socket: { remoteAddress: "198.51.100.250" },
    }),
    res,
    identity,
    requestId: "req-route",
  });
  assert.equal(handled, true);
  assertScimError(res, 404);
  assert.equal(reached, 0);
});

test("with single sign-on a valid token provisions an engine user; revoked is 401, a cookie 403", async (t) => {
  const f = await setup(t);
  const config = await f.call("GET", `${SCIM_BASE}/ServiceProviderConfig`, {
    headers: bearer(),
  });
  assert.equal(config.res.status, 200, config.res.body);
  assert.equal(JSON.parse(config.res.body).bulk.supported, false);
  const created = await f.call("POST", `${SCIM_BASE}/Users`, {
    headers: { ...bearer(), "content-type": "application/scim+json" },
    body: person("person@example.test"),
  });
  assert.equal(created.res.status, 201, created.res.body);
  assert.equal(JSON.parse(created.res.body).userName, "person@example.test");
  assert.equal(f.db.user.length, 1);
  assert.equal(f.db.user[0].email, "person@example.test");
  assert.ok(f.lookups.length > 0);
  // A browser session never reaches SCIM.
  const cookie = await f.call("GET", `${SCIM_BASE}/Users`, {
    headers: { ...bearer(), cookie: "a=b" },
  });
  assertScimError(cookie.res, 403);
  // A revoked token.
  f.setRow(() => activeRow({ revokedAt: new Date() }));
  const revoked = await f.call("GET", `${SCIM_BASE}/Users`, {
    headers: bearer(),
  });
  assertScimError(revoked.res, 401);
  // An unknown token.
  f.setRow(() => null);
  const unknown = await f.call("POST", `${SCIM_BASE}/Users`, {
    headers: { ...bearer(), "content-type": "application/scim+json" },
    body: person("other@example.test"),
  });
  assertScimError(unknown.res, 401);
  assert.equal(f.db.user.length, 1);
});

test("an engine adapter without native transactions: every SCIM path is 503, no token lookup, logged once, nothing written", async (t) => {
  const f = await setup(t, { native: false });
  for (let round = 0; round < 2; round += 1) {
    const { res } = await f.call("POST", `${SCIM_BASE}/Users`, {
      headers: { ...bearer(), "content-type": "application/scim+json" },
      body: person("person@example.test"),
    });
    assertScimError(res, 503);
  }
  const config = await f.call("GET", `${SCIM_BASE}/ServiceProviderConfig`, {
    headers: bearer(),
  });
  assertScimError(config.res, 503);
  assert.deepEqual(f.lookups, []);
  assert.deepEqual(
    f.logs.filter((event) => event.event === "scim-unavailable"),
    [{ event: "scim-unavailable", reason: "no-native-transactions" }],
  );
  assert.deepEqual(f.db.user, []);
});

test("the engine's user-creation hook admits the SCIM create route only with single sign-on, inside a verified request", async () => {
  const withSso = engineUserCreation({ sso: { protocol: "oidc" } }, null);
  const withoutSso = engineUserCreation({}, null);
  const scimRoute = { path: "/scim/v2/Users" };
  const user = { email: "person@example.test", name: "Person" };
  // Outside a verified request: refused.
  assert.equal(await withSso(user, scimRoute), false);
  const verified = (fn) =>
    scimRequestContext.run({ tokenId: TOKEN_ID }, () => fn());
  assert.equal(await verified(() => withSso(user, scimRoute)), true);
  // Without single sign-on, even verified: refused.
  assert.equal(await verified(() => withoutSso(user, scimRoute)), false);
  // A verified request never admits another route, nor an owner claim.
  assert.equal(
    await verified(() => withSso(user, { path: "/sign-up/email" })),
    false,
  );
  assert.equal(
    await verified(() => withSso({ ...user, atlasOwner: true }, scimRoute)),
    false,
  );
});
