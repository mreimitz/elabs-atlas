import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { storeError } from "../../server/managed/store-errors.mjs";
import {
  ADMINISTRATOR_NOT_OFFERED,
  ADMINISTRATOR_REQUIRED,
  createSetupService,
  ORGANIZATION_SETTINGS,
  SETUP_COOKIE,
  SETUP_SESSION_SECONDS,
  SetupValidationError,
  setupRoute,
} from "../../server/managed/setup.mjs";
import {
  completionStore,
  ssoDraft,
  ssoSetup as sharedSsoSetup,
} from "./helpers/setup-sso-harness.mjs";

// DG-401 slice A: the setup wizard's server core on an empty database.
// Criteria: (1) an environment key wins over a stored setting and the state
// names it; (2) every setup route is refused without the token, with a wrong
// or spent one, and once setup is closed, as one uniform 404; (3) the token
// is printed once, works once and is never logged after its first use.
const ORIGIN = "https://atlas.example.test";
const keyring = () =>
  parseCursorKeyring(`k1:${randomBytes(32).toString("base64url")}`);

/**
 * `store`, its errors worded as PostgreSQL's store words them: whatever a
 * callback throws reaches the caller as a StoreError with that as its cause.
 */
function asPostgres(store) {
  const { read, transaction } = store;
  const worded = async (run) => {
    try {
      return await run();
    } catch (error) {
      throw storeError(error, "callback");
    }
  };
  return Object.assign(store, {
    read: (fn) => worded(() => read(fn)),
    transaction: (fn, options) => worded(() => transaction(fn, options)),
  });
}

/** An in-memory store with the setup repository's semantics (migration 112). */
function fakeStore() {
  const db = { row: null, settings: new Map(), people: 0, owner: false };
  const repository = (writable) => ({
    async open() {
      return !db.row?.completed_at && db.people === 0 && !db.owner;
    },
    async state({ lock = false } = {}) {
      if (lock && !writable) throw new Error("read-only transaction");
      return db.row ? { ...db.row } : null;
    },
    async issueToken(hash, at) {
      if (!writable) throw new Error("read-only transaction");
      if (db.row?.completed_at) return;
      db.row = {
        ...db.row,
        token_hash: hash,
        token_issued_at: at,
        token_used_at: null,
        session_hash: null,
        session_expires_at: null,
        completed_at: null,
      };
    },
    async useToken(sessionHash, expiresAt, at) {
      if (!writable) throw new Error("read-only transaction");
      if (!db.row?.token_hash || db.row.token_used_at || db.row.completed_at)
        return false;
      Object.assign(db.row, {
        token_used_at: at,
        session_hash: sessionHash,
        session_expires_at: expiresAt,
      });
      return true;
    },
    async settings(keys) {
      return new Map(
        keys
          .filter((k) => db.settings.has(k))
          .map((k) => [k, db.settings.get(k)]),
      );
    },
    async putSetting(key, value, sealed) {
      if (!writable) throw new Error("read-only transaction");
      db.settings.set(key, { value, sealed });
    },
  });
  return asPostgres({
    db,
    read: async (fn) => fn({ setup: repository(false) }),
    // A failed transaction leaves nothing behind, as in PostgreSQL.
    transaction: async (fn) => {
      const saved = {
        row: db.row && { ...db.row },
        settings: new Map(db.settings),
      };
      try {
        return await fn({ setup: repository(true) });
      } catch (error) {
        Object.assign(db, saved);
        throw error;
      }
    },
  });
}

function harness({ environment = {}, keys = null, store = fakeStore() } = {}) {
  let now = Date.UTC(2026, 10, 30, 9);
  const logs = [];
  const service = createSetupService({
    store,
    setup: { publicOrigin: ORIGIN, environment },
    keys,
    clock: () => now,
    logger: (entry) => logs.push(entry),
  });
  return {
    store,
    service,
    logs,
    advance: (ms) => {
      now += ms;
    },
  };
}

