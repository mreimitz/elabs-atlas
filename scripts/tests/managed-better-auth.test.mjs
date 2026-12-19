// DG-397: the Better Auth adapter of the identity port over an engine in
// memory, and the DG-396 carry-overs 1 and 2 in the shared issuance. No
// network, no database: the real engine runs in
// scripts/integration/managed-better-auth.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { memoryStore } from "./helpers/identity-harness.mjs";
import {
  betterAuthInput,
  fakeBetterAuthEngine,
  withEngineSessions,
} from "./helpers/better-auth-fake.mjs";
import {
  BETTER_AUTH_ORGANIZATION_PLACEHOLDER,
  validateBetterAuthIdentityConfig,
} from "../../server/managed/identity-config.mjs";
import {
  ENGINE_REFUSED_VARIABLES,
  ENGINE_TELEMETRY_VARIABLES,
  betterAuthIdentityAdapter,
  createBetterAuthEngine,
  createBetterAuthIdentity,
} from "../../server/managed/identity-port/better-auth.mjs";
import { createSessionIssuance } from "../../server/managed/session-issue.mjs";
import { validExternalSubject } from "../../server/managed/repositories/identity.mjs";
import { administratorEvidenceFrom } from "../../server/managed/composition.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";

const MIN = 60000;
const ORIGIN = "https://atlas.example.test";

function setup() {
  let now = Date.UTC(2026, 10, 30, 8, 0, 0);
  const clock = () => now;
  const engine = fakeBetterAuthEngine();
  const base = memoryStore(clock);
  const store = withEngineSessions(base, engine);
  const config = validateBetterAuthIdentityConfig(betterAuthInput());
  const identity = createBetterAuthIdentity({
    config,
    store,
    clock,
    readinessCacheMs: 0,
    engine,
  });
  const owner = engine.addUser({ atlasOwner: true, name: "Olive Owner" });
  async function begin(objectId = owner) {
    const login = await identity.beginLogin({ returnPath: "/" });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const bindingToken = login.cookies[0].value;
    const engineSession = engine.signIn(objectId);
    const callbackUrl = await identity.betterAuth.bridge({
      state,
      bindingToken,
      headers: engineSession.headers,
    });
    return { callbackUrl, bindingToken, engineSession };
  }
  const signIn = async (objectId = owner) => {
    const started = await begin(objectId);
    return identity.completeLogin(started);
  };
  return {
    engine,
    state: base.state,
    config,
    identity,
    owner,
    begin,
    signIn,
    advance: (ms) => {
      now += ms;
    },
  };
}
const tokens = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});
const refused = (error) => error?.code === "authentication-required";

test("configuration: the organization is the named placeholder; Entra settings and weak secrets are refused", () => {
  const config = validateBetterAuthIdentityConfig(betterAuthInput());
  assert.equal(config.tenantId, BETTER_AUTH_ORGANIZATION_PLACEHOLDER);
  assert.equal(config.poolMax, 3);
  for (const bad of [
    { tenantId: randomUUID() },
    { clientSecret: "x" },
    { eligibilityGroupIds: [randomUUID()] },
    { secret: "s".repeat(31) },
    { secret: `${"s".repeat(40)} ` },
    { poolMax: 11 },
    { origin: "http://atlas.example.test" },
    { callbackUrl: `${ORIGIN}/api/auth/elsewhere` },
    { absoluteSessionMs: undefined },
  ])
    assert.throws(
      () => validateBetterAuthIdentityConfig(betterAuthInput(bad)),
      (error) => error.code === "identity-unavailable",
      JSON.stringify(bad),
    );
});

test("sign-in ends in the standard three cookies and the bridge ends the engine session", async () => {
  const f = setup();
  const started = await f.begin();
  assert.equal(f.engine.sessions.size, 0);
  const result = await f.identity.completeLogin(started);
  assert.deepEqual(
    result.cookies.map((cookie) => [cookie.name, cookie.maxAge > 0]),
    [
      ["__Host-atlas_session", true],
      ["__Host-atlas_csrf", true],
      ["__Host-atlas_login", false],
    ],
  );
  const subject = [...f.state.subjects.values()][0];
  assert.equal(subject.objectId, f.owner);
  assert.equal(subject.identityProvider, "better-auth");
  assert.equal(subject.externalSubject, null);
});

