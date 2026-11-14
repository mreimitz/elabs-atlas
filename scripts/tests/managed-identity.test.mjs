import test from "node:test";
import assert from "node:assert/strict";
import {
  identityHarness,
  configInput,
  groupId,
  objectId,
} from "./helpers/identity-harness.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import * as oidc from "openid-client";
import {
  createEntraIdentity,
  principalInspection,
  validateReturnPath,
} from "../../server/managed/identity.mjs";
import { identityAdapter } from "../../server/managed/composition.mjs";
const rejects = (promise, code) =>
  assert.rejects(promise, (error) => error.code === code);
const tokens = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});

test("configuration is explicit, Microsoft tenant-specific and fail-closed", () => {
  for (const invalid of [
    {},
    { ...configInput, origin: "http://atlas.example.test" },
    { ...configInput, tenantId: "common" },
    { ...configInput, eligibilityGroupIds: [] },
    { ...configInput, membershipMode: undefined },
    { ...configInput, absoluteSessionMs: undefined },
    { ...configInput, callbackUrl: "https://evil.test/api/auth/callback" },
  ])
    assert.throws(() => validateIdentityConfig(invalid), {
      code: "identity-unavailable",
    });
  assert.equal(
    validateIdentityConfig(configInput).issuer,
    `https://login.microsoftonline.com/${configInput.tenantId}/v2.0`,
  );
});
test("redirect return paths reject nested encoding, host escapes, backslashes and controls", () => {
  for (const value of [
    "//evil.test",
    "/\\evil",
    "/%2f%2fevil",
    "/%252f%252fevil",
    "/%0afoo",
    "/a%5cb",
    "https://evil.test",
    "/%invalid",
  ])
    assert.throws(() => validateReturnPath(value));
  assert.equal(validateReturnPath("/diagrams?id=one"), "/diagrams?id=one");
});
test("actual openid-client discovery, RS256/JWKS, state/nonce and PKCE login yields only opaque secure cookies", async () => {
  const h = identityHarness();
  const attempt = await h.begin("/diagram");
  assert.equal(
    attempt.authorization.searchParams.get("code_challenge_method"),
    "S256",
  );
  const result = await h.identity.completeLogin(attempt);
  assert.equal(result.returnPath, "/diagram");
  assert.equal(result.actor.complete, true);
  assert.equal(result.actor.eligible, true);
  assert.equal(typeof result.actor.sessionVersion, "string");
  assert.equal(typeof result.actor.verifiedAt, "number");
  assert.deepEqual(result.actor.groupIds, [groupId]);
  assert.deepEqual(result.subjectEvidence, result.actor);
  for (const descriptor of result.cookies) {
    assert.equal(descriptor.secure, true);
    assert.equal(descriptor.httpOnly, true);
    assert.equal(descriptor.path, "/");
    assert.equal(descriptor.sameSite, "Lax");
    assert.equal(descriptor.domain, undefined);
  }
  const row = [...h.store.state.sessions.values()][0];
  assert.match(row.tokenHash, /^[a-f0-9]{64}$/);
  assert.match(row.csrfHash, /^[a-f0-9]{64}$/);
  assert(!JSON.stringify(result).includes("never-browser-access-token"));
  assert(!JSON.stringify(row).includes(result.cookies[0].value));
  assert.equal(await h.identity.ready(), true);
});
for (const [name, mutate] of [
  [
    "signature",
    (h) => {
      h.controls.badSignature = true;
    },
  ],
  [
    "algorithm",
    (h) => {
      h.controls.algorithm = "RS512";
    },
  ],
  [
    "issuer",
    (h) => {
      h.controls.claims.iss = "https://evil.test";
    },
  ],
  [
    "audience",
    (h) => {
      h.controls.claims.aud = "wrong";
    },
  ],
  [
    "expiry",
    (h) => {
      h.controls.claims.exp = Math.floor(Date.now() / 1000) - 120;
    },
  ],
  [
    "nonce",
    (h) => {
      h.controls.claims.nonce = "wrong";
    },
  ],
  [
    "tenant",
    (h) => {
      h.controls.claims.tid = "55555555-5555-4555-8555-555555555555";
    },
  ],
  [
    "object ID",
    (h) => {
      h.controls.claims.oid = "not-an-object-id";
    },
  ],
])
  test(`actual protocol rejects invalid ${name}`, async () => {
    const h = identityHarness();
    const attempt = await h.begin();
    mutate(h);
    await rejects(h.identity.completeLogin(attempt), "authentication-required");
    assert.equal(h.store.state.sessions.size, 0);
    assert.equal(h.store.state.attempts.size, 0);
  });
