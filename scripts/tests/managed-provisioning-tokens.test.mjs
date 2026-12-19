// DG-400 S1 (deliverable D2): the SCIM provisioning token services, their
// lookup and their three administration routes, over an in-memory store with
// the repository's contract. The administration decision is the real one;
// only the session check is a seam. The PostgreSQL suite
// (scripts/integration/managed-administration.test.mjs) covers the real
// repository, the transaction and the audit rows.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  ADMIN_BODY_BYTES,
  adminAdapter,
  adminRoutes,
} from "../../server/managed/routes/admin.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { ADMINISTRATION_ACTIONS } from "../../server/managed/policy.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import {
  hashProvisioningSecret,
  verifyProvisioningSecret,
} from "../../server/managed/identity-port/scim.mjs";
import {
  ADMIN_PROVISIONING_ACTION,
  createProvisioningTokenLookup,
  createProvisioningTokenServices,
  PROVISIONING_TOKEN_LIMIT,
  provisioningTokenRequest,
} from "../../server/managed/provisioning-tokens.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const TENANT = "00000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-12-19T09:00:00Z");
const DAY = 86_400_000;
const SECRET_SHAPE = /^atlas-scim-[A-Za-z0-9_-]{43}$/;
const UNKNOWN = "00000000-0000-4000-8000-00000000ffff";

const actorOf = (id, objectId) => ({
  id,
  tenantId: TENANT,
  objectId,
  sessionId: objectId,
  eligible: true,
  complete: true,
  identityVersion: "1",
  sessionVersion: "1",
  groupIds: [],
  verifiedAt: NOW - 1000,
  expiresAt: NOW + 3_600_000,
});
const ADMIN = actorOf(
  "00000000-0000-4000-8000-0000000000a1",
  "00000000-0000-4000-8000-0000000000b1",
);
const EMPLOYEE = actorOf(
  "00000000-0000-4000-8000-0000000000a2",
  "00000000-0000-4000-8000-0000000000b2",
);
const SUBJECTS = new Map(
  [ADMIN, EMPLOYEE].map((actor) => [
    actor.id,
    {
      id: actor.id,
      tenantId: TENANT,
      objectId: actor.objectId,
      suspendedAt: null,
      atlasAdministrator: actor === ADMIN,
    },
  ]),
);
const subjectOf = async (id) => SUBJECTS.get(id) ?? null;

const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const ajv = new Ajv2020({ strict: false, allErrors: true });
ajv.addSchema(contract, "managed-api");
const model = (name) =>
  ajv.getSchema(`managed-api#/components/schemas/${name}`);
function conforms(name, value) {
  const check = model(name);
  assert.equal(check(value), true, `${name}: ${JSON.stringify(check.errors)}`);
}

/**
 * An in-memory store whose `provisioningTokens` keeps the repository's
 * contract (server/managed/repositories/provisioning-tokens.mjs). `calls`
 * records every repository call; `mutations` counts rows written (token,
 * revocation, last use, audit), so "nothing written" is exact.
 */