test("a replayed, tampered or foreign bridge code is refused", async () => {
  const f = setup();
  const started = await f.begin();
  await f.identity.completeLogin(started);
  // Replay: the attempt is consumed.
  await assert.rejects(f.identity.completeLogin(started), refused);
  const other = await f.begin();
  const url = new URL(other.callbackUrl);
  const [payload, mac] = url.searchParams.get("code").split(".");
  url.searchParams.set("code", `${payload}.${mac.slice(1)}A`);
  await assert.rejects(
    f.identity.completeLogin({ ...other, callbackUrl: url.href }),
    refused,
  );
  // Another browser's binding cookie: refused.
  const third = await f.begin();
  const fourth = await f.begin();
  await assert.rejects(
    f.identity.completeLogin({
      callbackUrl: third.callbackUrl,
      bindingToken: fourth.bindingToken,
    }),
    refused,
  );
  // No engine session: the bridge refuses.
  const login = await f.identity.beginLogin({ returnPath: "/" });
  await assert.rejects(
    f.identity.betterAuth.bridge({
      state: new URL(login.authorizationUrl).searchParams.get("state"),
      bindingToken: login.cookies[0].value,
      headers: new Headers(),
    }),
    refused,
  );
});

test("a person neither owner nor invited is refused", async () => {
  const f = setup();
  const stranger = f.engine.addUser({ name: "Sam Stranger" });
  await assert.rejects(f.signIn(stranger), refused);
  assert.equal(f.state.sessions.size, 0);
});

test("Atlas logout leaves no engine session of the person", async () => {
  const f = setup();
  const result = await f.signIn();
  // A second engine session (another browser signed in to the engine).
  f.engine.signIn(f.owner);
  assert.equal(f.engine.sessions.size, 1);
  await f.identity.logout({ origin: ORIGIN, ...tokens(result) });
  assert.equal(f.engine.sessions.size, 0);
});

test("deleting the engine account ends the Atlas session within the recheck window", async () => {
  const f = setup();
  const input = tokens(await f.signIn());
  await f.identity.authenticate(input);
  f.engine.deleteUser(f.owner);
  f.advance(f.config.recheckWindowMs + MIN);
  await assert.rejects(f.identity.authenticate(input), refused);
  // Revoked, not merely refused once.
  f.engine.users.set(f.owner, {
    id: f.owner,
    name: "Olive Owner",
    email: "o@example.test",
    atlasOwner: true,
  });
  await assert.rejects(f.identity.authenticate(input), refused);
});

test("carry-over 1: a known row recorded under another provider is refused", async () => {
  const f = setup();
  // The same object ID recorded by Entra (or by a grant before DG-397).
  const recorded = randomUUID();
  f.state.subjects.set(recorded, {
    id: recorded,
    tenantId: f.config.tenantId,
    objectId: f.owner,
    displayName: "Olive Owner",
    identityProvider: "entra",
    externalSubject: null,
    eligibilityRevokedAt: null,
  });
  await assert.rejects(f.signIn(), refused);
  assert.equal(f.state.sessions.size, 0);
});

test("carry-over 1: issuance refuses an external subject other than the recorded one", async () => {
  let now = Date.UTC(2026, 10, 30, 8, 0, 0);
  const store = memoryStore(() => now);
  const config = validateBetterAuthIdentityConfig(betterAuthInput());
  const objectId = randomUUID();
  const directory = {
    inspect: async () => ({
      tenantId: config.tenantId,
      objectId,
      displayName: "Pat",
      groupIds: [],
      eligible: true,
      complete: true,
      identityVersion: "v",
      verifiedAt: now,
      expiresAt: now + MIN,
    }),
  };
  const issuance = createSessionIssuance({
    config,
    store,
    directory,
    provider: "better-auth",
    clock: () => now,
  });
  await issuance.issue({ objectId, externalSubject: "first", returnPath: "/" });
  assert.equal(store.state.sessions.size, 1);
  await assert.rejects(
    issuance.issue({ objectId, externalSubject: "second", returnPath: "/" }),
    refused,
  );
  await assert.rejects(issuance.issue({ objectId, returnPath: "/" }), refused);
  assert.equal(store.state.sessions.size, 1);
});