async function serve(t, dependencies) {
  const logs = [];
  const server = http.createServer((req, res) => {
    const requestId = initializeResponse(req, res);
    const path = new URL(req.url, "http://x").pathname;
    void setupRoute({
      req,
      res,
      path,
      requestId,
      dependencies,
      logger: (entry) => logs.push(entry),
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (
    path,
    { method = "GET", headers = {}, body, origin = ORIGIN } = {},
  ) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        `${base}${path}`,
        {
          method,
          headers: {
            ...(method !== "GET" && origin ? { origin } : {}),
            ...(body !== undefined
              ? { "content-type": "application/json" }
              : {}),
            ...headers,
          },
        },
        (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: text ? JSON.parse(text) : null,
            }),
          );
        },
      );
      req.on("error", reject);
      if (body !== undefined)
        req.end(typeof body === "string" ? body : JSON.stringify(body));
      else req.end();
    });
  return { call, logs };
}

const SSO_PASSWORD = "correct horse battery staple";
const SSO_ADMINISTRATOR = { email: "Ada@Example.org", password: SSO_PASSWORD };
const tokenOf = (logs) => logs.find((e) => e.event === "setup-token")?.token;
const sessionOf = (response) =>
  response.headers["set-cookie"]?.[0]?.match(
    new RegExp(`^${SETUP_COOKIE}=([^;]+);`),
  )?.[1];
const cookie = (secret) => ({ cookie: `${SETUP_COOKIE}=${secret}` });

function assertRefused(response, label) {
  assert.equal(response.status, 404, label);
  assert.equal(response.body.code, "not-found", label);
  assert.equal(response.body.error, "Resource was not found.", label);
  assert.equal(response.headers["set-cookie"], undefined, label);
}

test("the token is printed once at start, works once, and never reaches a log again", async (t) => {
  const { service, logs: serviceLogs } = harness();
  assert.deepEqual(await service.issueToken(), { issued: true });
  const issued = serviceLogs.filter((e) => e.event === "setup-token");
  assert.equal(issued.length, 1);
  const token = issued[0].token;
  assert.match(token, /^atlas-setup-[A-Za-z0-9_-]{43}$/);
  const { call, logs } = await serve(t, { setup: service });
  const used = await call("/api/setup/token", {
    method: "POST",
    body: { token },
  });
  assert.equal(used.status, 204);
  const setCookie = used.headers["set-cookie"][0];
  assert.match(
    setCookie,
    new RegExp(
      `^${SETUP_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=${SETUP_SESSION_SECONDS}; Secure; HttpOnly; SameSite=Strict$`,
    ),
  );
  const session = sessionOf(used);
  assert.equal(
    (await call("/api/setup/state", { headers: cookie(session) })).status,
    200,
  );
  // Spent: the same token never opens a second session.
  assertRefused(
    await call("/api/setup/token", { method: "POST", body: { token } }),
    "spent token",
  );
  // After the first use, no log line carries the token or the session.
  const later = JSON.stringify([...logs, ...serviceLogs.slice(1)]);
  assert.ok(!later.includes(token));
  assert.ok(!later.includes(session));
  assert.deepEqual(
    logs.map((e) => e.event),
    ["setup-token-used"],
  );
  // A restart issues a new token; the old one and its session end.
  await service.issueToken();
  const next = serviceLogs.filter((e) => e.event === "setup-token")[1].token;
  assert.notEqual(next, token);
  assertRefused(
    await call("/api/setup/state", { headers: cookie(session) }),
    "session of a replaced token",
  );
  assertRefused(
    await call("/api/setup/token", { method: "POST", body: { token } }),
    "replaced token",
  );
  assert.equal(
    (await call("/api/setup/token", { method: "POST", body: { token: next } }))
      .status,
    204,
  );
});

