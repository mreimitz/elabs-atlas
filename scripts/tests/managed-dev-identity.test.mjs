import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer, request } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  validateBetterAuthIdentityConfig,
  validateDevelopmentBetterAuthIdentityConfig,
  validateDevelopmentIdentityConfig,
  validateIdentityConfig,
} from "../../server/managed/identity-config.mjs";
import { selectIdentityAdapter } from "../../server/managed/identity-port/index.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { configInput, memoryStore } from "./helpers/identity-harness.mjs";

// pnpm dev:managed's development identity provider (server/managed/dev-identity.mjs):
// guardrails, the explicit composition seam, the loopback-only origin allowance, the
// sign-in page and the session flow over the real identity code. The harness flag is
// set here, in this test process only, before the module is loaded.
process.env.ATLAS_DEV_IDENTITY = "1";
const dev = await import("../../server/managed/dev-identity.mjs");
const {
  DEVELOPMENT_GROUPS,
  DEVELOPMENT_TENANT_ID,
  DEVELOPMENT_USERS,
  DevelopmentIdentityRefusedError,
  createDevelopmentBetterAuthAdapter,
  createDevelopmentIdentityProvider,
  developmentBetterAuthInput,
  developmentIdentityInput,
  isLoopbackHost,
} = dev;

const root = fileURLToPath(new URL("../../", import.meta.url));
const modulePath = join(root, "server/managed/dev-identity.mjs");
const ORIGIN = "http://localhost:6181";
const [alex, bea, chris, dana] = DEVELOPMENT_USERS;
const harnessEnv = { ATLAS_DEV_IDENTITY: "1" };
const refused = (code) => (error) =>
  error instanceof DevelopmentIdentityRefusedError && error.code === code;
const identityError = (code) => (error) =>
  error?.name === "IdentityError" && error.code === code;

test("production identity validation keeps requiring https", () => {
  for (const origin of [ORIGIN, "http://127.0.0.1:5181", "http://[::1]:5181"])
    assert.throws(
      () =>
        validateIdentityConfig({
          ...configInput,
          origin,
          callbackUrl: `${origin}/api/auth/callback`,
        }),
      identityError("identity-unavailable"),
      origin,
    );
  assert.equal(validateIdentityConfig(configInput).origin, configInput.origin);
});

const AUTH_SECRET = "s".repeat(43);

test("DG-397: Better Auth keeps requiring https; only the harness's validation allows loopback http", () => {
  for (const origin of [ORIGIN, "http://127.0.0.1:5181", "http://[::1]:5181"]) {
    assert.throws(
      () =>
        validateBetterAuthIdentityConfig(
          developmentBetterAuthInput(origin, AUTH_SECRET),
        ),
      identityError("identity-unavailable"),
      origin,
    );
    assert.equal(
      validateDevelopmentBetterAuthIdentityConfig(
        developmentBetterAuthInput(origin, AUTH_SECRET),
      ).origin,
      origin,
    );
  }
  for (const origin of [
    "http://atlas.example.test",
    "https://atlas.example.test",
    "http://localhost.example.test:5181",
    "http://0.0.0.0:5181",
  ])
    assert.throws(
      () =>
        validateDevelopmentBetterAuthIdentityConfig(
          developmentBetterAuthInput(origin, AUTH_SECRET),
        ),
      identityError("identity-unavailable"),
      origin,
    );
  // Every other rule is the production one: a short secret is refused.
  assert.throws(
    () =>
      validateDevelopmentBetterAuthIdentityConfig(
        developmentBetterAuthInput(ORIGIN, "short"),
      ),
    identityError("identity-unavailable"),
  );
  // The re-check numbers of the harness are short and valid.
  const config = validateDevelopmentBetterAuthIdentityConfig(
    developmentBetterAuthInput(ORIGIN, AUTH_SECRET),
  );
  assert.equal(config.recheckWindowMs, 60000);
  assert.equal(config.sessionEvidenceReuseMs, 10000);
});

test("DG-397: the harness's Better Auth adapter keeps the guards and composes only with its kind", async () => {
  const create = (overrides) =>
    createDevelopmentBetterAuthAdapter({
      env: harnessEnv,
      listenHost: "127.0.0.1",
      origin: ORIGIN,
      secret: AUTH_SECRET,
      ...overrides,
    });
  await assert.rejects(
    create({ env: { ...harnessEnv, NODE_ENV: "production" } }),
    refused("production"),
  );
  await assert.rejects(create({ env: {} }), refused("flag-missing"));
  await assert.rejects(
    create({ listenHost: "192.168.1.10" }),
    refused("non-loopback-host"),
  );
  // No container allowance: the throwaway run listens on loopback only.
  await assert.rejects(
    create({
      listenHost: "0.0.0.0",
      env: { ...harnessEnv, ATLAS_DEV_IDENTITY_CONTAINER: "1" },
    }),
    refused("non-loopback-host"),
  );
  await assert.rejects(
    create({ origin: "http://atlas.example.test" }),
    identityError("identity-unavailable"),
  );
  const { adapter, identityInput } = await create();
  assert.equal(adapter.kind, "better-auth");
  assert.equal(adapter.development, true);
  assert.equal(adapter.routes.prefix, "/api/identity/better-auth/");
  assert.equal(adapter.validateConfig(identityInput).origin, ORIGIN);
  assert.equal(
    selectIdentityAdapter({ kind: "better-auth", seam: adapter }),
    adapter,
  );
  for (const kind of [undefined, "entra", "development"])
    assert.throws(
      () => selectIdentityAdapter({ kind, seam: adapter }),
      /^Error: Invalid identity provider seam\.$/,
      String(kind),
    );
  // Without the harness's mark it is no seam at all.
  assert.throws(
    () =>
      selectIdentityAdapter({
        kind: "better-auth",
        seam: { ...adapter, development: false },
      }),
    /^Error: Invalid identity provider seam\.$/,
  );
});