test("carry-over 2: an external subject with whitespace or a control character is refused", async () => {
  for (const value of [
    "a b",
    " a",
    "a\t",
    "a\u0000",
    "a\u007f",
    "a\u0085",
    "a ",
    "a ",
    "a　",
    "a﻿",
  ])
    assert.equal(validExternalSubject(value), false, JSON.stringify(value));
  for (const value of ["a", "auth0|5f7c", "x".repeat(255)])
    assert.equal(validExternalSubject(value), true, value);
  const store = memoryStore();
  let inspected = false;
  const issuance = createSessionIssuance({
    config: validateBetterAuthIdentityConfig(betterAuthInput()),
    store,
    directory: {
      inspect: async () => {
        inspected = true;
      },
    },
    provider: "better-auth",
  });
  await assert.rejects(
    issuance.issue({
      objectId: randomUUID(),
      externalSubject: "a b",
      returnPath: "/",
    }),
    refused,
  );
  assert.equal(inspected, false);
});

/** node:http's `req.headers` for a fake request's `headersDistinct`. */
const joinedHeaders = (headersDistinct) =>
  Object.fromEntries(
    Object.entries(headersDistinct).map(([name, values]) => [
      name,
      values.join(", "),
    ]),
  );

/** The adapter's route handler over a fake request; the answer as sent. */
async function routeAnswer(identity, method, path, headersDistinct = {}) {
  const res = {
    status: 0,
    headers: {},
    body: "",
    headersSent: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
      this.headersSent = true;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(body) {
      this.body = body ? String(body) : "";
    },
  };
  const req = Object.assign((async function* () {})(), {
    method,
    url: path,
    headers: joinedHeaders(headersDistinct),
    headersDistinct,
  });
  await betterAuthIdentityAdapter.routes.handle({ req, res, identity });
  return res;
}

// Review round 1 of DG-397 B2: a refused bridge never shows JSON to a
// person arriving from the engine, and never leaves the engine session.
test("a bridge navigation without the login cookie goes to the expired notice and ends the engine session", async () => {
  const f = setup();
  const engineSession = f.engine.signIn(f.owner);
  const navigation = {
    accept: ["text/html,application/xhtml+xml"],
    "sec-fetch-dest": ["document"],
    "sec-fetch-mode": ["navigate"],
    cookie: [engineSession.headers.get("cookie")],
  };
  const answer = await routeAnswer(
    f.identity,
    "GET",
    `/api/identity/better-auth/bridge?state=${"a".repeat(43)}`,
    navigation,
  );
  assert.equal(answer.status, 303);
  assert.equal(answer.headers.Location, "/#signin-expired");
  assert.equal(answer.headers["Cache-Control"], "no-store");
  assert.equal(answer.body, "");
  assert.equal(f.engine.sessions.size, 0);
  // Any other refusal (here a query with more than the state) is the
  // refused notice, again with the engine session ended.
  const login = await f.identity.beginLogin({ returnPath: "/" });
  const again = f.engine.signIn(f.owner);
  const refusedAnswer = await routeAnswer(
    f.identity,
    "GET",
    `/api/identity/better-auth/bridge?state=${"a".repeat(43)}&next=y`,
    {
      ...navigation,
      cookie: [
        `${again.headers.get("cookie")}; __Host-atlas_login=${login.cookies[0].value}`,
      ],
    },
  );
  assert.equal(refusedAnswer.status, 303);
  assert.equal(refusedAnswer.headers.Location, "/#signin-refused");
  assert.equal(refusedAnswer.headers["Cache-Control"], "no-store");
  assert.equal(f.engine.sessions.size, 0);
  // A fetch keeps the JSON answer, and still ends the engine session.
  const fetched = f.engine.signIn(f.owner);
  const json = await routeAnswer(
    f.identity,
    "GET",
    `/api/identity/better-auth/bridge?state=${"a".repeat(43)}`,
    { cookie: [fetched.headers.get("cookie")] },
  );
  assert.equal(json.status, 401);
  assert.equal(JSON.parse(json.body).code, "authentication-required");
  assert.equal(f.engine.sessions.size, 0);
});

