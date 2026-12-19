// DG-397 B1: sign-in with Google through the real Better Auth engine
// (better-auth, pinned) over its in-memory database adapter. No network:
// Google's token endpoint is a stub of the global fetch, and the ID token
// is unsigned (the engine decodes the code flow's ID token without a key).
// The PostgreSQL run is scripts/integration/managed-better-auth.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { memoryAdapter } from "better-auth/adapters/memory";
import { memoryStore } from "./helpers/identity-harness.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import { validateBetterAuthIdentityConfig } from "../../server/managed/identity-config.mjs";
import {
  betterAuthOptions,
  betterAuthRoutes,
  createBetterAuthEngine,
  createBetterAuthIdentity,
  createEmailInvitationAdmission,
  engineUserCreation,
} from "../../server/managed/identity-port/better-auth.mjs";

const ORIGIN = "https://atlas.example.test";
const PREFIX = "/api/identity/better-auth";
// Literals, not the adapter's exports, so a revert of the adapter leaves
// this file importable (revert proof, DG-397 B1 fix round 1).
const GOOGLE_CALLBACK_PATH = "/api/identity/better-auth/callback/google";
const ENGINE_CLIENT_ADDRESS_HEADER = "x-atlas-client-address";
const GOOGLE = {
  clientId: "atlas-test.apps.example",
  clientSecret: "g-secret",
};
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

const unsignedJwt = (claims) =>
  [
    Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
      "base64url",
    ),
    Buffer.from(JSON.stringify(claims)).toString("base64url"),
    "",
  ].join(".");

