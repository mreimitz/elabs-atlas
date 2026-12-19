// DG-399 deliverable A: single sign-on over OIDC through the real Better
// Auth engine (better-auth and @better-auth/sso, pinned) over its in-memory
// database adapter, against a test OIDC provider this file starts on
// 127.0.0.1: discovery, a JWKS, and a token endpoint that checks the client
// secret, the redirect URI and the PKCE verifier and answers an RS256 ID
// token signed with node:crypto. No hosted service. The PostgreSQL run of
// the engine is scripts/integration/managed-better-auth.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { memoryAdapter } from "better-auth/adapters/memory";
import { hashPassword } from "better-auth/crypto";
import { memoryStore } from "./helpers/identity-harness.mjs";
import { ssoDraft, ssoSetup } from "./helpers/setup-sso-harness.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import { startOidcProvider } from "./helpers/oidc-provider.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  BETTER_AUTH_OWNER_GROUP,
  validateBetterAuthIdentityConfig,
  validateDevelopmentBetterAuthIdentityConfig,
} from "../../server/managed/identity-config.mjs";
// A namespace import, so a revert of the adapter (which lacks the single
// sign-on exports) still loads this file and its tests fail on behaviour.
import * as adapter from "../../server/managed/identity-port/better-auth.mjs";

const {
  betterAuthRoutes,
  createBetterAuthDirectory,
  createBetterAuthEngine,
  createBetterAuthIdentity,
  createBreakGlassAudit,
  localSignInGate,
} = adapter;

const ORIGIN = "http://localhost:4173";
const PREFIX = "/api/identity/better-auth";
// Literals, not the adapter's exports, so a revert of the adapter leaves
// this file importable (revert proofs).
const SSO_CALLBACK_PATH = "/api/identity/better-auth/sso/callback/oidc";
const SSO_MEMBER_GROUP = "a7a50000-0000-4000-8000-0000000000a1";
const BREAK_GLASS = "auth.break-glass.sign-in";
const CLIENT = { clientId: "atlas-sso-test", clientSecret: "sso-secret" };

/** The test OIDC provider on 127.0.0.1 (one per test). */
const startProvider = (t) => startOidcProvider(t, CLIENT);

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
  };
}

const GROUPS = {
  admissionGroups: ["atlas-users"],
  administratorGroups: ["atlas-admins"],
};
let setups = 0;

async function setup(t, { sso = true, breakGlass, input = {} } = {}) {
  setups += 1;
  // The engine limits sign-in starts per client address; a test that
  // signs in more often moves to another address (`f.at`).
  const client = { address: `198.51.100.${setups}` };
  const provider = await startProvider(t);
  const db = {
    user: [],
    session: [],
    account: [],
    verification: [],
    passkey: [],
    atlasSsoMember: [],
    atlasAssertedEmail: [],
  };
  const config = validateDevelopmentBetterAuthIdentityConfig(
    betterAuthInput({
      origin: ORIGIN,
      callbackUrl: `${ORIGIN}/api/auth/callback`,
      ...(sso
        ? { sso: { issuer: provider.issuer, ...CLIENT, ...GROUPS } }
        : {}),
      ...input,
    }),
  );
  const recorded = [];
  const engine = createBetterAuthEngine({
    config,
    load: { adapter: async () => memoryAdapter(db) },
    admission: { admit: async () => false },
    breakGlass: breakGlass ?? {
      record: async (entry) => {
        recorded.push(entry);
      },
    },
  });
  t.after(() => engine.close());
  const base = memoryStore(Date.now);
  const wrap = (tx) => ({
    ...tx,
    identityEngine: { endSessions: async () => 0 },
  });
  const store = {
    ...base,
    read: (fn) => base.read((tx) => fn(wrap(tx))),
    transaction: (fn, options) =>
      base.transaction((tx) => fn(wrap(tx)), options),
  };
  // The paths that reached the engine: the allowlist must stop the rest.
  const handled = [];
  const identity = createBetterAuthIdentity({
    config,
    store,
    readinessCacheMs: 0,
    engine: {
      ...engine,
      handle: (request) => {
        handled.push(new URL(request.url).pathname);
        return engine.handle(request);
      },
    },
  });
  async function call(method, path, { headers = {}, body } = {}) {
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
        socket: { remoteAddress: client.address },
      },
    );
    const res = fakeRes();
    await betterAuthRoutes.handle({ req, res, identity, requestId: "req-1" });
    return res;
  }
  const post = (path, value) =>
    call("POST", path, {
      headers: { origin: [ORIGIN], "content-type": ["application/json"] },
      body: JSON.stringify(value),
    });
  const at = (address) => {
    client.address = address;
  };
  return {
    db,
    config,
    engine,
    identity,
    base,
    call,
    post,
    provider,
    recorded,
    at,
    handled,
  };
}