test("every setup route is one uniform 404 without the token, with a wrong one, or once setup is closed", async (t) => {
  const { service, store, logs: serviceLogs, advance } = harness();
  await service.issueToken();
  const token = tokenOf(serviceLogs);
  const { call } = await serve(t, { setup: service });
  const wrong = `atlas-setup-${randomBytes(32).toString("base64url")}`;
  // The token route: missing, wrong, malformed, wrong origin, wrong method.
  for (const [label, request] of [
    ["no body", { method: "POST" }],
    ["no token", { method: "POST", body: {} }],
    ["wrong token", { method: "POST", body: { token: wrong } }],
    ["not a token", { method: "POST", body: { token: "atlas-setup-x" } }],
    ["broken JSON", { method: "POST", body: "{" }],
    ["no origin", { method: "POST", body: { token }, origin: null }],
    [
      "foreign origin",
      { method: "POST", body: { token }, origin: "https://evil.test" },
    ],
    [
      "cross-site fetch",
      {
        method: "POST",
        body: { token },
        headers: { "sec-fetch-site": "cross-site" },
      },
    ],
    [
      "text body",
      {
        method: "POST",
        body: JSON.stringify({ token }),
        headers: { "content-type": "text/plain" },
      },
    ],
    ["GET", { method: "GET" }],
  ])
    assertRefused(await call("/api/setup/token", request), label);
  // The token is still unused after every refusal above.
  assert.equal(store.db.row.token_used_at, null);
  // The session routes: no session, a wrong one, a duplicate cookie.
  const forged = randomBytes(32).toString("base64url");
  for (const headers of [
    {},
    cookie(forged),
    cookie("not-a-session"),
    { cookie: `atlas_session=${forged}` },
  ]) {
    assertRefused(await call("/api/setup/state", { headers }), "state");
    // Neither a valid nor a broken body tells a caller without a session
    // anything: the session is checked before the body is read.
    for (const body of [{ name: "Acme", shortName: "Acme" }, "{", { name: 7 }])
      assertRefused(
        await call("/api/setup/organization", { method: "PUT", headers, body }),
        "organization",
      );
  }
  assert.equal(store.db.settings.size, 0);
  const session = sessionOf(
    await call("/api/setup/token", { method: "POST", body: { token } }),
  );
  assertRefused(
    await call("/api/setup/state", {
      headers: {
        cookie: `${SETUP_COOKIE}=${session}; ${SETUP_COOKIE}=${session}`,
      },
    }),
    "duplicate cookie",
  );
  // A write with the session but from another origin, or by GET.
  assertRefused(
    await call("/api/setup/organization", {
      method: "PUT",
      headers: cookie(session),
      body: { name: "Acme", shortName: "Acme" },
      origin: "https://evil.test",
    }),
    "foreign origin write",
  );
  assertRefused(
    await call("/api/setup/organization", { headers: cookie(session) }),
    "GET organization",
  );
  assertRefused(
    await call("/api/setup/unknown", { headers: cookie(session) }),
    "unknown",
  );
  // Expired: the session lasts eight hours.
  assert.equal(
    (await call("/api/setup/state", { headers: cookie(session) })).status,
    200,
  );
  advance(SETUP_SESSION_SECONDS * 1000 + 1);
  assertRefused(
    await call("/api/setup/state", { headers: cookie(session) }),
    "expired",
  );
  // Closed: once a person exists, even a fresh token and session are refused.
  await service.issueToken();
  const fresh = serviceLogs
    .filter((e) => e.event === "setup-token")
    .at(-1).token;
  const live = sessionOf(
    await call("/api/setup/token", { method: "POST", body: { token: fresh } }),
  );
  assert.equal(
    (await call("/api/setup/state", { headers: cookie(live) })).status,
    200,
  );
  store.db.people = 1;
  assertRefused(
    await call("/api/setup/state", { headers: cookie(live) }),
    "closed",
  );
  assertRefused(
    await call("/api/setup/organization", {
      method: "PUT",
      headers: cookie(live),
      body: { name: "Acme", shortName: "Acme" },
    }),
    "closed write",
  );
  // A closed setup issues no token at start.
  const before = serviceLogs.length;
  assert.deepEqual(await service.issueToken(), { issued: false });
  assert.equal(serviceLogs.length, before);
  store.db.people = 0;
  store.db.owner = true;
  assertRefused(
    await call("/api/setup/state", { headers: cookie(live) }),
    "owner exists",
  );
  // An unspent token issued while setup was open is refused once it closes,
  // and stays unspent.
  store.db.owner = false;
  assert.deepEqual(await service.issueToken(), { issued: true });
  const unspent = serviceLogs
    .filter((e) => e.event === "setup-token")
    .at(-1).token;
  store.db.people = 1;
  assertRefused(
    await call("/api/setup/token", {
      method: "POST",
      body: { token: unspent },
    }),
    "closed token",
  );
  assert.equal(store.db.row.token_used_at, null);
  store.db.people = 0;
  // Without the setup service (no store), every path is 404 as well.
  const bare = await serve(t, {});
  assertRefused(await bare.call("/api/setup/state"), "no service");
  assertRefused(
    await bare.call("/api/setup/token", { method: "POST", body: { token } }),
    "no service token",
  );
});