/** Google's token endpoint, faked: every other outbound request fails. */
function stubGoogle(t, profile) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input) => {
    const url =
      typeof input === "string" ? input : (input.url ?? String(input));
    calls.push(url);
    if (url !== TOKEN_ENDPOINT) throw new Error(`no network in tests: ${url}`);
    const now = Math.floor(Date.now() / 1000);
    return new Response(
      JSON.stringify({
        access_token: "google-access",
        refresh_token: "google-refresh",
        expires_in: 3600,
        token_type: "Bearer",
        scope: "openid email profile",
        id_token: unsignedJwt({
          iss: "https://accounts.google.com",
          aud: GOOGLE.clientId,
          iat: now,
          exp: now + 3600,
          email_verified: true,
          ...profile.current,
        }),
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

function fakeRes() {
  return {
    status: 0,
    headers: {},
    body: "",
    headersSent: false,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    writeHead(status, headers) {
      this.status = status;
      this.headers = { ...this.headers, ...headers };
      this.headersSent = true;
    },
    end(body) {
      this.body = body ? String(body) : "";
    },
    destroy() {
      this.destroyed = true;
    },
  };
}

/** Cookie jar for the engine's cookies (path /api/identity/better-auth/). */
function jar() {
  const cookies = new Map();
  return {
    take(setCookie = []) {
      for (const line of [].concat(setCookie)) {
        const [pair, ...attributes] = line.split(";");
        const index = pair.indexOf("=");
        const name = pair.slice(0, index).trim();
        const value = pair.slice(index + 1).trim();
        const expired = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a));
        if (expired || value === "") cookies.delete(name);
        else cookies.set(name, value);
      }
    },
    header: (extra = {}) =>
      [...cookies, ...Object.entries(extra)]
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
    has: (name) => cookies.has(name),
  };
}

// The engine's rate-limit memory is module-global: every setup() gets its
// own client address, so one test's sign-ins never count against another's.
let setups = 0;

/**
 * DG-397 B3: an admission over a list of open invitations (the store's
 * part, case-insensitive address match and consumption, runs against
 * PostgreSQL in scripts/integration/managed-better-auth.test.mjs).
 */
function fakeAdmission(open = []) {
  const invitations = new Set(open.map((email) => email.toLowerCase()));
  const asked = [];
  return {
    asked,
    admitted: [],
    async admit(person) {
      asked.push(person);
      const email = person.email.trim().toLowerCase();
      if (!invitations.delete(email)) return false;
      this.admitted.push(person);
      return true;
    },
  };
}

function setup({ google = GOOGLE, admission = fakeAdmission(), sso } = {}) {
  setups += 1;
  const ownAddress = `198.51.100.${setups}`;
  const db = {
    user: [],
    session: [],
    account: [],
    verification: [],
    ...(sso ? { atlasSsoMember: [], atlasAssertedEmail: [] } : {}),
  };
  const config = validateBetterAuthIdentityConfig(
    betterAuthInput({ ...(google ? { google } : {}), ...(sso ? { sso } : {}) }),
  );
  const engine = createBetterAuthEngine({
    config,
    load: { adapter: async () => memoryAdapter(db) },
    admission,
  });
  const base = memoryStore(Date.now);
  const store = {
    ...base,
    read: (fn) =>
      base.read((tx) =>
        fn({ ...tx, identityEngine: { endSessions: async () => 0 } }),
      ),
    transaction: (fn, options) =>
      base.transaction(
        (tx) => fn({ ...tx, identityEngine: { endSessions: async () => 0 } }),
        options,
      ),
  };
  const identity = createBetterAuthIdentity({
    config,
    store,
    readinessCacheMs: 0,
    engine,
  });
  async function call(
    method,
    path,
    { headers = {}, body, address = ownAddress } = {},
  ) {
    const chunks = body === undefined ? [] : [Buffer.from(body)];
    const req = Object.assign(
      (async function* () {
        yield* chunks;
      })(),
      {
        method,
        url: path,
        headers: Object.fromEntries(
          Object.entries(headers).map(([k, v]) => [k, v[0]]),
        ),
        headersDistinct: headers,
        socket: { remoteAddress: address },
      },
    );
    const res = fakeRes();
    await betterAuthRoutes.handle({ req, res, identity, requestId: "req-1" });
    return res;
  }
  return { db, config, engine, identity, base, call, admission };
}

/** One Google sign-in from Atlas's login start to the bridge's redirect. */
async function googleSignIn(f) {
  const login = await f.identity.beginLogin({ returnPath: "/" });
  const state = new URL(login.authorizationUrl).searchParams.get("state");
  const bindingToken = login.cookies[0].value;
  const cookies = jar();
  const start = await f.call("POST", `${PREFIX}/sign-in/social`, {
    headers: {
      origin: [ORIGIN],
      "content-type": ["application/json"],
    },
    body: JSON.stringify({
      provider: "google",
      callbackURL: `${PREFIX}/bridge?state=${state}`,
    }),
  });
  assert.equal(start.status, 200, start.body);
  const { url } = JSON.parse(start.body);
  const authorize = new URL(url);
  assert.equal(authorize.origin, "https://accounts.google.com");
  assert.equal(
    authorize.searchParams.get("redirect_uri"),
    `${ORIGIN}${GOOGLE_CALLBACK_PATH}`,
  );
  cookies.take(start.headers["Set-Cookie"]);
  assert.ok(cookies.has("__Secure-atlas-engine.oauth_state"));
  const callback = await f.call(
    "GET",
    `${GOOGLE_CALLBACK_PATH}?code=google-code&state=${authorize.searchParams.get("state")}`,
    { headers: { cookie: [cookies.header()] } },
  );
  cookies.take(callback.headers["Set-Cookie"]);
  return { callback, cookies, state, bindingToken };
}

async function bridge(f, { cookies, state, bindingToken }) {
  const answer = await f.call("GET", `${PREFIX}/bridge?state=${state}`, {
    headers: {
      cookie: [cookies.header({ "__Host-atlas_login": bindingToken })],
    },
  });
  assert.equal(answer.status, 303, answer.body);
  return { callbackUrl: answer.headers.Location, bindingToken };
}

test("google: the callback path is the engine's, written into the identity contract", () => {
  assert.ok(
    betterAuthRoutes.endpoints.includes(`GET ${GOOGLE_CALLBACK_PATH}`),
    betterAuthRoutes.endpoints.join(", "),
  );
  const contract = JSON.parse(
    readFileSync(new URL("../../schema/managed-api.v1.json", import.meta.url)),
  );
  assert.equal(
    contract.paths[GOOGLE_CALLBACK_PATH]?.get?.operationId,
    "betterAuthCallbackGoogle",
  );
  for (const doc of ["managed-identity.md", "managed-platform-contract.md"])
    assert.ok(
      readFileSync(
        new URL(`../../docs/${doc}`, import.meta.url),
        "utf8",
      ).includes(GOOGLE_CALLBACK_PATH),
      doc,
    );
});

test("google: a sign-in through the engine callback ends in an Atlas session with the three cookies and subject better-auth plus the engine user ID", async (t) => {
  const profile = {
    current: { sub: "google-sub-1", email: "gina@example.test", name: "Gina" },
  };
  const calls = stubGoogle(t, profile);
  // DG-397 B3: the administrator invited the address in other letter case.
  const f = setup({ admission: fakeAdmission(["Gina@Example.TEST"]) });
  t.after(() => f.engine.close());
  const first = await googleSignIn(f);
  assert.equal(first.callback.status, 302, first.callback.body);
  // B2: the callback's redirect carries no body.
  assert.equal(first.callback.body, "");
  assert.equal(
    new URL(first.callback.headers.Location, ORIGIN).pathname,
    `${PREFIX}/bridge`,
  );
  assert.deepEqual(calls, [TOKEN_ENDPOINT]);
  assert.equal(f.db.user.length, 1);
  const engineUser = f.db.user[0];
  // The engine user has the ID the admission recorded the invitation for.
  assert.equal(f.admission.admitted.length, 1);
  assert.equal(engineUser.id, f.admission.admitted[0].id);
  assert.equal(f.admission.admitted[0].email, "gina@example.test");
  assert.equal(f.admission.admitted[0].name, "Gina");
  // No provider token is kept (Atlas calls no Google API).
  const [account] = f.db.account;
  assert.equal(account.providerId, "google");
  assert.equal(account.accessToken ?? null, null);
  assert.equal(account.refreshToken ?? null, null);
  assert.equal(account.idToken ?? null, null);
  // The admission's subject invitation is in PostgreSQL only (the DB test
  // completes that sign-in); this memory store has none, so the person is
  // not admitted by the bridge yet.
  await assert.rejects(
    f.identity.completeLogin(await bridge(f, first)),
    (error) => error?.code === "authentication-required",
  );
  assert.equal(f.base.state.subjects.size, 0);
  // Admitted (the owner flag here): the next Google sign-in is the same
  // engine user, asks no admission, and ends in an Atlas session.
  engineUser.atlasOwner = true;
  const second = await googleSignIn(f);
  assert.equal(second.callback.status, 302);
  assert.equal(f.db.user.length, 1);
  assert.equal(f.admission.asked.length, 1);
  // The later sign-in neither updates the account row nor stores a token.
  assert.equal(f.db.account.length, 1);
  assert.equal(f.db.account[0].accessToken ?? null, null);
  assert.equal(f.db.account[0].refreshToken ?? null, null);
  assert.equal(f.db.account[0].idToken ?? null, null);
  const result = await f.identity.completeLogin(await bridge(f, second));
  assert.deepEqual(
    result.cookies.map((cookie) => [cookie.name, cookie.maxAge > 0]),
    [
      ["__Host-atlas_session", true],
      ["__Host-atlas_csrf", true],
      ["__Host-atlas_login", false],
    ],
  );
  const subject = [...f.base.state.subjects.values()][0];
  assert.equal(subject.identityProvider, "better-auth");
  assert.equal(subject.objectId, engineUser.id);
});

// DG-399 B2 (the lead's decision): with single sign-on configured and Google
// on, an email invitation still admits through a Google sign-in, so
// administrators keep inviting people outside the mapped groups.
test("google with single sign-on configured: an invited address is admitted through Google and its invitation is consumed", async (t) => {
  const profile = {
    current: { sub: "google-sub-sso", email: "gil@example.test", name: "Gil" },
  };
  const calls = stubGoogle(t, profile);
  const f = setup({
    admission: fakeAdmission(["gil@example.test"]),
    sso: {
      issuer: "https://idp.example.test",
      clientId: "atlas-sso-test",
      clientSecret: "sso-secret",
      admissionGroups: ["atlas-users"],
      administratorGroups: ["atlas-admins"],
    },
  });
  t.after(() => f.engine.close());
  assert.ok(f.config.sso, "single sign-on is configured");
  assert.equal(f.config.admissionPolicy, "directory-groups");
  const first = await googleSignIn(f);
  assert.equal(first.callback.status, 302, first.callback.body);
  assert.equal(
    new URL(first.callback.headers.Location, ORIGIN).pathname,
    `${PREFIX}/bridge`,
  );
  assert.deepEqual(calls, [TOKEN_ENDPOINT]);
  // Admitted: one engine user with the ID the admission recorded the
  // invitation for, a Google account, and no single sign-on member row.
  assert.equal(f.db.user.length, 1);
  assert.equal(f.admission.admitted.length, 1);
  assert.equal(f.db.user[0].id, f.admission.admitted[0].id);
  assert.equal(f.admission.admitted[0].email, "gil@example.test");
  assert.equal(f.db.account.length, 1);
  assert.equal(f.db.account[0].providerId, "google");
  assert.equal(f.db.atlasSsoMember.length, 0);
  // Consumed: the same invitation admits nobody a second time.
  assert.equal(
    await f.admission.admit({ email: "gil@example.test" }),
    false,
    "the invitation is consumed",
  );
});

// DG-397 B3 (owner decision 2026-11-30): only the owner and people with an
// open invitation get an account; nobody else leaves a record behind.
test("google: an uninvited or unverified address gets no engine row and lands on the refused notice", async (t) => {
  const profile = {
    current: { sub: "google-sub-3", email: "uma@example.test", name: "Uma" },
  };
  stubGoogle(t, profile);
  const f = setup({ admission: fakeAdmission(["ivy@example.test"]) });
  t.after(() => f.engine.close());
  const refusedAt = async () => {
    const { callback, cookies } = await googleSignIn(f);
    assert.equal(callback.status, 302, callback.body);
    const location = new URL(callback.headers.Location, ORIGIN);
    assert.equal(location.pathname, `${PREFIX}/error`);
    assert.equal(cookies.has("__Secure-atlas-engine.session_token"), false);
    const finish = await f.call("GET", location.pathname + location.search);
    assert.equal(finish.status, 303);
    return finish.headers.Location;
  };
  // Verified by Google, not invited: the admission says no.
  assert.equal(await refusedAt(), "/#signin-refused");
  assert.deepEqual(
    f.admission.asked.map((person) => person.email),
    ["uma@example.test"],
  );
  // Invited, but Google does not mark the address verified: refused before
  // the admission is asked, the invitation stays open.
  profile.current = {
    sub: "google-sub-4",
    email: "ivy@example.test",
    name: "Ivy",
    email_verified: false,
  };
  assert.equal(await refusedAt(), "/#signin-refused");
  assert.equal(f.admission.asked.length, 1);
  assert.equal(f.db.user.length, 0);
  assert.equal(f.db.account.length, 0);
  assert.equal(f.db.session.length, 0);
});

test("engine user creation: only the owner claim or a verified, admitted Google address", async () => {
  const google = validateBetterAuthIdentityConfig(
    betterAuthInput({ google: GOOGLE }),
  );
  const plain = validateBetterAuthIdentityConfig(betterAuthInput());
  const admission = fakeAdmission(["ivy@example.test"]);
  const endpoint = { path: "/callback/:id", params: { id: "google" } };
  const person = (extra = {}) => ({
    email: "ivy@example.test",
    name: "Ivy",
    emailVerified: true,
    ...extra,
  });
  // The hook is there with and without Google.
  for (const config of [google, plain])
    assert.equal(
      typeof betterAuthOptions(
        config,
        {},
        { passkey: () => ({ id: "passkey" }), admission },
      ).databaseHooks.user.create.before,
      "function",
    );
  const hook = engineUserCreation(google, admission);
  // Outside an endpoint (no context) and without the owner claim: refused,
  // the owner flag included.
  assert.equal(await hook(person(), null), false);
  assert.equal(await hook(person({ atlasOwner: true }), null), false);
  assert.equal(await hook(person({ atlasOwner: true }), endpoint), false);
  // Without Google configured nobody but the owner claim is admitted.
  assert.equal(
    await engineUserCreation(plain, admission)(person(), endpoint),
    false,
  );
  // Unverified or missing addresses never reach the admission.
  assert.equal(await hook(person({ emailVerified: false }), endpoint), false);
  assert.equal(await hook(person({ email: undefined }), endpoint), false);
  assert.equal(admission.asked.length, 0);
  // A failing admission refuses (fails closed).
  const broken = engineUserCreation(google, {
    admit: async () => {
      throw new Error("store down");
    },
  });
  assert.equal(await broken(person(), endpoint), false);
  // Admitted: the hook gives the engine the ID the admission recorded.
  const admitted = await hook(person({ email: "IVY@example.test" }), endpoint);
  assert.equal(typeof admitted.data.id, "string");
  assert.equal(admitted.data.id, admission.admitted[0].id);
  assert.equal(admitted.data.email, "IVY@example.test");
  // Used once: the same address again is refused.
  assert.equal(await hook(person(), endpoint), false);
});

test("engine user creation: an invited, verified address from any endpoint but the Google callback is refused before the admission", async () => {
  const google = validateBetterAuthIdentityConfig(
    betterAuthInput({ google: GOOGLE }),
  );
  const admission = fakeAdmission(["ivy@example.test"]);
  const hook = engineUserCreation(google, admission);
  const person = {
    email: "ivy@example.test",
    name: "Ivy",
    emailVerified: true,
  };
  for (const context of [
    { path: "/sign-up/email", params: {} },
    { path: "/sign-in/social", params: {} },
    { path: "/callback/:id", params: { id: "github" } },
    { path: "/callback/:id", params: {} },
    { path: "/callback/google", params: {} },
    { path: "/oauth2/callback/:providerId", params: { providerId: "google" } },
    { params: { id: "google" } },
  ])
    assert.equal(await hook(person, context), false, JSON.stringify(context));
  assert.equal(admission.asked.length, 0);
  assert.equal(admission.admitted.length, 0);
});

// A store whose transaction commits its staged writes only when the
// callback returns; a throw rolls them back.
function stagedAdmissionStore() {
  const committed = { subjects: [], invited: [], consumed: [], audit: [] };
  const attempts = { upserts: 0, rollbacks: 0 };
  return {
    committed,
    attempts,
    async transaction(fn) {
      const staged = { subjects: [], invited: [], consumed: [], audit: [] };
      const tx = {
        administration: {
          lockOpenEmailInvitation: async ({ email }) =>
            email === "ivy@example.test"
              ? { id: "invitation-1", invitedBy: "admin-1" }
              : null,
          // The subject row just written is not found (lost to a race).
          lock: async () => null,
          invite: async (row) => {
            staged.invited.push(row);
            return { version: 2 };
          },
          consumeEmailInvitation: async (row) => {
            staged.consumed.push(row);
          },
        },
        subjects: {
          upsert: async (row) => {
            attempts.upserts += 1;
            staged.subjects.push(row);
            return { id: "subject-1", ...row };
          },
        },
        audit: {
          append: async (event) => {
            staged.audit.push(event);
          },
        },
      };
      let result;
      try {
        result = await fn(tx);
      } catch (error) {
        attempts.rollbacks += 1;
        throw error;
      }
      for (const key of Object.keys(staged))
        committed[key].push(...staged[key]);
      return result;
    },
  };
}

test("engine user creation: a subject the admission cannot lock rolls back, leaving no Atlas record, and the creation is refused", async () => {
  const google = validateBetterAuthIdentityConfig(
    betterAuthInput({ google: GOOGLE }),
  );
  const store = stagedAdmissionStore();
  const admission = createEmailInvitationAdmission({
    store,
    tenantId: "tenant-1",
  });
  await assert.rejects(
    admission.admit({
      id: "00000000-0000-4000-8000-000000000001",
      email: "ivy@example.test",
      name: "Ivy",
    }),
    (error) => error?.code === "conflict",
  );
  assert.equal(store.attempts.upserts, 1);
  assert.equal(store.attempts.rollbacks, 1);
  assert.deepEqual(store.committed, {
    subjects: [],
    invited: [],
    consumed: [],
    audit: [],
  });
  // Through the hook, from the Google callback: refused, still no record.
  const hook = engineUserCreation(google, admission);
  assert.equal(
    await hook(
      { email: "ivy@example.test", name: "Ivy", emailVerified: true },
      { path: "/callback/:id", params: { id: "google" } },
    ),
    false,
  );
  assert.equal(store.attempts.upserts, 2);
  assert.equal(store.attempts.rollbacks, 2);
  assert.deepEqual(store.committed, {
    subjects: [],
    invited: [],
    consumed: [],
    audit: [],
  });
});

test("engine user creation: createOwnerAccount is the owner claim and creates only the owner", async () => {
  const db = { user: [], session: [], account: [], verification: [] };
  const config = validateBetterAuthIdentityConfig(betterAuthInput());
  const engine = createBetterAuthEngine({
    config,
    load: { adapter: async () => memoryAdapter(db) },
    admission: fakeAdmission(),
  });
  try {
    const owner = await engine.createOwnerAccount({
      email: "olive@example.test",
      password: "a long owner password",
      name: "Olive Owner",
    });
    assert.equal(db.user.length, 1);
    assert.equal(db.user[0].id, owner.id);
    assert.equal(db.user[0].atlasOwner, true);
  } finally {
    await engine.close();
  }
});

test("google: an email that already signs in with a password is refused with a plain error, never linked", async (t) => {
  const profile = {
    current: { sub: "google-sub-2", email: "olive@example.test", name: "O" },
  };
  stubGoogle(t, profile);
  const f = setup();
  t.after(() => f.engine.close());
  await f.engine.createOwnerAccount({
    email: "olive@example.test",
    password: "a long owner password",
    name: "Olive Owner",
  });
  const { callback, cookies } = await googleSignIn(f);
  assert.equal(callback.status, 302);
  const location = new URL(callback.headers.Location, ORIGIN);
  assert.equal(location.pathname, `${PREFIX}/error`);
  assert.equal(location.searchParams.get("error"), "account_not_linked");
  assert.equal(cookies.has("__Secure-atlas-engine.session_token"), false);
  assert.deepEqual(
    f.db.account.map((row) => row.providerId),
    ["credential"],
  );
  // B2: the error finish is a 303 to the start page with a fixed fragment
  // the sign-in page turns into its sentence; nothing of the engine's.
  const error = await f.call("GET", location.pathname + location.search);
  assert.equal(error.status, 303);
  assert.equal(error.headers.Location, "/#signin-method-taken");
  assert.equal(error.headers["Cache-Control"], "no-store");
  assert.equal(error.body, "");
  for (const query of [
    "error=state_mismatch",
    "error=account_not_linked2&error_description=evil%20text",
    "error_description=account_not_linked",
    "",
  ]) {
    const other = await f.call("GET", `${PREFIX}/error?${query}`);
    assert.equal(other.status, 303, query);
    assert.equal(other.headers.Location, "/#signin-refused", query);
    assert.equal(other.body, "", query);
  }
});

// DG-398 (1.36.0) added `passwordReset` to the exact answer: false here, where no mail port is
// attached (managed-better-auth-invitation.test.mjs covers true). DG-399 (1.48.0) added `sso`:
// null here, where no single sign-on is configured (the SSO and SAML tests cover oidc and saml).
test("B2: GET methods names exactly google, passkey, password, passwordReset and sso, no-store; Google follows the keys", async (t) => {
  stubGoogle(t, { current: {} });
  for (const [google, expected] of [
    [
      GOOGLE,
      {
        google: true,
        passkey: true,
        password: true,
        passwordReset: false,
        sso: null,
      },
    ],
    [
      null,
      {
        google: false,
        passkey: true,
        password: true,
        passwordReset: false,
        sso: null,
      },
    ],
  ]) {
    const f = setup({ google });
    t.after(() => f.engine.close());
    const answer = await f.call("GET", `${PREFIX}/methods`);
    assert.equal(answer.status, 200, answer.body);
    assert.equal(answer.body, JSON.stringify(expected));
    assert.deepEqual(JSON.parse(answer.body), expected);
    assert.equal(answer.headers["Cache-Control"], "no-store");
    assert.match(answer.headers["Content-Type"], /^application\/json/);
    // Only GET.
    const post = await f.call("POST", `${PREFIX}/methods`, {
      headers: { origin: [ORIGIN] },
    });
    assert.equal(post.status, 404);
  }
});

test("google: without both keys the Google paths are the adapter's 404 and the engine has no Google provider", async (t) => {
  stubGoogle(t, { current: {} });
  const f = setup({ google: null });
  t.after(() => f.engine.close());
  const start = await f.call("POST", `${PREFIX}/sign-in/social`, {
    headers: { origin: [ORIGIN], "content-type": ["application/json"] },
    body: JSON.stringify({
      provider: "google",
      callbackURL: `${PREFIX}/bridge?state=${"a".repeat(43)}`,
    }),
  });
  assert.equal(start.status, 404);
  const callback = await f.call(
    "GET",
    `${GOOGLE_CALLBACK_PATH}?code=x&state=y`,
  );
  assert.equal(callback.status, 404);
});

test("google: the start body is exactly provider google and the bridge path; anything else is 400 before the engine", async (t) => {
  const calls = stubGoogle(t, { current: {} });
  const f = setup();
  t.after(() => f.engine.close());
  const state = "a".repeat(43);
  for (const body of [
    "not json",
    JSON.stringify([]),
    JSON.stringify({
      provider: "github",
      callbackURL: `${PREFIX}/bridge?state=${state}`,
    }),
    JSON.stringify({
      provider: "google",
      callbackURL: "https://evil.example/",
    }),
    JSON.stringify({
      provider: "google",
      callbackURL: `${PREFIX}/bridge?state=short`,
    }),
    JSON.stringify({
      provider: "google",
      callbackURL: `${PREFIX}/bridge?state=${state}&x=1`,
    }),
    JSON.stringify({
      provider: "google",
      callbackURL: `${PREFIX}/bridge?state=${state}`,
      idToken: { token: unsignedJwt({ sub: "x", email: "x@example.test" }) },
    }),
    JSON.stringify({
      provider: "google",
      callbackURL: `${PREFIX}/bridge?state=${state}`,
      requestSignUp: true,
    }),
  ]) {
    const answer = await f.call("POST", `${PREFIX}/sign-in/social`, {
      headers: { origin: [ORIGIN], "content-type": ["application/json"] },
      body,
    });
    assert.equal(answer.status, 400, body);
    assert.equal(JSON.parse(answer.body).code, "invalid-request");
  }
  // And the same-origin rule as the email sign-in.
  const cross = await f.call("POST", `${PREFIX}/sign-in/social`, {
    headers: { origin: ["https://evil.example"] },
    body: JSON.stringify({
      provider: "google",
      callbackURL: `${PREFIX}/bridge?state=${state}`,
    }),
  });
  assert.equal(cross.status, 403);
  assert.deepEqual(calls, []);
  assert.equal(f.db.user.length, 0);
});

test("sign-in rate limit: one client over the limit does not throttle another client", async (t) => {
  stubGoogle(t, { current: {} });
  const f = setup();
  t.after(() => f.engine.close());
  const attempt = (address) =>
    f.call("POST", `${PREFIX}/sign-in/email`, {
      address,
      headers: {
        origin: [ORIGIN],
        "content-type": ["application/json"],
        // A client's own value never replaces the connection's address.
        [ENGINE_CLIENT_ADDRESS_HEADER]: ["192.0.2.99"],
      },
      body: JSON.stringify({
        email: "nobody@example.test",
        password: "a wrong password here",
      }),
    });
  const statuses = [];
  for (let i = 0; i < 6; i += 1)
    statuses.push((await attempt("203.0.113.1")).status);
  assert.ok(statuses.includes(429), JSON.stringify(statuses));
  assert.notEqual((await attempt("203.0.113.2")).status, 429);
});

test("an engine body over 16384 bytes is 413 request-too-large, declared or streamed", async (t) => {
  stubGoogle(t, { current: {} });
  const f = setup();
  t.after(() => f.engine.close());
  const big = JSON.stringify({ email: "x".repeat(17000), password: "p" });
  for (const path of ["sign-in/email", "sign-out", "sign-in/social"])
    for (const declared of [true, false]) {
      const answer = await f.call("POST", `${PREFIX}/${path}`, {
        headers: {
          origin: [ORIGIN],
          "content-type": ["application/json"],
          ...(declared ? { "content-length": [String(big.length)] } : {}),
        },
        body: big,
      });
      assert.equal(answer.status, 413, `${path} declared=${declared}`);
      assert.equal(JSON.parse(answer.body).code, "request-too-large");
      assert.equal(answer.headers.Connection, "close");
    }
});