// DG-397 B3, B2 carry-over NB1: a duplicated login cookie is ambiguous
// (400 for a fetch), but the refusal still ends the engine session.
test("a bridge request with a duplicated login cookie is refused and still ends the engine session", async () => {
  const f = setup();
  const login = await f.identity.beginLogin({ returnPath: "/" });
  const state = new URL(login.authorizationUrl).searchParams.get("state");
  const duplicated = (engineSession) =>
    `${engineSession.headers.get("cookie")}; __Host-atlas_login=${login.cookies[0].value}; __Host-atlas_login=${login.cookies[0].value}`;
  const navigationSession = f.engine.signIn(f.owner);
  const navigation = await routeAnswer(
    f.identity,
    "GET",
    `/api/identity/better-auth/bridge?state=${state}`,
    {
      accept: ["text/html,application/xhtml+xml"],
      "sec-fetch-dest": ["document"],
      "sec-fetch-mode": ["navigate"],
      cookie: [duplicated(navigationSession)],
    },
  );
  assert.equal(navigation.status, 303);
  assert.equal(navigation.headers.Location, "/#signin-refused");
  assert.equal(f.engine.sessions.size, 0);
  const fetchSession = f.engine.signIn(f.owner);
  const fetched = await routeAnswer(
    f.identity,
    "GET",
    `/api/identity/better-auth/bridge?state=${state}`,
    { cookie: [duplicated(fetchSession)] },
  );
  assert.equal(fetched.status, 400);
  assert.equal(JSON.parse(fetched.body).code, "invalid-request");
  assert.equal(f.engine.sessions.size, 0);
});

test("a bridge navigation the engine cannot answer goes to the unavailable notice", async () => {
  const f = setup();
  f.engine.currentSession = async () => {
    throw new Error("engine down");
  };
  const login = await f.identity.beginLogin({ returnPath: "/" });
  const answer = await routeAnswer(
    f.identity,
    "GET",
    `/api/identity/better-auth/bridge?state=${new URL(login.authorizationUrl).searchParams.get("state")}`,
    {
      accept: ["text/html"],
      cookie: [`__Host-atlas_login=${login.cookies[0].value}`],
    },
  );
  assert.equal(answer.status, 303);
  assert.equal(answer.headers.Location, "/#signin-unavailable");
  assert.equal(answer.headers["Cache-Control"], "no-store");
});

test("routes: only the allowlisted engine endpoints and the bridge answer", async () => {
  const f = setup();
  const answer = async (method, path, headersDistinct = {}) => {
    const res = {
      status: 0,
      headers: {},
      body: "",
      headersSent: false,
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
        this.headersSent = true;
      },
      end(body) {
        this.body = body ? String(body) : "";
      },
    };
    const req = Object.assign((async function* () {})(), {
      method,
      url: path,
      headers: joinedHeaders(headersDistinct),
      headersDistinct,
    });
    await betterAuthIdentityAdapter.routes.handle({
      req,
      res,
      identity: f.identity,
    });
    return res;
  };
  for (const [method, path] of [
    ["POST", "/api/identity/better-auth/sign-up/email"],
    ["GET", "/api/identity/better-auth/sign-in/email"],
    ["POST", "/api/identity/better-auth/admin/create-user"],
    ["GET", "/api/identity/better-auth/ok"],
    // Not exposed: it would hand the engine's session token to the page.
    ["GET", "/api/identity/better-auth/get-session"],
  ])
    assert.equal((await answer(method, path)).status, 404, `${method} ${path}`);
  const own = { origin: [ORIGIN] };
  for (const path of ["sign-out", "sign-in/email"])
    assert.equal(
      (await answer("POST", `/api/identity/better-auth/${path}`, own)).status,
      200,
      path,
    );
  // Same-origin posts only: no Origin, another origin, two Origins, or a
  // browser saying the request is not same-origin is 403, before the engine.
  for (const headers of [
    {},
    { origin: ["https://evil.example"] },
    { origin: [ORIGIN, ORIGIN] },
    { origin: [ORIGIN], "sec-fetch-site": ["cross-site"] },
    { origin: [ORIGIN], "sec-fetch-site": ["same-site"] },
  ]) {
    const refused = await answer(
      "POST",
      "/api/identity/better-auth/sign-in/email",
      headers,
    );
    assert.equal(refused.status, 403, JSON.stringify(headers));
    assert.equal(JSON.parse(refused.body).code, "csrf-invalid");
  }
  assert.equal(
    (
      await answer("POST", "/api/identity/better-auth/sign-in/email", {
        ...own,
        "sec-fetch-site": ["same-origin"],
      })
    ).status,
    200,
  );
  assert.equal(
    (await answer("GET", "/api/identity/better-auth/bridge?state=x")).status,
    401,
  );
  assert.equal(
    (await answer("GET", "/api/identity/better-auth/bridge?state=x&next=y"))
      .status,
    401,
  );
});