function fakeStore() {
  const db = {
    tokens: [],
    audit: [],
    calls: [],
    mutations: 0,
    transactions: 0,
    reads: 0,
  };
  const live = (row, now) => row.revokedAt === null && row.expiresAt > now;
  const publicRow = (row) => ({
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
  });
  const tx = (writable) => {
    const mutate = () => {
      if (!writable) throw new Error("read-only transaction");
      db.mutations += 1;
    };
    const call = (name, input) => db.calls.push([name, input]);
    return {
      policyEpoch: 1,
      canWrite: () => true,
      write() {},
      subjects: { get: subjectOf },
      readModels: {
        subjects: { get: async ({ id }) => subjectOf(id) },
        withMetadataBudget: () => ({
          subjects: { get: async ({ id }) => subjectOf(id) },
        }),
      },
      provisioningTokens: {
        async listActive({ tenantId, now }) {
          call("listActive", { tenantId, now });
          return db.tokens
            .filter((row) => row.tenantId === tenantId && live(row, now))
            .sort((a, b) => b.createdAt - a.createdAt)
            .map(publicRow);
        },
        async lockTenant({ tenantId }) {
          if (!writable) throw new Error("read-only transaction");
          call("lockTenant", { tenantId });
        },
        async countActive({ tenantId, now }) {
          call("countActive", { tenantId, now });
          return db.tokens.filter(
            (row) => row.tenantId === tenantId && live(row, now),
          ).length;
        },
        async create(input) {
          call("create", input);
          mutate();
          const row = { ...input, revokedAt: null, lastUsedAt: null };
          db.tokens.push(row);
          return publicRow(row);
        },
        async revoke({ tenantId, id, revokedAt }) {
          call("revoke", { tenantId, id, revokedAt });
          const row = db.tokens.find(
            (r) => r.tenantId === tenantId && r.id === id && !r.revokedAt,
          );
          if (!row) return false;
          mutate();
          row.revokedAt = revokedAt;
          return true;
        },
        async lookup({ tenantId, prefix, secretHash }) {
          call("lookup", { tenantId, prefix, secretHash });
          const row = db.tokens.find(
            (r) =>
              r.tenantId === tenantId &&
              r.prefix === prefix &&
              r.secretHash.equals(secretHash),
          );
          return row
            ? {
                id: row.id,
                secretHash: row.secretHash,
                expiresAt: row.expiresAt,
                revokedAt: row.revokedAt,
              }
            : null;
        },
        async recordUse({ id, at }) {
          call("recordUse", { id, at });
          mutate();
          db.tokens.find((r) => r.id === id).lastUsedAt = at;
        },
      },
      audit: {
        async append(entry) {
          mutate();
          db.audit.push(entry);
        },
      },
    };
  };
  return {
    db,
    read: (run) => {
      db.reads += 1;
      return run(tx(false));
    },
    transaction: (run) => {
      db.transactions += 1;
      return run(tx(true));
    },
  };
}

/** The services over `store`, with a fixed clock and a counted session check. */
function servicesFor(store = fakeStore(), extra = {}) {
  const authenticated = [];
  const services = createProvisioningTokenServices({
    store,
    tenantId: TENANT,
    ...extra,
    context: {
      store,
      settings: { tenantId: TENANT },
      clock: () => NOW,
      authenticate: async (_tx, actor) => {
        authenticated.push(actor.id);
        return { now: NOW, readBudget: { metadataBytes: 1_000_000 } };
      },
    },
  });
  return { services, store, db: store.db, authenticated };
}

let requestCounter = 0;
const requestId = () =>
  `00000000-0000-4000-8000-${String(++requestCounter).padStart(12, "0")}`;
const create = (services, input, actor = ADMIN) =>
  services.create({ actor, input, requestId: requestId() });
const storeError = (code) => (error) => {
  assert.equal(error?.name, "StoreError", error?.stack);
  assert.equal(error.code, code);
  return true;
};
const repositoryCalls = (db) => db.calls.map(([name]) => name);

test("the action is an administration action", () => {
  assert.equal(ADMIN_PROVISIONING_ACTION, "admin.provisioning.manage");
  assert.ok(ADMINISTRATION_ACTIONS.includes(ADMIN_PROVISIONING_ACTION));
});

test("a create request: a trimmed one-line name of 1 to 64 characters, whole days from 1 to 730", () => {
  assert.deepEqual(provisioningTokenRequest({ name: "  Directory  " }), {
    name: "Directory",
    days: 365,
  });
  assert.deepEqual(
    provisioningTokenRequest({ name: "x".repeat(64), expiresInDays: 730 }),
    { name: "x".repeat(64), days: 730 },
  );
  assert.deepEqual(
    provisioningTokenRequest({ name: "😀".repeat(64), expiresInDays: 1 }),
    { name: "😀".repeat(64), days: 1 },
  );
  for (const input of [
    undefined,
    null,
    [],
    "Directory",
    {},
    { name: "" },
    { name: "   " },
    { name: "a\nb" },
    { name: "a\tb" },
    { name: "a\u2028b" },
    { name: "a\u0085b" },
    { name: "\ud800" },
    { name: "x".repeat(65) },
    { name: 7 },
    { name: "Directory", expiresInDays: 0 },
    { name: "Directory", expiresInDays: 731 },
    { name: "Directory", expiresInDays: 1.5 },
    { name: "Directory", expiresInDays: "30" },
    { name: "Directory", expiresInDays: null },
    { name: "Directory", other: 1 },
    Object.assign(Object.create({ inherited: 1 }), { name: "Directory" }),
  ])
    assert.throws(
      () => provisioningTokenRequest(input),
      storeError("invalid-input"),
      JSON.stringify(input),
    );
});