test("binding, state, callback origin, expiry and PKCE cannot be bypassed; failed exchange consumes attempt", async () => {
  const h = identityHarness();
  let attempt = await h.begin();
  await rejects(
    h.identity.completeLogin({ ...attempt, bindingToken: "A".repeat(43) }),
    "authentication-required",
  );
  assert.equal(h.controls.exchanges, 0);
  await rejects(
    h.identity.completeLogin({
      ...attempt,
      callbackUrl: attempt.callbackUrl.replace("state=", "state=wrong"),
    }),
    "authentication-required",
  );
  assert.equal(h.controls.exchanges, 0);
  await rejects(
    h.identity.completeLogin({
      ...attempt,
      callbackUrl: attempt.callbackUrl.replace(
        "atlas.example.test",
        "evil.test",
      ),
    }),
    "authentication-required",
  );
  const row = [...h.store.state.attempts.values()][0];
  row.pkceVerifier = "A".repeat(43);
  await rejects(h.identity.completeLogin(attempt), "authentication-required");
  assert.equal(h.store.state.attempts.size, 0);
  await rejects(h.identity.completeLogin(attempt), "authentication-required");
  assert.equal(h.controls.exchanges, 1);
  attempt = await h.begin();
  h.advance(configInput.attemptTtlMs + 1);
  await rejects(h.identity.completeLogin(attempt), "authentication-required");
});
test("token groups/overage URLs and arbitrary identity headers cannot establish eligibility", async () => {
  const h = identityHarness();
  h.controls.claims.groups = [groupId];
  h.controls.claims._claim_sources = {
    src1: { endpoint: "https://evil.test" },
  };
  h.controls.pages = [{ value: [] }];
  await rejects(h.login(), "authentication-required");
  await rejects(
    h.identity.authenticate({ headers: { "x-user-id": objectId } }),
    "authentication-required",
  );
});
for (const [name, user] of [
  ["guest", { userType: "Guest" }],
  ["disabled", { accountEnabled: false }],
])
  test(`Graph denies ${name}`, async () => {
    const h = identityHarness();
    Object.assign(h.controls.user, user);
    await rejects(h.login(), "authentication-required");
  });
// G-REVOCATION: a malformed answer is not a definitive loss (which would
// revoke every session of the user); it is an outage.
for (const [name, user] of [
  ["missing accountEnabled", { accountEnabled: undefined }],
  ["unknown userType", { userType: "Partner" }],
  ["wrong directory object", { id: groupId }],
])
  test(`Graph ${name} is an outage, not a loss`, async () => {
    const h = identityHarness();
    Object.assign(h.controls.user, user);
    await rejects(h.login(), "identity-unavailable");
  });