test("the engine starts with its telemetry off whatever BETTER_AUTH_TELEMETRY says", async (t) => {
  const saved = Object.fromEntries(
    ENGINE_TELEMETRY_VARIABLES.map((name) => [name, process.env[name]]),
  );
  t.after(() => {
    for (const [name, value] of Object.entries(saved))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });
  process.env.BETTER_AUTH_TELEMETRY = "1";
  process.env.BETTER_AUTH_TELEMETRY_ENDPOINT =
    "https://telemetry.example.test/";
  process.env.BETTER_AUTH_TELEMETRY_DEBUG = "1";
  process.env.BETTER_AUTH_TELEMETRY_ID = "x";
  let seen = null;
  class Pool extends EventEmitter {
    end() {}
  }
  const engine = createBetterAuthEngine({
    config: validateBetterAuthIdentityConfig(betterAuthInput()),
    database: { connectionString: "postgresql://atlas:x@127.0.0.1:5432/atlas" },
    load: {
      pg: async () => ({ default: { Pool } }),
      // What the engine would read when it starts.
      betterAuth: async () => ({
        betterAuth(options) {
          seen = {
            option: options.telemetry,
            env: ENGINE_TELEMETRY_VARIABLES.filter(
              (name) => process.env[name] !== undefined,
            ),
          };
          return {
            handler: async () => new Response("ok"),
            $context: Promise.resolve({}),
          };
        },
      }),
    },
  });
  assert.equal(await (await engine.handle(new Request(ORIGIN))).text(), "ok");
  assert.deepEqual(seen, { option: { enabled: false }, env: [] });
  await engine.close();
});

// Nightly walk 2026-12-19: the owner-only password step's server exited with 1 on shutdown.
// The database stopped while the engine's pool held an idle connection; the pool's "error"
// had no listener and ended the process. A sign-in still in flight could also reopen a pool
// after close().
test("the engine's pool survives a dropped idle connection, and a closed engine opens no new pool", async () => {
  const pools = [];
  class Pool extends EventEmitter {
    constructor() {
      super();
      pools.push(this);
    }
    end() {
      this.ended = true;
    }
  }
  const engine = createBetterAuthEngine({
    config: validateBetterAuthIdentityConfig(betterAuthInput()),
    database: { connectionString: "postgresql://atlas:x@127.0.0.1:5432/atlas" },
    load: {
      pg: async () => ({ default: { Pool } }),
      betterAuth: async () => ({
        betterAuth: () => ({
          handler: async () => new Response("ok"),
          $context: Promise.resolve({}),
        }),
      }),
    },
  });
  assert.equal(await (await engine.handle(new Request(ORIGIN))).text(), "ok");
  assert.equal(pools.length, 1);
  assert.doesNotThrow(
    () =>
      pools[0].emit("error", new Error("Connection terminated unexpectedly")),
    "a dropped idle connection must not end the process",
  );
  await engine.close();
  assert.equal(pools[0].ended, true);
  await assert.rejects(
    engine.handle(new Request(ORIGIN)),
    (error) => error.code === "identity-unavailable",
  );
  assert.equal(pools.length, 1, "a closed engine opened a new pool");
});