test("an environment key wins over a stored setting and the state names it", async (t) => {
  const { service, store, logs } = harness({
    environment: { ATLAS_ORGANIZATION_NAME: "Env Org" },
  });
  await service.issueToken();
  const { call } = await serve(t, { setup: service });
  const session = sessionOf(
    await call("/api/setup/token", {
      method: "POST",
      body: { token: tokenOf(logs) },
    }),
  );
  const state = (await call("/api/setup/state", { headers: cookie(session) }))
    .body;
  assert.deepEqual(state.organization.name, {
    value: "Env Org",
    source: { kind: "environment", key: "ATLAS_ORGANIZATION_NAME" },
  });
  assert.deepEqual(state.organization.shortName, {
    value: "",
    source: { kind: "stored" },
  });
  assert.deepEqual(state.organization.publicOrigin, {
    value: ORIGIN,
    source: { kind: "environment", key: "ATLAS_PUBLIC_ORIGIN" },
  });
  // DG-399 D2/D3: single sign-on can be tested in the wizard.
  assert.deepEqual(state.capabilities, {
    identity: { entra: true, "better-auth": true, "enterprise-sso": true },
    admission: { open: false },
    logo: false,
  });
  // Without a session, a value for the fixed field is a plain 404 and never
  // names the key.
  assertRefused(
    await call("/api/setup/organization", {
      method: "PUT",
      headers: cookie(randomBytes(32).toString("base64url")),
      body: { name: "Other" },
    }),
    "env without session",
  );
  // A different value for the fixed field is refused and names the key.
  const refused = await call("/api/setup/organization", {
    method: "PUT",
    headers: cookie(session),
    body: { name: "Other", shortName: "Acme" },
  });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.code, "validation-failed");
  assert.match(refused.body.error, /ATLAS_ORGANIZATION_NAME/);
  assert.equal(store.db.settings.size, 0);
  // Omitted (or sent unchanged), only the free field is stored.
  for (const body of [
    { shortName: "Acme" },
    { name: "Env Org", shortName: "Acme" },
  ]) {
    const saved = await call("/api/setup/organization", {
      method: "PUT",
      headers: cookie(session),
      body,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.organization.name.value, "Env Org");
    assert.deepEqual(saved.body.organization.shortName, {
      value: "Acme",
      source: { kind: "stored" },
    });
  }
  assert.deepEqual(
    [...store.db.settings.keys()],
    [ORGANIZATION_SETTINGS.shortName],
  );
  // A stored name exists but the environment still wins.
  store.db.settings.set(ORGANIZATION_SETTINGS.name, {
    value: "Stored Org",
    sealed: false,
  });
  assert.equal(
    (await service.state(session)).organization.name.value,
    "Env Org",
  );
  assert.deepEqual(await service.storedOrganization(), {
    name: "Stored Org",
    shortName: "Acme",
  });
  // The configuration carries only the setup keys that are set (no secret
  // here, so none).
  assert.deepEqual(
    loadManagedConfig({
      ATLAS_PUBLIC_ORIGIN: ORIGIN,
      ATLAS_ORGANIZATION_NAME: "Env Org",
    }).services.setup,
    {
      publicOrigin: ORIGIN,
      // DG-64 S3a: the connection tests' private-network policy (default).
      probePrivateNetworks: "allow",
      environment: { ATLAS_ORGANIZATION_NAME: "Env Org" },
      secrets: {},
    },
  );
});