/** One single sign-on from Atlas's login start to the engine's callback. */
async function ssoSignIn(f, claims) {
  const login = await f.identity.beginLogin({ returnPath: "/" });
  const state = new URL(login.authorizationUrl).searchParams.get("state");
  const cookies = jar();
  const start = await f.post(`${PREFIX}/sign-in/sso`, {
    providerId: "oidc",
    callbackURL: `${PREFIX}/bridge?state=${state}`,
  });
  assert.equal(start.status, 200, start.body);
  cookies.take(start.headers["Set-Cookie"]);
  const authorization = JSON.parse(start.body).url;
  assert.equal(
    new URL(authorization).searchParams.get("redirect_uri"),
    `${ORIGIN}${SSO_CALLBACK_PATH}`,
  );
  const granted = f.provider.authorize(authorization, claims);
  const callback = await f.call(
    "GET",
    `${SSO_CALLBACK_PATH}?code=${granted.code}&state=${granted.state}`,
    { headers: { cookie: [cookies.header()] } },
  );
  cookies.take(callback.headers["Set-Cookie"]);
  return {
    callback,
    cookies,
    state,
    bindingToken: login.cookies[0].value,
  };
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

const person = (overrides = {}) => ({
  sub: "idp-sub-1",
  email: "Sam@Corp.Example",
  name: "Sam Single",
  groups: ["atlas-users"],
  ...overrides,
});

const landing = (f, callback) =>
  new URL(callback.headers.Location, ORIGIN).pathname;

async function errorFragment(f, callback) {
  assert.equal(landing(f, callback), `${PREFIX}/error`);
  const answer = await f.call("GET", callback.headers.Location);
  assert.equal(answer.status, 303);
  return answer.headers.Location;
}

test("sso: a person in a mapped group signs in through the OIDC provider and gets an Atlas session with the three cookies", async (t) => {
  const f = await setup(t);
  const first = await ssoSignIn(f, person());
  assert.equal(first.callback.status, 302, first.callback.body);
  assert.equal(landing(f, first.callback), `${PREFIX}/bridge`);
  assert.equal(f.provider.seen.discovery >= 1, true);
  assert.deepEqual(f.provider.seen.token, [
    { id: CLIENT.clientId, grant: "authorization_code" },
  ]);
  assert.equal(f.db.user.length, 1);
  const [user] = f.db.user;
  assert.equal(user.email, "sam@corp.example");
  assert.equal(user.atlasOwner, false);
  const [account] = f.db.account;
  assert.equal(account.providerId, "oidc");
  assert.equal(account.accountId, "idp-sub-1");
  assert.equal(account.userId, user.id);
  // Atlas calls no provider API: no token is kept.
  for (const field of ["accessToken", "refreshToken", "idToken"])
    assert.equal(account[field] ?? null, null, field);
  assert.equal(f.db.atlasSsoMember.length, 1);
  assert.equal(f.db.atlasSsoMember[0].userId, user.id);
  assert.equal(f.db.atlasSsoMember[0].administrator, false);
  const result = await f.identity.completeLogin(await bridge(f, first));
  assert.deepEqual(
    result.cookies.map((cookie) => [cookie.name, cookie.maxAge > 0]),
    [
      ["__Host-atlas_session", true],
      ["__Host-atlas_csrf", true],
      ["__Host-atlas_login", false],
    ],
  );
  assert.deepEqual(result.actor.groupIds, [SSO_MEMBER_GROUP]);
  const [subject] = f.base.state.subjects.values();
  assert.equal(subject.objectId, user.id);
  assert.equal(subject.identityProvider, "better-auth");
  // The bridge ended the engine session.
  assert.equal(f.db.session.length, 0);
  // A second sign-in is the same engine user and the same member row.
  const second = await ssoSignIn(f, person());
  assert.equal(landing(f, second.callback), `${PREFIX}/bridge`);
  assert.equal(f.db.user.length, 1);
  assert.equal(f.db.account.length, 1);
  assert.equal(f.db.atlasSsoMember.length, 1);
});

test("sso: an administrator group gives the administrator group, a later sign-in without it takes it away", async (t) => {
  const f = await setup(t);
  const first = await ssoSignIn(f, person({ groups: ["atlas-admins"] }));
  assert.equal(landing(f, first.callback), `${PREFIX}/bridge`);
  assert.equal(f.db.atlasSsoMember[0].administrator, true);
  const result = await f.identity.completeLogin(await bridge(f, first));
  // Sorted and unique, as the PostgreSQL session store requires (this
  // memory store does not check it): unsorted, an administrator's sign-in
  // failed there as identity-unavailable.
  assert.deepEqual(result.actor.groupIds, [
    BETTER_AUTH_OWNER_GROUP,
    SSO_MEMBER_GROUP,
  ]);
  assert.ok(
    result.actor.groupIds.every((id, i, ids) => i === 0 || ids[i - 1] < id),
    "the session's group IDs are sorted ascending and unique",
  );
  // The administrator evidence of the composition reads this group.
  assert.equal(f.identity.administratorGroupId, BETTER_AUTH_OWNER_GROUP);
  const second = await ssoSignIn(f, person({ groups: ["atlas-users"] }));
  assert.equal(landing(f, second.callback), `${PREFIX}/bridge`);
  assert.equal(f.db.atlasSsoMember[0].administrator, false);
  const directory = createBetterAuthDirectory({
    config: f.config,
    engine: f.engine,
    clock: Date.now,
  });
  const evidence = await directory.inspect(f.db.user[0].id);
  assert.deepEqual(evidence.groupIds, [SSO_MEMBER_GROUP]);
});

test("sso: a person outside every mapped group is refused and leaves no engine user, account or Atlas row", async (t) => {
  const f = await setup(t);
  for (const [index, groups] of [
    ["other-team"],
    [],
    "atlas-users",
    undefined,
  ].entries()) {
    f.at(`203.0.113.${index + 1}`);
    const claims = person({ groups });
    if (groups === undefined) delete claims.groups;
    const { callback } = await ssoSignIn(f, claims);
    assert.equal(callback.status, 302, callback.body);
    assert.equal(await errorFragment(f, callback), "/#signin-refused");
  }
  assert.deepEqual(f.db.user, []);
  assert.deepEqual(f.db.account, []);
  assert.deepEqual(f.db.atlasSsoMember, []);
  assert.deepEqual(f.db.session, []);
  assert.equal(f.base.state.subjects.size, 0);
});

test("sso: a person removed from the mapped groups is refused at the next sign-in and loses the admission", async (t) => {
  const f = await setup(t);
  const first = await ssoSignIn(f, person());
  await f.identity.completeLogin(await bridge(f, first));
  const id = f.db.user[0].id;
  const directory = createBetterAuthDirectory({
    config: f.config,
    engine: f.engine,
    clock: Date.now,
  });
  assert.equal((await directory.inspect(id)).eligible, true);
  const { callback } = await ssoSignIn(f, person({ groups: ["other"] }));
  assert.equal(await errorFragment(f, callback), "/#signin-refused");
  assert.deepEqual(f.db.atlasSsoMember, []);
  // The recheck's definitive loss: it ends the person's sessions and keys.
  await assert.rejects(
    directory.inspect(id),
    (error) => error?.code === "authentication-required",
  );
});

test("sso: a new person whose address an engine user already has is refused as another sign-in method", async (t) => {
  const f = await setup(t);
  await f.engine.createOwnerAccount({
    email: "sam@corp.example",
    password: "owner-password-123",
    name: "Owner",
  });
  const { callback } = await ssoSignIn(f, person());
  assert.equal(await errorFragment(f, callback), "/#signin-method-taken");
  assert.equal(f.db.user.length, 1);
  assert.equal(f.db.account.length, 1);
  assert.equal(f.db.account[0].providerId, "credential");
  assert.deepEqual(f.db.atlasSsoMember, []);
});

test("sso: the routes exist only with single sign-on, and only the two Atlas allows", async (t) => {
  const off = await setup(t, { sso: false });
  const start = await off.post(`${PREFIX}/sign-in/sso`, {
    providerId: "oidc",
    callbackURL: `${PREFIX}/bridge?state=${"a".repeat(43)}`,
  });
  assert.equal(start.status, 404);
  assert.equal(
    (await off.call("GET", `${SSO_CALLBACK_PATH}?code=x`)).status,
    404,
  );
  // Refused by Atlas's allowlist, not only by an engine without the plugin.
  assert.deepEqual(off.handled, []);
  const f = await setup(t);
  for (const path of [
    "/sso/register",
    "/sso/providers",
    "/sso/update-provider",
    "/sso/delete-provider",
    "/sso/saml2/sp/acs/oidc",
  ])
    assert.equal((await f.post(`${PREFIX}${path}`, {})).status, 404, path);
  assert.equal((await f.call("GET", `${PREFIX}/sso/callback`)).status, 404);
  assert.equal(
    (await f.call("GET", `${PREFIX}/sso/callback/other`)).status,
    404,
  );
  const state = "b".repeat(43);
  for (const body of [
    { providerId: "oidc", callbackURL: "https://evil.example/" },
    { providerId: "other", callbackURL: `${PREFIX}/bridge?state=${state}` },
    {
      providerId: "oidc",
      callbackURL: `${PREFIX}/bridge?state=${state}`,
      loginHint: "x",
    },
    { callbackURL: `${PREFIX}/bridge?state=${state}` },
  ])
    assert.equal(
      (await f.post(`${PREFIX}/sign-in/sso`, body)).status,
      400,
      JSON.stringify(body),
    );
  // A cross-site start is refused before the engine.
  const crossSite = await f.call("POST", `${PREFIX}/sign-in/sso`, {
    headers: {
      origin: ["https://evil.example"],
      "content-type": ["application/json"],
    },
    body: JSON.stringify({
      providerId: "oidc",
      callbackURL: `${PREFIX}/bridge?state=${state}`,
    }),
  });
  assert.equal(crossSite.status, 403);
});

// DG-399 B2 (contract 1.48.0): the methods answer says single sign-on is configured, so the
// pages stop promising invitation links; since D5 it names the protocol (the page posts exactly
// that providerId), and without single sign-on the key is null.
test("sso: GET methods names oidc with OIDC single sign-on configured and null without it", async (t) => {
  for (const [sso, expected] of [
    [
      true,
      {
        google: false,
        passkey: true,
        password: true,
        passwordReset: false,
        sso: "oidc",
      },
    ],
    [
      false,
      {
        google: false,
        passkey: true,
        password: true,
        passwordReset: false,
        sso: null,
      },
    ],
  ]) {
    const f = await setup(t, { sso });
    const answer = await f.call("GET", `${PREFIX}/methods`);
    assert.equal(answer.status, 200, answer.body);
    assert.equal(answer.body, JSON.stringify(expected), String(sso));
    assert.equal(answer.headers["Cache-Control"], "no-store");
  }
});

// DG-399 B2 (carry-over from the B1 review): only SAML mode makes one cookie (the relay state)
// SameSite=None, because the provider posts its response cross-site. In OIDC mode the provider
// redirects back with a top-level GET, so every cookie the engine sets through a whole sign-in
// stays SameSite=Lax.
test("sso: in OIDC mode every cookie the engine sets through a sign-in stays SameSite=Lax", async (t) => {
  const f = await setup(t);
  const login = await f.identity.beginLogin({ returnPath: "/" });
  const state = new URL(login.authorizationUrl).searchParams.get("state");
  const cookies = jar();
  const lines = [];
  const take = (answer) => {
    const set = [].concat(answer.headers["Set-Cookie"] ?? []);
    lines.push(...set);
    cookies.take(set);
  };
  const start = await f.post(`${PREFIX}/sign-in/sso`, {
    providerId: "oidc",
    callbackURL: `${PREFIX}/bridge?state=${state}`,
  });
  assert.equal(start.status, 200, start.body);
  take(start);
  const granted = f.provider.authorize(JSON.parse(start.body).url, person());
  const callback = await f.call(
    "GET",
    `${SSO_CALLBACK_PATH}?code=${granted.code}&state=${granted.state}`,
    { headers: { cookie: [cookies.header()] } },
  );
  assert.equal(landing(f, callback), `${PREFIX}/bridge`);
  take(callback);
  const bridged = await f.call("GET", `${PREFIX}/bridge?state=${state}`, {
    headers: {
      cookie: [
        cookies.header({ "__Host-atlas_login": login.cookies[0].value }),
      ],
    },
  });
  assert.equal(bridged.status, 303, bridged.body);
  take(bridged);
  // The start sets the engine's state cookie and the callback its session.
  assert.equal(lines.length >= 2, true, JSON.stringify(lines));
  for (const line of lines) {
    assert.match(line, /;\s*SameSite=Lax(;|$)/i, line);
    assert.doesNotMatch(line, /SameSite=None/i, line);
  }
});

// DG-399 (supervisor condition): deliverable A is OIDC only, yet the plugin
// registers its SAML endpoints in the engine. None may be reachable through
// the adapter's mount: each answers 404 before the engine sees the request, a
// SAML response body included, and leaves no session, user or account.
test("sso: every SAML endpoint of the plugin is refused before the engine, with no session, user or account", async (t) => {
  const f = await setup(t);
  const users = f.db.user.length;
  const accounts = f.db.account.length;
  const samlResponse = Buffer.from(
    '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"/>',
  ).toString("base64");
  const form = {
    origin: [ORIGIN],
    "content-type": ["application/x-www-form-urlencoded"],
  };
  for (const provider of ["oidc", "saml"])
    for (const [method, path] of [
      ["GET", "/sso/saml2/sp/metadata"],
      ["GET", `/sso/saml2/sp/metadata?providerId=${provider}`],
      ["GET", `/sso/saml2/sp/acs/${provider}`],
      ["POST", `/sso/saml2/sp/acs/${provider}`],
      ["GET", `/sso/saml2/sp/slo/${provider}`],
      ["POST", `/sso/saml2/sp/slo/${provider}`],
      ["POST", `/sso/saml2/logout/${provider}`],
      ["POST", `/sso/saml2/callback/${provider}`],
    ]) {
      const res = await f.call(method, `${PREFIX}${path}`, {
        headers: method === "POST" ? form : {},
        ...(method === "POST"
          ? {
              body: new URLSearchParams({
                SAMLResponse: samlResponse,
                RelayState: `${PREFIX}/bridge?state=${"c".repeat(43)}`,
              }).toString(),
            }
          : {}),
      });
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal(res.headers["Set-Cookie"], undefined, `${method} ${path}`);
    }
  assert.deepEqual(f.handled, []);
  assert.deepEqual(f.db.session, []);
  assert.equal(f.db.user.length, users);
  assert.equal(f.db.account.length, accounts);
  assert.deepEqual(f.db.atlasSsoMember, []);
});

/** A non-owner engine account with a password (none is created by any route). */
async function passwordPerson(f, email) {
  const id = "0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8";
  const now = new Date();
  f.db.user.push({
    id,
    name: "Pat Password",
    email,
    emailVerified: true,
    atlasOwner: false,
    createdAt: now,
    updatedAt: now,
  });
  f.db.account.push({
    id: "1b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8",
    userId: id,
    providerId: "credential",
    accountId: id,
    password: await hashPassword("person-password-123"),
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

test("sso: password sign-in is refused for everyone but the owner, whose sign-in is recorded as break-glass", async (t) => {
  const f = await setup(t);
  await f.engine.createOwnerAccount({
    email: "owner@example.test",
    password: "owner-password-123",
    name: "Owner",
  });
  await passwordPerson(f, "pat@example.test");
  const refused = await f.post(`${PREFIX}/sign-in/email`, {
    email: "pat@example.test",
    password: "person-password-123",
  });
  assert.notEqual(refused.status, 200, refused.body);
  assert.deepEqual(f.db.session, []);
  assert.deepEqual(f.recorded, []);
  const owner = await f.post(`${PREFIX}/sign-in/email`, {
    email: "owner@example.test",
    password: "owner-password-123",
  });
  assert.equal(owner.status, 200, owner.body);
  assert.equal(f.db.session.length, 1);
  assert.equal(f.recorded.length, 1);
  assert.equal(f.recorded[0].method, "password");
  assert.equal(f.recorded[0].id, f.db.user.find((u) => u.atlasOwner).id);
});

// DG-399 D5 (owner Q1): the first administrator a single sign-on setup
// names by email and password is created through setup itself
// (completeSetup under an enterprise-sso draft with a bound passed test,
// hashed by setup's default hasher, the engine's). The store writes the
// owner as repositories/setup.mjs createPasswordOwner does: the owner user,
// email verified, and its credential account keyed by the user ID. After the
// restart it is the break-glass account, and nobody else signs in by password.
test("sso: the administrator setup names by email and password signs in with the password as break-glass; nobody else does", async (t) => {
  const f = await setup(t);
  let id = null;
  const wizard = await ssoSetup({
    async writeOwner({ name, email, passwordHash, at }) {
      id = randomUUID();
      f.db.user.push({
        id,
        name,
        email,
        emailVerified: true,
        atlasOwner: true,
        createdAt: at,
        updatedAt: at,
      });
      f.db.account.push({
        id: randomUUID(),
        accountId: String(id),
        providerId: "credential",
        userId: id,
        password: passwordHash,
        createdAt: at,
        updatedAt: at,
      });
      return id;
    },
  });
  const draft = ssoDraft();
  await wizard.passTest(draft);
  await wizard.service.saveSignIn(wizard.session, draft);
  assert.deepEqual(
    await wizard.finish({
      email: "Ada@Example.org",
      password: "setup-password-123",
    }),
    { restart: true },
  );
  assert.ok(id, "setup wrote the owner");
  assert.equal(f.db.user.length, 1);
  assert.equal(f.db.account.length, 1);
  await passwordPerson(f, "pat@example.test");
  const refused = await f.post(`${PREFIX}/sign-in/email`, {
    email: "pat@example.test",
    password: "person-password-123",
  });
  assert.notEqual(refused.status, 200, refused.body);
  const wrong = await f.post(`${PREFIX}/sign-in/email`, {
    email: "ada@example.org",
    password: "not-the-password",
  });
  assert.notEqual(wrong.status, 200, wrong.body);
  assert.deepEqual(f.db.session, []);
  assert.deepEqual(f.recorded, []);
  const owner = await f.post(`${PREFIX}/sign-in/email`, {
    email: "ada@example.org",
    password: "setup-password-123",
  });
  assert.equal(owner.status, 200, owner.body);
  assert.equal(f.db.session.length, 1);
  assert.deepEqual(f.recorded, [
    { id, name: "ada@example.org", method: "password" },
  ]);
});

test("sso: an owner sign-in whose audit record fails is refused", async (t) => {
  const f = await setup(t, {
    breakGlass: {
      record: async () => {
        throw new Error("audit store down");
      },
    },
  });
  await f.engine.createOwnerAccount({
    email: "owner@example.test",
    password: "owner-password-123",
    name: "Owner",
  });
  const owner = await f.post(`${PREFIX}/sign-in/email`, {
    email: "owner@example.test",
    password: "owner-password-123",
  });
  assert.notEqual(owner.status, 200, owner.body);
  assert.deepEqual(f.db.session, []);
});

test("sso: without single sign-on a non-owner password sign-in still works and nothing is recorded", async (t) => {
  const f = await setup(t, { sso: false });
  await passwordPerson(f, "pat@example.test");
  const answer = await f.post(`${PREFIX}/sign-in/email`, {
    email: "pat@example.test",
    password: "person-password-123",
  });
  assert.equal(answer.status, 200, answer.body);
  assert.deepEqual(f.recorded, []);
});

// DG-509: email and password off for everyone but the owner (the stored
// setup choice or ATLAS_AUTH_EMAIL_PASSWORD=false). Without single sign-on
// it needs Google; the owner keeps the password as break-glass through the
// same session hook (localSignInGate), and the methods answer says so.
const GOOGLE_KEYS = {
  clientId: "google-client",
  clientSecret: "google-secret",
};

test("DG-509: with email and password off and no single sign-on, only the owner signs in with a password, recorded as break-glass", async (t) => {
  const f = await setup(t, {
    sso: false,
    input: { google: GOOGLE_KEYS, emailPassword: false },
  });
  await f.engine.createOwnerAccount({
    email: "owner@example.test",
    password: "owner-password-123",
    name: "Owner",
  });
  await passwordPerson(f, "pat@example.test");
  const refused = await f.post(`${PREFIX}/sign-in/email`, {
    email: "pat@example.test",
    password: "person-password-123",
  });
  assert.notEqual(refused.status, 200, refused.body);
  assert.deepEqual(f.db.session, []);
  assert.deepEqual(f.recorded, []);
  const owner = await f.post(`${PREFIX}/sign-in/email`, {
    email: "owner@example.test",
    password: "owner-password-123",
  });
  assert.equal(owner.status, 200, owner.body);
  assert.equal(f.db.session.length, 1);
  assert.deepEqual(
    f.recorded.map((entry) => [entry.method, entry.id]),
    [["password", f.db.user.find((u) => u.atlasOwner).id]],
  );
  const methods = await f.call("GET", `${PREFIX}/methods`);
  assert.equal(
    methods.body,
    JSON.stringify({
      google: true,
      passkey: true,
      password: false,
      passwordReset: false,
      sso: null,
    }),
  );
});

test("DG-509: with single sign-on, email and password off changes nothing (owner only either way, methods say password true)", async (t) => {
  const f = await setup(t, { input: { emailPassword: false } });
  await f.engine.createOwnerAccount({
    email: "owner@example.test",
    password: "owner-password-123",
    name: "Owner",
  });
  await passwordPerson(f, "pat@example.test");
  const refused = await f.post(`${PREFIX}/sign-in/email`, {
    email: "pat@example.test",
    password: "person-password-123",
  });
  assert.notEqual(refused.status, 200, refused.body);
  const owner = await f.post(`${PREFIX}/sign-in/email`, {
    email: "owner@example.test",
    password: "owner-password-123",
  });
  assert.equal(owner.status, 200, owner.body);
  assert.equal(f.recorded.length, 1);
  const methods = JSON.parse((await f.call("GET", `${PREFIX}/methods`)).body);
  assert.equal(methods.password, true);
  assert.equal(methods.sso, "oidc");
});

test("DG-509: with email and password off and no single sign-on, a passkey stays everyone's", async () => {
  const config = validateBetterAuthIdentityConfig(
    betterAuthInput({ google: GOOGLE_KEYS, emailPassword: false }),
  );
  const recorded = [];
  const gate = localSignInGate(config, {
    record: async (entry) => recorded.push(entry),
  });
  const other = {
    id: "0a000000-0000-4000-8000-000000000002",
    atlasOwner: false,
  };
  const context = (path) => ({
    path,
    context: { internalAdapter: { findUserById: async () => other } },
  });
  assert.equal(
    await gate({ userId: other.id }, context("/sign-in/email")),
    false,
  );
  assert.equal(
    await gate({ userId: other.id }, context("/passkey/verify-authentication")),
    undefined,
  );
  assert.deepEqual(recorded, []);
  // On (the default), nobody is gated without single sign-on.
  const open = localSignInGate(
    validateBetterAuthIdentityConfig(betterAuthInput({})),
    { record: async (entry) => recorded.push(entry) },
  );
  assert.equal(
    await open({ userId: other.id }, context("/sign-in/email")),
    undefined,
  );
});

test("sso: the passkey sign-in follows the same gate (owner recorded as break-glass, anyone else refused)", async () => {
  const config = validateBetterAuthIdentityConfig(
    betterAuthInput({
      sso: { issuer: "https://idp.example", ...CLIENT, ...GROUPS },
    }),
  );
  const recorded = [];
  const gate = localSignInGate(config, {
    record: async (entry) => recorded.push(entry),
  });
  const users = {
    owner: { id: "0a000000-0000-4000-8000-000000000001", atlasOwner: true },
    other: { id: "0a000000-0000-4000-8000-000000000002", atlasOwner: false },
  };
  const context = (path) => ({
    path,
    context: {
      internalAdapter: {
        findUserById: async (id) =>
          Object.values(users).find((user) => user.id === id) ?? null,
      },
    },
  });
  const path = "/passkey/verify-authentication";
  assert.equal(await gate({ userId: users.other.id }, context(path)), false);
  assert.equal(
    await gate({ userId: users.owner.id }, context(path)),
    undefined,
  );
  assert.deepEqual(
    recorded.map((entry) => entry.method),
    ["passkey"],
  );
  // Another engine path (the single sign-on callback) is not gated here.
  assert.equal(
    await gate(
      { userId: users.other.id },
      context("/sso/callback/:providerId"),
    ),
    undefined,
  );
});

test("sso: the break-glass audit records the owner subject and the method, never a credential", async () => {
  const base = memoryStore(Date.now);
  const appended = [];
  const store = {
    ...base,
    transaction: (fn, options) =>
      base.transaction(
        (tx) =>
          fn({
            ...tx,
            audit: { append: async (entry) => appended.push(entry) },
          }),
        options,
      ),
  };
  const audit = createBreakGlassAudit({
    store,
    tenantId: "00000000-0000-4000-8000-000000000000",
  });
  const id = "0a000000-0000-4000-8000-0000000000aa";
  await audit.record({ id, name: "Owner", method: "password" });
  const [subject] = base.state.subjects.values();
  assert.equal(subject.objectId, id);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].action, BREAK_GLASS);
  assert.equal(appended[0].actorId, subject.id);
  assert.equal(appended[0].resourceId, subject.id);
  assert.deepEqual(appended[0].details, { method: "password" });
});

const ENV = {
  ATLAS_IDENTITY_PROVIDER: "better-auth",
  ATLAS_AUTH_SECRET: "s".repeat(40),
  ATLAS_PUBLIC_ORIGIN: "https://atlas.example.test",
};
const SSO_ENV = {
  ATLAS_AUTH_SSO_ISSUER: "https://idp.example",
  ATLAS_AUTH_SSO_CLIENT_ID: "client",
  ATLAS_AUTH_SSO_CLIENT_SECRET: "secret-value",
  ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users, atlas-guests",
};

test("sso: a partial set of ATLAS_AUTH_SSO_ keys stops the start and names the missing key, never a value", () => {
  for (const missing of Object.keys(SSO_ENV)) {
    const env = { ...ENV, ...SSO_ENV };
    delete env[missing];
    assert.throws(
      () => loadManagedConfig(env),
      (error) =>
        error.message.startsWith(`${missing} is not set.`) &&
        !error.message.includes("secret-value"),
      missing,
    );
  }
  for (const optional of [
    "ATLAS_AUTH_SSO_ADMIN_GROUPS",
    "ATLAS_AUTH_SSO_GROUPS_CLAIM",
  ])
    assert.throws(
      () => loadManagedConfig({ ...ENV, [optional]: "x" }),
      /^Error: ATLAS_AUTH_SSO_ISSUER is not set\./,
    );
  const none = loadManagedConfig(ENV).services.identity;
  assert.equal(none.sso, undefined);
  const all = loadManagedConfig({
    ...ENV,
    ...SSO_ENV,
    ATLAS_AUTH_SSO_ADMIN_GROUPS: "atlas-admins",
  }).services.identity;
  assert.deepEqual(all.sso, {
    issuer: "https://idp.example",
    clientId: "client",
    clientSecret: "secret-value",
    admissionGroups: ["atlas-users", "atlas-guests"],
    administratorGroups: ["atlas-admins"],
  });
});

test("sso: the configuration refuses a plain-http or credentialed issuer, no admission group and a bad claim name", () => {
  const sso = { issuer: "https://idp.example", ...CLIENT, ...GROUPS };
  const valid = validateBetterAuthIdentityConfig(betterAuthInput({ sso }));
  assert.equal(valid.sso.groupsClaim, "groups");
  assert.deepEqual(valid.eligibilityGroupIds, [
    BETTER_AUTH_OWNER_GROUP,
    SSO_MEMBER_GROUP,
  ]);
  for (const change of [
    { issuer: "http://idp.example" },
    { issuer: "http://127.0.0.1:9000" },
    { issuer: "https://user:pw@idp.example" },
    { issuer: "https://idp.example/?tenant=x" },
    { admissionGroups: [] },
    { admissionGroups: ["has space"] },
    { groupsClaim: "bad claim" },
    { clientSecret: "" },
    { extra: true },
  ])
    assert.throws(
      () =>
        validateBetterAuthIdentityConfig(
          betterAuthInput({ sso: { ...sso, ...change } }),
        ),
      (error) => error?.code === "identity-unavailable",
      JSON.stringify(change),
    );
});

test("DG-509: ATLAS_AUTH_EMAIL_PASSWORD is true, false or unset; false needs Google or single sign-on", () => {
  const key = "ATLAS_AUTH_EMAIL_PASSWORD";
  const GOOGLE_ENV = {
    ATLAS_AUTH_GOOGLE_CLIENT_ID: "google-client",
    ATLAS_AUTH_GOOGLE_CLIENT_SECRET: "google-secret",
  };
  assert.equal(loadManagedConfig(ENV).services.identity.emailPassword, true);
  assert.equal(
    loadManagedConfig({ ...ENV, [key]: "true" }).services.identity
      .emailPassword,
    true,
  );
  assert.equal(
    loadManagedConfig({ ...ENV, ...GOOGLE_ENV, [key]: "false" }).services
      .identity.emailPassword,
    false,
  );
  assert.equal(
    loadManagedConfig({ ...ENV, ...SSO_ENV, [key]: "false" }).services.identity
      .emailPassword,
    false,
  );
  assert.throws(
    () => loadManagedConfig({ ...ENV, [key]: "no" }),
    /^ManagedConfigError: ATLAS_AUTH_EMAIL_PASSWORD is set to "no"\. Set it to true or false/,
  );
  assert.throws(
    () => loadManagedConfig({ ...ENV, [key]: "false" }),
    /^ManagedConfigError: ATLAS_AUTH_EMAIL_PASSWORD is false, but neither sign-in with Google nor single sign-on is set up/,
  );
  // The identity configuration holds the same line on its own.
  assert.equal(
    validateBetterAuthIdentityConfig(betterAuthInput({})).emailPassword,
    true,
  );
  for (const input of [{ emailPassword: "false" }, { emailPassword: false }])
    assert.throws(
      () => validateBetterAuthIdentityConfig(betterAuthInput(input)),
      (error) => error?.code === "identity-unavailable",
      JSON.stringify(input),
    );
});