test("Graph follows complete bounded membership pages and rejects host/path attacks, failed later pages and exhaustion", async () => {
  const make = (h) => {
    h.controls.pages = [
      {
        value: [],
        "@odata.nextLink": `https://graph.microsoft.com/v1.0/users/${objectId}/transitiveMemberOf?$skiptoken=1`,
      },
      { value: [{ id: groupId, "@odata.type": "#microsoft.graph.group" }] },
    ];
  };
  let h = identityHarness();
  make(h);
  assert.deepEqual((await h.login()).actor.groupIds, [groupId]);
  for (const link of [
    "https://evil.test/x",
    `https://graph.microsoft.com/v1.0/users/${groupId}/transitiveMemberOf?$skiptoken=1`,
    `https://graph.microsoft.com/v1.0/users/${objectId}/transitiveMemberOf?$filter=secret`,
  ]) {
    h = identityHarness();
    make(h);
    h.controls.pages[0]["@odata.nextLink"] = link;
    await rejects(h.login(), "identity-unavailable");
  }
  h = identityHarness();
  make(h);
  h.controls.pageFailure = 2;
  await rejects(h.login(), "identity-unavailable");
  h = identityHarness({ input: { maxGraphPages: 1 } });
  make(h);
  await rejects(h.login(), "identity-unavailable");
});
test("fresh complete directory evidence is obtained for every operation; stable identity version binds unchanged evidence", async () => {
  const h = identityHarness();
  const logged = await h.login();
  const input = tokens(logged);
  const before = h.controls.graphReads;
  h.advance(1);
  const actor1 = await h.identity.authenticate(input);
  h.advance(1);
  const actor2 = await h.identity.authenticate(input);
  // Per operation: user lookup, then the membership page.
  assert.equal(h.controls.graphReads, before + 4);
  assert.equal(actor1.identityVersion, actor2.identityVersion);
  assert(actor2.verifiedAt > actor1.verifiedAt);
  h.controls.pageFailure = 1;
  // Outage inside the re-check window: persisted evidence, no new Graph result.
  const outage = await h.identity.authenticate(input);
  assert.equal(outage.verifiedAt, actor2.verifiedAt);
  assert.equal(outage.identityVersion, actor2.identityVersion);
  h.controls.pageFailure = 0;
  h.controls.pages = [{ value: [] }];
  await rejects(h.identity.authenticate(input), "authentication-required");
  // Positive loss revoked the session: neither recovery nor outage revive it.
  h.controls.pageFailure = 1;
  await rejects(h.identity.authenticate(input), "authentication-required");
});
test("shared-slot hash-only sessions and CSRF survive reload; unsafe requests require matching header and exact Origin", async () => {
  const h = identityHarness();
  const logged = await h.login();
  const input = tokens(logged);
  const slot = identityHarness({ store: h.store });
  assert.deepEqual(await slot.identity.csrf(input), {
    token: input.csrfToken,
    cacheControl: "no-store",
  });
  assert.equal(
    await slot.identity.assertUnsafe({ ...input, origin: configInput.origin }),
    true,
  );
  for (const invalid of [
    { ...input, origin: configInput.origin + "/" },
    { ...input, origin: undefined },
    { ...input, csrfToken: undefined, origin: configInput.origin },
    { ...input, csrfToken: "B".repeat(43), origin: configInput.origin },
  ])
    await rejects(slot.identity.assertUnsafe(invalid), "csrf-invalid");
  await rejects(
    slot.identity.csrf({ csrfToken: input.csrfToken }),
    "authentication-required",
  );
  await slot.identity.logout({ ...input, origin: configInput.origin });
  await rejects(h.identity.authenticate(input), "authentication-required");
});
// DG-342: an unsafe request is authenticated and CSRF-checked in one identity
// transaction. Every refusal keeps the code and the order of assertUnsafe
// followed by authenticate (route test doubles compose exactly those two).
test("authenticateUnsafe refuses exactly as assertUnsafe then authenticate, in one transaction", async () => {
  const h = identityHarness();
  const first = tokens(await h.login());
  // A second session of the same person, a session that logged out and one
  // that a re-login rotated away.
  const second = tokens(await h.login());
  const loggedOut = tokens(await h.login());
  await h.identity.logout({ ...loggedOut, origin: configInput.origin });
  const rotatedAway = tokens(await h.login());
  const rotated = tokens(
    await h.identity.completeLogin({
      ...(await h.begin()),
      previousSessionToken: rotatedAway.sessionToken,
    }),
  );
  const origin = configInput.origin;
  const composed = async (input) => {
    await h.identity.assertUnsafe(input);
    return h.identity.authenticate({ sessionToken: input.sessionToken });
  };
  const outcome = (promise) =>
    promise.then(
      (actor) => ({ actor: actor.sessionId }),
      (error) => ({ code: error.code }),
    );
  const cases = [
    [{ ...first, origin }, null],
    [{ ...second, origin }, null],
    [{ ...rotated, origin }, null],
    // Origin first, whatever the session.
    [{ ...first, origin: `${origin}/` }, "csrf-invalid"],
    [{ ...first, origin: undefined }, "csrf-invalid"],
    [{ ...first, origin: "http://atlas.example.test" }, "csrf-invalid"],
    [{ sessionToken: "x", csrfToken: "y", origin: "null" }, "csrf-invalid"],
    // Then the session.
    [{ csrfToken: first.csrfToken, origin }, "authentication-required"],
    [
      { ...first, sessionToken: "S".repeat(43), origin },
      "authentication-required",
    ],
    [{ ...loggedOut, origin }, "authentication-required"],
    [{ ...rotatedAway, origin }, "authentication-required"],
    // Then the token bound to that session.
    [{ ...first, csrfToken: undefined, origin }, "csrf-invalid"],
    [{ ...first, csrfToken: "", origin }, "csrf-invalid"],
    [{ ...first, csrfToken: "B".repeat(43), origin }, "csrf-invalid"],
    [{ ...first, csrfToken: `${first.csrfToken}\n`, origin }, "csrf-invalid"],
    [{ ...first, csrfToken: first.sessionToken, origin }, "csrf-invalid"],
    [{ ...first, csrfToken: second.csrfToken, origin }, "csrf-invalid"],
    [{ ...second, csrfToken: first.csrfToken, origin }, "csrf-invalid"],
    [{ ...first, csrfToken: loggedOut.csrfToken, origin }, "csrf-invalid"],
    [{ ...rotated, csrfToken: rotatedAway.csrfToken, origin }, "csrf-invalid"],
  ];
  for (const [input, code] of cases) {
    const fused = await outcome(h.identity.authenticateUnsafe(input));
    const pair = await outcome(composed(input));
    assert.deepEqual(fused, pair, JSON.stringify(input));
    if (code) assert.deepEqual(fused, { code }, JSON.stringify(input));
    else assert.equal(typeof fused.actor, "string");
  }
  // One store transaction per unsafe request, where the pair needed two.
  let calls = 0;
  const { read, transaction } = h.store;
  h.store.read = (fn) => (calls++, read(fn));
  h.store.transaction = (fn, options) => (calls++, transaction(fn, options));
  // (A live check, on every request in this harness, persists in a second.)
  const live = await h.identity.authenticate({
    sessionToken: first.sessionToken,
  });
  const authenticateCalls = calls;
  calls = 0;
  const fused = await h.identity.authenticateUnsafe({ ...first, origin });
  assert.equal(calls, authenticateCalls);
  assert.equal(fused.sessionId, live.sessionId);
  calls = 0;
  await composed({ ...first, origin });
  assert.equal(calls, authenticateCalls + 1);
  // A storage outage stays 503.
  h.store.state.fail = true;
  await rejects(
    h.identity.authenticateUnsafe({ ...first, origin }),
    "identity-unavailable",
  );
  h.store.state.fail = false;
});
test("authenticateUnsafe refuses a bad CSRF token before any directory check, evidence or idle extension", async () => {
  const h = identityHarness({
    input: {
      absoluteSessionMs: 6 * 3600000,
      idleSessionMs: 3600000,
      sessionEvidenceReuseMs: 600000,
    },
  });
  const input = tokens(await h.login());
  const origin = configInput.origin;
  const session = () => [...h.store.state.sessions.values()][0];
  // Fresh evidence, an idle extension due (past its 36 s slack): the fused
  // check refuses before it.
  h.advance(40000);
  const idle = +session().idleExpiresAt;
  const commits = h.store.state.commits;
  const graphReads = h.controls.graphReads;
  for (const csrfToken of [undefined, "B".repeat(43)])
    await rejects(
      h.identity.authenticateUnsafe({ ...input, csrfToken, origin }),
      "csrf-invalid",
    );
  // Stale evidence (a live directory check due): refused before asking.
  h.advance(600000);
  await rejects(
    h.identity.authenticateUnsafe({
      ...input,
      csrfToken: "B".repeat(43),
      origin,
    }),
    "csrf-invalid",
  );
  assert.equal(h.controls.graphReads, graphReads);
  assert.equal(+session().idleExpiresAt, idle);
  assert.equal(h.store.state.commits, commits);
  // The right token then authenticates, asks the directory and extends.
  const actor = await h.identity.authenticateUnsafe({ ...input, origin });
  assert.equal(actor.sessionId, session().id);
  assert(h.controls.graphReads > graphReads);
  assert(+session().idleExpiresAt > idle);
});
test("rotation revokes old session atomically; DB logout outage cannot return cleared cookies", async () => {
  const h = identityHarness();
  const first = await h.login();
  const old = tokens(first);
  const attempt = await h.begin();
  const second = await h.identity.completeLogin({
    ...attempt,
    previousSessionToken: old.sessionToken,
  });
  await rejects(h.identity.authenticate(old), "authentication-required");
  const input = tokens(second);
  h.store.state.fail = true;
  await rejects(
    h.identity.logout({ ...input, origin: configInput.origin }),
    "identity-unavailable",
  );
  h.store.state.fail = false;
  assert((await h.identity.authenticate(input)).id);
});
test("idle/absolute expiry and transactional persisted session recheck deny stale sessions/evidence", async () => {
  const h = identityHarness();
  const logged = await h.login();
  const input = tokens(logged);
  await h.store.read((tx) => h.identity.recheckSession(tx, logged.actor));
  h.advance(configInput.evidenceMaxAgeMs + 1);
  await rejects(
    h.store.read((tx) =>
      h.identity.recheckSession(tx, logged.actor, h.store.clock()),
    ),
    "authentication-required",
  );
  h.advance(configInput.idleSessionMs);
  await rejects(h.identity.authenticate(input), "authentication-required");
});