test("an invalid create writes nothing; the decision comes first, so a non-administrator still gets not-found", async () => {
  const { services, db } = servicesFor();
  await assert.rejects(
    create(services, { name: "", extra: true }),
    storeError("invalid-input"),
  );
  await assert.rejects(
    create(services, { name: "", extra: true }, EMPLOYEE),
    storeError("not-found"),
  );
  assert.deepEqual(repositoryCalls(db), []);
  assert.equal(db.mutations, 0);
});

test("create answers the secret once; only its SHA-256 and 17-character prefix reach the repository", async () => {
  const bytes = Buffer.alloc(32, 0xfb);
  const { services, db, authenticated } = servicesFor(fakeStore(), {
    random: (size) => {
      assert.equal(size, 32);
      return Buffer.from(bytes);
    },
  });
  const created = await create(services, {
    name: " Directory sync ",
    expiresInDays: 30,
  });
  conforms("CreatedProvisioningToken", created);
  const { token, secret } = created;
  assert.match(secret, SECRET_SHAPE);
  assert.equal(secret.length, 54);
  assert.equal(secret, `atlas-scim-${bytes.toString("base64url")}`);
  assert.equal(token.name, "Directory sync");
  assert.equal(token.prefix, secret.slice(0, 17));
  assert.equal(token.createdBy, ADMIN.id);
  assert.equal(token.createdAt, new Date(NOW).toISOString());
  assert.equal(token.expiresAt, new Date(NOW + 30 * DAY).toISOString());
  assert.equal(token.lastUsedAt, null);
  assert.deepEqual(authenticated, [ADMIN.id]);
  assert.equal(db.transactions, 1);
  // The repository order: lock, count under the lock, then the insert.
  assert.deepEqual(repositoryCalls(db), [
    "lockTenant",
    "countActive",
    "create",
  ]);
  const [, stored] = db.calls.find(([name]) => name === "create");
  assert.deepEqual(Object.keys(stored).sort(), [
    "createdAt",
    "createdBy",
    "expiresAt",
    "id",
    "name",
    "prefix",
    "secretHash",
    "tenantId",
  ]);
  assert.equal(stored.prefix, secret.slice(0, 17));
  assert.ok(Buffer.isBuffer(stored.secretHash));
  assert.equal(stored.secretHash.length, 32);
  assert.ok(stored.secretHash.equals(hashProvisioningSecret(secret)));
  assert.equal(stored.tenantId, TENANT);
  assert.equal(stored.id, token.id);
  // The secret itself, or its random part, is nowhere in what was stored.
  const storedText = JSON.stringify(db.calls) + JSON.stringify(db.audit);
  assert.ok(!storedText.includes(secret));
  assert.ok(!storedText.includes(secret.slice(17)));

  // Default validity: 365 days.
  const second = await create(services, { name: "Second" });
  assert.equal(second.token.expiresAt, new Date(NOW + 365 * DAY).toISOString());
});