test("the engine refuses to start while a variable that overrides Atlas's secret or origin is set, naming it", (t) => {
  assert.deepEqual(ENGINE_REFUSED_VARIABLES, [
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_SECRETS",
    "AUTH_SECRET",
    "BETTER_AUTH_TRUSTED_ORIGINS",
  ]);
  const saved = Object.fromEntries(
    ENGINE_REFUSED_VARIABLES.map((name) => [name, process.env[name]]),
  );
  const restore = () => {
    for (const [name, value] of Object.entries(saved))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  };
  t.after(restore);
  for (const name of ENGINE_REFUSED_VARIABLES) delete process.env[name];
  const config = validateBetterAuthIdentityConfig(betterAuthInput());
  const database = {
    connectionString: "postgresql://atlas:x@127.0.0.1:5432/atlas",
  };
  let loaded = 0;
  const load = {
    betterAuth: async () => {
      loaded += 1;
      throw new Error("never loaded");
    },
    pg: async () => {
      loaded += 1;
      throw new Error("never loaded");
    },
  };
  // None set: the engine is created (lazily; nothing loads yet).
  createBetterAuthEngine({ config, database, load });
  for (const name of ENGINE_REFUSED_VARIABLES) {
    // Even empty: the engine would see it.
    process.env[name] =
      name === "BETTER_AUTH_TRUSTED_ORIGINS" ? "" : "x".repeat(40);
    assert.throws(
      () => createBetterAuthEngine({ config, database, load }),
      (error) => error.message.startsWith(`${name} is set.`),
      name,
    );
    // The adapter as composition creates it (no engine seam) refuses too.
    assert.throws(
      () =>
        createBetterAuthIdentity({ config, store: memoryStore(), database }),
      (error) => error.message.startsWith(`${name} is set.`),
      name,
    );
    delete process.env[name];
  }
  assert.equal(loaded, 0);
});

test("carry-over 6: an expired bridge code, or a code used with another attempt's state, is refused", async () => {
  const f = setup();
  // Expired: the code lives 60 seconds.
  const late = await f.begin();
  f.advance(MIN + 1000);
  await assert.rejects(f.identity.completeLogin(late), refused);
  // Bound to its state: the code of one attempt with another's state.
  const a = await f.begin();
  const b = await f.begin();
  const url = new URL(a.callbackUrl);
  url.searchParams.set(
    "state",
    new URL(b.callbackUrl).searchParams.get("state"),
  );
  await assert.rejects(
    f.identity.completeLogin({
      callbackUrl: url.href,
      bindingToken: b.bindingToken,
    }),
    refused,
  );
  // Refusing a misused code consumes that attempt; a fresh sign-in works.
  await assert.rejects(f.identity.completeLogin(b), refused);
  const done = await f.signIn();
  assert.equal(done.cookies[0].name, "__Host-atlas_session");
});

test("carry-over 7: ATLAS_AUTH_SECRET is 32 to 1024 characters; ATLAS_IDENTITY_POOL_MAX is 1 to 10, absent 3", () => {
  const fromEnv = (env) => {
    const { identity } = loadManagedConfig({
      ATLAS_IDENTITY_PROVIDER: "better-auth",
      ATLAS_AUTH_SECRET: "s".repeat(40),
      ...env,
    }).services;
    return validateBetterAuthIdentityConfig(
      betterAuthInput({
        secret: identity.secret,
        ...("poolMax" in identity ? { poolMax: identity.poolMax } : {}),
      }),
    );
  };
  const unavailable = (error) => error.code === "identity-unavailable";
  for (const length of [32, 1024])
    assert.equal(
      fromEnv({ ATLAS_AUTH_SECRET: "s".repeat(length) }).secret.length,
      length,
    );
  for (const length of [31, 1025])
    assert.throws(
      () => fromEnv({ ATLAS_AUTH_SECRET: "s".repeat(length) }),
      unavailable,
      String(length),
    );
  assert.equal(fromEnv({}).poolMax, 3);
  for (const value of [1, 10])
    assert.equal(
      fromEnv({ ATLAS_IDENTITY_POOL_MAX: String(value) }).poolMax,
      value,
    );
  for (const value of ["0", "11", "-1", "2.5", "x"])
    assert.throws(
      () => fromEnv({ ATLAS_IDENTITY_POOL_MAX: value }),
      unavailable,
      value,
    );
});