test("development validation allows loopback http origins only", () => {
  for (const origin of [
    ORIGIN,
    "http://127.0.0.1:5181",
    "http://[::1]:5181",
    "https://localhost:6181",
  ])
    assert.equal(
      validateDevelopmentIdentityConfig(developmentIdentityInput(origin))
        .origin,
      origin,
    );
  for (const origin of [
    "http://atlas.example.test",
    "https://atlas.example.test",
    "http://localhost.example.test:5181",
    "http://127.0.0.2:5181",
    "http://0.0.0.0:5181",
    "http://192.168.1.10:5181",
    "file:///tmp/x",
  ])
    assert.throws(
      () => validateDevelopmentIdentityConfig(developmentIdentityInput(origin)),
      identityError("identity-unavailable"),
      origin,
    );
  // Every other rule is unchanged: a callback on another origin is refused.
  assert.throws(
    () =>
      validateDevelopmentIdentityConfig({
        ...developmentIdentityInput(ORIGIN),
        callbackUrl: "http://127.0.0.1:5181/api/auth/callback",
      }),
    identityError("identity-unavailable"),
  );
});

test("identity configuration reads no environment; the provider refuses production", () => {
  // docs/managed-identity.md: "The configuration API reads no ambient environment".
  // The development validation is no exception: its only caller, the provider,
  // refuses NODE_ENV=production before it validates anything.
  const source = readFileSync(
    join(root, "server/managed/identity-config.mjs"),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /\bprocess\b|\bglobalThis\b|import\.meta|\bDeno\b|\bBun\b/,
  );
  const results = () => ({
    production: validateIdentityConfig(configInput),
    development: validateDevelopmentIdentityConfig(
      developmentIdentityInput(ORIGIN),
    ),
  });
  const before = results();
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    assert.deepEqual(results(), before);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  assert.throws(
    () =>
      createDevelopmentIdentityProvider({
        env: { ...harnessEnv, NODE_ENV: "production" },
        listenHost: "127.0.0.1",
        origin: ORIGIN,
      }),
    refused("production"),
  );
});

