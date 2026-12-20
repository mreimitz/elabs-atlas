import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { betterAuth } from "better-auth";
import { createAdapterFactory } from "better-auth/adapters";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  SCIM_BASE_PATH,
  SCIM_CONNECTION_ID,
  SCIM_ENDPOINTS,
  SCIM_MAX_BODY_BYTES,
  SCIM_SCOPES,
  createScimMount,
  createScimFailedAuthLimiter,
  createScimRateLimiter,
  currentScimTokenId,
  hashProvisioningSecret,
  scimEndpoint,
  scimPeerKey,
  scimPluginOptions,
  scimRequestContext,
  supportsNativeScimTransactions,
} from "../../server/managed/identity-port/scim.mjs";

// DG-400 S1 D3: Atlas's SCIM adapter in front of `@better-auth/scim` 1.7.29
// (docs/managed-platform-contract.md, "SCIM provisioning"). Unit tests only:
// no Docker, no database, no network. The token lookup is injected.

const ORIGIN = "https://atlas.example.test";
const secretOf = () => `atlas-scim-${randomBytes(32).toString("base64url")}`;
const SECRET = secretOf();
const HASH = hashProvisioningSecret(SECRET);
const TOKEN_ID = "6f1c1d8e-4d0a-4c55-9d1e-2c7f0d9b1a01";
const SCIM_ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
const REQUEST_ID = "req-7d1f0c2a";
const activeRow = (overrides = {}) => ({
  id: TOKEN_ID,
  secretHash: HASH,
  expiresAt: null,
  revokedAt: null,
  ...overrides,
});

