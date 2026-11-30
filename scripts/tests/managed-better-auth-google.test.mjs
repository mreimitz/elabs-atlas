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
  betterAuthRoutes,
  createBetterAuthEngine,
  createBetterAuthIdentity,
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

function setup({ google = GOOGLE } = {}) {
  setups += 1;
  const ownAddress = `198.51.100.${setups}`;
  const db = { user: [], session: [], account: [], verification: [] };
  const config = validateBetterAuthIdentityConfig(
    betterAuthInput(google ? { google } : {}),
  );
  const engine = createBetterAuthEngine({
    config,
    load: { adapter: async () => memoryAdapter(db) },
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
  return { db, config, engine, identity, base, call };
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
  const f = setup();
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
  // No provider token is kept (Atlas calls no Google API).
  const [account] = f.db.account;
  assert.equal(account.providerId, "google");
  assert.equal(account.accessToken ?? null, null);
  assert.equal(account.refreshToken ?? null, null);
  assert.equal(account.idToken ?? null, null);
  // A Google person neither owner nor invited is not admitted.
  await assert.rejects(
    f.identity.completeLogin(await bridge(f, first)),
    (error) => error?.code === "authentication-required",
  );
  assert.equal(f.base.state.subjects.size, 0);
  // Admitted (the owner flag here; an invitation in the product): the next
  // Google sign-in is the same engine user and ends in an Atlas session.
  engineUser.atlasOwner = true;
  const second = await googleSignIn(f);
  assert.equal(second.callback.status, 302);
  assert.equal(f.db.user.length, 1);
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

test("B2: GET methods names exactly google and passkey, no-store; Google follows the keys", async (t) => {
  stubGoogle(t, { current: {} });
  for (const [google, expected] of [
    [GOOGLE, { google: true, passkey: true }],
    [null, { google: false, passkey: true }],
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