test("google keys: both set turn Google on, neither leaves email only, exactly one stops the start naming the missing key", () => {
  const env = (extra) => ({
    ATLAS_IDENTITY_PROVIDER: "better-auth",
    ATLAS_AUTH_SECRET: "s".repeat(40),
    ...extra,
  });
  const id = "atlas.apps.example";
  const secret = "never-in-a-message";
  const both = loadManagedConfig(
    env({
      ATLAS_AUTH_GOOGLE_CLIENT_ID: id,
      ATLAS_AUTH_GOOGLE_CLIENT_SECRET: secret,
    }),
  ).services.identity;
  assert.deepEqual(both.google, { clientId: id, clientSecret: secret });
  assert.deepEqual(
    validateBetterAuthIdentityConfig(betterAuthInput({ google: both.google }))
      .google,
    { clientId: id, clientSecret: secret },
  );
  const neither = loadManagedConfig(env({})).services.identity;
  assert.equal(neither.google, undefined);
  assert.equal(
    validateBetterAuthIdentityConfig(betterAuthInput()).google,
    null,
  );
  for (const [set, missing] of [
    [{ ATLAS_AUTH_GOOGLE_CLIENT_ID: id }, "ATLAS_AUTH_GOOGLE_CLIENT_SECRET"],
    [
      { ATLAS_AUTH_GOOGLE_CLIENT_SECRET: secret },
      "ATLAS_AUTH_GOOGLE_CLIENT_ID",
    ],
  ])
    assert.throws(
      () => loadManagedConfig(env(set)),
      (error) =>
        error.message.startsWith(`${missing} is not set.`) &&
        !error.message.includes(secret) &&
        !error.message.includes(id),
      missing,
    );
  // Another identity kind never reads them.
  assert.doesNotThrow(() =>
    loadManagedConfig({ ATLAS_AUTH_GOOGLE_CLIENT_ID: id }),
  );
  for (const bad of [
    { clientId: id },
    { clientId: id, clientSecret: secret, extra: "x" },
    { clientId: "", clientSecret: secret },
    { clientId: id, clientSecret: "has space" },
    { clientId: id, clientSecret: "x".repeat(1025) },
    { clientId: `${id}\n`, clientSecret: secret },
    "google",
  ])
    assert.throws(
      () => validateBetterAuthIdentityConfig(betterAuthInput({ google: bad })),
      (error) => error.code === "identity-unavailable",
      JSON.stringify(bad),
    );
});

test("owner decision 2026-11-21: the Better Auth owner is the administrator through the group seam; no other kind supplies a group", async () => {
  const f = setup();
  assert.equal(f.identity.capabilities.administratorEvidence, true);
  const seam = administratorEvidenceFrom({
    tenantId: f.config.tenantId,
    identity: f.identity,
  });
  assert.equal(seam.configured, true);
  const owner = await f.signIn();
  const now = Date.UTC(2026, 10, 30, 8, 0, 0);
  assert.equal(
    (await seam.check({ actor: owner.actor, now }))?.administrator,
    true,
  );
  // The same actor without the owner group is not an administrator.
  assert.equal(
    await seam.check({ actor: { ...owner.actor, groupIds: [] }, now }),
    null,
  );
  // An adapter without the capability (Entra), or one naming a group without
  // it, supplies none: administrators there come from the deployment's own
  // group setting or an Atlas grant.
  for (const identity of [
    { capabilities: { administratorEvidence: false } },
    {
      capabilities: { administratorEvidence: false },
      administratorGroupId: f.identity.administratorGroupId,
    },
    undefined,
  ])
    assert.equal(
      administratorEvidenceFrom({ tenantId: f.config.tenantId, identity })
        .configured,
      false,
    );
});