test("create and revoke audit on the tenant without the secret, its hash or its prefix", async () => {
  const { services, db } = servicesFor();
  const { token, secret } = await create(services, {
    name: "Directory",
    expiresInDays: 10,
  });
  const revokeId = requestId();
  assert.deepEqual(
    await services.revoke({
      actor: ADMIN,
      tokenId: token.id,
      requestId: revokeId,
    }),
    { revoked: true },
  );
  assert.equal(db.audit.length, 2);
  const [created, revoked] = db.audit;
  assert.equal(created.action, "admin.provisioning-token.create");
  assert.equal(created.actorId, ADMIN.id);
  assert.equal(created.resourceId, TENANT);
  assert.deepEqual(created.details, {
    tokenId: token.id,
    name: "Directory",
    expiresAt: token.expiresAt,
  });
  assert.equal(revoked.action, "admin.provisioning-token.revoke");
  assert.equal(revoked.actorId, ADMIN.id);
  assert.equal(revoked.resourceId, TENANT);
  assert.equal(revoked.requestId, revokeId);
  assert.deepEqual(revoked.details, { tokenId: token.id });
  const hash = hashProvisioningSecret(secret);
  const text = JSON.stringify(db.audit);
  for (const forbidden of [
    secret,
    secret.slice(17),
    token.prefix,
    hash.toString("hex"),
    hash.toString("base64"),
    hash.toString("base64url"),
  ])
    assert.ok(!text.includes(forbidden), forbidden);
  for (const entry of db.audit)
    for (const value of Object.values(entry.details))
      assert.ok(!Buffer.isBuffer(value));
  // The revoked token is no longer listed.
  assert.deepEqual(await services.list({ actor: ADMIN }), { items: [] });
});

test("at most five active tokens: a sixth create is conflict and writes nothing", async () => {
  const { services, db } = servicesFor();
  for (let n = 1; n <= PROVISIONING_TOKEN_LIMIT; n += 1)
    await create(services, { name: `Token ${n}` });
  assert.equal(PROVISIONING_TOKEN_LIMIT, 5);
  const before = {
    tokens: db.tokens.length,
    audit: db.audit.length,
    mutations: db.mutations,
  };
  db.calls.length = 0;
  await assert.rejects(
    create(services, { name: "Sixth" }),
    storeError("conflict"),
  );
  assert.deepEqual(repositoryCalls(db), ["lockTenant", "countActive"]);
  assert.deepEqual(
    {
      tokens: db.tokens.length,
      audit: db.audit.length,
      mutations: db.mutations,
    },
    before,
  );
  // A revoked or expired token frees its place.
  const [first] = db.tokens;
  await services.revoke({
    actor: ADMIN,
    tokenId: first.id,
    requestId: requestId(),
  });
  await create(services, { name: "Replacement" });
  db.tokens[1].expiresAt = new Date(NOW);
  await create(services, { name: "After expiry" });
  await assert.rejects(
    create(services, { name: "Seventh" }),
    storeError("conflict"),
  );
});

test("revoking an unknown or already revoked token is not-found and audits nothing", async () => {
  const { services, db } = servicesFor();
  const { token } = await create(services, { name: "Directory" });
  await services.revoke({
    actor: ADMIN,
    tokenId: token.id,
    requestId: requestId(),
  });
  const audited = db.audit.length;
  for (const tokenId of [UNKNOWN, token.id, "not-a-uuid"])
    await assert.rejects(
      services.revoke({ actor: ADMIN, tokenId, requestId: requestId() }),
      storeError("not-found"),
    );
  assert.equal(db.audit.length, audited);
});

test("a non-administrator is denied as not-found by every operation, and nothing is written", async () => {
  const { services, db, authenticated } = servicesFor();
  const { token } = await create(services, { name: "Directory" });
  const before = { mutations: db.mutations, audit: db.audit.length };
  db.calls.length = 0;
  authenticated.length = 0;
  await assert.rejects(
    services.list({ actor: EMPLOYEE }),
    storeError("not-found"),
  );
  await assert.rejects(
    create(services, { name: "Mine" }, EMPLOYEE),
    storeError("not-found"),
  );
  await assert.rejects(
    services.revoke({
      actor: EMPLOYEE,
      tokenId: token.id,
      requestId: requestId(),
    }),
    storeError("not-found"),
  );
  // The session check ran first, every time; the repository never did.
  assert.deepEqual(authenticated, [EMPLOYEE.id, EMPLOYEE.id, EMPLOYEE.id]);
  assert.deepEqual(repositoryCalls(db), []);
  assert.deepEqual({ mutations: db.mutations, audit: db.audit.length }, before);
  assert.equal(db.tokens[0].revokedAt, null);
});