test("organization values are checked, and only with a live session", async (t) => {
  const { service, store, logs } = harness();
  await service.issueToken();
  const { call } = await serve(t, { setup: service });
  const session = sessionOf(
    await call("/api/setup/token", {
      method: "POST",
      body: { token: tokenOf(logs) },
    }),
  );
  const put = (body) =>
    call("/api/setup/organization", {
      method: "PUT",
      headers: cookie(session),
      body,
    });
  for (const body of [
    {},
    { name: "  ", shortName: "A" },
    { name: "A", shortName: "x".repeat(25) },
    { name: "x".repeat(121), shortName: "A" },
    { name: "A\u0000B", shortName: "A" },
    { name: "A", shortName: "A‮B" },
    { name: "A", shortName: "A", logo: "x" },
    { name: 7, shortName: "A" },
  ]) {
    const refused = await put(body);
    assert.equal(refused.status, 422, JSON.stringify(body));
    assert.equal(refused.body.code, "validation-failed");
  }
  const broken = await call("/api/setup/organization", {
    method: "PUT",
    headers: cookie(session),
    body: "{",
  });
  assert.equal(broken.status, 400);
  assert.equal(store.db.settings.size, 0);
  const saved = await put({ name: "  Acme Corp ", shortName: "Acme" });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.organization.name.value, "Acme Corp");
  assert.equal(store.db.settings.get(ORGANIZATION_SETTINGS.name).sealed, false);
  // The service itself checks the session before the value: a refused value
  // without a live session is null, never a validation error.
  assert.equal(
    await service.saveOrganization(randomBytes(32).toString("base64url"), {
      name: 7,
    }),
    null,
  );
});

// The store rolls a refused step back and words what its callback threw as a
// failure of its own; each refusal must still reach the person as itself.
async function openWizard(t, service, logs) {
  await service.issueToken();
  const { call, logs: routeLogs } = await serve(t, { setup: service });
  const session = sessionOf(
    await call("/api/setup/token", {
      method: "POST",
      body: { token: tokenOf(logs) },
    }),
  );
  const send = (method, path, body) =>
    call(path, { method, headers: cookie(session), body });
  return { send, routeLogs };
}

test("a refused sign-in or mail draft answers 422 with its sentence on every step, and stores nothing", async (t) => {
  const { service, store, logs } = harness();
  const { send } = await openWizard(t, service, logs);
  for (const [method, path, body] of [
    ["POST", "/api/setup/sign-in/test", { draft: { provider: "nope" } }],
    ["PUT", "/api/setup/sign-in", { draft: { provider: "nope" } }],
    ["POST", "/api/setup/mail/test", { draft: { provider: "nope" } }],
    ["PUT", "/api/setup/mail", { draft: { provider: "nope" } }],
  ]) {
    const refused = await send(method, path, body);
    assert.equal(refused.status, 422, path);
    assert.equal(refused.body.code, "validation-failed", path);
    assert.notEqual(refused.body.error, "Resource was not found.", path);
    assert.match(refused.body.error, /\.$/, path);
  }
  assert.equal(store.db.settings.size, 0);
});