test("routes: an engine redirect goes only to the bridge or the error answer on this origin", async () => {
  const f = setup();
  const answers = [];
  const handle = async () => answers.shift();
  const engine = { ...f.engine, handle };
  const identity = {
    ...f.identity,
    betterAuth: { ...f.identity.betterAuth, engine, google: true },
  };
  const run = async (location) => {
    answers.push(new Response(null, { status: 302, headers: { location } }));
    const res = {
      status: 0,
      headers: {},
      body: "",
      headersSent: false,
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
        this.headersSent = true;
      },
      end(body) {
        this.body = body ? String(body) : "";
      },
    };
    const req = Object.assign((async function* () {})(), {
      method: "GET",
      url: "/api/identity/better-auth/callback/google?code=x&state=y",
      headersDistinct: {},
    });
    await betterAuthIdentityAdapter.routes.handle({ req, res, identity });
    return res;
  };
  const state = "a".repeat(43);
  for (const location of [
    `/api/identity/better-auth/bridge?state=${state}`,
    `${ORIGIN}/api/identity/better-auth/error?error=account_not_linked`,
  ]) {
    const res = await run(location);
    assert.equal(res.status, 302, location);
    assert.equal(
      res.headers.Location,
      new URL(location, ORIGIN).pathname + new URL(location, ORIGIN).search,
    );
  }
  for (const location of [
    "https://evil.example/api/identity/better-auth/bridge",
    "//evil.example/x",
    "/",
    "/api/auth/callback?code=x",
    "",
  ]) {
    const res = await run(location);
    assert.equal(res.status, 503, location);
    assert.equal(res.headers.Location, undefined, location);
  }
});

test("B2: an engine redirect reaches the browser without the engine's body", async () => {
  const f = setup();
  const engine = {
    ...f.engine,
    handle: async () =>
      new Response(
        JSON.stringify({ token: "engine-session-token", user: { id: "u" } }),
        {
          status: 302,
          headers: {
            location: `${ORIGIN}/api/identity/better-auth/bridge?state=${"a".repeat(43)}`,
            "content-type": "application/json",
          },
        },
      ),
  };
  const identity = {
    ...f.identity,
    betterAuth: { ...f.identity.betterAuth, engine, google: true },
  };
  const res = {
    status: 0,
    headers: {},
    body: "",
    headersSent: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
      this.headersSent = true;
    },
    end(body) {
      this.body = body ? String(body) : "";
    },
  };
  const req = Object.assign((async function* () {})(), {
    method: "GET",
    url: "/api/identity/better-auth/callback/google?code=x&state=y",
    headersDistinct: {},
  });
  await betterAuthIdentityAdapter.routes.handle({ req, res, identity });
  assert.equal(res.status, 302);
  assert.equal(res.body, "");
  assert.equal(res.headers["Content-Length"], 0);
  assert.equal(res.headers["Content-Type"], undefined);
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("B2: beginLogin sends the browser to the sign-in page /sign-in with only the attempt's state", async () => {
  const f = setup();
  const login = await f.identity.beginLogin({ returnPath: "/library" });
  const url = new URL(login.authorizationUrl);
  assert.equal(url.origin, ORIGIN);
  assert.equal(url.pathname, "/sign-in");
  assert.deepEqual([...url.searchParams.keys()], ["state"]);
  assert.match(url.searchParams.get("state"), /^[A-Za-z0-9_-]{43}$/);
  // The return target stays in the attempt, as before: the callback sends
  // the person there after sign-in.
  const state = url.searchParams.get("state");
  const engineSession = f.engine.signIn(f.owner);
  const callbackUrl = await f.identity.betterAuth.bridge({
    state,
    bindingToken: login.cookies[0].value,
    headers: engineSession.headers,
  });
  const result = await f.identity.completeLogin({
    callbackUrl,
    bindingToken: login.cookies[0].value,
  });
  assert.equal(result.returnPath, "/library");
});