test("list answers the active tokens newest first, without secrets, in a read and without an audit", async () => {
  const store = fakeStore();
  const { services, db } = servicesFor(store);
  let clockNow = NOW;
  const timed = createProvisioningTokenServices({
    store,
    tenantId: TENANT,
    context: {
      store,
      settings: { tenantId: TENANT },
      clock: () => clockNow,
      authenticate: async () => ({
        now: clockNow,
        readBudget: { metadataBytes: 1_000_000 },
      }),
    },
  });
  const older = await create(timed, { name: "Older" });
  clockNow = NOW + 1000;
  const newer = await create(timed, { name: "Newer" });
  const audited = db.audit.length;
  const transactions = db.transactions;
  const listed = await services.list({ actor: ADMIN });
  conforms("ProvisioningTokenList", listed);
  assert.deepEqual(
    listed.items.map((item) => item.id),
    [newer.token.id, older.token.id],
  );
  assert.deepEqual(listed.items[0], newer.token);
  assert.ok(!JSON.stringify(listed).includes(newer.secret));
  assert.equal(db.audit.length, audited);
  assert.equal(db.transactions, transactions);
  assert.equal(db.reads, 1);
});

test("the lookup records the use only for a live token, in one transaction, and answers the row", async () => {
  const store = fakeStore();
  const { services, db } = servicesFor(store);
  let now = NOW + 60_000;
  const lookupToken = createProvisioningTokenLookup({
    store,
    tenantId: TENANT,
    clock: () => now,
  });
  const live = await create(services, { name: "Live", expiresInDays: 1 });
  const revoked = await create(services, { name: "Revoked" });
  await services.revoke({
    actor: ADMIN,
    tokenId: revoked.token.id,
    requestId: requestId(),
  });
  db.calls.length = 0;
  const transactions = db.transactions;

  const verified = await verifyProvisioningSecret(live.secret, {
    lookupToken,
    now: () => now,
  });
  assert.equal(verified.id, live.token.id);
  assert.equal(db.transactions, transactions + 1);
  assert.deepEqual(repositoryCalls(db), ["lookup", "recordUse"]);
  assert.deepEqual(db.calls[1][1], { id: live.token.id, at: new Date(now) });
  assert.equal(db.calls[0][1].tenantId, TENANT);
  assert.equal(db.calls[0][1].prefix, live.secret.slice(0, 17));

  // Revoked: answered (the verifier refuses it), no use recorded.
  db.calls.length = 0;
  const row = await lookupToken({
    prefix: revoked.secret.slice(0, 17),
    secretHash: hashProvisioningSecret(revoked.secret),
  });
  assert.equal(row.id, revoked.token.id);
  assert.notEqual(row.revokedAt, null);
  assert.equal(
    await verifyProvisioningSecret(revoked.secret, {
      lookupToken,
      now: () => now,
    }),
    null,
  );
  assert.deepEqual(repositoryCalls(db), ["lookup", "lookup"]);

  // Expired at the clock: no use recorded.
  now = NOW + DAY;
  db.calls.length = 0;
  assert.equal(
    await verifyProvisioningSecret(live.secret, {
      lookupToken,
      now: () => now,
    }),
    null,
  );
  assert.deepEqual(repositoryCalls(db), ["lookup"]);

  // Unknown: null, nothing recorded.
  db.calls.length = 0;
  assert.equal(
    await lookupToken({
      prefix: "atlas-scim-AAAAAA",
      secretHash: Buffer.alloc(32),
    }),
    null,
  );
  assert.deepEqual(repositoryCalls(db), ["lookup"]);
});

test("the lookup does not swallow a store failure", async () => {
  const lookupToken = createProvisioningTokenLookup({
    store: {
      transaction: async () => {
        throw new StoreError("unavailable");
      },
    },
    tenantId: TENANT,
    clock: () => NOW,
  });
  await assert.rejects(
    lookupToken({ prefix: "atlas-scim-AAAAAA", secretHash: Buffer.alloc(32) }),
    storeError("unavailable"),
  );
});

// --- The three routes, over the real route table with the real services.