test("a first administrator the stored sign-in does not offer answers 409 with its sentence and creates nothing", async (t) => {
  const store = asPostgres(completionStore());
  // Who may sign in has no environment key, so it is stored.
  store.db.settings.set("sign-in.admission", {
    value: "invitation",
    sealed: false,
  });
  const logs = [];
  const service = createSetupService({
    store,
    setup: {
      publicOrigin: ORIGIN,
      environment: {
        ATLAS_ORGANIZATION_NAME: "Env Org",
        ATLAS_IDENTITY_PROVIDER: "better-auth",
        ATLAS_AUTH_GOOGLE_CLIENT_ID: "123-abc.apps.googleusercontent.com",
        ATLAS_AUTH_EMAIL_PASSWORD: "false",
      },
      secrets: { ATLAS_AUTH_GOOGLE_CLIENT_SECRET: "google-secret" },
    },
    hashPassword: async () => "engine-hash",
    logger: (entry) => logs.push(entry),
  });
  const { send } = await openWizard(t, service, logs);
  const refused = await send("POST", "/api/setup/complete", {
    administrator: SSO_ADMINISTRATOR,
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, ADMINISTRATOR_NOT_OFFERED);
  assert.equal(
    refused.body.error,
    "The first administrator is named by email and password only when people sign in with Atlas's own sign-in and email and password is on, or with single sign-on.",
  );
  const unnamed = await send("POST", "/api/setup/complete", {});
  assert.equal(unnamed.status, 422);
  assert.equal(
    unnamed.body.error,
    "Test sign-in before finishing setup: the person who signs in becomes the first administrator.",
  );
  assert.equal(store.db.owner, null);
  assert.equal(store.db.google, null);
  assert.equal(store.db.row.completed_at, null);
});

test("a store that fails during a setup step stays a 503 that says nothing about why", async (t) => {
  const { service, store, logs } = harness();
  const { send, routeLogs } = await openWizard(t, service, logs);
  const { transaction } = store;
  store.transaction = () =>
    transaction(async () => {
      throw Object.assign(new Error("connection lost in deployment_settings"), {
        code: "08006",
      });
    });
  const failed = await send("PUT", "/api/setup/organization", {
    name: "Acme",
    shortName: "Acme",
  });
  assert.equal(failed.status, 503);
  assert.equal(failed.body.code, "service-unavailable");
  assert.ok(!JSON.stringify(failed.body).includes("deployment_settings"));
  assert.equal(routeLogs.at(-1).status, 503);
  // The service hands on the store's own error, not what was behind it.
  await assert.rejects(
    service.saveSettings("any", []),
    (error) =>
      error.name === "StoreError" && error.code === "store-unavailable",
  );
});

test("a secret setting is sealed under the cursor keys and refused in plain words without them", async () => {
  const without = harness();
  await without.service.issueToken();
  const exchange = (h) => h.service.exchangeToken(tokenOf(h.logs));
  const secretless = await exchange(without);
  await assert.rejects(
    without.service.saveSettings(secretless, [
      { key: "mail.smtp.password", value: "pw-123", secret: true },
    ]),
    (error) =>
      error instanceof SetupValidationError &&
      /ATLAS_CURSOR_KEYS/.test(error.message) &&
      /restart Atlas/.test(error.message),
  );
  assert.equal(without.store.db.settings.size, 0);
  const sealed = harness({ keys: keyring() });
  await sealed.service.issueToken();
  const session = await exchange(sealed);
  assert.equal(
    await sealed.service.saveSettings(session, [
      { key: "mail.smtp.password", value: "pw-123", secret: true },
    ]),
    true,
  );
  const row = sealed.store.db.settings.get("mail.smtp.password");
  assert.equal(row.sealed, true);
  assert.ok(!row.value.includes("pw-123"));
  // No session: nothing is written.
  assert.equal(
    await sealed.service.saveSettings(randomBytes(32).toString("base64url"), [
      { key: "mail.smtp.username", value: "u" },
    ]),
    null,
  );
  assert.equal(sealed.store.db.settings.has("mail.smtp.username"), false);
});

test("a failing store at start logs a code, never the token, and never throws", async () => {
  const logs = [];
  const service = createSetupService({
    store: {
      transaction: async () => {
        throw Object.assign(new Error("relation does not exist"), {
          code: "store-failed",
        });
      },
    },
    setup: { publicOrigin: ORIGIN, environment: {} },
    logger: (entry) => logs.push(entry),
  });
  assert.deepEqual(await service.issueToken(), { issued: false });
  assert.deepEqual(logs, [
    { event: "setup-token-failed", code: "store-failed" },
  ]);
});

// DG-399 D5 (owner decision 2026-12-01, Q1): under enterprise single sign-on
// the first administrator is a separate email-and-password administrator
// (the break-glass account), never the person who tested sign-in, and only
// after a passed test of exactly the single sign-on values Atlas would use.
// The store keeps the setup repository's semantics for the whole flow; the
// probes stand in for the identity provider (a test seam of the service).
/** The shared harness, with a stand-in hasher so the tests can read the hash. */
const ssoSetup = async () => {
  const h = await sharedSsoSetup({
    hashPassword: async (password) => `engine-hash-${password.length}`,
  });
  asPostgres(h.store);
  return h;
};

const refusedWith = (Kind, code, pattern) => (error) => {
  assert.ok(error instanceof Kind, String(error));
  assert.equal(error.code, code);
  assert.match(error.message, pattern);
  assert.ok(!error.message.includes(SSO_PASSWORD));
  return true;
};

test("single sign-on: the typed break-glass administrator finishes setup after a passed test of exactly these values; the tester never becomes administrator", async () => {
  const h = await ssoSetup();
  const draft = ssoDraft();
  await h.passTest(draft);
  await h.service.saveSignIn(h.session, draft);
  // The wizard's state names nobody: the tester is not the administrator.
  const state = await h.service.state(h.session);
  assert.equal(state.signIn.provider.value, "enterprise-sso");
  assert.equal(state.administrator, null);
  validateManagedModel("SetupState", state);
  // The tested-identity path is refused in plain words, and nothing changes.
  await assert.rejects(
    h.finish(),
    refusedWith(
      SetupValidationError,
      ADMINISTRATOR_REQUIRED,
      /^Name the first administrator: an email address and a password\. With single sign-on .*the person who tested sign-in does not become administrator\.$/,
    ),
  );
  assert.equal(h.store.db.row.completed_at, null);
  assert.equal(h.store.db.owner, null);
  assert.equal(h.store.db.google, null);
  // The typed administrator is the engine's owner (the break-glass account).
  assert.deepEqual(await h.finish(SSO_ADMINISTRATOR), { restart: true });
  const { at, ...owner } = h.store.db.owner;
  assert.ok(at instanceof Date);
  assert.deepEqual(owner, {
    name: "ada@example.org",
    email: "ada@example.org",
    passwordHash: `engine-hash-${SSO_PASSWORD.length}`,
  });
  assert.equal(h.store.db.google, null);
  assert.ok(h.store.db.row.completed_at instanceof Date);
  assert.ok(!JSON.stringify(h.logs).includes(SSO_PASSWORD));
});

test("single sign-on: the typed administrator is refused without a passed test, and after the tested values changed the test is cleared", async () => {
  // Saved without a test (only a test makes single sign-on savable, so the
  // values are stored as an earlier step or another session left them).
  const untested = await ssoSetup();
  const draft = ssoDraft();
  await untested.passTest(draft);
  await untested.service.saveSignIn(untested.session, draft);
  await untested.store.transaction((tx) => tx.setup.clearSignInTest());
  await assert.rejects(
    untested.finish(SSO_ADMINISTRATOR),
    refusedWith(
      SetupValidationError,
      "validation-failed",
      /^Test sign-in with single sign-on before finishing setup\.$/,
    ),
  );
  assert.equal(untested.store.db.owner, null);
  assert.equal(untested.store.db.row.completed_at, null);

  // A passed test of other values: the stored values changed after it.
  const changed = await ssoSetup();
  await changed.passTest(draft);
  await changed.service.saveSignIn(changed.session, draft);
  const other = ssoDraft({ issuer: "https://login.example.org/other" });
  await changed.passTest(other);
  await changed.service.saveSignIn(changed.session, other);
  await changed.passTest(draft);
  assert.ok(changed.store.db.row.sign_in_tested);
  await assert.rejects(
    changed.finish(SSO_ADMINISTRATOR),
    refusedWith(
      SetupValidationError,
      "validation-failed",
      /^The sign-in settings changed after the test\. Test sign-in with single sign-on again\.$/,
    ),
  );
  // The stale test is cleared (that commits); nobody became administrator.
  assert.equal(changed.store.db.row.sign_in_tested, null);
  assert.equal(changed.store.db.row.tested_issuer, null);
  assert.equal(changed.store.db.owner, null);
  assert.equal(changed.store.db.row.completed_at, null);
  // A new test of the stored values lets the same administrator finish.
  await changed.passTest(other);
  assert.deepEqual(await changed.finish(SSO_ADMINISTRATOR), {
    restart: true,
  });
});

test("single sign-on: with Google on beside it, the tested person still never becomes a Google owner", async () => {
  const h = await ssoSetup();
  const draft = ssoDraft(
    {},
    {
      googleClientId: "123-abc.apps.googleusercontent.com",
      googleClientSecret: "google-secret",
    },
  );
  await h.passTest(draft);
  await h.service.saveSignIn(h.session, draft);
  await assert.rejects(
    h.finish(),
    refusedWith(
      SetupValidationError,
      ADMINISTRATOR_REQUIRED,
      /email address and a password/,
    ),
  );
  assert.equal(h.store.db.google, null);
  assert.equal(h.store.db.owner, null);
  assert.deepEqual(await h.finish(SSO_ADMINISTRATOR), { restart: true });
  assert.equal(h.store.db.google, null);
  assert.equal(h.store.db.owner.email, "ada@example.org");
});