function importInChild(env) {
  return spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(pathToFileURL(modulePath).href)}); console.log("loaded");`,
    ],
    { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" },
  );
}

test("the module refuses to load in production or without the harness flag", () => {
  const loaded = importInChild({ ATLAS_DEV_IDENTITY: "1" });
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.match(loaded.stdout, /loaded/);
  for (const [env, message] of [
    [
      { ATLAS_DEV_IDENTITY: "1", NODE_ENV: "production" },
      /NODE_ENV=production/,
    ],
    [{}, /ATLAS_DEV_IDENTITY=1/],
    [{ ATLAS_DEV_IDENTITY: "true" }, /ATLAS_DEV_IDENTITY=1/],
    [{ ATLAS_DEV_IDENTITY: "0" }, /ATLAS_DEV_IDENTITY=1/],
  ]) {
    const result = importInChild(env);
    assert.notEqual(result.status, 0, JSON.stringify(env));
    assert.doesNotMatch(result.stdout, /loaded/);
    assert.match(result.stderr, /DevelopmentIdentityRefusedError/);
    assert.match(result.stderr, message);
  }
});

test("the provider refuses production, a missing flag and non-loopback listen hosts", () => {
  const make = (overrides) =>
    createDevelopmentIdentityProvider({
      env: harnessEnv,
      listenHost: "127.0.0.1",
      origin: ORIGIN,
      ...overrides,
    });
  assert.throws(
    () => make({ env: { ...harnessEnv, NODE_ENV: "production" } }),
    refused("production"),
  );
  assert.throws(() => make({ env: {} }), refused("flag-missing"));
  for (const listenHost of [
    undefined,
    "",
    "0.0.0.0",
    "::",
    "192.168.1.10",
    "127.0.0.2",
    "atlas.example.test",
  ])
    assert.throws(
      () => make({ listenHost }),
      refused("non-loopback-host"),
      String(listenHost),
    );
  for (const listenHost of ["127.0.0.1", "::1", "localhost"]) {
    assert.equal(isLoopbackHost(listenHost), true);
    assert.equal(make({ listenHost }).kind, "development");
  }
  // A non-loopback public origin is refused by the development validation.
  assert.throws(
    () => make({ origin: "http://atlas.example.test:5181" }),
    identityError("identity-unavailable"),
  );
});

test("inside a container the provider may listen on 0.0.0.0, only with the container flag and a loopback origin", () => {
  const containerEnv = { ...harnessEnv, ATLAS_DEV_IDENTITY_CONTAINER: "1" };
  const make = (overrides) =>
    createDevelopmentIdentityProvider({
      env: containerEnv,
      listenHost: "0.0.0.0",
      origin: "http://localhost:9080",
      ...overrides,
    });
  assert.equal(make().kind, "development");
  // Only the exact wildcard address, never a named or other interface.
  for (const listenHost of ["::", "192.168.1.10", "atlas.example.test", ""])
    assert.throws(
      () => make({ listenHost }),
      refused("non-loopback-host"),
      listenHost,
    );
  for (const value of [undefined, "true", "0", ""])
    assert.throws(
      () =>
        make({
          env: { ...harnessEnv, ATLAS_DEV_IDENTITY_CONTAINER: value },
        }),
      refused("non-loopback-host"),
      String(value),
    );
  assert.throws(
    () => make({ env: { ...containerEnv, NODE_ENV: "production" } }),
    refused("production"),
  );
  for (const origin of [
    "http://atlas.example.test:8080",
    "http://192.168.1.10:8080",
  ])
    assert.throws(
      () => make({ origin }),
      identityError("identity-unavailable"),
      origin,
    );
});

test("the provider rechecks its guards when the composition creates the identity", () => {
  const env = { ...harnessEnv };
  const provider = createDevelopmentIdentityProvider({
    env,
    listenHost: "127.0.0.1",
    origin: ORIGIN,
  });
  const config = provider.validateConfig(provider.identityInput);
  env.NODE_ENV = "production";
  assert.throws(
    () => provider.createIdentity({ config, store: memoryStore(Date.now) }),
    refused("production"),
  );
  delete env.NODE_ENV;
  const store = memoryStore(Date.now);
  provider.createIdentity({ config, store });
  assert.throws(
    () => provider.createIdentity({ config, store }),
    /already composed/,
  );
});

test("the development provider is activated only through the composition seam", () => {
  const store = memoryStore(Date.now);
  const services = {
    store: null,
    identity: developmentIdentityInput(ORIGIN),
    cursorKeys: null,
  };
  // Without the seam the same input is invalid: http is refused in production.
  const plain = composeManagedServices({ services, seams: { store } });
  assert.equal(plain.status.identity, "invalid");
  assert.equal(plain.dependencies.identity, undefined);

  const logs = [];
  const provider = createDevelopmentIdentityProvider({
    env: harnessEnv,
    listenHost: "127.0.0.1",
    origin: ORIGIN,
  });
  const composed = composeManagedServices({
    services: { ...services, identity: provider.identityInput },
    logger: (entry) => logs.push(entry),
    seams: { store, identityProvider: provider },
  });
  assert.deepEqual(
    { ...composed.status },
    {
      store: "configured",
      identity: "configured",
      cursors: "unconfigured",
      apiKeys: "unconfigured",
      mcp: "disabled",
    },
  );
  assert.equal(composed.dependencies.identity.origin, ORIGIN);
  assert.equal(
    composed.dependencies.identity.callbackUrl("/api/auth/callback?x=1"),
    `${ORIGIN}/api/auth/callback?x=1`,
  );
  assert.deepEqual(logs, [
    {
      event: "managed-services-composed",
      store: "configured",
      identity: "configured",
      cursors: "unconfigured",
      apiKeys: "unconfigured",
      mcp: "disabled",
      events: "disabled",
      identityProvider: "development",
    },
  ]);

  for (const identityProvider of [
    null,
    { ...provider, kind: "entra" },
    { kind: "development", validateConfig: () => ({}) },
  ])
    assert.throws(
      () =>
        composeManagedServices({
          services,
          seams: { store, identityProvider },
        }),
      /Invalid identity provider seam/,
    );
});

test("start, config and composition never select the development provider", () => {
  for (const file of [
    "server/managed/start.mjs",
    "server/managed/config.mjs",
    "server/managed/composition.mjs",
    "server/managed/app.mjs",
  ]) {
    const text = readFileSync(join(root, file), "utf8");
    assert.doesNotMatch(text, /ATLAS_DEV_IDENTITY|DEV_IDENTITY/, file);
    assert.doesNotMatch(text, /from\s+["'][^"']*dev-identity/, file);
    assert.doesNotMatch(text, /import\(\s*["'][^"']*dev-identity/, file);
    assert.doesNotMatch(text, /validateDevelopmentIdentityConfig/, file);
    assert.doesNotMatch(
      text,
      /validateDevelopmentBetterAuthIdentityConfig/,
      file,
    );
  }
  // Only the development provider uses the loopback-http validation, and only the
  // harness imports the provider.
  const sources = (dir) =>
    readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"))
      .map((entry) =>
        relative(root, join(entry.parentPath, entry.name))
          .split("\\")
          .join("/"),
      )
      .filter((file) => !file.startsWith("scripts/tests/"));
  const files = [
    ...sources("server"),
    ...sources("scripts"),
    ...sources("infra"),
  ];
  const users = (pattern) =>
    files
      .filter((file) => pattern.test(readFileSync(join(root, file), "utf8")))
      .sort();
  assert.deepEqual(users(/validateDevelopmentIdentityConfig/), [
    "server/managed/dev-identity.mjs",
    "server/managed/identity-config.mjs",
  ]);
  // DG-399 B1: the disposable-database test of single sign-on builds its
  // loopback engine config with it, as the development harness does; so
  // does DG-400's SCIM one (single sign-on against a loopback provider).
  assert.deepEqual(users(/validateDevelopmentBetterAuthIdentityConfig/), [
    "scripts/integration/managed-better-auth.test.mjs",
    "scripts/integration/managed-scim.test.mjs",
    "server/managed/dev-identity.mjs",
    "server/managed/identity-config.mjs",
  ]);
  const importers = users(
    /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'][^"']*dev-identity(?:\.mjs)?["']/,
  );
  // The development harness, the local Docker stack's entry point (DG-102) and the
  // disposable-database test of its fresh-start content (DG-104).
  assert.deepEqual(importers, [
    "infra/local/start-local.mjs",
    "scripts/dev-managed.mjs",
    "scripts/integration/local-seed.test.mjs",
  ]);
  assert.match(
    readFileSync(join(root, "scripts/build-managed.mjs"), "utf8"),
    /DEVELOPMENT_ONLY_MODULES = Object\.freeze\(\[\s*"server\/managed\/dev-identity\.mjs"/,
  );
});

/** A provider with a composed identity over the shared in-memory store harness. */
function harness({ users, automatic, subjectProvider } = {}) {
  let now = Date.UTC(2026, 9, 4, 8, 0, 0);
  const clock = () => now;
  const store = memoryStore(clock);
  const logs = [];
  const provider = createDevelopmentIdentityProvider({
    env: harnessEnv,
    listenHost: "127.0.0.1",
    origin: ORIGIN,
    clock,
    logger: (entry) => logs.push(entry),
    ...(users ? { users } : {}),
    ...(automatic ? { automatic } : {}),
    ...(subjectProvider ? { subjectProvider } : {}),
  });
  const config = provider.validateConfig(provider.identityInput);
  const identity = provider.createIdentity({
    config,
    store,
    clock,
    readinessCacheMs: 0,
  });
  return {
    provider,
    identity,
    config,
    store,
    logs,
    advance: (ms) => (now += ms),
    clock,
  };
}

async function signedIn({ identity }, user) {
  const login = await identity.beginLogin({ returnPath: "/folders" });
  const state = new URL(login.authorizationUrl).searchParams.get("state");
  const binding = login.cookies[0].value;
  const { callbackUrl } = identity.development.authorize({
    state,
    bindingToken: binding,
    objectId: user.objectId,
  });
  return {
    callbackUrl,
    binding,
    result: await identity.completeLogin({
      callbackUrl,
      bindingToken: binding,
    }),
  };
}

test("sign-in creates a real session; the Entra session code authenticates it", async () => {
  const h = harness();
  const { result } = await signedIn(h, bea);
  assert.equal(result.returnPath, "/folders");
  assert.deepEqual(
    result.cookies.map((c) => [
      c.name,
      c.secure,
      c.httpOnly,
      c.sameSite,
      c.path,
    ]),
    [
      ["__Host-atlas_session", true, true, "Lax", "/"],
      ["__Host-atlas_csrf", true, true, "Lax", "/"],
      ["__Host-atlas_login", true, true, "Lax", "/"],
    ],
  );
  const sessionToken = result.cookies[0].value,
    csrfToken = result.cookies[1].value;
  const actor = await h.identity.authenticate({ sessionToken });
  assert.equal(actor.objectId, bea.objectId);
  assert.equal(actor.tenantId, h.config.tenantId);
  assert.deepEqual(actor.groupIds, [DEVELOPMENT_GROUPS.employees]);
  assert.equal(
    actor.identityVersion,
    eligibilityVersion(h.config, bea.objectId, [DEVELOPMENT_GROUPS.employees]),
  );
  assert.equal(
    await h.identity.assertUnsafe({ origin: ORIGIN, sessionToken, csrfToken }),
    true,
  );
  await assert.rejects(
    h.identity.assertUnsafe({
      origin: "http://localhost:6180",
      sessionToken,
      csrfToken,
    }),
    identityError("csrf-invalid"),
  );
  await h.identity.logout({ origin: ORIGIN, sessionToken, csrfToken });
  await assert.rejects(
    h.identity.authenticate({ sessionToken }),
    identityError("authentication-required"),
  );
});

test("codes and attempts are single use, bound to the browser and short-lived", async () => {
  const h = harness();
  const first = await signedIn(h, dana);
  await assert.rejects(
    h.identity.completeLogin({
      callbackUrl: first.callbackUrl,
      bindingToken: first.binding,
    }),
    identityError("authentication-required"),
  );

  const login = await h.identity.beginLogin({ returnPath: "/" });
  const state = new URL(login.authorizationUrl).searchParams.get("state");
  const binding = login.cookies[0].value;
  // Another browser's binding cookie cannot authorize this attempt.
  assert.throws(
    () =>
      h.identity.development.authorize({
        state,
        bindingToken: "B".repeat(43),
        objectId: bea.objectId,
      }),
    identityError("authentication-required"),
  );
  // An unknown user is refused before the attempt is spent.
  assert.throws(
    () =>
      h.identity.development.authorize({
        state,
        bindingToken: binding,
        objectId: "de000000-0000-4000-8000-0000000000ff",
      }),
    identityError("invalid-request"),
  );
  const { callbackUrl } = h.identity.development.authorize({
    state,
    bindingToken: binding,
    objectId: bea.objectId,
  });
  assert.throws(
    () =>
      h.identity.development.authorize({
        state,
        bindingToken: binding,
        objectId: bea.objectId,
      }),
    identityError("authentication-required"),
  );
  // Extra parameters, another binding, or a code older than 60 s are refused.
  await assert.rejects(
    h.identity.completeLogin({
      callbackUrl: `${callbackUrl}&session_state=x`,
      bindingToken: binding,
    }),
    identityError("authentication-required"),
  );
  await assert.rejects(
    h.identity.completeLogin({ callbackUrl, bindingToken: "C".repeat(43) }),
    identityError("authentication-required"),
  );
  h.advance(61000);
  await assert.rejects(
    h.identity.completeLogin({ callbackUrl, bindingToken: binding }),
    identityError("authentication-required"),
  );
});

test("DG-130: Eve is a tenant member outside the groups, eligible only when invited; Gus is a guest", async () => {
  const h = harness();
  const { principals } = h.identity;
  const eve = DEVELOPMENT_USERS.find((u) => u.displayName === "Eve Newcomer");
  const gus = DEVELOPMENT_USERS.find((u) => u.displayName === "Gus Guest");
  await assert.rejects(
    principals.inspect(eve.objectId),
    identityError("authentication-required"),
  );
  const evidence = await principals.inspect(eve.objectId, undefined, {
    invited: true,
  });
  assert.equal(evidence.eligible, true);
  assert.equal(evidence.eligibilityBasis, "invitation");
  // DG-198: Fay is a second outsider like Eve, so one invitation can name two people.
  const fay = DEVELOPMENT_USERS.find((u) => u.displayName === "Fay Newcomer");
  await assert.rejects(
    principals.inspect(fay.objectId),
    identityError("authentication-required"),
  );
  assert.equal(
    (await principals.inspect(fay.objectId, undefined, { invited: true }))
      .eligibilityBasis,
    "invitation",
  );
  for (const invited of [false, true])
    await assert.rejects(
      principals.inspect(gus.objectId, undefined, { invited }),
      identityError("authentication-required"),
    );
  // A group member stays on the group basis, invited or not.
  const group = await principals.inspect(bea.objectId, undefined, {
    invited: true,
  });
  assert.equal(group.eligibilityBasis, undefined);
  // The administration directory: members only, with their group standing.
  assert.deepEqual(await principals.member(eve.objectId), {
    status: "member",
    tenantId: DEVELOPMENT_TENANT_ID,
    objectId: eve.objectId,
    displayName: "Eve Newcomer",
    mail: eve.mail,
    inGroup: false,
  });
  assert.deepEqual(await principals.member(gus.objectId), {
    status: "ineligible",
  });
  assert.deepEqual(
    await principals.member("11111111-1111-4111-8111-111111111111"),
    { status: "unknown" },
  );
  const names = async (query) =>
    (await principals.searchMembers({ query, limit: 10 })).map((e) => [
      e.displayName,
      e.inGroup,
    ]);
  assert.deepEqual(await names("Eve"), [["Eve Newcomer", false]]);
  assert.deepEqual(await names("Gus"), []);
  assert.deepEqual(await names("bea"), [["Bea Author", true]]);
  // People search (sharing) finds Eve only while she is invited.
  assert.deepEqual((await principals.search({ query: "Eve" })).items, []);
  const invitedAmong = async (ids) =>
    new Set(ids.filter((id) => id === eve.objectId));
  assert.deepEqual(
    (await principals.search({ query: "Eve", invitedAmong })).items.map(
      (item) => item.displayName,
    ),
    ["Eve Newcomer"],
  );
  assert.deepEqual(
    (await principals.search({ query: "Gus", invitedAmong })).items,
    [],
  );
});

test("the directory answers for the test users only and administrator evidence follows the group", async () => {
  const h = harness();
  const { principals } = h.identity;
  await assert.rejects(
    principals.inspect("11111111-1111-4111-8111-111111111111"),
    identityError("authentication-required"),
  );
  await assert.rejects(
    principals.inspectGroup(DEVELOPMENT_GROUPS.employees),
    identityError("identity-unavailable"),
  );
  // Name search over the test users, like Graph $search on a display name:
  // a word starting with the query, any case; only eligible users.
  const found = (page) => page.items.map((item) => item.displayName);
  assert.deepEqual(await principals.search({ query: "Bea" }), {
    items: [
      {
        type: "user",
        tenantId: DEVELOPMENT_TENANT_ID,
        objectId: bea.objectId,
        displayName: "Bea Author",
        subjectId: null,
      },
    ],
    exhausted: true,
    nextPosition: null,
  });
  assert.deepEqual(found(await principals.search({ query: "author" })), [
    "Bea Author",
  ]);
  assert.deepEqual(found(await principals.search({ query: "BEA AU" })), [
    "Bea Author",
  ]);
  assert.deepEqual(found(await principals.search({ query: "uth" })), []);
  const first = await principals.search({ query: "a", limit: 1 });
  assert.deepEqual(found(first), ["Alex Admin"]);
  assert.deepEqual(first.nextPosition, { offset: 1 });
  const second = await principals.search({
    query: "a",
    limit: 1,
    position: first.nextPosition,
  });
  assert.deepEqual(found(second), ["Bea Author"]);
  assert.equal(second.exhausted, true);
  // No group directory: a group search is empty.
  assert.deepEqual(await principals.search({ query: "Em", type: "group" }), {
    items: [],
    exhausted: true,
    nextPosition: null,
  });
  for (const input of [
    { query: "" },
    { query: "\u0001x" },
    { query: "Bea", type: "all" },
    { query: "Bea", limit: 0 },
    { query: "Bea", position: { offset: 99 } },
    { query: "Bea", position: { offset: 0 } },
    { query: "Bea", position: "next" },
  ])
    await assert.rejects(
      principals.search(input),
      identityError("identity-unavailable"),
    );
  const evidence = await principals.inspect(alex.objectId.toUpperCase());
  assert.equal(evidence.displayName, "Alex Admin");
  assert.deepEqual(
    evidence.groupIds,
    [DEVELOPMENT_GROUPS.administrators, DEVELOPMENT_GROUPS.employees].sort(),
  );
  const admin = await signedIn(h, alex);
  const employee = await signedIn(h, bea);
  const now = h.clock();
  assert.equal(
    (
      await h.provider.administratorEvidence.check({
        actor: admin.result.actor,
        now,
      })
    )?.administrator,
    true,
  );
  assert.equal(
    await h.provider.administratorEvidence.check({
      actor: employee.result.actor,
      now,
    }),
    null,
  );
  assert.equal(await h.identity.ready(), true);
  h.store.state.fail = true;
  assert.equal(await h.identity.ready(), false);
});

test("a suspended test user cannot sign in through the development provider", async () => {
  const h = harness();
  // Chris signs in once, so Atlas knows him; then an administrator suspends him in
  // Atlas, which (as the administration service does) also ends his sessions. The
  // development directory keeps answering "eligible" for him throughout.
  const first = await signedIn(h, chris);
  const subject = h.store.state.subjects.get(first.result.actor.id);
  subject.suspendedAt = new Date(h.clock()).toISOString();
  for (const session of h.store.state.sessions.values())
    if (session.subjectId === subject.id)
      session.revokedAt = new Date(h.clock());
  const sessions = h.store.state.sessions.size;
  await assert.rejects(
    signedIn(h, chris),
    identityError("authentication-required"),
  );
  // Same refusal as the Entra identity, and no session was written. The refusal
  // comes from Atlas: the directory still allows him.
  assert.equal(h.store.state.sessions.size, sessions);
  assert.equal(
    (await h.identity.principals.inspect(chris.objectId)).eligible,
    true,
  );
  // The seeding sign-in takes the same path.
  await assert.rejects(
    h.provider.signIn(chris.objectId),
    identityError("authentication-required"),
  );
  assert.equal(h.store.state.sessions.size, sessions);
  // Reactivated: he can sign in again. (The in-memory upsert replaces the row.)
  delete h.store.state.subjects.get(subject.id).suspendedAt;
  const again = await signedIn(h, chris);
  assert.equal(again.result.actor.objectId, chris.objectId);
  assert.equal(h.store.state.sessions.size, sessions + 1);
});

test("only the shared session issuance creates sessions at sign-in", () => {
  // Neither adapter copies the session-creating transaction: a rule added there
  // (such as the suspension refusal) applies to both at once. Only the shared
  // assembly (identity.mjs) builds the issuance; each adapter is handed it.
  for (const file of [
    "server/managed/dev-identity.mjs",
    "server/managed/identity.mjs",
  ]) {
    const text = readFileSync(join(root, file), "utf8");
    assert.doesNotMatch(text, /\.sessions\.create\(/, file);
    assert.doesNotMatch(text, /\.subjects\.upsert\(/, file);
    assert.match(text, /issuance\.issue\(\{/, file);
  }
  const identityText = readFileSync(
    join(root, "server/managed/identity.mjs"),
    "utf8",
  );
  assert.equal(identityText.match(/createSessionIssuance\(\{/g)?.length, 1);
  assert.doesNotMatch(
    readFileSync(join(root, "server/managed/dev-identity.mjs"), "utf8"),
    /createSessionIssuance\(/,
  );
  const shared = readFileSync(
    join(root, "server/managed/session-issue.mjs"),
    "utf8",
  );
  assert.equal(shared.match(/\.sessions\.create\(/g)?.length, 1);
  assert.match(shared, /subject\.suspendedAt != null/);
  assert.match(shared, /subject\.eligibilityRevokedAt != null/);
});

test("signIn and signOut for seeding go through the same steps", async () => {
  const h = harness();
  const session = await h.provider.signIn(bea.objectId);
  assert.equal((await session.actor()).objectId, bea.objectId);
  await session.signOut();
  await assert.rejects(
    session.actor(),
    identityError("authentication-required"),
  );
});

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((done, fail) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: { host: "localhost:6181", ...headers },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          done({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", fail);
    req.end(body);
  });
}

async function serve(t, provider) {
  const server = createServer((req, res) => {
    provider.handleRequest(req, res).then((handled) => {
      if (!handled) {
        res.statusCode = 404;
        res.end("next");
      }
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  return server.address().port;
}

// DG-505: the banner names the organization in effect when the page is drawn
// (what setup stored, put in effect at once), escaped, not the pack's name.
test("the sign-in banner names the organization in effect, escaped", async (t) => {
  const { setOrganizationOverride } =
    await import("../../server/managed/organization.mjs");
  t.after(() => setOrganizationOverride());
  const h = harness({ users: [bea] });
  const port = await serve(t, h.provider);
  const login = await call(port, "/api/auth/login?returnPath=%2Fx");
  const location = new URL(login.headers.location);
  const cookie = login.headers["set-cookie"][0].split(";")[0];
  setOrganizationOverride({ name: 'Walk & "Setup" <Co>' });
  const page = await call(port, location.pathname + location.search, {
    headers: { cookie },
  });
  assert.equal(page.status, 200);
  const banner = page.text.match(/<p class="banner">([^]*?)<\/p>/)?.[1];
  assert.ok(
    banner?.includes("not Walk &amp; &quot;Setup&quot; &lt;Co&gt; accounts."),
    banner,
  );
});

test("sign-in requests: login start, escaped page, CSRF-safe same-origin form", async (t) => {
  const h = harness({
    users: [
      bea,
      {
        key: "eve",
        objectId: "de000000-0000-4000-8000-0000000000e5",
        displayName: `<img src=x onerror=alert(1)> & "Eve" 'O'`,
        description: "<script>alert(2)</script>",
        groupIds: [DEVELOPMENT_GROUPS.employees],
      },
    ],
  });
  const port = await serve(t, h.provider);
  assert.equal((await call(port, "/api/session")).text, "next");
  assert.equal(
    (
      await call(port, "/api/auth/login", {
        headers: { host: "attacker.example" },
      })
    ).status,
    403,
  );
  for (const path of [
    "/api/auth/login?returnPath=//evil.example",
    "/api/auth/login?returnPath=/a&returnPath=/b",
    "/api/auth/login?next=/",
  ])
    assert.equal((await call(port, path)).status, 400, path);
  assert.equal(
    (await call(port, "/api/auth/login", { method: "POST" })).status,
    405,
  );

  const login = await call(port, "/api/auth/login?returnPath=%2Fx");
  assert.equal(login.status, 302);
  const location = new URL(login.headers.location);
  assert.equal(location.origin, ORIGIN);
  assert.equal(location.pathname, "/api/auth/dev/sign-in");
  const binding = login.headers["set-cookie"][0];
  assert.match(
    binding,
    /^__Host-atlas_login=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/,
  );
  const cookie = binding.split(";")[0];
  const pagePath = location.pathname + location.search;

  // A browser that dropped the binding cookie (Safari on http://localhost drops every
  // Secure cookie) is told why and where to go, instead of "expired" and a loop.
  const dropped = await call(port, pagePath, {
    headers: { cookie: "unrelated=1" },
  });
  assert.equal(dropped.status, 400);
  assert.match(dropped.text, /did not keep the sign-in cookie/);
  assert.match(dropped.text, /Safari/);
  assert.ok(dropped.text.includes(`open ${ORIGIN} in Chrome`));
  assert.doesNotMatch(dropped.text, /name="user"|expired/);

  const page = await call(port, pagePath, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /^text\/html/);
  assert.equal(page.headers["referrer-policy"], "same-origin");
  assert.match(page.headers["content-security-policy"], /form-action 'self'/);
  assert.equal(page.headers["x-frame-options"], "DENY");
  assert.equal(page.headers["cache-control"], "no-store");
  assert.doesNotMatch(page.text, /<img|<script/);
  assert.ok(
    page.text.includes(
      "&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Eve&quot; &#39;O&#39;",
    ),
  );
  assert.ok(page.text.includes("&lt;script&gt;alert(2)&lt;/script&gt;"));
  const state = page.text.match(/name="state" value="([^"]+)"/)[1];
  const token = page.text.match(/name="token" value="([^"]+)"/)[1];
  for (const path of [
    "/api/auth/dev/sign-in?state=unknown",
    `${pagePath}&extra=1`,
    "/api/auth/dev/sign-in",
  ])
    assert.equal((await call(port, path)).status, 400, path);

  const form = (fields) => new URLSearchParams(fields).toString();
  const good = { state, token, user: bea.objectId };
  const post = (headers, body = form(good)) =>
    call(port, "/api/auth/dev/sign-in", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie,
        ...headers,
      },
      body,
    });
  assert.equal((await post({})).status, 403, "no Origin");
  assert.equal((await post({ origin: "null" })).status, 403, "opaque Origin");
  assert.equal(
    (await post({ origin: "http://localhost:6180" })).status,
    403,
    "other port",
  );
  assert.equal(
    (await post({ origin: ORIGIN, "sec-fetch-site": "same-site" })).status,
    403,
  );
  assert.equal(
    (await post({ origin: ORIGIN, "content-type": "text/plain" })).status,
    400,
  );
  assert.equal(
    (await post({ origin: ORIGIN }, `${form(good)}&user=${bea.objectId}`))
      .status,
    400,
  );
  assert.equal(
    (await post({ origin: ORIGIN }, form({ ...good, token: "A".repeat(43) })))
      .status,
    403,
  );
  // Without the binding cookie the choice is explained, and the attempt stays usable.
  const withoutCookie = await post({ origin: ORIGIN, cookie: "unrelated=1" });
  assert.equal(withoutCookie.status, 400);
  assert.match(withoutCookie.text, /Safari does not keep secure cookies/);
  assert.equal(
    (await post({ origin: ORIGIN }, `${form(good)}&pad=${"x".repeat(5000)}`))
      .status,
    413,
  );
  assert.equal(
    (
      await post({
        origin: ORIGIN,
        cookie: "__Host-atlas_login=" + "D".repeat(43),
      })
    ).status,
    401,
    "another browser's binding",
  );
  assert.equal(
    (await call(port, "/api/auth/dev/sign-in", { method: "PUT" })).status,
    405,
  );
  const chosen = await post({
    origin: ORIGIN,
    "sec-fetch-site": "same-origin",
  });
  assert.equal(chosen.status, 303);
  const callback = new URL(chosen.headers.location);
  assert.equal(
    callback.origin + callback.pathname,
    `${ORIGIN}/api/auth/callback`,
  );
  assert.deepEqual([...callback.searchParams.keys()].sort(), ["code", "state"]);
  assert.equal((await post({ origin: ORIGIN })).status, 401, "single use");
  assert.deepEqual(
    h.logs.map((entry) => entry.event),
    ["dev-sign-in-started", "dev-sign-in-authorized"],
  );
  assert.equal(h.logs[1].user, "bea");
  const done = await h.identity.completeLogin({
    callbackUrl: callback.href,
    bindingToken: cookie.split("=")[1],
  });
  assert.equal(done.actor.objectId, bea.objectId);
  assert.equal(done.returnPath, "/x");
});

const owner = {
  key: "owner",
  objectId: "de000000-0000-4000-8000-000000000009",
  displayName: "Local owner",
  groupIds: [DEVELOPMENT_GROUPS.employees, DEVELOPMENT_GROUPS.administrators],
};

test("automatic sign-in needs exactly one user", () => {
  const make = (overrides) =>
    createDevelopmentIdentityProvider({
      env: harnessEnv,
      listenHost: "127.0.0.1",
      origin: ORIGIN,
      ...overrides,
    });
  assert.throws(
    () => make({ users: [alex, bea], automatic: true }),
    /exactly one user/,
  );
  assert.throws(
    () => make({ users: [owner], automatic: "yes" }),
    /exactly one user/,
  );
  assert.equal(make({ users: [owner], automatic: true }).kind, "development");
  // The readiness probe is the first configured user.
  assert.equal(
    make({ users: [owner], automatic: true }).identityInput.readinessObjectId,
    owner.objectId,
  );
  assert.equal(make().identityInput.readinessObjectId, alex.objectId);
});

test("automatic sign-in: no picker, straight to the real callback, one real session", async (t) => {
  const h = harness({ users: [owner], automatic: true });
  const port = await serve(t, h.provider);
  assert.equal(
    (
      await call(port, "/api/auth/login", {
        headers: { host: "attacker.example" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await call(port, "/api/auth/dev/sign-in")).text,
    "next",
    "no picker in automatic mode",
  );
  assert.equal(
    (await call(port, "/api/auth/login?returnPath=//evil.example")).status,
    400,
  );
  const login = await call(port, "/api/auth/login?returnPath=%2Fx");
  assert.equal(login.status, 302);
  const callback = new URL(login.headers.location);
  assert.equal(
    callback.origin + callback.pathname,
    `${ORIGIN}/api/auth/callback`,
  );
  assert.deepEqual([...callback.searchParams.keys()].sort(), ["code", "state"]);
  const binding = login.headers["set-cookie"][0].split(";")[0];
  assert.match(binding, /^__Host-atlas_login=[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(
    h.logs.map((entry) => entry.event),
    ["dev-sign-in-automatic"],
  );
  assert.equal(h.logs[0].user, "owner");
  // Another browser's binding cookie cannot complete this attempt.
  await assert.rejects(
    h.identity.completeLogin({
      callbackUrl: callback.href,
      bindingToken: "D".repeat(43),
    }),
    identityError("authentication-required"),
  );
  const second = await call(port, "/api/auth/login");
  const done = await h.identity.completeLogin({
    callbackUrl: new URL(second.headers.location).href,
    bindingToken: second.headers["set-cookie"][0].split(";")[0].split("=")[1],
  });
  assert.equal(done.actor.objectId, owner.objectId);
  assert.equal(done.returnPath, "/");
  const sessionToken = done.cookies.find(
    (c) => c.name === "__Host-atlas_session",
  ).value;
  assert.equal(await h.provider.hasSession(sessionToken), true);
  assert.equal(await h.provider.hasSession("A".repeat(43)), false);
  assert.equal(await h.provider.hasSession(undefined), false);
  assert.equal(await h.provider.hasSession("not a token"), false);
});

test("a person the development seed names before they first sign in can then sign in through the development identity", async () => {
  // DG-397 walk regression (2026-11-30): the seed's grants name Chris and Dana
  // before either signs in. Its folder services recorded them under the
  // repository default 'entra', the development sign-in refused that row
  // (authentication-required) and schema 104 keeps the key as written, so
  // both stayed locked out. The seed's own folder configuration, the real
  // folder services and the real development sign-in, over the shared
  // in-memory store.
  const { seedFolderConfig } = await import("../dev-managed.mjs");
  const { createFolderServices } =
    await import("../../server/managed/folder-services.mjs");
  const h = harness();
  const folders = createFolderServices(
    seedFolderConfig(
      { store: h.store, clock: h.clock, tenantId: h.provider.tenantId },
      h.provider,
    ),
  );
  const evidence = await folders.people.inspect([dana.objectId]);
  const [named] = await h.store.transaction((tx) =>
    folders.people.map(tx, evidence, [dana.objectId], h.clock()),
  );
  assert.equal(named.objectId, dana.objectId);
  assert.equal(named.identityProvider, "development");
  assert.equal(h.store.state.sessions.size, 0, "named, not signed in");
  // Her first sign-in, as the walk's browser and the seed both take it.
  const session = await h.provider.signIn(dana.objectId);
  const actor = await session.actor();
  assert.equal(actor.id, named.id);
  assert.equal(actor.objectId, dana.objectId);
  const browser = await signedIn(h, dana);
  assert.equal(browser.result.actor.id, named.id);
  // Her sign-ins renewed the row, never its key.
  assert.equal(
    h.store.state.subjects.get(named.id).identityProvider,
    "development",
  );
});

test("the development seed refuses a provider without a kind instead of recording its people under entra", async () => {
  // DG-397 B1 review carry-over: a provider with no kind made
  // seedFolderConfig pass identityProvider undefined, and the folder services
  // then recorded the seed's people under the repository default 'entra'.
  const { seedFolderConfig } = await import("../dev-managed.mjs");
  const h = harness();
  const settings = { store: h.store, clock: h.clock, tenantId: "t" };
  const principals = () => h.provider.principals();
  for (const kind of [undefined, null, "", 7]) {
    assert.throws(
      () =>
        seedFolderConfig(settings, {
          principals,
          administratorEvidence: h.provider.administratorEvidence,
          kind,
        }),
      (error) =>
        error instanceof TypeError &&
        /seedFolderConfig: the development identity provider has no kind \(provider\.kind\)/.test(
          error.message,
        ),
      String(kind),
    );
  }
  assert.throws(() => seedFolderConfig(settings, undefined), TypeError);
  // The real development provider still passes, under its own kind.
  assert.equal(
    seedFolderConfig(settings, h.provider).identityProvider,
    "development",
  );
});

test("DG-401 C2: the development identity records people under 'development' unless the setup walk asks for 'entra'", async () => {
  // The setup wizard records the first administrator under "entra"
  // (setup.mjs completeSetup). Only the setup walk's development identity
  // signs its people in under that provider; the default stays "development".
  const plain = harness();
  assert.equal(plain.identity.kind, "development");
  const first = await signedIn(plain, bea);
  assert.equal(
    plain.store.state.subjects.get(first.result.actor.id).identityProvider,
    "development",
  );
  // A row the wizard recorded under "entra" is refused by the default...
  const recorded = (h) =>
    h.store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId: h.config.tenantId,
        objectId: chris.objectId,
        displayName: chris.displayName,
        identityProvider: "entra",
        externalSubject: null,
      }),
    );
  await recorded(plain);
  await assert.rejects(
    signedIn(plain, chris),
    identityError("authentication-required"),
  );
  // ...and accepted by the setup walk's identity, which keeps its own kind.
  const walk = harness({ subjectProvider: "entra" });
  assert.equal(walk.identity.kind, "development");
  assert.equal(walk.provider.kind, "development");
  const row = await recorded(walk);
  const signed = await signedIn(walk, chris);
  assert.equal(signed.result.actor.id, row.id);
  assert.equal(walk.store.state.subjects.get(row.id).identityProvider, "entra");
  // No other provider name is accepted.
  for (const subjectProvider of ["development", "better-auth", "", null, 7])
    assert.throws(
      () =>
        createDevelopmentIdentityProvider({
          env: harnessEnv,
          listenHost: "127.0.0.1",
          origin: ORIGIN,
          subjectProvider,
        }),
      /records its people under "development", or "entra" for the setup walk/,
      String(subjectProvider),
    );
});

test("DG-401 C2: only the development assembly may carry a subject provider, and only the setup walk sets it", async () => {
  const { assembleIdentity } =
    await import("../../server/managed/identity.mjs");
  const config = validateIdentityConfig(configInput);
  const store = memoryStore(() => 0);
  const create = () => {
    throw new Error("not reached");
  };
  // The production assemblies (Entra, email and password) refuse it.
  for (const kind of ["entra", "better-auth"])
    assert.throws(
      () =>
        assembleIdentity({
          kind,
          config,
          store,
          create,
          subjectProvider: "entra",
        }),
      identityError("identity-unavailable"),
      kind,
    );
  assert.throws(
    () =>
      assembleIdentity({
        kind: "development",
        config,
        store,
        create,
        subjectProvider: "better-auth",
      }),
    identityError("identity-unavailable"),
  );
  // No production identity code passes it; only the shared assembly reads
  // it, the development identity forwards it, and the development harness
  // sets it behind its setup-walk flag. Not an environment variable.
  const sources = (dir) =>
    readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:mjs|ts|tsx)$/.test(entry.name))
      .map((entry) =>
        relative(root, join(entry.parentPath, entry.name))
          .split("\\")
          .join("/"),
      )
      .filter((file) => !file.startsWith("scripts/tests/"));
  const carriers = [
    ...sources("server"),
    ...sources("scripts"),
    ...sources("infra"),
    ...sources("src"),
  ]
    .filter((file) =>
      /subjectProvider/.test(readFileSync(join(root, file), "utf8")),
    )
    .sort();
  assert.deepEqual(carriers, [
    "scripts/dev-managed.mjs",
    "server/managed/dev-identity.mjs",
    "server/managed/identity.mjs",
  ]);
  const harnessText = readFileSync(
    join(root, "scripts/dev-managed.mjs"),
    "utf8",
  );
  assert.deepEqual(harnessText.match(/.*subjectProvider.*/g), [
    '          ...(options.setupWalk ? { subjectProvider: "entra" } : {}),',
  ]);
  for (const file of [
    "server/managed/dev-identity.mjs",
    "server/managed/identity.mjs",
  ])
    assert.doesNotMatch(
      readFileSync(join(root, file), "utf8"),
      /env\.[A-Z_]*SUBJECT|SUBJECT_PROVIDER/,
      file,
    );
});

test("migration 104 relabels the development tenant's 'entra' rows before the subject key becomes immutable", () => {
  // DG-397 fix round 1 (the DG-396 carry-over 1): rows a development
  // database created before schema 103 read 'entra', the sign-in issues
  // them as 'development' and refuses a different provider, and the
  // trigger subjects_key_immutable blocks a later repair. The relabel names
  // exactly this module's fixed tenant and runs before the trigger exists.
  const sql = readFileSync(
    join(root, "server/managed/migrations/104-subject-key-guards.sql"),
    "utf8",
  ).replace(/--[^\n]*/g, "");
  const relabel = sql.match(
    /UPDATE public\.subjects SET identity_provider = 'development'\s+WHERE tenant_id = '([0-9a-f-]{36})'\s+AND identity_provider = 'entra';/,
  );
  assert.ok(relabel, "migration 104 relabels the development tenant's rows");
  assert.equal(relabel[1], DEVELOPMENT_TENANT_ID);
  assert.ok(
    relabel.index < sql.indexOf("CREATE TRIGGER subjects_key_immutable"),
    "the relabel runs before the immutable-key trigger exists",
  );
  // The only row-changing statement of the migration.
  assert.equal(sql.match(/^\s*(UPDATE|DELETE|INSERT)\s/gm).length, 1);
});

test("migration 106 relabels the development tenant's 'entra' rows the seed wrote after 104, with the key trigger off for that statement only", () => {
  // DG-397 walk regression (2026-11-30): rows the development seed created
  // after migration 104 (Chris and Dana, named by its grants before they
  // signed in) read 'entra'; the trigger subjects_key_immutable blocks any
  // runtime repair. The relabel names exactly this module's fixed tenant
  // and is the only statement that runs while the trigger is disabled.
  const sql = readFileSync(
    join(root, "server/managed/migrations/106-development-subject-relabel.sql"),
    "utf8",
  ).replace(/--[^\n]*/g, "");
  const statements = sql
    .split(";")
    .map((x) => x.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  assert.deepEqual(statements, [
    "ALTER TABLE public.subjects DISABLE TRIGGER subjects_key_immutable",
    `UPDATE public.subjects SET identity_provider = 'development' WHERE tenant_id = '${DEVELOPMENT_TENANT_ID}' AND identity_provider = 'entra'`,
    "ALTER TABLE public.subjects ENABLE TRIGGER subjects_key_immutable",
  ]);
});