test("provider transport outages are sanitized 503 and cannot resurrect consumed attempts", async () => {
  const h = identityHarness();
  const attempt = await h.begin();
  h.controls.networkFailure = true;
  await rejects(h.identity.completeLogin(attempt), "identity-unavailable");
  assert.equal(h.store.state.attempts.size, 0);
  await rejects(h.identity.completeLogin(attempt), "authentication-required");
});
test("readiness fails when actual directory authority or storage probe fails", async () => {
  const h = identityHarness();
  h.controls.user.accountEnabled = false;
  assert.equal(await h.identity.ready(), false);
  h.controls.user.accountEnabled = true;
  h.store.state.fail = true;
  assert.equal(await h.identity.ready(), false);
});
test("explicit direct membership uses memberOf and bounded result/response limits deny incomplete evidence", async () => {
  const direct = identityHarness({ input: { membershipMode: "direct" } });
  assert((await direct.login()).actor.id);
  const count = identityHarness({ input: { maxGraphResults: 1 } });
  count.controls.pages = [
    {
      value: [
        { id: groupId, "@odata.type": "#microsoft.graph.group" },
        { id: objectId, "@odata.type": "#microsoft.graph.group" },
      ],
    },
  ];
  await rejects(count.login(), "identity-unavailable");
  const size = identityHarness({ input: { maxGraphResponseBytes: 10 } });
  await rejects(size.login(), "identity-unavailable");
});

