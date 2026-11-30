// DG-397: the Better Auth adapter of the identity port over an engine in
// memory, and the DG-396 carry-overs 1 and 2 in the shared issuance. No
// network, no database: the real engine runs in
// scripts/integration/managed-better-auth.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  class Pool {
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