const actors = { admin: ADMIN, employee: EMPLOYEE };
const identity = {
  async authenticate({ sessionToken }) {
    const actor = actors[sessionToken];
    if (!actor) throw new IdentityError("authentication-required");
    return actor;
  },
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  async assertUnsafe({ origin, csrfToken }) {
    if (origin !== ORIGIN || csrfToken !== "csrf")
      throw new IdentityError("csrf-invalid");
    return true;
  },
};
const unused = () => {
  throw new Error("not used here");
};
function adapter(provisioningTokenServices, gateCalls = []) {
  return adminAdapter({
    adminServices: {
      gate: async ({ actor }) => {
        gateCalls.push(actor.id);
        if (actor.id !== ADMIN.id) throw new StoreError("not-found");
        return true;
      },
      listUsers: unused,
      getUser: unused,
      suspend: unused,
      unsuspend: unused,
      signOut: unused,
      setAdministrator: unused,
    },
    folderServices: {
      listOrphanedFolders: unused,
      reassignOrphanOwner: unused,
    },
    pagination: createCursorPagination(
      createCursorCodec({ keys: [{ id: "t", key: Buffer.alloc(32, 3) }] }),
    ),
    tenantId: TENANT,
    ...(provisioningTokenServices ? { provisioningTokenServices } : {}),
  });
}