/** An engine adapter as better-auth builds it, with or without transactions. */
function engineAdapter(transaction) {
  const factory = createAdapterFactory({
    config: { adapterId: "scim-unit", transaction },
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
  return factory({});
}
const NATIVE = engineAdapter(async (callback) => callback(null));

function fakeReq({
  method = "GET",
  path = `${SCIM_BASE_PATH}/Users`,
  headers = {},
  body,
  chunks,
  distinct,
  remoteAddress,
}) {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const parts = chunks ?? (body === undefined ? [] : [Buffer.from(body)]);
  const read = { bytes: 0 };
  return {
    method,
    url: path,
    headers: lower,
    ...(remoteAddress === undefined ? {} : { socket: { remoteAddress } }),
    headersDistinct:
      distinct ??
      Object.fromEntries(
        Object.entries(lower).map(([name, value]) => [name, [value]]),
      ),
    read,
    async *[Symbol.asyncIterator]() {
      for (const part of parts) {
        read.bytes += part.length;
        yield part;
      }
    },
  };
}

function fakeRes() {
  return {
    status: null,
    headers: null,
    body: "",
    headersSent: false,
    writableEnded: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = Object.fromEntries(
        Object.entries(headers).map(([name, value]) => [
          name.toLowerCase(),
          value,
        ]),
      );
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += Buffer.from(chunk).toString();
      this.writableEnded = true;
    },
    destroy() {
      this.destroyed = true;
    },
  };
}

const okAnswer = (status = 200) =>
  new Response(
    JSON.stringify({ schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"] }),
    { status, headers: { "content-type": "application/scim+json" } },
  );

/** A mount over a fake engine; records lookups, engine calls and log lines. */
function setup({
  lookup = async ({ secretHash }) =>
    secretHash.equals(HASH) ? activeRow() : null,
  engine = async () => okAnswer(),
  adapter = NATIVE,
  clock = { now: 1_800_000_000_000 },
} = {}) {
  const lookups = [];
  const engineCalls = [];
  const logs = [];
  const mount = createScimMount({
    adapter,
    lookupToken: async (query) => {
      lookups.push(query);
      return lookup(query);
    },
    engineHandle: async (request) => {
      engineCalls.push({
        request,
        tokenId: currentScimTokenId(),
        body: request.body ? await request.clone().text() : null,
      });
      return engine(request);
    },
    origin: ORIGIN,
    log: (entry) => logs.push(entry),
    now: () => clock.now,
  });
  async function send(options) {
    const res = fakeRes();
    const req = fakeReq(options);
    const handled = await mount.handle({ req, res });
    return { handled, res, req, json: res.body ? JSON.parse(res.body) : null };
  }
  return { mount, lookups, engineCalls, logs, send, clock };
}

const auth = (secret = SECRET) => ({ authorization: `Bearer ${secret}` });
const writeHeaders = (extra = {}) => ({
  ...auth(),
  "content-type": "application/scim+json",
  ...extra,
});

/** A SCIM error answer: exact body keys, media type, no token or Atlas code. */
function assertScimError(res, status) {
  assert.equal(res.status, status);
  assert.equal(res.headers["content-type"], "application/scim+json");
  const body = JSON.parse(res.body);
  assert.deepEqual(body.schemas, [SCIM_ERROR]);
  assert.equal(body.status, String(status));
  for (const key of Object.keys(body))
    assert.ok(
      ["schemas", "status", "scimType", "detail"].includes(key),
      `unexpected key ${key}`,
    );
  for (const forbidden of [
    SECRET,
    HASH.toString("hex"),
    HASH.toString("base64"),
    TOKEN_ID,
    REQUEST_ID,
    "requestId",
    "code",
    "not-found",
    "authentication-required",
    "request-too-large",
    "csrf-invalid",
    "service-unavailable",
    "atlas_",
  ])
    assert.ok(!res.body.includes(forbidden), `body carries ${forbidden}`);
  if (status === 401)
    assert.equal(res.headers["www-authenticate"], 'Bearer realm="SCIM"');
  return body;
}

const concrete = (endpoint) => {
  const [method, path] = endpoint.split(" ");
  const id = path.startsWith("/Schemas")
    ? "urn:ietf:params:scim:schemas:core:2.0:User"
    : path.startsWith("/ResourceTypes")
      ? "User"
      : "0b6f8a5e-2b1c-4a7e-9f3d-5c1e2d3f4a5b";
  return { method, path: `${SCIM_BASE_PATH}${path.replace("{id}", id)}` };
};

test("the allowlist is exactly the contract's 17 endpoints", () => {
  assert.equal(SCIM_ENDPOINTS.length, 17);
  assert.equal(new Set(SCIM_ENDPOINTS).size, 17);
  assert.deepEqual([...SCIM_ENDPOINTS].sort(), [
    "DELETE /Groups/{id}",
    "DELETE /Users/{id}",
    "GET /Groups",
    "GET /Groups/{id}",
    "GET /ResourceTypes",
    "GET /ResourceTypes/{id}",
    "GET /Schemas",
    "GET /Schemas/{id}",
    "GET /ServiceProviderConfig",
    "GET /Users",
    "GET /Users/{id}",
    "PATCH /Groups/{id}",
    "PATCH /Users/{id}",
    "POST /Groups",
    "POST /Users",
    "PUT /Groups/{id}",
    "PUT /Users/{id}",
  ]);
});

test("each of the 17 allowed endpoints reaches the engine, discovery reads included, after the token check", async () => {
  for (const endpoint of SCIM_ENDPOINTS) {
    const { method, path } = concrete(endpoint);
    assert.equal(scimEndpoint(method, path), endpoint, endpoint);
    const write = ["POST", "PUT", "PATCH"].includes(method);
    const { send, engineCalls, lookups } = setup();
    const { handled, res } = await send({
      method,
      path,
      headers: write ? writeHeaders() : auth(),
      ...(write ? { body: "{}" } : {}),
    });
    assert.equal(handled, true);
    assert.equal(res.status, 200, endpoint);
    assert.equal(lookups.length, 1, endpoint);
    assert.equal(engineCalls.length, 1, endpoint);
    assert.equal(engineCalls[0].request.method, method);
    assert.equal(new URL(engineCalls[0].request.url).pathname, path);
  }
});

test("a discovery read without a token is 401: the adapter authenticates what the plugin leaves open", async () => {
  for (const path of [
    "/ServiceProviderConfig",
    "/Schemas",
    "/ResourceTypes",
    "/ResourceTypes/User",
  ]) {
    const { send, engineCalls } = setup();
    const { res } = await send({ path: `${SCIM_BASE_PATH}${path}` });
    assertScimError(res, 401);
    assert.equal(engineCalls.length, 0);
  }
});

test("near-miss paths and methods are 404 with the SCIM error body, before any other check", async () => {
  const misses = [
    ["GET", ""],
    ["GET", "/"],
    ["GET", "/Users/"],
    ["GET", "/users"],
    ["PUT", "/Users"],
    ["DELETE", "/Users"],
    ["POST", "/Users/0b6f8a5e"],
    ["HEAD", "/Users"],
    ["OPTIONS", "/Users"],
    ["GET", "/Users/a/b"],
    ["GET", "/Users/.search"],
    ["POST", "/.search"],
    ["POST", "/Users/.search"],
    ["POST", "/Bulk"],
    ["GET", "/Me"],
    ["GET", "/ServiceProviderConfigs"],
    ["GET", "/ServiceProviderConfig/x"],
    ["POST", "/Schemas"],
    ["GET", "/Users/a%2Fb"],
    ["GET", "/Users/%2e%2e"],
    ["GET", "//Users"],
    ["POST", "/connections"],
    ["POST", "/decommission-connection"],
  ];
  for (const [method, suffix] of misses) {
    const { send, lookups, engineCalls } = setup();
    const { handled, res } = await send({
      method,
      path: `${SCIM_BASE_PATH}${suffix}`,
      // Everything else would fail too: the allowlist answers first.
      headers: { ...writeHeaders(), cookie: "a=b", "content-length": "999999" },
    });
    assert.equal(handled, true, `${method} ${suffix}`);
    assertScimError(res, 404);
    assert.equal(lookups.length, 0, `${method} ${suffix}`);
    assert.equal(engineCalls.length, 0, `${method} ${suffix}`);
  }
});

test("a path outside the base is not the adapter's", async () => {
  for (const path of [
    "/api/identity/better-auth/scim/v1/Users",
    "/api/identity/better-auth/scim/v2x/Users",
    "/api/identity/better-auth/sign-in/sso",
    "/scim/v2/Users",
  ]) {
    const { send, engineCalls } = setup();
    const { handled, res } = await send({ path, headers: auth() });
    assert.equal(handled, false, path);
    assert.equal(res.status, null);
    assert.equal(engineCalls.length, 0);
  }
});

test("a Cookie header is 403, after the allowlist and before the body and the token", async () => {
  const { send, lookups, engineCalls } = setup();
  const { res, req } = await send({
    method: "POST",
    headers: { ...writeHeaders(), cookie: "atlas-engine.session_token=x" },
    body: "x".repeat(SCIM_MAX_BODY_BYTES + 1),
  });
  assertScimError(res, 403);
  assert.equal(req.read.bytes, 0, "the body is not read");
  assert.equal(lookups.length, 0);
  assert.equal(engineCalls.length, 0);
  // An empty Cookie header is still a Cookie header.
  const empty = await setup().send({ headers: { ...auth(), cookie: "" } });
  assertScimError(empty.res, 403);
});

test("a body over 262144 bytes is 413, declared or streamed, before the token check", async () => {
  // Declared, and without any Authorization: 413, not 401.
  const declared = setup();
  const one = await declared.send({
    method: "POST",
    headers: {
      "content-type": "application/scim+json",
      "content-length": String(SCIM_MAX_BODY_BYTES + 1),
    },
    chunks: [Buffer.alloc(16)],
  });
  assertScimError(one.res, 413);
  assert.equal(one.req.read.bytes, 0, "a declared length is refused unread");
  assert.equal(declared.lookups.length, 0);
  // Streamed without a declared length, with an `atlas_` key: still 413.
  const streamed = setup();
  const two = await streamed.send({
    method: "PATCH",
    path: `${SCIM_BASE_PATH}/Users/abc`,
    headers: {
      authorization: "Bearer atlas_0123456789",
      "content-type": "application/scim+json",
    },
    chunks: [
      Buffer.alloc(SCIM_MAX_BODY_BYTES / 2),
      Buffer.alloc(SCIM_MAX_BODY_BYTES / 2),
      Buffer.alloc(1),
    ],
  });
  assertScimError(two.res, 413);
  assert.equal(streamed.lookups.length, 0);
  assert.equal(streamed.engineCalls.length, 0);
  // Exactly the limit passes, and the engine gets those bytes.
  const exact = setup();
  const body = `{"a":"${"x".repeat(SCIM_MAX_BODY_BYTES - 8)}"}`;
  assert.equal(Buffer.byteLength(body), SCIM_MAX_BODY_BYTES);
  const three = await exact.send({
    method: "POST",
    headers: writeHeaders({ "content-length": String(SCIM_MAX_BODY_BYTES) }),
    body,
  });
  assert.equal(three.res.status, 200);
  assert.equal(exact.engineCalls[0].body, body);
});

test("a missing, malformed or personal-API-key bearer is 401 and never looked up", async () => {
  const cases = [
    {},
    { authorization: "" },
    { authorization: "Bearer" },
    { authorization: "Bearer " },
    { authorization: `Basic ${SECRET}` },
    { authorization: `Bearer ${SECRET} extra` },
    { authorization: `Bearer  ${SECRET}` },
    { authorization: `Token ${SECRET}` },
    { authorization: "Bearer atlas_AbCdEf0123456789AbCdEf0123456789AbCdEf01" },
    { authorization: `Bearer atlas_${SECRET.slice(11)}` },
    { authorization: `Bearer atlas-scimx${SECRET.slice(11)}` },
    { authorization: `Bearer ATLAS-SCIM-${SECRET.slice(11)}` },
    { authorization: `Bearer ${SECRET.slice(0, -1)}` },
    { authorization: `Bearer ${SECRET}A` },
    { authorization: `Bearer ${SECRET.slice(0, -1)}=` },
    { authorization: `Bearer ${SECRET.slice(0, -1)}+` },
  ];
  for (const headers of cases) {
    const { send, lookups, engineCalls } = setup();
    const { res } = await send({ headers });
    assertScimError(res, 401);
    assert.equal(lookups.length, 0, JSON.stringify(headers));
    assert.equal(engineCalls.length, 0);
  }
  // Two Authorization headers are ambiguous: 401, no lookup.
  const twice = setup();
  const { res } = await twice.send({
    headers: auth(),
    distinct: { authorization: [`Bearer ${SECRET}`, `Bearer ${secretOf()}`] },
  });
  assertScimError(res, 401);
  assert.equal(twice.lookups.length, 0);
});

test("the token is hashed, looked up and compared: unknown, wrong, revoked and expired are 401", async () => {
  const other = secretOf();
  const clock = { now: 1_800_000_000_000 };
  const cases = [
    ["unknown", async () => null, SECRET],
    // A lookup that matched on the prefix only: the hash compare decides.
    ["wrong secret, same row", async () => activeRow(), other],
    [
      "wrong secret, same prefix",
      async () => activeRow(),
      `${SECRET.slice(0, 17)}${other.slice(17)}`,
    ],
    [
      "stored hash of another length",
      async () => activeRow({ secretHash: HASH.subarray(0, 31) }),
      SECRET,
    ],
    [
      "stored hash unreadable",
      async () => activeRow({ secretHash: "not-a-hash" }),
      SECRET,
    ],
    [
      "revoked",
      async () => activeRow({ revokedAt: new Date(clock.now - 1) }),
      SECRET,
    ],
    [
      "expired",
      async () => activeRow({ expiresAt: new Date(clock.now - 1) }),
      SECRET,
    ],
    [
      "expiring now",
      async () => activeRow({ expiresAt: new Date(clock.now) }),
      SECRET,
    ],
    ["expiry unreadable", async () => activeRow({ expiresAt: "soon" }), SECRET],
    ["row without ID", async () => activeRow({ id: "" }), SECRET],
  ];
  for (const [name, lookup, secret] of cases) {
    const { send, lookups, engineCalls, logs } = setup({ lookup, clock });
    const { res } = await send({ headers: auth(secret) });
    assertScimError(res, 401);
    assert.equal(lookups.length, 1, name);
    assert.deepEqual(
      lookups[0].secretHash,
      createHash("sha256").update(secret).digest(),
      name,
    );
    assert.equal(lookups[0].prefix, secret.slice(0, 17), name);
    assert.equal(engineCalls.length, 0, name);
    assert.equal(logs.at(-1).tokenId, null, name);
  }
  // Not yet expired, stored hash as hex: accepted.
  const { send } = setup({
    lookup: async () =>
      activeRow({
        secretHash: HASH.toString("hex"),
        expiresAt: new Date(clock.now + 1).toISOString(),
      }),
    clock,
  });
  assert.equal((await send({ headers: auth() })).res.status, 200);
});

test("a failing token lookup is 503 with the SCIM error body and reaches no engine", async () => {
  const { send, engineCalls } = setup({
    lookup: async () => {
      throw new Error(`connection refused for ${SECRET}`);
    },
  });
  const { res } = await send({ headers: auth() });
  assertScimError(res, 503);
  assert.equal(engineCalls.length, 0);
});

test("a write needs application/scim+json or application/json (415), checked after the token", async () => {
  for (const type of [
    undefined,
    "text/plain",
    "application/x-www-form-urlencoded",
    "multipart/form-data",
    "application/jsonx",
  ]) {
    const { send, engineCalls } = setup();
    const headers = { ...auth() };
    if (type) headers["content-type"] = type;
    const { res } = await send({ method: "POST", headers, body: "{}" });
    assertScimError(res, 415);
    assert.equal(engineCalls.length, 0);
  }
  // Without a valid token the same request is 401, not 415.
  const anonymous = await setup().send({
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "{}",
  });
  assertScimError(anonymous.res, 401);
  for (const type of [
    "application/scim+json",
    "application/json",
    "Application/SCIM+JSON; charset=utf-8",
  ]) {
    const { send, engineCalls } = setup();
    const { res } = await send({
      method: "PUT",
      path: `${SCIM_BASE_PATH}/Groups/g1`,
      headers: { ...auth(), "content-type": type },
      body: "{}",
    });
    assert.equal(res.status, 200, type);
    assert.equal(engineCalls[0].request.headers.get("content-type"), type);
  }
  // A read and a delete need no content type.
  const del = await setup().send({
    method: "DELETE",
    path: `${SCIM_BASE_PATH}/Users/u1`,
    headers: auth(),
  });
  assert.equal(del.res.status, 200);
});

test("the 1201st request in a minute is 429 with Retry-After; the limit slides and counts only verified requests", async () => {
  const clock = { now: 1_800_000_000_000 };
  const { send, engineCalls } = setup({ clock });
  // Unauthenticated requests spend none of the directory's budget.
  for (let index = 0; index < 50; index += 1)
    assertScimError((await send({})).res, 401);
  for (let index = 0; index < 1200; index += 1) {
    const { res } = await send({ headers: auth() });
    assert.equal(res.status, 200, `request ${index + 1}`);
    clock.now += 10; // 1200 requests over 12 seconds
  }
  const refused = await send({ headers: auth() });
  const body = assertScimError(refused.res, 429);
  assert.equal(body.status, "429");
  // The oldest accepted request left at t0; the window frees at t0 + 60 s.
  assert.equal(refused.res.headers["retry-after"], "48");
  assert.equal(engineCalls.length, 1200);
  // Just before the window frees: still refused; at the boundary: allowed.
  clock.now = 1_800_000_000_000 + 59_999;
  assertScimError((await send({ headers: auth() })).res, 429);
  clock.now = 1_800_000_000_000 + 60_000;
  assert.equal((await send({ headers: auth() })).res.status, 200);
  assertScimError((await send({ headers: auth() })).res, 429);
});

test("the rate limiter alone: a sliding window of max requests, Retry-After at least one second", () => {
  const clock = { now: 0 };
  const limiter = createScimRateLimiter({
    max: 3,
    windowMs: 60_000,
    now: () => clock.now,
  });
  assert.equal(limiter.take().allowed, true);
  clock.now = 30_000;
  assert.equal(limiter.take().allowed, true);
  assert.equal(limiter.take().allowed, true);
  assert.deepEqual(limiter.take(), { allowed: false, retryAfterSeconds: 30 });
  clock.now = 59_999;
  assert.deepEqual(limiter.take(), { allowed: false, retryAfterSeconds: 1 });
  clock.now = 60_000;
  assert.equal(limiter.take().allowed, true);
  assert.equal(limiter.take().allowed, false);
});

test("DG-621: the 21st failed token check from one peer in a minute is 429 with Retry-After and no lookup; other peers are counted apart", async () => {
  const t0 = 1_800_000_000_000;
  const clock = { now: t0 };
  const { send, lookups, engineCalls } = setup({ clock });
  const from = (remoteAddress, secret = SECRET) => ({
    headers: auth(secret),
    remoteAddress,
  });
  for (let index = 0; index < 20; index += 1) {
    assertScimError((await send(from("198.51.100.7", secretOf()))).res, 401);
    clock.now += 1000;
  }
  assert.equal(lookups.length, 20);
  // The 21st, 20 s after the first failure: refused before the lookup.
  const refused = await send(from("198.51.100.7", secretOf()));
  assert.equal(assertScimError(refused.res, 429).status, "429");
  assert.equal(refused.res.headers["retry-after"], "40");
  assert.equal(lookups.length, 20, "a blocked peer reaches no lookup");
  // The peer's valid token waits too: the check comes before the lookup.
  assertScimError((await send(from("198.51.100.7"))).res, 429);
  // A missing bearer is still 401: refused by its shape, never counted.
  assertScimError((await send({ remoteAddress: "198.51.100.7" })).res, 401);
  // Another peer is counted apart, its wrong and its valid token alike.
  assertScimError((await send(from("203.0.113.9", secretOf()))).res, 401);
  assert.equal((await send(from("203.0.113.9"))).res.status, 200);
  assert.equal(engineCalls.length, 1);
  // Once the first failure is a minute old the peer may try once more.
  clock.now = t0 + 60_000;
  assert.equal((await send(from("198.51.100.7"))).res.status, 200);
  assert.equal(lookups.length, 23);
});

test("DG-621: the failed-authentication limiter alone slides per peer and forgets the oldest peer at its cap", () => {
  const clock = { now: 0 };
  const limiter = createScimFailedAuthLimiter({
    max: 2,
    windowMs: 60_000,
    peers: 2,
    now: () => clock.now,
  });
  limiter.fail("a");
  clock.now = 30_000;
  limiter.fail("a");
  assert.deepEqual(limiter.check("a"), {
    allowed: false,
    retryAfterSeconds: 30,
  });
  assert.deepEqual(limiter.check("b"), { allowed: true });
  clock.now = 60_000;
  assert.deepEqual(limiter.check("a"), { allowed: true });
  limiter.fail("a");
  assert.equal(limiter.check("a").allowed, false);
  limiter.fail("b");
  limiter.fail("c");
  assert.equal(limiter.size, 2, "at most two peers are remembered");
  assert.deepEqual(limiter.check("a"), { allowed: true }, "a was forgotten");
});

test("DG-621: the peer is the TCP peer, never a forwarded header", () => {
  assert.equal(
    scimPeerKey({
      socket: { remoteAddress: "203.0.113.9" },
      headers: { "x-forwarded-for": "192.0.2.1" },
    }),
    "203.0.113.9",
  );
  assert.equal(
    scimPeerKey({ headers: { "x-forwarded-for": "192.0.2.1" } }),
    "unknown",
  );
});

test("refusal order: allowlist, Cookie, body, bearer shape, token, media type, rate", async () => {
  const big = { "content-length": String(SCIM_MAX_BODY_BYTES + 1) };
  const order = [
    // [expected, request]: each request also fails every later check.
    [
      404,
      {
        method: "POST",
        path: `${SCIM_BASE_PATH}/Bulk`,
        headers: { cookie: "a=b", ...big, "content-type": "text/plain" },
      },
    ],
    [
      403,
      {
        method: "POST",
        headers: { cookie: "a=b", ...big, "content-type": "text/plain" },
      },
    ],
    [
      413,
      {
        method: "POST",
        headers: {
          ...big,
          authorization: "Bearer atlas_x",
          "content-type": "text/plain",
        },
      },
    ],
    [
      401,
      {
        method: "POST",
        headers: {
          authorization: "Bearer atlas_x",
          "content-type": "text/plain",
        },
        body: "{}",
      },
    ],
    [
      401,
      {
        method: "POST",
        headers: { ...auth(secretOf()), "content-type": "text/plain" },
        body: "{}",
      },
    ],
    [
      415,
      {
        method: "POST",
        headers: { ...auth(), "content-type": "text/plain" },
        body: "{}",
      },
    ],
  ];
  for (const [status, request] of order) {
    const { send } = setup();
    const { res } = await send(request);
    assertScimError(res, status);
  }
});

test("the engine gets only the bearer, Accept and a write's Content-Type, on the configured origin", async () => {
  const { send, engineCalls } = setup();
  await send({
    method: "PATCH",
    path: `${SCIM_BASE_PATH}/Users/u1?attributes=userName`,
    headers: {
      ...writeHeaders(),
      host: "evil.example.test",
      origin: "https://evil.example.test",
      "x-forwarded-for": "203.0.113.9",
      "x-request-id": REQUEST_ID,
    },
    body: '{"Operations":[]}',
  });
  const { request, body } = engineCalls[0];
  assert.equal(
    request.url,
    `${ORIGIN}${SCIM_BASE_PATH}/Users/u1?attributes=userName`,
  );
  assert.deepEqual([...request.headers.keys()].sort(), [
    "accept",
    "authorization",
    "content-type",
  ]);
  assert.equal(request.headers.get("authorization"), `Bearer ${SECRET}`);
  assert.equal(body, '{"Operations":[]}');
  // A read forwards no body and no content type.
  const read = setup();
  await read.send({ headers: { ...auth(), "content-type": "text/plain" } });
  assert.equal(read.engineCalls[0].body, null);
  assert.equal(read.engineCalls[0].request.headers.has("content-type"), false);
});

test("the engine's answer: SCIM bodies pass, other errors become the SCIM error body, cookies never pass", async () => {
  const scimConflict = setup({
    engine: async () =>
      new Response(
        JSON.stringify({
          schemas: [SCIM_ERROR],
          status: "409",
          scimType: "uniqueness",
        }),
        {
          status: 409,
          headers: {
            "content-type": "application/scim+json",
            "set-cookie": "a=b",
          },
        },
      ),
  });
  const conflict = await scimConflict.send({
    method: "POST",
    headers: writeHeaders(),
    body: "{}",
  });
  assert.equal(conflict.res.status, 409);
  assert.equal(conflict.json.scimType, "uniqueness");
  assert.equal(conflict.res.headers["set-cookie"], undefined);
  const created = await setup({
    engine: async () =>
      new Response("{}", {
        status: 201,
        headers: {
          "content-type": "application/scim+json",
          location: `${ORIGIN}${SCIM_BASE_PATH}/Users/u1`,
          "set-cookie": "a=b",
          "x-internal": "1",
        },
      }),
  }).send({ method: "POST", headers: writeHeaders(), body: "{}" });
  assert.equal(created.res.status, 201);
  assert.equal(
    created.res.headers.location,
    `${ORIGIN}${SCIM_BASE_PATH}/Users/u1`,
  );
  assert.equal(created.res.headers["set-cookie"], undefined);
  assert.equal(created.res.headers["x-internal"], undefined);
  assert.equal(created.res.headers["cache-control"], "no-store");
  const deleted = await setup({
    engine: async () => new Response(null, { status: 204 }),
  }).send({
    method: "DELETE",
    path: `${SCIM_BASE_PATH}/Users/u1`,
    headers: auth(),
  });
  assert.equal(deleted.res.status, 204);
  assert.equal(deleted.res.body, "");
  // A plain engine error (not the plugin's SCIM answer) is replaced.
  const plain = await setup({
    engine: async () =>
      new Response(
        JSON.stringify({
          code: "INTERNAL_SERVER_ERROR",
          requestId: REQUEST_ID,
        }),
        { status: 500, headers: { "content-type": "application/json" } },
      ),
  }).send({ headers: auth() });
  assertScimError(plain.res, 500);
  // An engine that throws: 500 with the SCIM error body.
  const thrown = await setup({
    engine: async () => {
      throw new Error(`boom ${SECRET}`);
    },
  }).send({ headers: auth() });
  assertScimError(thrown.res, 500);
});

test("the verified token ID is in the async context only inside the request", async () => {
  assert.equal(scimRequestContext.getStore(), undefined);
  assert.throws(() => currentScimTokenId(), /No verified SCIM request/);
  const otherSecret = secretOf();
  const otherHash = hashProvisioningSecret(otherSecret);
  const seen = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const { send } = setup({
    lookup: async ({ secretHash }) =>
      secretHash.equals(HASH)
        ? activeRow()
        : secretHash.equals(otherHash)
          ? activeRow({ id: "second-token", secretHash: otherHash })
          : null,
    engine: async () => {
      await gate;
      seen.push(currentScimTokenId());
      return okAnswer();
    },
  });
  // Two requests interleaved: each sees its own token.
  const first = send({ headers: auth() });
  const second = send({ headers: auth(otherSecret) });
  release();
  await Promise.all([first, second]);
  assert.deepEqual(seen.sort(), ["second-token", TOKEN_ID].sort());
  assert.equal(scimRequestContext.getStore(), undefined);
  assert.throws(() => currentScimTokenId());
  // A refused request never sets it.
  const refused = setup({
    engine: async () => assert.fail("never reached"),
  });
  await refused.send({ headers: auth(secretOf()) });
  assert.throws(() => currentScimTokenId());
});

test("DG-400 S3: the admission audit runs after a success answer only, with the request's changes; its failure is logged, never answered", async () => {
  const runs = [];
  let fail = false;
  const logs = [];
  const projection = {
    async afterCommit(context) {
      runs.push({
        tokenId: context.tokenId,
        changes: [...context.admissionChanges.keys()],
      });
      if (fail) throw new RangeError("audit down");
    },
  };
  const mountWith = (status, change = true) =>
    createScimMount({
      adapter: NATIVE,
      lookupToken: async ({ secretHash }) =>
        secretHash.equals(HASH) ? activeRow() : null,
      engineHandle: async () => {
        if (change)
          scimRequestContext.getStore().admissionChanges.set("user-1", {});
        return okAnswer(status);
      },
      origin: ORIGIN,
      log: (entry) => logs.push(entry),
      now: () => 1_800_000_000_000,
      projection,
    });
  const send = async (mount) => {
    const res = fakeRes();
    await mount.handle({
      req: fakeReq({
        method: "POST",
        headers: writeHeaders(),
        body: "{}",
      }),
      res,
    });
    return res;
  };
  assert.equal((await send(mountWith(201))).status, 201);
  assert.deepEqual(runs, [{ tokenId: TOKEN_ID, changes: ["user-1"] }]);
  // An engine failure (rolled back): no audit.
  assert.equal((await send(mountWith(409))).status, 409);
  assert.equal(runs.length, 1);
  // Nothing changed: no audit.
  assert.equal((await send(mountWith(200, false))).status, 200);
  assert.equal(runs.length, 1);
  // The audit fails: the engine's answer stands, the failure is logged.
  fail = true;
  assert.equal((await send(mountWith(201))).status, 201);
  assert.equal(runs.length, 2);
  const failed = logs.filter(
    (entry) => entry.event === "scim-admission-audit-failed",
  );
  assert.deepEqual(failed, [
    {
      event: "scim-admission-audit-failed",
      tokenId: TOKEN_ID,
      errorClass: "RangeError",
    },
  ]);
  assert.equal(JSON.stringify(logs).includes("audit down"), false);
});

test("DG-617: a successful user or group write records the SCIM write, before the admission audit; reads, refusals and failed writes do not", async () => {
  const order = [];
  const logs = [];
  let fail = false;
  const mountWith = (status) =>
    createScimMount({
      adapter: NATIVE,
      lookupToken: async ({ secretHash }) =>
        secretHash.equals(HASH) ? activeRow() : null,
      engineHandle: async () => {
        scimRequestContext.getStore().admissionChanges.set("user-1", {});
        return status === 204
          ? new Response(null, { status })
          : okAnswer(status);
      },
      origin: ORIGIN,
      log: (entry) => logs.push(entry),
      now: () => 1_800_000_000_000,
      projection: { afterCommit: async () => order.push("audit") },
      recordWrite: async (input) => {
        order.push(["record", input]);
        if (fail) throw new RangeError("record down");
      },
    });
  const send = async (status, { method, path, headers, body }) => {
    const res = fakeRes();
    await mountWith(status).handle({
      req: fakeReq({ method, path, headers, body }),
      res,
    });
    return res.status;
  };
  const write = (method, path) => ({
    method,
    path: `${SCIM_BASE_PATH}${path}`,
    headers: writeHeaders(),
    body: "{}",
  });
  const id = "/0b6f3f0e-8a52-4f4c-9b7e-1d2c3e4f5a6b";
  const recorded = { tokenId: TOKEN_ID };
  // Every successful user or group write: recorded, then audited.
  for (const [method, path, status] of [
    ["POST", "/Users", 201],
    ["PUT", `/Users${id}`, 200],
    ["PATCH", `/Users${id}`, 200],
    ["POST", "/Groups", 201],
    ["PATCH", `/Groups${id}`, 200],
    ["PUT", `/Groups${id}`, 200],
  ]) {
    order.length = 0;
    assert.equal(await send(status, write(method, path)), status);
    assert.deepEqual(
      order,
      [["record", recorded], "audit"],
      `${method} ${path}`,
    );
  }
  for (const path of [`/Users${id}`, `/Groups${id}`]) {
    order.length = 0;
    assert.equal(
      await send(204, {
        method: "DELETE",
        path: `${SCIM_BASE_PATH}${path}`,
        headers: auth(),
      }),
      204,
    );
    assert.deepEqual(order, [["record", recorded], "audit"], `DELETE ${path}`);
  }
  // A read, even a successful one, is no write.
  order.length = 0;
  assert.equal(
    await send(200, {
      method: "GET",
      path: `${SCIM_BASE_PATH}/Users`,
      headers: auth(),
    }),
    200,
  );
  assert.deepEqual(order, ["audit"]);
  // A failed write (the engine rolled it back) records nothing.
  order.length = 0;
  assert.equal(await send(409, write("POST", "/Users")), 409);
  assert.deepEqual(order, []);
  // A refused token never reaches the engine or the record.
  order.length = 0;
  assert.equal(
    await send(201, {
      ...write("POST", "/Users"),
      headers: writeHeaders(auth(secretOf())),
    }),
    401,
  );
  assert.deepEqual(order, []);
  // The record fails: the engine's success stands, the audit still runs,
  // the failure is logged by class only.
  fail = true;
  order.length = 0;
  assert.equal(await send(201, write("POST", "/Users")), 201);
  assert.deepEqual(order, [["record", recorded], "audit"]);
  assert.deepEqual(
    logs.filter((entry) => entry.event === "scim-write-record-failed"),
    [
      {
        event: "scim-write-record-failed",
        tokenId: TOKEN_ID,
        errorClass: "RangeError",
      },
    ],
  );
  assert.equal(JSON.stringify(logs).includes("record down"), false);
});

test("the verifier (second layer) answers the one connection with all four scopes, only for the adapter's token", async () => {
  let row = activeRow({ expiresAt: new Date(Date.now() + 3_600_000) });
  const lookups = [];
  const options = scimPluginOptions({
    lookupToken: async (query) => {
      lookups.push(query);
      return row;
    },
  });
  assert.deepEqual(options.connections, []);
  assert.equal(options.managedConnections, undefined);
  const verify = (token) =>
    options.authentication.verifyBearerToken(
      { token, method: "GET", path: "/scim/v2/Users", headers: new Headers() },
      { database: {} },
    );
  const verified = await scimRequestContext.run({ tokenId: TOKEN_ID }, () =>
    verify(SECRET),
  );
  assert.deepEqual(verified, {
    connection: {
      id: SCIM_CONNECTION_ID,
      provisioningDomainId: SCIM_CONNECTION_ID,
    },
    credentialId: TOKEN_ID,
    scopes: [...SCIM_SCOPES],
    expiresAt: row.expiresAt,
  });
  assert.deepEqual(SCIM_SCOPES, [
    "scim.users.read",
    "scim.users.write",
    "scim.groups.read",
    "scim.groups.write",
  ]);
  // Outside a request the adapter verified: null (the plugin's 401).
  assert.equal(await verify(SECRET), null);
  // Another token than the adapter verified: null.
  assert.equal(
    await scimRequestContext.run({ tokenId: "another" }, () => verify(SECRET)),
    null,
  );
  // Revoked between the two checks: null.
  row = activeRow({ revokedAt: new Date() });
  assert.equal(
    await scimRequestContext.run({ tokenId: TOKEN_ID }, () => verify(SECRET)),
    null,
  );
  // A personal API key shape is never looked up.
  const before = lookups.length;
  assert.equal(
    await scimRequestContext.run({ tokenId: TOKEN_ID }, () =>
      verify("atlas_AbCdEf0123456789"),
    ),
    null,
  );
  assert.equal(lookups.length, before);
  // Injection points for S2 and S3: the identity hooks pass through
  // untouched; the plugin gets the projection's two hooks, never Atlas's
  // own afterCommit (the mount calls that).
  const identity = { reconcileUser: async () => {} };
  const roles = { map: () => [], exists: () => false };
  const projection = {
    roles,
    reconcileUser: async () => {},
    afterCommit: async () => {},
  };
  const filled = scimPluginOptions({
    lookupToken: async () => null,
    identity,
    projection,
  });
  assert.equal(filled.identity, identity);
  assert.deepEqual(Object.keys(filled.projection).sort(), [
    "reconcileUser",
    "roles",
  ]);
  assert.equal(filled.projection.roles, roles);
  assert.equal(filled.projection.reconcileUser, projection.reconcileUser);
});

test("the scim-request log line names method, resource type, status, token ID and duration, never a secret", async () => {
  const clock = { now: 1_800_000_000_000 };
  const { send, logs } = setup({
    clock,
    engine: async () => {
      clock.now += 7;
      return okAnswer(201);
    },
  });
  await send({
    method: "POST",
    path: `${SCIM_BASE_PATH}/Groups`,
    headers: writeHeaders({ "x-request-id": REQUEST_ID }),
    body: '{"displayName":"Alice Example","members":[]}',
  });
  await send({ path: `${SCIM_BASE_PATH}/Schemas`, headers: auth(secretOf()) });
  await send({ path: `${SCIM_BASE_PATH}/Users`, headers: auth() });
  assert.deepEqual(logs, [
    {
      event: "scim-request",
      method: "POST",
      resourceType: "Groups",
      status: 201,
      tokenId: TOKEN_ID,
      durationMs: 7,
    },
    {
      event: "scim-request",
      method: "GET",
      resourceType: "discovery",
      status: 401,
      tokenId: null,
      durationMs: 0,
    },
    {
      event: "scim-request",
      method: "GET",
      resourceType: "Users",
      status: 201,
      tokenId: TOKEN_ID,
      durationMs: 7,
    },
  ]);
  const text = JSON.stringify(logs);
  for (const forbidden of [
    SECRET,
    HASH.toString("hex"),
    "Bearer",
    "Alice",
    REQUEST_ID,
  ])
    assert.ok(!text.includes(forbidden), forbidden);
});

test("native-transaction guard (unit twin of the revert proof): an adapter without native transactions is refused", async () => {
  // better-auth's own factory with `transaction: false`: its transaction
  // method is then only the sequential fallback. (The memory adapter will
  // not do: in 1.7.29 it has a transaction function.)
  const fallback = engineAdapter(false);
  assert.equal(typeof fallback.transaction, "function", "the fallback exists");
  assert.equal(supportsNativeScimTransactions(fallback), false);
  assert.equal(supportsNativeScimTransactions(engineAdapter(undefined)), false);
  assert.equal(supportsNativeScimTransactions(undefined), false);
  assert.equal(supportsNativeScimTransactions(NATIVE), true);

  const { mount, send, lookups, engineCalls, logs } = setup({
    adapter: fallback,
  });
  assert.equal(mount.mounted, false);
  assert.equal(mount.reason, "no-native-transactions");
  assert.equal(mount.plugin, null, "the engine never gets the plugin");
  assert.deepEqual(logs, [
    { event: "scim-unavailable", reason: "no-native-transactions" },
  ]);
  // Writes and reads, with a valid token: 503, nothing reaches the engine.
  for (const endpoint of SCIM_ENDPOINTS) {
    const { method, path } = concrete(endpoint);
    const write = ["POST", "PUT", "PATCH"].includes(method);
    const { handled, res } = await send({
      method,
      path,
      headers: write ? writeHeaders() : auth(),
      ...(write ? { body: "{}" } : {}),
    });
    assert.equal(handled, true);
    assertScimError(res, 503);
  }
  // The allowlist still answers first: any other path under the base is 404.
  for (const [method, suffix] of [
    ["POST", "/Bulk"],
    ["GET", "/Me"],
    ["GET", "/Users/"],
    ["PUT", "/Users"],
    ["GET", ""],
  ]) {
    const { handled, res } = await send({
      method,
      path: `${SCIM_BASE_PATH}${suffix}`,
      headers: auth(),
    });
    assert.equal(handled, true);
    assertScimError(res, 404);
  }
  assert.equal(lookups.length, 0);
  assert.equal(engineCalls.length, 0);
  assert.equal(
    logs.filter((entry) => entry.event === "scim-unavailable").length,
    1,
    "scim-unavailable is logged once",
  );
  // Each request still writes its scim-request line, with no token ID.
  const requests = logs.filter((entry) => entry.event === "scim-request");
  assert.equal(logs.length, 1 + requests.length);
  assert.deepEqual(
    requests.map((entry) => entry.status),
    [...SCIM_ENDPOINTS.map(() => 503), 404, 404, 404, 404, 404],
  );
  for (const entry of requests) {
    assert.equal(entry.tokenId, null);
    assert.deepEqual(Object.keys(entry).sort(), [
      "durationMs",
      "event",
      "method",
      "resourceType",
      "status",
      "tokenId",
    ]);
  }
  // Outside the base it is still not the adapter's.
  assert.equal(
    (await send({ path: "/api/identity/better-auth/sign-in/sso" })).handled,
    false,
  );
});

test("native-transaction guard: an adapter with a transaction function is mounted with the plugin", () => {
  const { mount, logs } = setup({ adapter: NATIVE });
  assert.equal(mount.mounted, true);
  assert.equal(mount.reason, null);
  assert.equal(mount.plugin.id, "scim");
  assert.equal(mount.plugin.version, "1.7.29");
  assert.deepEqual(logs, []);
});

test("through the real plugin in memory: the adapter's token reaches the engine; a request that bypassed the adapter is the plugin's 401", async () => {
  // Both layers (the adapter and the engine's verifier) read through this.
  let rowFor = ({ secretHash }) =>
    secretHash.equals(HASH) ? activeRow() : null;
  const lookupToken = async (query) => rowFor(query);
  const probe = createScimMount({
    adapter: NATIVE,
    lookupToken,
    engineHandle: async () => okAnswer(),
    origin: ORIGIN,
  });
  const db = Object.fromEntries(
    [
      ...Object.keys(probe.plugin.schema),
      "user",
      "session",
      "account",
      "verification",
    ].map((model) => [model, []]),
  );
  const engine = betterAuth({
    baseURL: ORIGIN,
    basePath: "/api/identity/better-auth",
    secret: randomBytes(32).toString("base64url"),
    database: memoryAdapter(db),
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    logger: { disabled: true },
    plugins: [probe.plugin],
  });
  const context = await engine.$context;
  assert.equal(supportsNativeScimTransactions(context.adapter), true);
  const mount = createScimMount({
    adapter: context.adapter,
    lookupToken,
    engineHandle: (request) => engine.handler(request),
    origin: ORIGIN,
  });
  const send = async (options) => {
    const res = fakeRes();
    await mount.handle({ req: fakeReq(options), res });
    return { res, json: JSON.parse(res.body) };
  };
  const config = await send({
    path: `${SCIM_BASE_PATH}/ServiceProviderConfig`,
    headers: auth(),
  });
  assert.equal(config.res.status, 200);
  assert.equal(config.res.headers["content-type"], "application/scim+json");
  assert.equal(config.json.bulk.supported, false);
  const created = await send({
    method: "POST",
    path: `${SCIM_BASE_PATH}/Users`,
    headers: writeHeaders(),
    body: JSON.stringify({
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
      userName: "person@example.test",
      emails: [{ value: "person@example.test", primary: true }],
    }),
  });
  assert.equal(created.res.status, 201);
  assert.equal(created.json.userName, "person@example.test");
  const listed = await send({
    path: `${SCIM_BASE_PATH}/Users`,
    headers: auth(),
  });
  assert.equal(listed.json.totalResults, 1);
  // An unknown user through the adapter: the plugin's 404, a SCIM error.
  const unknown = await send({
    path: `${SCIM_BASE_PATH}/Users/0b6f8a5e-2b1c-4a7e-9f3d-5c1e2d3f4a5b`,
    headers: auth(),
  });
  assertScimError(unknown.res, 404);
  // Revoked between the two layers: the adapter's lookup finds it active,
  // the verifier's finds it revoked, and the plugin answers 401.
  let calls = 0;
  rowFor = () =>
    (calls += 1) === 1 ? activeRow() : activeRow({ revokedAt: new Date() });
  const revoked = await send({
    path: `${SCIM_BASE_PATH}/Users`,
    headers: auth(),
  });
  assert.equal(calls, 2, "both layers looked the token up");
  assertScimError(revoked.res, 401);
  rowFor = ({ secretHash }) => (secretHash.equals(HASH) ? activeRow() : null);
  // The same token straight at the engine, without the adapter's context.
  const bypass = await engine.handler(
    new Request(`${ORIGIN}${SCIM_BASE_PATH}/Users`, {
      headers: { authorization: `Bearer ${SECRET}` },
    }),
  );
  assert.equal(bypass.status, 401);
  assert.equal(bypass.headers.get("www-authenticate"), 'Bearer realm="SCIM"');
});

test("a swallowed error is logged by its class name only, never its message", async () => {
  class LookupFailure extends Error {}
  const failing = setup({
    lookup: async () => {
      throw new LookupFailure(`no row for ${SECRET} at person@example.test`);
    },
  });
  assertScimError((await failing.send({ headers: auth() })).res, 503);
  assert.equal(failing.logs.at(-1).errorClass, "LookupFailure");
  assert.equal(failing.logs.at(-1).status, 503);
  const throwing = setup({
    engine: async () => {
      throw new TypeError(`engine failed on ${SECRET}`);
    },
  });
  assertScimError((await throwing.send({ headers: auth() })).res, 500);
  assert.equal(throwing.logs.at(-1).errorClass, "TypeError");
  assert.equal(throwing.logs.at(-1).tokenId, TOKEN_ID);
  for (const logs of [failing.logs, throwing.logs]) {
    const text = JSON.stringify(logs);
    for (const forbidden of [
      SECRET,
      "person@example.test",
      "no row",
      "failed on",
    ])
      assert.ok(!text.includes(forbidden), forbidden);
  }
  // A request that swallowed nothing has no errorClass.
  const fine = setup();
  await fine.send({ headers: auth() });
  assert.equal(Object.hasOwn(fine.logs.at(-1), "errorClass"), false);
});