test("actual JWS verification rejects an unknown key and metadata cannot redirect protocol requests", async () => {
  const h = identityHarness();
  const attempt = await h.begin();
  h.controls.kid = "unknown-key";
  await rejects(h.identity.completeLogin(attempt), "identity-unavailable");
  for (const metadataOverrides of [
    { issuer: "https://evil.test" },
    { token_endpoint: "https://evil.test/token" },
    { jwks_uri: "https://evil.test/keys" },
  ]) {
    const bad = identityHarness();
    bad.controls.metadataOverrides = metadataOverrides;
    await rejects(bad.identity.beginLogin(), "identity-unavailable");
  }
});

test("production discovery and later OIDC requests round millisecond bounds to safe whole seconds", async () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  try {
    for (const networkTimeoutMs of [1, 999, 1000, 1001, 1999, 30000]) {
      const h = identityHarness({ input: { networkTimeoutMs } });
      const durations = [];
      const requests = [];
      AbortSignal.timeout = (milliseconds) => {
        durations.push(milliseconds);
        return originalTimeout.call(AbortSignal, milliseconds);
      };
      globalThis.fetch = async (url, options) => {
        requests.push(new URL(url).pathname);
        return h.transport(url, options);
      };
      // Exercise the default production discovery/transport and subsequent
      // token/JWKS/client-credentials flows, without a factory injection.
      const production = createEntraIdentity({
        config: h.config,
        store: h.store,
      });
      const attempt = h.callbackFor(
        await production.beginLogin({ returnPath: "/" }),
      );
      assert((await production.completeLogin(attempt)).actor.id);
      assert(
        requests.some((path) =>
          path.endsWith("/.well-known/openid-configuration"),
        ),
      );
      assert(requests.some((path) => path.endsWith("/token")));
      assert(requests.some((path) => path.endsWith("/keys")));
      assert(durations.length >= 3);
      assert(
        durations.every(
          (value) => value === Math.ceil(networkTimeoutMs / 1000) * 1000,
        ),
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    AbortSignal.timeout = originalTimeout;
  }
  assert.equal(globalThis.fetch, originalFetch);
  assert.equal(AbortSignal.timeout, originalTimeout);
});

test("principal inspection is a narrow, fail-closed view of the identity's own directory", async () => {
  const h = identityHarness();
  const config = h.config;
  const factory = () =>
    oidc.discovery(
      new URL(config.issuer),
      config.clientId,
      {
        client_secret: config.clientSecret,
        id_token_signed_response_alg: "RS256",
      },
      oidc.ClientSecretPost(config.clientSecret),
      { [oidc.customFetch]: h.transport },
    );
  // No prebuilt directory: the identity builds its own over the Graph seam.
  const identity = createEntraIdentity({
    config,
    store: h.store,
    clock: h.store.clock,
    oidcConfigurationFactory: factory,
    directoryFetch: h.transport,
  });
  const principals = identity.principals;
  assert.ok(Object.isFrozen(principals));
  assert.deepEqual(Object.keys(principals).sort(), [
    "inspect",
    "inspectGroup",
    "member",
    "operationBudget",
    "operationTimeoutMs",
    "search",
    "searchMembers",
  ]);
  assert.equal(principals.operationTimeoutMs, config.networkTimeoutMs);
  const reads = h.controls.graphReads;
  const evidence = await principals.inspect(
    objectId,
    principals.operationBudget(),
  );
  assert.equal(evidence.objectId, objectId);
  assert.deepEqual(evidence.groupIds, [groupId]);
  assert.ok(h.controls.graphReads > reads, "Graph went through the seam");
  // Same definitive loss and outage semantics as sign-in.
  h.controls.user = { ...h.controls.user, userType: "Guest" };
  await rejects(principals.inspect(objectId), "authentication-required");
  h.controls.user = { ...h.controls.user, userType: "Member" };
  h.controls.userStatus = 500;
  await rejects(principals.inspect(objectId), "identity-unavailable");
  delete h.controls.userStatus;
  // Group read and search stay disabled without explicit configuration.
  await rejects(principals.inspectGroup(groupId), "identity-unavailable");
  await rejects(principals.search({ query: "Te" }), "identity-unavailable");
  // Routes see the transport adapter only: no directory or principal view.
  const adapter = identityAdapter(identity, config);
  for (const key of ["principals", "directory", "inspect", "search"])
    assert.equal(key in adapter, false, key);
});

test("principalInspection converts unexpected failures and missing operations to 503", async () => {
  const leaky = principalInspection({
    inspect: async () => {
      throw new Error("SELECT secret FROM graph");
    },
    inspectGroup: () => {
      throw new TypeError("sync failure");
    },
    ready: async () => true,
    config: { clientSecret: "never" },
  });
  assert.deepEqual(Object.keys(leaky).sort(), [
    "inspect",
    "inspectGroup",
    "member",
    "search",
    "searchMembers",
  ]);
  for (const call of [
    () => leaky.inspect(objectId),
    () => leaky.inspectGroup(groupId),
    () => leaky.search({ query: "x" }),
    () => leaky.member(objectId),
    () => leaky.searchMembers({ query: "x", limit: 1 }),
  ]) {
    const error = await call().catch((e) => e);
    assert.equal(error.code, "identity-unavailable");
    assert.doesNotMatch(String(error.message), /secret|SELECT|sync/);
  }
  const missing = principalInspection(undefined);
  await rejects(missing.inspect(objectId), "identity-unavailable");
});