async function serve(t, admin, logger) {
  const match = compileRoutes([adminRoutes]);
  const server = createServer(async (req, res) => {
    const id = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, id);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(401, "authentication-required", "Auth.");
    const length = req.headers["content-length"];
    const hasBody =
      req.headers["transfer-encoding"] ||
      (length !== undefined && Number(length) > 0);
    if (hasBody && !route.maxBodyBytes)
      return fail(400, "body-not-supported", "No body.");
    if (hasBody && Number(length) > route.maxBodyBytes)
      return fail(413, "request-too-large", "Request body is too large.");
    try {
      await route.handler({
        req,
        res,
        requestId: id,
        dependencies: { identity, admin },
        logger,
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}
function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const PATH = "/api/v1/admin/provisioning-tokens";
/** The three routes; `body` is raw text so an invalid body can be sent. */
function routeRequest(port, who, route, body) {
  const unsafe = route.method !== "GET";
  return call(port, route.path, {
    method: route.method,
    headers: {
      Cookie: `__Host-atlas_session=${who}`,
      ...(unsafe ? { Origin: ORIGIN, "X-CSRF-Token": "csrf" } : {}),
      ...(body !== undefined
        ? {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          }
        : {}),
    },
    body,
  });
}
const ROUTES = [
  { method: "GET", path: PATH },
  { method: "POST", path: PATH, body: true },
  { method: "DELETE", path: `${PATH}/${UNKNOWN}` },
];
function expectNotFound(response, label) {
  assert.equal(response.status, 404, `${label}: ${response.body}`);
  assert.equal(response.json.code, "not-found", label);
  assert.equal(response.json.error, "Resource was not found.", label);
}

test("the routes are the table's provisioning token routes, and create bounds its body", () => {
  assert.deepEqual(
    adminRoutes
      .filter((route) => route.path.includes("/provisioning-tokens"))
      .map((route) => `${route.method} ${route.path} ${route.name}`),
    [
      "GET /api/v1/admin/provisioning-tokens admin-provisioning-tokens-list",
      "POST /api/v1/admin/provisioning-tokens admin-provisioning-tokens-create",
      "DELETE /api/v1/admin/provisioning-tokens/{tokenId} admin-provisioning-tokens-revoke",
    ],
  );
  assert.equal(ADMIN_BODY_BYTES.provisioningToken, 1024);
});

test("without the services all three routes answer 404 before the body, to an administrator too", async (t) => {
  const gateCalls = [];
  const port = await serve(t, adapter(undefined, gateCalls));
  for (const who of ["admin", "employee"])
    for (const route of ROUTES)
      for (const body of route.body
        ? ['{"name":"Directory"}', "{not json"]
        : [undefined])
        expectNotFound(
          await routeRequest(port, who, route, body),
          `${who} ${route.method} ${body}`,
        );
  // The bad path parameter is not examined either.
  expectNotFound(
    await routeRequest(port, "admin", {
      method: "DELETE",
      path: `${PATH}/not-a-uuid`,
    }),
    "admin DELETE not-a-uuid",
  );
  assert.ok(gateCalls.length > 0);
});

test("a non-administrator gets 404 on all three routes before the body, and the services never run", async (t) => {
  const { services, db, authenticated } = servicesFor();
  await create(services, { name: "Directory" });
  db.calls.length = 0;
  authenticated.length = 0;
  const before = { mutations: db.mutations, audit: db.audit.length };
  const port = await serve(t, adapter(services));
  for (const route of ROUTES)
    for (const body of route.body
      ? ['{"name":"Mine"}', "{not json"]
      : [undefined])
      expectNotFound(
        await routeRequest(port, "employee", route, body),
        `${route.method} ${body}`,
      );
  assert.deepEqual(authenticated, []);
  assert.deepEqual(repositoryCalls(db), []);
  assert.deepEqual({ mutations: db.mutations, audit: db.audit.length }, before);
});

test("an administrator lists, creates (201, the secret once) and revokes (204); no log line holds the secret", async (t) => {
  const { services, db } = servicesFor();
  const logs = [];
  const port = await serve(t, adapter(services), (entry) => logs.push(entry));
  const [list, post, remove] = ROUTES;

  const created = await routeRequest(
    port,
    "admin",
    post,
    JSON.stringify({ name: "Directory", expiresInDays: 90 }),
  );
  assert.equal(created.status, 201, created.body);
  assert.equal(created.headers["cache-control"], "no-store");
  conforms("CreatedProvisioningToken", created.json);
  const { token, secret } = created.json;
  assert.equal(token.expiresAt, new Date(NOW + 90 * DAY).toISOString());

  const listed = await routeRequest(port, "admin", list);
  assert.equal(listed.status, 200, listed.body);
  conforms("ProvisioningTokenList", listed.json);
  assert.deepEqual(listed.json, { items: [token] });
  assert.ok(!listed.body.includes(secret));

  for (const [body, label] of [
    ['{"name":"   "}', "blank"],
    ['{"name":"Directory","expiresInDays":731}', "too long"],
    ['{"name":"Directory","scope":"all"}', "extra key"],
  ]) {
    const refused = await routeRequest(port, "admin", post, body);
    assert.equal(refused.status, 400, `${label}: ${refused.body}`);
    assert.equal(refused.json.code, "invalid-request", label);
  }

  const revoked = await routeRequest(port, "admin", {
    method: "DELETE",
    path: `${PATH}/${token.id}`,
  });
  assert.equal(revoked.status, 204, revoked.body);
  assert.equal(revoked.body, "");
  expectNotFound(
    await routeRequest(port, "admin", {
      method: "DELETE",
      path: `${PATH}/${token.id}`,
    }),
    "second revoke",
  );
  expectNotFound(await routeRequest(port, "admin", remove), "unknown revoke");
  const badId = await routeRequest(port, "admin", {
    method: "DELETE",
    path: `${PATH}/not-a-uuid`,
  });
  assert.equal(badId.status, 400, badId.body);

  // A sixth active token is 409.
  for (let n = 1; n <= 5; n += 1)
    assert.equal(
      (
        await routeRequest(
          port,
          "admin",
          post,
          JSON.stringify({ name: `Token ${n}` }),
        )
      ).status,
      201,
    );
  const sixth = await routeRequest(
    port,
    "admin",
    post,
    JSON.stringify({ name: "Sixth" }),
  );
  assert.equal(sixth.status, 409, sixth.body);
  assert.equal(sixth.json.code, "conflict");

  // Each command logged its server audit request ID, never a secret.
  assert.ok(logs.some((entry) => entry.event === "command-audited"));
  const logged = JSON.stringify(logs);
  for (const row of db.tokens) assert.ok(!logged.includes(row.prefix));
  assert.ok(!logged.includes(secret));
  assert.ok(!logged.includes(secret.slice(17)));
  assert.ok(!logged.includes(hashProvisioningSecret(secret).toString("hex")));
});
