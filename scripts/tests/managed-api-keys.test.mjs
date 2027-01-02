// Personal API keys (DG-82) without PostgreSQL: secret and pepper formats,
// hashing, validity and names, the service recheck of API-key actors (and
// that sessions are unchanged), key authentication against an in-memory model
// of the key table and a stub directory, the credential revocation hook, the
// mounted routes over HTTP with stub services, and the contract in
// schema/managed-api.v1.json. scripts/integration/managed-api-keys.test.mjs
// covers the real storage, guards and services on PostgreSQL.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import contract from "../../schema/managed-api.v1.json" with { type: "json" };
import {
  API_KEY_CREDENTIAL,
  API_KEY_EVIDENCE_REFRESH_MARGIN_MS,
  API_KEY_LAST_USED_INTERVAL_MS,
  API_KEY_LIMIT,
  API_KEY_SCHEMAS,
  API_KEY_VALIDITIES,
  apiKeyEvidenceTiming,
  apiKeyExpiry,
  apiKeyName,
  apiKeyPepperFrom,
  apiKeyPrefix,
  apiKeyStatus,
  createApiKeyAuthentication,
  createApiKeyRevoker,
  createApiKeyServices,
  generateApiKeySecret,
  hashApiKeySecret,
  parseApiKeyPepper,
  parseApiKeySecret,
  registerApiKeyRevocation,
  validateApiKeyModel,
} from "../../server/managed/api-keys.mjs";
import {
  CALL_CHECK_REUSE_MS,
  callScopedActor,
  createServiceContext,
  recheckApiKey,
  rememberAuthenticatedKey,
  rememberedValidKey,
} from "../../server/managed/service-context.mjs";
import { apiKeyRepositories } from "../../server/managed/repositories/api-keys.mjs";
import {
  createMcpConnectGate,
  mcpBearerAuthentication,
} from "../../server/managed/mcp/connect.mjs";
import {
  API_KEY_BODY_BYTES,
  apiKeyAdapter,
  apiKeyRoutes,
} from "../../server/managed/routes/api-keys.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { adminRoutes } from "../../server/managed/routes/admin.mjs";
import { copyRoutes } from "../../server/managed/routes/copies.mjs";
import { deletionRoutes } from "../../server/managed/routes/deleted.mjs";
import { documentRoutes } from "../../server/managed/routes/documents.mjs";
import { folderRoutes } from "../../server/managed/routes/folders.mjs";
import { historyRoutes } from "../../server/managed/routes/history.mjs";
import { moveRoutes } from "../../server/managed/routes/moves.mjs";
import { personalRoutes } from "../../server/managed/routes/personal.mjs";
import { proposalRoutes } from "../../server/managed/routes/proposals.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import {
  createCredentialRevocations,
  sessionAccess,
} from "../../server/managed/identity.mjs";
import {
  API_KEY_ENVIRONMENT,
  loadManagedConfig,
} from "../../server/managed/config.mjs";
import { shapeValidator } from "./helpers/settings-ui-shapes.mjs";
import { configInput, groupId, tenantId } from "./helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const DAY = 86400000;
// The test configuration's evidence age is 10 seconds; stored key evidence
// authorizes exactly that long and is fresh for half of it (5 seconds).
const config = validateIdentityConfig({ ...configInput });
const WINDOW = config.recheckWindowMs;
const GRACE = config.outageGraceMs;
const LIFETIME = config.evidenceMaxAgeMs;
const FRESH_FOR = Math.ceil(LIFETIME / 2);
// The deployment ceiling (and the smoke image): 5 minutes of evidence,
// fresh for 4 (the evidence age minus the one-minute refresh margin).
const config5 = validateIdentityConfig({
  ...configInput,
  evidenceMaxAgeMs: 300000,
});
const pepper = Buffer.alloc(32, 7);
/** A registry with the "api-key" hook, as composition builds it. */
const hooked = () => registerApiKeyRevocation(createCredentialRevocations());
const iso = (ms) => new Date(ms).toISOString();
const START = Date.UTC(2026, 9, 4, 12);
async function refuses(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `${error.name}:${error.code}`);
    return true;
  });
}
const throwsCode = (run, code) =>
  assert.throws(run, (error) => {
    assert.equal(error.code, code, `${error.name}:${error.code}`);
    return true;
  });

// ---------------------------------------------------------------------------
// Formats
// ---------------------------------------------------------------------------

test("secrets are atlas_ + base64url(key ID and 32 random bytes); the prefix names the key", () => {
  const id = randomUUID();
  const a = generateApiKeySecret(id),
    b = generateApiKeySecret(id);
  assert.match(a, /^atlas_[A-Za-z0-9_-]{64}$/);
  assert.equal(a.length, 70);
  assert.notEqual(a, b);
  assert.deepEqual(parseApiKeySecret(a), { keyId: id });
  assert.deepEqual(parseApiKeySecret(b), { keyId: id });
  const random = (secret) =>
    Buffer.from(secret.slice(6), "base64url").subarray(16);
  assert.equal(random(a).length, 32);
  assert.notDeepEqual(random(a), random(b));
  // The visible prefix comes from the key ID only: same for both secrets.
  assert.equal(apiKeyPrefix(a), apiKeyPrefix(b));
  assert.match(apiKeyPrefix(a), /^atlas_[A-Za-z0-9_-]{6}$/);
  assert.equal(
    apiKeyPrefix(a),
    "atlas_" +
      Buffer.from(id.replaceAll("-", ""), "hex")
        .toString("base64url")
        .slice(0, 6),
  );
  for (const bad of [
    undefined,
    null,
    42,
    "",
    "atlas_",
    a.slice(0, -1),
    `${a}A`,
    ` ${a}`,
    `${a}\n`,
    a.replace("atlas_", "ATLAS_"),
    a.replace("atlas_", "atlas-"),
    `${a.slice(0, -1)}*`,
    `${a.slice(0, -1)}=`,
    `Bearer ${a}`,
  ])
    assert.equal(parseApiKeySecret(bad), null, String(bad));
  for (const bad of ["nope", id.toUpperCase(), undefined])
    throwsCode(() => generateApiKeySecret(bad), "invalid-input");
});

test("the pepper is canonical base64url of at least 32 bytes and never shown", () => {
  const good = Buffer.alloc(32, 1).toString("base64url");
  assert.equal(good.length, 43);
  assert.deepEqual(parseApiKeyPepper(good), Buffer.alloc(32, 1));
  assert.equal(
    parseApiKeyPepper(Buffer.alloc(64, 2).toString("base64url")).length,
    64,
  );
  // The last character of 32 bytes carries two unused bits; setting one
  // decodes to the same bytes but is not the canonical spelling.
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const nonCanonical =
    good.slice(0, -1) + alphabet[alphabet.indexOf(good.at(-1)) + 1];
  assert.deepEqual(
    Buffer.from(nonCanonical, "base64url"),
    Buffer.from(good, "base64url"),
  );
  for (const bad of [
    undefined,
    null,
    "",
    "short-secret-value",
    good.slice(1),
    `${good}=`,
    `+${good.slice(1)}`,
    nonCanonical,
    "A".repeat(513),
    42,
    Buffer.alloc(32),
  ])
    assert.throws(
      () => parseApiKeyPepper(bad),
      (error) => error.message === "Invalid API key pepper.",
    );
  for (const absent of [undefined, null, ""]) {
    const result = apiKeyPepperFrom(absent);
    assert.equal(result.status, "unconfigured");
    assert.equal(result.pepper, null);
  }
  const configured = apiKeyPepperFrom(good);
  assert.equal(configured.status, "configured");
  assert.deepEqual(configured.pepper, Buffer.alloc(32, 1));
  // The decoded pepper never serializes, so a logged status cannot leak it.
  assert.equal(JSON.stringify(configured), '{"status":"configured"}');
  assert.deepEqual(Object.keys(configured), ["status"]);
  assert.ok(Object.isFrozen(configured));
  const invalid = apiKeyPepperFrom("short-secret-value");
  assert.equal(invalid.status, "invalid");
  assert.equal(invalid.pepper, null);
  assert.equal(JSON.stringify(invalid), '{"status":"invalid"}');
});

test("the runtime configuration reads the pepper raw, outside every serialization", () => {
  const value = Buffer.alloc(32, 4).toString("base64url");
  assert.equal(API_KEY_ENVIRONMENT, "ATLAS_API_KEY_PEPPER");
  const config = loadManagedConfig({ [API_KEY_ENVIRONMENT]: value });
  assert.equal(config.services.apiKeyPepper, value);
  assert.doesNotMatch(JSON.stringify(config), new RegExp(value));
  assert.equal(loadManagedConfig({}).services.apiKeyPepper, null);
  assert.equal(
    loadManagedConfig({ [API_KEY_ENVIRONMENT]: "" }).services.apiKeyPepper,
    null,
  );
});

test("hashes are HMAC-SHA-256 under the pepper with a domain prefix", () => {
  const secret = generateApiKeySecret(randomUUID());
  const hash = hashApiKeySecret(pepper, secret);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hashApiKeySecret(pepper, secret), hash);
  assert.equal(
    hash,
    createHmac("sha256", pepper)
      .update(`atlas.api-key.v1\n${secret}`)
      .digest("hex"),
  );
  assert.notEqual(hashApiKeySecret(Buffer.alloc(32, 8), secret), hash);
  assert.notEqual(
    hashApiKeySecret(pepper, generateApiKeySecret(randomUUID())),
    hash,
  );
  assert.ok(!hash.includes(secret.slice(6, 20)));
  throwsCode(() => hashApiKeySecret(Buffer.alloc(31), secret), "invalid-input");
  throwsCode(() => hashApiKeySecret("pepper", secret), "invalid-input");
  throwsCode(() => hashApiKeySecret(pepper, undefined), "invalid-input");
});

test("validity is exact and a key is expired from its expiry on", () => {
  const t = Date.UTC(2026, 1, 28, 23, 30);
  assert.deepEqual(API_KEY_VALIDITIES, [
    "7d",
    "30d",
    "90d",
    "180d",
    "1y",
    "never",
  ]);
  assert.deepEqual(
    Object.fromEntries(API_KEY_VALIDITIES.map((v) => [v, apiKeyExpiry(t, v)])),
    {
      "7d": t + 7 * DAY,
      "30d": t + 30 * DAY,
      "90d": t + 90 * DAY,
      "180d": t + 180 * DAY,
      "1y": t + 365 * DAY,
      never: null,
    },
  );
  for (const bad of [
    "1d",
    "365d",
    "1Y",
    "",
    undefined,
    "toString",
    "__proto__",
  ])
    throwsCode(() => apiKeyExpiry(t, bad), "invalid-input");
  throwsCode(() => apiKeyExpiry(Number.NaN, "7d"), "invalid-input");
  assert.equal(apiKeyStatus(null, t), "active");
  assert.equal(apiKeyStatus(iso(t + 1), t), "active");
  assert.equal(apiKeyStatus(iso(t), t), "expired");
  assert.equal(apiKeyStatus(iso(t - 1), t), "expired");
});

test("names are one line of 1 to 64 code points of plain text", () => {
  const model = (name) => ({
    id: randomUUID(),
    name,
    prefix: "atlas_AbCd-_",
    createdAt: iso(START),
    expiresAt: null,
    lastUsedAt: null,
    status: "active",
  });
  for (const good of [
    "a",
    "Claude Code on my laptop",
    "😀".repeat(64),
    " padded ",
    "Ünïcödé – ok",
  ]) {
    assert.equal(apiKeyName(good), good);
    validateApiKeyModel("ApiKey", model(good));
  }
  for (const bad of [
    "",
    " ",
    " 　",
    "a".repeat(65),
    "😀".repeat(65),
    "tab\there",
    "line\nbreak",
    "cr\r",
    "del\u007f",
    "c1\u0085",
    "ls ",
    "ps ",
    "nul\u0000",
  ]) {
    throwsCode(() => apiKeyName(bad), "invalid-input");
    // The proposed schema agrees with the server's rule.
    throwsCode(() => validateApiKeyModel("ApiKey", model(bad)), "unavailable");
  }
  for (const bad of ["lone\ud800", 7, null, undefined])
    throwsCode(() => apiKeyName(bad), "invalid-input");
});

// ---------------------------------------------------------------------------
// Service recheck of API-key actors
// ---------------------------------------------------------------------------

const SUBJECT = "00000000-0000-4000-8000-0000000000a1";
const OBJECT = "00000000-0000-4000-8000-0000000000b1";
const KEY = "00000000-0000-4000-8000-0000000000c1";
const SESSION = "00000000-0000-4000-8000-0000000000d1";
const subjectRow = {
  id: SUBJECT,
  tenantId,
  objectId: OBJECT,
  displayName: "Kim",
};
const keyActor = (now, changes = {}) => ({
  tenantId,
  objectId: OBJECT,
  displayName: "Kim",
  groupIds: [groupId],
  eligible: true,
  complete: true,
  identityVersion: "v1",
  verifiedAt: now - 1000,
  expiresAt: now + 60000,
  writableUntil: now + 60000,
  id: SUBJECT,
  sessionId: KEY,
  sessionVersion: "1",
  credential: API_KEY_CREDENTIAL,
  ...changes,
});
const keyRow = (now, changes = {}) => ({
  id: KEY,
  tenantId,
  subjectId: SUBJECT,
  createdAt: iso(now - DAY),
  expiresAt: iso(now + 30000),
  version: "1",
  eligibilityCheckedAt: iso(now - 1000),
  eligibilityIdentityVersion: "v1",
  subjectSuspendedAt: null,
  subjectEligibilityRevokedAt: null,
  ...changes,
});
/** A transaction double that records which credential table is read. */
function recheckTx({
  key,
  subject = subjectRow,
  session = null,
  readOnly = false,
} = {}) {
  const calls = [];
  return {
    calls,
    tx: {
      canWrite() {
        return !readOnly;
      },
      write() {
        if (readOnly) throw new StoreError("read-only-transaction");
      },
      apiKeys: {
        async getValid(input) {
          calls.push(["apiKeys.getValid", input]);
          return key;
        },
        async bindAudit(input) {
          calls.push(["apiKeys.bindAudit", input]);
        },
      },
      sessions: {
        async getValid(input) {
          calls.push(["sessions.getValid", input]);
          return session;
        },
      },
      subjects: {
        async get(id) {
          calls.push(["subjects.get", id]);
          return subject;
        },
      },
      readModels: {
        withMetadataBudget: () => ({
          subjects: {
            async get({ id }) {
              calls.push(["readModels.subjects.get", id]);
              return subject;
            },
          },
          metadataConsumption: () => ({ total: "0", headers: "0" }),
        }),
      },
    },
  };
}

test("services recheck an API-key actor against its key row, never a session row", async () => {
  const now = START;
  const c = createServiceContext({ store: {}, tenantId, clock: () => now });
  const actor = keyActor(now);
  const { tx, calls } = recheckTx({ key: keyRow(now) });
  const state = await c.authenticate(tx, actor);
  assert.equal(state.now, now);
  // A session-like record that ends with the key or the actor's evidence.
  assert.deepEqual(state.session, {
    id: KEY,
    subjectId: SUBJECT,
    version: "1",
    credential: API_KEY_CREDENTIAL,
    absoluteExpiresAt: iso(now + 30000),
    idleExpiresAt: iso(now + 30000),
  });
  // A write transaction binds the key for audit attribution, after every
  // check passed.
  assert.deepEqual(
    calls.map(([name]) => name),
    ["apiKeys.getValid", "readModels.subjects.get", "apiKeys.bindAudit"],
  );
  assert.deepEqual(calls[0][1], { id: KEY, version: "1", now: new Date(now) });
  assert.deepEqual(calls[2][1], { id: KEY });
  // A read transaction writes no audit row and binds nothing.
  const read = recheckTx({ key: keyRow(now), readOnly: true });
  await c.authenticate(read.tx, actor);
  assert.deepEqual(
    read.calls.map(([name]) => name),
    ["apiKeys.getValid", "readModels.subjects.get"],
  );
  const never = await c.authenticate(
    recheckTx({ key: keyRow(now, { expiresAt: null }) }).tx,
    actor,
  );
  assert.equal(never.session.absoluteExpiresAt, iso(actor.expiresAt));
  // The same read-only grace gate as sessions: writes refused, reads work.
  const grace = keyActor(now, { writableUntil: now - 1 });
  await refuses(
    c.authenticate(recheckTx({ key: keyRow(now) }).tx, grace),
    "session-read-only",
  );
  await c.authenticate(
    recheckTx({ key: keyRow(now), readOnly: true }).tx,
    grace,
  );
  await c.authenticate(recheckTx({ key: keyRow(now) }).tx, actor, {
    effect: undefined,
  });
  await refuses(
    c.authenticate(recheckTx({ key: keyRow(now), readOnly: true }).tx, grace, {
      effect: "mutation",
    }),
    "session-read-only",
  );
});

test("one MCP call reuses its key check in later read transactions, never in writes or another call", async () => {
  let now = START;
  const c = createServiceContext({ store: {}, tenantId, clock: () => now });
  const names = (calls) => calls.map(([name]) => name);
  const FULL = ["apiKeys.getValid", "readModels.subjects.get"];
  const read = (key = keyRow(START)) => recheckTx({ key, readOnly: true });
  const call = callScopedActor(keyActor(now));
  // The call's first transaction checks in full; its later reads reuse it.
  const first = read();
  const state = await c.authenticate(first.tx, call);
  assert.deepEqual(names(first.calls), FULL);
  const second = read();
  const reused = await c.authenticate(second.tx, call);
  assert.deepEqual(second.calls, []);
  assert.deepEqual(reused.session, state.session);
  assert.deepEqual(reused.readBudget, state.readBudget);
  // A write transaction checks in full and binds the key for audit.
  const write = recheckTx({ key: keyRow(START) });
  await c.authenticate(write.tx, call);
  assert.deepEqual(names(write.calls), [...FULL, "apiKeys.bindAudit"]);
  // So does a read with an explicit mutation effect (a download).
  const download = read();
  await c.authenticate(download.tx, call, { effect: "mutation" });
  assert.deepEqual(names(download.calls), FULL);
  // A plain actor (no call scope) and another call check every time.
  const plain = keyActor(now);
  for (const actor of [plain, plain, callScopedActor(plain)]) {
    const each = read();
    await c.authenticate(each.tx, actor);
    assert.deepEqual(names(each.calls), FULL);
  }
  // A browser session actor is never call-scoped.
  const sessionActor = keyActor(now, { credential: undefined });
  assert.equal(callScopedActor(sessionActor), sessionActor);
  // The reuse ends after CALL_CHECK_REUSE_MS: the next read checks again.
  now += CALL_CHECK_REUSE_MS - 1;
  const late = read();
  await c.authenticate(late.tx, call);
  assert.deepEqual(late.calls, []);
  now += 1;
  const again = read(keyRow(START));
  await c.authenticate(again.tx, call);
  assert.deepEqual(names(again.calls), FULL);
  // Never past the key's expiry: the full check then refuses an expired key.
  now = START;
  const expiring = callScopedActor(keyActor(now));
  await c.authenticate(
    read(keyRow(now, { expiresAt: iso(now + 1000) })).tx,
    expiring,
  );
  now += 1000;
  const expired = read(null);
  await refuses(
    c.authenticate(expired.tx, expiring),
    "authentication-required",
  );
  assert.deepEqual(names(expired.calls), ["apiKeys.getValid"]);
  // Nor past the actor's own evidence, and a refused check is never reused.
  now = START;
  const short = callScopedActor(keyActor(now, { expiresAt: now + 500 }));
  short.writableUntil = now + 500;
  await c.authenticate(read().tx, short);
  now += 500;
  const ended = read();
  await refuses(c.authenticate(ended.tx, short), "authentication-required");
  assert.deepEqual(ended.calls, []);
  // The read-only grace gate still applies to a reused check.
  now = START;
  const grace = callScopedActor(keyActor(now, { writableUntil: now - 1 }));
  await c.authenticate(read().tx, grace);
  const graced = read();
  await c.authenticate(graced.tx, grace);
  assert.deepEqual(graced.calls, []);
  await refuses(
    c.authenticate(read().tx, grace, { effect: "mutation" }),
    "session-read-only",
  );
  // Another tenant's service never reuses this tenant's check.
  const other = createServiceContext({
    store: {},
    tenantId: randomUUID(),
    clock: () => now,
  });
  await refuses(other.authenticate(read().tx, call), "authentication-required");
});

test("a key revoked or a person suspended during one MCP call is refused at the call's write, the next call, and after a refused check", async () => {
  const now = START;
  const c = createServiceContext({ store: {}, tenantId, clock: () => now });
  const names = (calls) => calls.map(([name]) => name);
  const read = (key = keyRow(START), subject = subjectRow) =>
    recheckTx({ key, subject, readOnly: true });
  // The call's first read checks in full; the key is revoked afterwards.
  const call = callScopedActor(keyActor(now));
  await c.authenticate(read().tx, call);
  // getValid answers nothing for a revoked, expired or other-version key.
  const revoked = recheckTx({ key: null });
  await refuses(c.authenticate(revoked.tx, call), "authentication-required");
  assert.deepEqual(names(revoked.calls), ["apiKeys.getValid"]);
  // A read marked as a mutation (a download) is refused just the same.
  await refuses(
    c.authenticate(read(null).tx, call, { effect: "mutation" }),
    "authentication-required",
  );
  // The next call (a new request, a new call-scoped actor) is refused.
  const next = callScopedActor(keyActor(now));
  await refuses(c.authenticate(read(null).tx, next), "authentication-required");
  // A refused first check is never stored: the call's next read checks in
  // full again and is refused again.
  const again = read(null);
  await refuses(c.authenticate(again.tx, next), "authentication-required");
  assert.deepEqual(names(again.calls), ["apiKeys.getValid"]);
  // A person suspended mid-call: the write rechecks the person and refuses.
  const person = callScopedActor(keyActor(now));
  await c.authenticate(read().tx, person);
  const suspended = recheckTx({
    key: keyRow(START),
    subject: { ...subjectRow, suspendedAt: iso(now) },
  });
  await refuses(
    c.authenticate(suspended.tx, person),
    "authentication-required",
  );
  assert.deepEqual(names(suspended.calls), FULL_KEY_CHECK);
  assert.ok(!names(suspended.calls).includes("apiKeys.bindAudit"));
  // A key whose person moved to another tenant, or whose recorded loss of
  // eligibility is newer than the evidence: the write refuses.
  for (const key of [
    keyRow(START, { tenantId: randomUUID() }),
    keyRow(START, { subjectEligibilityRevokedAt: iso(now) }),
    keyRow(START, { subjectSuspendedAt: iso(now) }),
    keyRow(START, { eligibilityIdentityVersion: "v2" }),
  ]) {
    const scoped = callScopedActor(keyActor(now));
    await c.authenticate(read().tx, scoped);
    await refuses(
      c.authenticate(recheckTx({ key }).tx, scoped),
      "authentication-required",
    );
  }
  // An actor copied out of a call (spread, not the call's own object) never
  // carries the call's check.
  const original = callScopedActor(keyActor(now));
  await c.authenticate(read().tx, original);
  const copied = read(null);
  await refuses(
    c.authenticate(copied.tx, { ...original }),
    "authentication-required",
  );
  assert.deepEqual(names(copied.calls), ["apiKeys.getValid"]);
});
const FULL_KEY_CHECK = ["apiKeys.getValid", "readModels.subjects.get"];
test("a refused full check ends the reuse of the call's earlier check: the call's later reads check in full", async () => {
  const now = START;
  const c = createServiceContext({ store: {}, tenantId, clock: () => now });
  const names = (calls) => calls.map(([name]) => name);
  const read = (key = keyRow(START), subject = subjectRow) =>
    recheckTx({ key, subject, readOnly: true });
  // A refused write (the key revoked mid-call), a refused download (a read
  // with a mutation effect) and a person suspended mid-call.
  for (const refused of [
    () => recheckTx({ key: null }),
    () => read(null),
    () =>
      recheckTx({
        key: keyRow(START),
        subject: { ...subjectRow, suspendedAt: iso(now) },
      }),
  ]) {
    const call = callScopedActor(keyActor(now));
    await c.authenticate(read().tx, call);
    const each = refused();
    await refuses(
      c.authenticate(each.tx, call, { effect: "mutation" }),
      "authentication-required",
    );
    // The call's next read does not reuse the check from before the
    // refusal: it checks in full and is refused too.
    const later = read(null);
    await refuses(c.authenticate(later.tx, call), "authentication-required");
    assert.deepEqual(names(later.calls), ["apiKeys.getValid"]);
  }
});

test("the key recheck refuses every mismatch and malformed actor", async () => {
  const now = START;
  const c = createServiceContext({ store: {}, tenantId, clock: () => now });
  const actor = keyActor(now);
  const refusedRows = [
    null,
    keyRow(now, { subjectId: randomUUID() }),
    keyRow(now, { tenantId: randomUUID() }),
    keyRow(now, { subjectSuspendedAt: iso(now - 1) }),
    // A loss recorded at or after the actor's evidence.
    keyRow(now, { subjectEligibilityRevokedAt: iso(actor.verifiedAt) }),
    // A loss recorded at or after the key's creation, before the evidence.
    keyRow(now, { subjectEligibilityRevokedAt: iso(now - DAY) }),
    keyRow(now, { eligibilityIdentityVersion: "v2" }),
    keyRow(now, { eligibilityCheckedAt: iso(actor.verifiedAt - 1) }),
  ];
  // A refused key is never bound for audit attribution.
  const bound = (calls) => calls.some(([name]) => name === "apiKeys.bindAudit");
  for (const key of refusedRows) {
    const { tx, calls } = recheckTx({ key });
    await refuses(c.authenticate(tx, actor), "authentication-required");
    assert.ok(!bound(calls));
  }
  for (const subject of [
    { ...subjectRow, objectId: randomUUID() },
    { ...subjectRow, tenantId: randomUUID() },
    { ...subjectRow, suspendedAt: iso(now) },
  ]) {
    const { tx, calls } = recheckTx({ key: keyRow(now), subject });
    await refuses(c.authenticate(tx, actor), "authentication-required");
    assert.ok(!bound(calls));
  }
  for (const changes of [
    { sessionId: "nope" },
    { sessionId: KEY.toUpperCase() },
    { sessionVersion: "0" },
    { sessionVersion: 1 },
    { verifiedAt: now + 1 },
    { expiresAt: now },
    { writableUntil: now + 60001 },
    { writableUntil: undefined },
    { eligible: false },
    { complete: undefined },
    { identityVersion: undefined },
    { credential: "token" },
    { credential: null },
  ]) {
    const { tx, calls } = recheckTx({ key: keyRow(now) });
    await refuses(
      c.authenticate(tx, keyActor(now, changes)),
      "authentication-required",
    );
    assert.deepEqual(calls, [], JSON.stringify(changes));
  }
  // recheckApiKey itself never accepts a session actor.
  await refuses(
    recheckApiKey(
      recheckTx({ key: keyRow(now) }).tx,
      keyActor(now, { credential: undefined }),
      now,
    ),
    "authentication-required",
  );
});

test("a session actor keeps the session recheck and never reads the key table", async () => {
  const now = START;
  const c = createServiceContext({ store: {}, tenantId, clock: () => now });
  const actor = keyActor(now, { sessionId: SESSION, credential: undefined });
  delete actor.credential;
  const { tx, calls } = recheckTx({
    key: keyRow(now),
    session: {
      id: SESSION,
      subjectId: SUBJECT,
      version: "1",
      absoluteExpiresAt: iso(now + 3600000),
      idleExpiresAt: iso(now + 600000),
    },
  });
  const state = await c.authenticate(tx, actor);
  assert.equal(state.session.id, SESSION);
  // Unchanged: no key read and no audit binding, even in a write transaction.
  assert.deepEqual(
    calls.map(([name]) => name),
    ["sessions.getValid", "readModels.subjects.get"],
  );
  // No session row: refused exactly as before.
  const missing = recheckTx({ key: keyRow(now) });
  await refuses(c.authenticate(missing.tx, actor), "authentication-required");
  assert.ok(missing.calls.every(([name]) => name !== "apiKeys.getValid"));
});

// ---------------------------------------------------------------------------
// Key authentication
// ---------------------------------------------------------------------------

/**
 * In-memory model of the key table's contract for authentication (find,
 * recordUse, revokeAll) and of the identity writes a loss performs. The
 * PostgreSQL suite proves the real statements.
 */
function keyModel(clock) {
  const state = {
    keys: new Map(),
    subjects: new Map(),
    log: [],
    events: [],
    fail: false,
  };
  const subject = (changes = {}) => {
    const value = {
      id: randomUUID(),
      tenantId,
      objectId: randomUUID(),
      displayName: "Kim",
      suspendedAt: null,
      eligibilityRevokedAt: null,
      ...changes,
    };
    state.subjects.set(value.id, value);
    return value;
  };
  const view = (key) => {
    const s = state.subjects.get(key.subjectId);
    return {
      ...structuredClone(key),
      subjectTenantId: s.tenantId,
      subjectObjectId: s.objectId,
      subjectDisplayName: s.displayName,
      subjectSuspendedAt: s.suspendedAt,
      subjectEligibilityRevokedAt: s.eligibilityRevokedAt,
    };
  };
  const tx = (mode) => ({
    apiKeys: {
      async find({ id }) {
        state.log.push(["find", id]);
        const key = state.keys.get(id);
        return key ? view(key) : null;
      },
      async recordUse({ id, version, now, minIntervalMs, evidence }) {
        assert.equal(mode, "write");
        state.log.push(["recordUse", id, evidence ? "evidence" : "use"]);
        const key = state.keys.get(id),
          s = key && state.subjects.get(key.subjectId);
        if (
          !key ||
          key.version !== version ||
          key.revokedAt !== null ||
          (key.expiresAt !== null && Date.parse(key.expiresAt) <= +now) ||
          s.suspendedAt !== null ||
          (evidence &&
            s.eligibilityRevokedAt !== null &&
            Date.parse(s.eligibilityRevokedAt) >= +evidence.checkedAt)
        )
          return null;
        if (
          key.lastUsedAt === null ||
          Date.parse(key.lastUsedAt) <= +now - minIntervalMs
        )
          key.lastUsedAt = now.toISOString();
        if (
          evidence &&
          +evidence.checkedAt >= Date.parse(key.eligibilityCheckedAt)
        )
          Object.assign(key, {
            eligibilityCheckedAt: evidence.checkedAt.toISOString(),
            eligibilityIdentityVersion: evidence.identityVersion,
            eligibilityGroupIds: [...evidence.groupIds],
          });
        // The row as stored, as the statement's RETURNING gives it.
        return {
          id,
          version,
          lastUsedAt: key.lastUsedAt,
          eligibilityCheckedAt: key.eligibilityCheckedAt,
          eligibilityIdentityVersion: key.eligibilityIdentityVersion,
          eligibilityGroupIds: [...key.eligibilityGroupIds],
        };
      },
      async revokeAll({ subjectId, now, reason }) {
        assert.equal(mode, "policy");
        let count = 0;
        for (const key of state.keys.values())
          if (
            key.subjectId === subjectId &&
            key.revokedAt === null &&
            (key.expiresAt === null || Date.parse(key.expiresAt) > +now)
          ) {
            Object.assign(key, {
              revokedAt: now.toISOString(),
              revokeReason: reason,
              version: String(+key.version + 1),
            });
            count++;
          }
        state.log.push(["revokeAll", subjectId, reason, count]);
        return count;
      },
    },
    sessions: {
      async revokeSubject({ subjectId, now }) {
        assert.equal(mode, "policy");
        state.subjects.get(subjectId).eligibilityRevokedAt = now.toISOString();
        state.log.push(["revokeSubject", subjectId]);
        return 0;
      },
    },
    outbox: {
      enqueue(event) {
        state.events.push(event);
      },
    },
  });
  const store = {
    async read(fn) {
      if (state.fail) throw new StoreError("store-unavailable");
      return fn(tx("read"));
    },
    async transaction(fn, { policyMutation = false } = {}) {
      if (state.fail) throw new StoreError("store-unavailable");
      state.log.push(["transaction", policyMutation ? "policy" : "write"]);
      return fn(tx(policyMutation ? "policy" : "write"));
    },
  };
  function key(
    owner,
    {
      createdAt = clock(),
      expiresAt = null,
      checkedAt = createdAt,
      groupIds = [groupId],
      identityVersion,
    } = {},
  ) {
    const id = randomUUID(),
      secret = generateApiKeySecret(id);
    state.keys.set(id, {
      id,
      tenantId,
      subjectId: owner.id,
      secretHash: hashApiKeySecret(pepper, secret),
      createdAt: iso(createdAt),
      expiresAt: expiresAt === null ? null : iso(expiresAt),
      lastUsedAt: null,
      revokedAt: null,
      revokeReason: null,
      version: "1",
      eligibilityCheckedAt: iso(checkedAt),
      eligibilityIdentityVersion:
        identityVersion ?? eligibilityVersion(config, owner.objectId, groupIds),
      eligibilityGroupIds: groupIds,
    });
    return { id, secret };
  }
  return { state, store, subject, key };
}
function liveAnswer(objectId, verifiedAt, cfg = config) {
  const groupIds = [groupId];
  return {
    tenantId,
    objectId,
    displayName: "Kim Live",
    groupIds,
    eligible: true,
    complete: true,
    identityVersion: eligibilityVersion(cfg, objectId, groupIds),
    verifiedAt,
    expiresAt: verifiedAt + cfg.evidenceMaxAgeMs,
  };
}
function harness({ config: cfg = config } = {}) {
  let now = START;
  const clock = () => now;
  const model = keyModel(clock);
  const directory = {
    mode: "eligible",
    calls: 0,
    answer: null,
    async inspect(objectId) {
      this.calls++;
      if (this.mode === "lost")
        throw new IdentityError("authentication-required");
      if (this.mode === "outage") throw new Error("Graph is down");
      return this.answer
        ? this.answer(objectId)
        : liveAnswer(objectId, clock(), cfg);
    },
  };
  const auth = createApiKeyAuthentication({
    store: model.store,
    config: cfg,
    principals: directory,
    pepper,
    credentialRevocations: hooked(),
    clock,
  });
  return {
    ...model,
    directory,
    auth,
    clock,
    advance: (ms) => (now += ms),
    authenticate: (secret, requestId = "req-1") =>
      auth.authenticateApiKey(secret, { requestId }),
    transactions: () =>
      model.state.log
        .filter(([kind]) => kind === "transaction")
        .map(([, mode]) => mode),
  };
}

test("evidence timing follows the configured evidence age, never the whole re-check window", () => {
  assert.deepEqual(apiKeyEvidenceTiming(config), {
    lifetimeMs: 10000,
    freshForMs: 5000,
    earlyMs: 6000,
  });
  assert.deepEqual(apiKeyEvidenceTiming(config5), {
    lifetimeMs: 300000,
    freshForMs: 300000 - API_KEY_EVIDENCE_REFRESH_MARGIN_MS,
    earlyMs: 180000,
  });
  // The evidence age may equal a shortened window; the window still caps it.
  const short = validateIdentityConfig({
    ...configInput,
    recheckWindowMs: 120000,
    evidenceMaxAgeMs: 120000,
  });
  assert.deepEqual(apiKeyEvidenceTiming(short), {
    lifetimeMs: 120000,
    freshForMs: 60000,
    earlyMs: 72000,
  });
  for (const cfg of [config, config5, short]) {
    const { lifetimeMs, freshForMs } = apiKeyEvidenceTiming(cfg);
    assert.ok(lifetimeMs <= cfg.evidenceMaxAgeMs);
    assert.ok(lifetimeMs <= cfg.recheckWindowMs);
    assert.ok(freshForMs < lifetimeMs);
  }
  throwsCode(
    () => apiKeyEvidenceTiming({ ...configInput }),
    "identity-unavailable",
  );
});

test("stored evidence older than its freshness is re-checked even inside the re-check window", async () => {
  // Evidence a minute old is well inside the 15-minute window, but older
  // than the configured 10-second evidence age allows: a live check runs.
  const h = harness();
  const kim = h.subject();
  const checkedAt = h.clock() - 60000;
  const { id, secret } = h.key(kim, { createdAt: checkedAt });
  const actor = await h.authenticate(secret);
  assert.equal(h.directory.calls, 1);
  assert.equal(actor.verifiedAt, h.clock());
  assert.equal(actor.expiresAt, h.clock() + LIFETIME);
  assert.equal(h.state.keys.get(id).eligibilityCheckedAt, iso(h.clock()));
  // Fresh evidence authorizes until its evidence age ends, as a live check
  // would, and leaves at least the refresh margin (here half the age).
  h.advance(FRESH_FOR - 1);
  const fresh = await h.authenticate(secret);
  assert.equal(h.directory.calls, 1);
  assert.equal(fresh.verifiedAt, actor.verifiedAt);
  assert.equal(fresh.expiresAt, actor.verifiedAt + LIFETIME);
  assert.equal(fresh.writableUntil, actor.verifiedAt + LIFETIME);
  assert.ok(fresh.expiresAt - h.clock() > LIFETIME - FRESH_FOR);
  h.advance(1);
  await h.authenticate(secret);
  assert.equal(h.directory.calls, 2);
});

test("fresh persisted evidence authenticates without a directory call; last use at most once a minute", async () => {
  // Five-minute evidence: fresh for four, so the last-use minute fits.
  const h = harness({ config: config5 });
  const kim = h.subject();
  const checkedAt = h.clock() - 60000;
  const { id, secret } = h.key(kim, { createdAt: checkedAt });
  const actor = await h.authenticate(secret);
  assert.equal(h.directory.calls, 0);
  assert.deepEqual(actor, {
    tenantId,
    objectId: kim.objectId,
    displayName: "Kim",
    groupIds: [groupId],
    eligible: true,
    complete: true,
    identityVersion: eligibilityVersion(config, kim.objectId, [groupId]),
    verifiedAt: checkedAt,
    expiresAt: checkedAt + config5.evidenceMaxAgeMs,
    writableUntil: checkedAt + config5.evidenceMaxAgeMs,
    id: kim.id,
    sessionId: id,
    sessionVersion: "1",
    credential: API_KEY_CREDENTIAL,
  });
  assert.equal(sessionAccess(actor, h.clock()), "full");
  // The first use is recorded; uses inside the minute write nothing.
  assert.deepEqual(h.transactions(), ["write"]);
  assert.equal(h.state.keys.get(id).lastUsedAt, iso(h.clock()));
  h.advance(API_KEY_LAST_USED_INTERVAL_MS - 1);
  await h.authenticate(secret);
  assert.deepEqual(h.transactions(), ["write"]);
  h.advance(1);
  await h.authenticate(secret);
  assert.deepEqual(h.transactions(), ["write", "write"]);
  assert.equal(h.state.keys.get(id).lastUsedAt, iso(h.clock()));
  assert.equal(h.directory.calls, 0);
  // Evidence never advanced without a directory check.
  assert.equal(h.state.keys.get(id).eligibilityCheckedAt, iso(checkedAt));
});

test("the endpoint's admission runs in the key's own read transaction while its evidence is fresh", async () => {
  const h = harness({ config: config5 });
  const kim = h.subject();
  const { id, secret } = h.key(kim, { createdAt: h.clock() - 60000 });
  const reads = [];
  const read = h.store.read;
  h.store.read = (fn) =>
    read((tx) => {
      reads.push(tx);
      return fn(tx);
    });
  const admitted = [];
  const admit = async (tx, actor) => {
    admitted.push([tx, actor]);
    return { ...actor, admitted: true };
  };
  const actor = await h.auth.authenticateApiKey(secret, {
    requestId: "req-1",
    admit,
  });
  // One read transaction: the key read and the admission.
  assert.equal(reads.length, 1);
  assert.equal(admitted.length, 1);
  assert.equal(admitted[0][0], reads[0]);
  assert.equal(admitted[0][1].sessionId, id);
  assert.equal(actor.admitted, true);
  // Stale evidence: the directory answers first, then the admission runs in
  // a read transaction of its own.
  h.advance(5 * 60000);
  reads.length = admitted.length = 0;
  await h.auth.authenticateApiKey(secret, { requestId: "req-2", admit });
  assert.equal(h.directory.calls, 1);
  assert.equal(reads.length, 2);
  assert.equal(admitted[0][0], reads[1]);
  // A refused admission refuses the request; a refused key is never admitted.
  await refuses(
    h.auth.authenticateApiKey(secret, {
      requestId: "req-3",
      admit: async () => {
        throw new IdentityError("authentication-required");
      },
    }),
    "authentication-required",
  );
  reads.length = admitted.length = 0;
  h.state.keys.get(id).revokedAt = iso(h.clock());
  await refuses(
    h.auth.authenticateApiKey(secret, { requestId: "req-4", admit }),
    "authentication-required",
  );
  assert.equal(admitted.length, 0);
  await refuses(
    h.auth.authenticateApiKey(secret, { requestId: "req-5", admit: true }),
    "identity-unavailable",
  );
});

test("the bearer authentication admits a fresh call-scoped actor per request, also without an admitting authenticator", async () => {
  const now = START;
  const base = keyActor(now);
  const connected = [];
  const connect = async ({ actor, tx }) => connected.push({ actor, tx });
  const admitting = mcpBearerAuthentication({
    authenticateApiKey: async (secret, { admit }) => admit("tx-1", base),
    connect,
  });
  const one = await admitting("s", { requestId: "r" });
  const two = await admitting("s", { requestId: "r" });
  assert.notEqual(one, base);
  assert.notEqual(one, two);
  assert.deepEqual(one, base);
  assert.deepEqual(
    connected.map(({ actor, tx }) => [actor === one || actor === two, tx]),
    [
      [true, "tx-1"],
      [true, "tx-1"],
    ],
  );
  // An authenticator that ignores `admit`: the decision still runs.
  connected.length = 0;
  const plain = mcpBearerAuthentication({
    authenticateApiKey: async () => base,
    connect,
  });
  const three = await plain("s", { requestId: "r" });
  assert.equal(connected.length, 1);
  assert.equal(connected[0].actor, three);
  assert.equal(connected[0].tx, undefined);
  assert.notEqual(three, base);
  // The connect gate decides in the transaction it is given.
  const gate = createMcpConnectGate({
    store: {
      read: () => assert.fail("the gate must use the given transaction"),
    },
    tenantId,
    clock: () => now,
  });
  const { tx, calls } = recheckTx({ key: keyRow(now), readOnly: true });
  await assert.rejects(gate.authorize({ actor: base, tx }));
  assert.deepEqual(calls.map(([name]) => name).slice(0, 2), [
    "apiKeys.getValid",
    "readModels.subjects.get",
  ]);
});

test("the admission's key recheck takes the key row its authentication just read, once, and only in a read", async () => {
  const now = START;
  const c = createServiceContext({ store: {}, tenantId, clock: () => now });
  const names = (calls) => calls.map(([name]) => name);
  // The authentication's row (apiKeys.find): getValid's fields and more.
  const found = (changes = {}) => ({
    ...keyRow(now),
    revokedAt: null,
    secretHash: "00",
    subjectTenantId: tenantId,
    ...changes,
  });
  const read = () => recheckTx({ key: keyRow(now), readOnly: true });
  // The admission in the same read transaction reads only the person.
  const first = read();
  const forget = rememberAuthenticatedKey(first.tx, found());
  const checked = await c.authenticate(
    first.tx,
    callScopedActor(keyActor(now)),
  );
  assert.deepEqual(names(first.calls), ["readModels.subjects.get"]);
  assert.equal(checked.session.id, KEY);
  // Taken once: a later recheck in that transaction reads the key again.
  await c.authenticate(first.tx, keyActor(now));
  assert.deepEqual(names(first.calls), [
    "readModels.subjects.get",
    "apiKeys.getValid",
    "readModels.subjects.get",
  ]);
  forget();
  // getValid's own conditions: a revoked key, an expired one, another
  // version, another key: the row is not taken, the key is read.
  for (const row of [
    found({ revokedAt: iso(now - 1) }),
    found({ expiresAt: iso(now) }),
    found({ version: "2" }),
    found({ id: randomUUID() }),
  ]) {
    const each = read();
    rememberAuthenticatedKey(each.tx, row);
    await c.authenticate(each.tx, callScopedActor(keyActor(now)));
    assert.deepEqual(names(each.calls), [
      "apiKeys.getValid",
      "readModels.subjects.get",
    ]);
  }
  // A write transaction and a read with a mutation effect read the key.
  const write = recheckTx({ key: keyRow(now) });
  rememberAuthenticatedKey(write.tx, found());
  await c.authenticate(write.tx, callScopedActor(keyActor(now)));
  assert.deepEqual(names(write.calls), [
    "apiKeys.getValid",
    "readModels.subjects.get",
    "apiKeys.bindAudit",
  ]);
  const download = read();
  rememberAuthenticatedKey(download.tx, found());
  await c.authenticate(download.tx, callScopedActor(keyActor(now)), {
    effect: "mutation",
  });
  assert.deepEqual(names(download.calls), [
    "apiKeys.getValid",
    "readModels.subjects.get",
  ]);
  // Forgotten (the admission ended): the key is read.
  const later = read();
  rememberAuthenticatedKey(later.tx, found())();
  await c.authenticate(later.tx, callScopedActor(keyActor(now)));
  assert.deepEqual(names(later.calls), [
    "apiKeys.getValid",
    "readModels.subjects.get",
  ]);
  // A taken row still passes every check of a key row: a suspended person,
  // a newer loss of eligibility or another identity version is refused.
  for (const row of [
    found({ subjectSuspendedAt: iso(now) }),
    found({ subjectEligibilityRevokedAt: iso(now) }),
    found({ eligibilityIdentityVersion: "v2" }),
    found({ tenantId: randomUUID() }),
  ]) {
    const each = read();
    rememberAuthenticatedKey(each.tx, row);
    await refuses(
      c.authenticate(each.tx, callScopedActor(keyActor(now))),
      "authentication-required",
    );
    assert.deepEqual(each.calls, []);
  }
});

test("a remembered key row answers exactly what getValid answers, its stored groups included", async () => {
  // DG-458: a render grant admits an API key only when the groups its row
  // holds hash to the grant's sealed digest, so the remembered answer must
  // carry them as getValid does. Both read one database row: getValid's
  // columns are the ones its own SELECT names.
  const now = new Date(START);
  const groupIds = [randomUUID(), randomUUID()].sort();
  const stored = {
    id: KEY,
    tenant_id: tenantId,
    subject_id: SUBJECT,
    secret_hash: "00",
    created_at: new Date(START - DAY),
    expires_at: new Date(START + DAY),
    last_used_at: null,
    revoked_at: null,
    version: "1",
    eligibility_checked_at: new Date(START - 1000),
    eligibility_identity_version: "v1",
    eligibility_group_ids: groupIds,
    subject_tenant_id: tenantId,
    subject_object_id: randomUUID(),
    subject_display_name: "Kim",
    subject_suspended_at: null,
    subject_eligibility_revoked_at: null,
    subject_invited: false,
  };
  const selected = (sql) =>
    sql
      .slice("SELECT ".length, sql.indexOf(" FROM api_keys k"))
      .split(/,(?![^(]*\))/)
      .map((column) => column.split(/ AS |\./).at(-1));
  const { apiKeys } = apiKeyRepositories({
    canWrite() {
      return true;
    },
    write() {},
    async query(sql) {
      return {
        rows: [
          Object.fromEntries(
            selected(sql).map((column) => {
              assert.ok(Object.hasOwn(stored, column), column);
              return [column, stored[column]];
            }),
          ),
        ],
      };
    },
  });
  const args = { id: KEY, version: "1", now };
  const valid = await apiKeys.getValid(args);
  assert.deepEqual(valid.eligibilityGroupIds, groupIds);
  assert.deepEqual(
    rememberedValidKey(await apiKeys.find({ id: KEY }), args),
    valid,
  );
});

test("a fresh key's admission rechecks it without reading the key row again", async () => {
  const h = harness({ config: config5 });
  const kim = h.subject();
  const { secret } = h.key(kim, { createdAt: h.clock() - 60000 });
  const c = createServiceContext({
    store: {},
    tenantId,
    clock: () => h.clock(),
  });
  // The model's read transaction, with what a service recheck uses.
  const read = h.store.read;
  h.store.read = (fn) =>
    read((tx) =>
      fn(
        Object.assign(tx, {
          canWrite() {
            return false;
          },
          write() {
            throw new StoreError("read-only-transaction");
          },
          apiKeys: {
            ...tx.apiKeys,
            // Never answers: the admission must not need it.
            async getValid() {
              h.state.log.push(["getValid"]);
              return null;
            },
          },
          readModels: {
            withMetadataBudget: () => ({
              subjects: {
                async get({ id }) {
                  h.state.log.push(["subject", id]);
                  return h.state.subjects.get(id);
                },
              },
              metadataConsumption: () => ({ total: "0", headers: "0" }),
            }),
          },
        }),
      ),
    );
  const actor = await h.auth.authenticateApiKey(secret, {
    requestId: "req-1",
    admit: async (tx, authenticated) => {
      const scoped = callScopedActor(authenticated);
      await c.authenticate(tx, scoped);
      return scoped;
    },
  });
  assert.equal(actor.id, kim.id);
  assert.equal(h.directory.calls, 0);
  // The key row read once, the person once (the first use's last-use
  // write is a write transaction of its own).
  assert.deepEqual(
    h.state.log
      .map(([kind]) => kind)
      .filter((kind) => ["find", "getValid", "subject"].includes(kind)),
    ["find", "subject"],
  );
});

test("evidence at the end of its freshness is re-checked live and persisted", async () => {
  const h = harness();
  const kim = h.subject();
  const fresh = h.key(kim, { createdAt: h.clock() - FRESH_FOR + 1 });
  await h.authenticate(fresh.secret);
  assert.equal(h.directory.calls, 0);
  const due = h.key(kim, { createdAt: h.clock() - FRESH_FOR });
  const actor = await h.authenticate(due.secret);
  assert.equal(h.directory.calls, 1);
  assert.equal(actor.verifiedAt, h.clock());
  assert.equal(actor.displayName, "Kim Live");
  // A live check authorizes writes for at most its own evidence lifetime.
  assert.equal(actor.expiresAt, h.clock() + config.evidenceMaxAgeMs);
  assert.equal(actor.writableUntil, h.clock() + config.evidenceMaxAgeMs);
  const row = h.state.keys.get(due.id);
  assert.equal(row.eligibilityCheckedAt, iso(h.clock()));
  assert.equal(row.lastUsedAt, iso(h.clock()));
  assert.deepEqual(
    h.state.log
      .filter(([kind]) => kind === "recordUse")
      .map(([, id, what]) => [id, what]),
    [
      [fresh.id, "use"],
      [due.id, "evidence"],
    ],
  );
  // The persisted evidence is fresh again.
  h.advance(1000);
  await h.authenticate(due.secret);
  assert.equal(h.directory.calls, 1);
});

// DG-339 (event-time refinements), as for sessions: two live checks of one
// key overlap. Check A reads the directory first and sees an extra group X;
// check B reads it later, without X, and commits first. A's write then
// stores no evidence (the stored evidence is monotonic), so X was never
// stored and no access mark records it. A must act with the evidence the
// key row holds, not its own.
test("an older overlapping key check acts with the evidence the key stored, not its own wider groups", async () => {
  const h = harness();
  const kim = h.subject();
  const due = h.key(kim, { createdAt: h.clock() - FRESH_FOR });
  const extra = "44444444-4444-4444-8444-444444444444";
  const wider = [groupId, extra].sort();
  const inspect = h.directory.inspect.bind(h.directory);
  let release, inspected;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const read = new Promise((resolve) => {
    inspected = resolve;
  });
  let calls = 0;
  h.directory.inspect = async (objectId, ...rest) => {
    if (++calls > 1) return inspect(objectId, ...rest);
    // Check A: the directory answers now (with X), the answer is used later.
    const verifiedAt = h.clock();
    const answer = {
      ...liveAnswer(objectId, verifiedAt),
      groupIds: wider,
      identityVersion: eligibilityVersion(config, objectId, wider),
    };
    inspected(answer);
    await gate;
    return answer;
  };
  const first = h.authenticate(due.secret, "req-a");
  const older = await read;
  assert.deepEqual(older.groupIds, wider);
  h.advance(1000);
  const newer = await h.authenticate(due.secret, "req-b");
  assert.deepEqual(newer.groupIds, [groupId]);
  assert.equal(newer.verifiedAt, h.clock());
  release();
  const actor = await first;
  const row = h.state.keys.get(due.id);
  assert.deepEqual(row.eligibilityGroupIds, [groupId]);
  assert.equal(row.eligibilityCheckedAt, iso(newer.verifiedAt));
  assert.deepEqual(actor.groupIds, [groupId]);
  assert.equal(actor.verifiedAt, newer.verifiedAt);
  assert.equal(actor.identityVersion, newer.identityVersion);
  // Still bounded by its own check's evidence lifetime.
  assert.ok(actor.expiresAt <= older.expiresAt);
  assert.ok(actor.writableUntil <= actor.expiresAt);
  // Both checks wrote once, in one transaction each: no statement added.
  assert.deepEqual(
    h.state.log
      .filter(([kind]) => kind === "recordUse")
      .map(([, id, what]) => [id, what]),
    [
      [due.id, "evidence"],
      [due.id, "evidence"],
    ],
  );
  assert.deepEqual(h.transactions(), ["write", "write"]);
});

test("directory outage: full access inside the window, read-only grace, then refused", async () => {
  const h = harness();
  const kim = h.subject();
  h.directory.mode = "outage";
  const now = h.clock();
  // Older than the evidence age, so it is re-checked; in the outage it keeps
  // full access until the re-check window ends, exactly as for sessions.
  const inWindow = h.key(kim, { createdAt: now - LIFETIME - 60000 });
  const actor = await h.authenticate(inWindow.secret);
  assert.equal(h.directory.calls, 1);
  assert.equal(actor.verifiedAt, now - LIFETIME - 60000);
  assert.equal(actor.writableUntil, actor.verifiedAt + WINDOW);
  assert.equal(actor.expiresAt, actor.writableUntil + GRACE);
  assert.equal(sessionAccess(actor, now), "full");
  const grace = h.key(kim, { createdAt: now - WINDOW - 60000 });
  const readOnly = await h.authenticate(grace.secret);
  assert.equal(sessionAccess(readOnly, now), "read-only");
  assert.equal(readOnly.expiresAt, now - 60000 + GRACE);
  const over = h.key(kim, { createdAt: now - WINDOW - GRACE });
  await refuses(h.authenticate(over.secret), "identity-unavailable");
  // Only last uses were written; evidence never advanced in the outage.
  assert.ok(
    h.state.log.every(
      ([kind, , what]) => kind !== "recordUse" || what === "use",
    ),
  );
});

test("delegated access: a valid key keeps working however long ago its person signed in", async () => {
  // Owner decision 2026-10-20: a release drops every held sign-in token, so
  // the directory cannot be asked; AI clients must keep working as long as
  // the key is valid and the person is not suspended or recorded as lost.
  const delegated = validateIdentityConfig({
    ...configInput,
    directoryAccess: "delegated",
  });
  const h = harness({ config: delegated });
  const kim = h.subject();
  // No held token answers the re-check: the directory reports an outage.
  h.directory.mode = "outage";
  const now = h.clock();
  // Checked 30 days ago, far past the window, its grace and any session.
  const old = h.key(kim, { createdAt: now - 30 * DAY });
  const actor = await h.authenticate(old.secret);
  assert.equal(h.directory.calls, 1);
  assert.equal(actor.verifiedAt, now - 30 * DAY);
  assert.equal(actor.writableUntil, now + LIFETIME);
  assert.equal(actor.expiresAt, actor.writableUntil);
  assert.equal(sessionAccess(actor, now), "full");
  // Revocation, suspension and a recorded loss still stop it.
  const revoked = h.key(kim, { createdAt: now - 30 * DAY });
  Object.assign(h.state.keys.get(revoked.id), {
    revokedAt: iso(now - 1),
    revokeReason: "owner",
  });
  await refuses(h.authenticate(revoked.secret), "authentication-required");
  const sam = h.subject();
  const samKey = h.key(sam, { createdAt: now - 30 * DAY });
  sam.suspendedAt = iso(now - 10);
  await refuses(h.authenticate(samKey.secret), "authentication-required");
  const ann = h.subject();
  const annKey = h.key(ann, { createdAt: now - 30 * DAY });
  ann.eligibilityRevokedAt = iso(now - DAY);
  await refuses(h.authenticate(annKey.secret), "authentication-required");
  // Application access keeps the re-check window and its grace.
  const strict = harness();
  strict.directory.mode = "outage";
  const lee = strict.subject();
  const leeKey = strict.key(lee, { createdAt: strict.clock() - 30 * DAY });
  await refuses(strict.authenticate(leeKey.secret), "identity-unavailable");
});

test("evidence that no longer matches the eligibility configuration fails closed in an outage", async () => {
  const h = harness();
  const kim = h.subject();
  const now = h.clock();
  const changed = h.key(kim, {
    createdAt: now - 60000,
    identityVersion: eligibilityVersion(
      { ...config, eligibilityGroupIds: [randomUUID()] },
      kim.objectId,
      [groupId],
    ),
  });
  h.directory.mode = "outage";
  await refuses(h.authenticate(changed.secret), "identity-unavailable");
  assert.equal(h.directory.calls, 1);
  // A live check replaces it.
  h.directory.mode = "eligible";
  assert.equal((await h.authenticate(changed.secret)).verifiedAt, now);
  // Stored groups without an eligibility group prove nothing either.
  const outside = h.key(kim, {
    createdAt: now - 60000,
    groupIds: ["00000000-0000-4000-8000-0000000000e1"],
  });
  h.directory.mode = "outage";
  await refuses(h.authenticate(outside.secret), "identity-unavailable");
});

test("a positive loss revokes every key and session of the person at once, then refuses", async () => {
  const h = harness();
  const kim = h.subject(),
    lee = h.subject();
  const now = h.clock();
  const due = h.key(kim, { createdAt: now - WINDOW });
  const other = h.key(kim, { createdAt: now - 1000 });
  const expired = h.key(kim, {
    createdAt: now - 8 * DAY,
    expiresAt: now - DAY,
  });
  const lees = h.key(lee, { createdAt: now - WINDOW });
  h.directory.mode = "lost";
  await refuses(
    h.authenticate(due.secret, "req-loss"),
    "authentication-required",
  );
  assert.deepEqual(h.transactions(), ["policy"]);
  assert.deepEqual(
    h.state.log.filter(([kind]) =>
      ["revokeAll", "revokeSubject"].includes(kind),
    ),
    [
      ["revokeAll", kim.id, "eligibility-lost", 2],
      ["revokeSubject", kim.id],
    ],
  );
  assert.deepEqual(h.state.events, [
    { type: "access.revoked", resourceId: kim.id, requestId: "req-loss" },
  ]);
  for (const k of [due, other])
    assert.equal(h.state.keys.get(k.id).revokeReason, "eligibility-lost");
  assert.equal(h.state.keys.get(expired.id).revokedAt, null);
  assert.equal(h.state.keys.get(lees.id).revokedAt, null);
  // Revoked keys stay refused when the directory allows the person again.
  h.directory.mode = "eligible";
  await refuses(h.authenticate(other.secret), "authentication-required");
  await refuses(h.authenticate(due.secret), "authentication-required");
  await h.authenticate(lees.secret);
});

test("refusals: malformed, unknown, wrong, revoked, expired, suspended, foreign, lost after creation", async () => {
  const h = harness();
  const kim = h.subject();
  const now = h.clock();
  const good = h.key(kim, { createdAt: now - 1000 });
  for (const bad of [
    undefined,
    null,
    42,
    "",
    "atlas_",
    `${good.secret}A`,
    good.secret.slice(0, -1),
    ` ${good.secret}`,
    good.secret.replace("atlas_", "ATLAS_"),
    `Bearer ${good.secret}`,
  ])
    await refuses(h.authenticate(bad), "authentication-required");
  assert.deepEqual(h.state.log, []);
  // A well-formed secret of an unknown key, and the right key ID with
  // another secret.
  await refuses(
    h.authenticate(generateApiKeySecret(randomUUID())),
    "authentication-required",
  );
  await refuses(
    h.authenticate(generateApiKeySecret(good.id)),
    "authentication-required",
  );
  const revoked = h.key(kim, { createdAt: now - 1000 });
  Object.assign(h.state.keys.get(revoked.id), {
    revokedAt: iso(now - 1),
    revokeReason: "owner",
  });
  await refuses(h.authenticate(revoked.secret), "authentication-required");
  const expired = h.key(kim, { createdAt: now - 7 * DAY, expiresAt: now });
  await refuses(h.authenticate(expired.secret), "authentication-required");
  const foreign = h.key(kim, { createdAt: now - 1000 });
  h.state.keys.get(foreign.id).tenantId = randomUUID();
  await refuses(h.authenticate(foreign.secret), "authentication-required");
  const moved = h.subject({ tenantId: randomUUID() });
  const movedKey = h.key(moved, { createdAt: now - 1000 });
  await refuses(h.authenticate(movedKey.secret), "authentication-required");
  const sam = h.subject();
  const samKey = h.key(sam, { createdAt: now - 1000 });
  sam.suspendedAt = iso(now - 10);
  await refuses(h.authenticate(samKey.secret), "authentication-required");
  // A loss recorded after the key's creation (through a session) ends it
  // even before the database marked it revoked.
  const ann = h.subject();
  const annKey = h.key(ann, { createdAt: now - 5000 });
  ann.eligibilityRevokedAt = iso(now - 4000);
  await refuses(h.authenticate(annKey.secret), "authentication-required");
  assert.equal(h.directory.calls, 0);
  assert.deepEqual(h.transactions(), []);
  // The good key still works.
  await h.authenticate(good.secret);
});

test("an incomplete or inconsistent directory answer refuses without revoking", async () => {
  const h = harness();
  const kim = h.subject();
  const now = h.clock();
  const due = h.key(kim, { createdAt: now - WINDOW });
  for (const changes of [
    { complete: false },
    { eligible: false },
    { objectId: randomUUID() },
    { tenantId: randomUUID() },
    { expiresAt: now },
    { verifiedAt: now + 1 },
    { groupIds: "nope" },
    { identityVersion: undefined },
  ]) {
    h.directory.answer = (objectId) => ({
      ...liveAnswer(objectId, now),
      ...changes,
    });
    await refuses(h.authenticate(due.secret), "authentication-required");
  }
  assert.deepEqual(h.transactions(), []);
  assert.equal(h.state.keys.get(due.id).revokedAt, null);
  // A loss recorded while the directory was asked wins over its answer.
  h.directory.answer = (objectId) => {
    kim.eligibilityRevokedAt = iso(now);
    return liveAnswer(objectId, now);
  };
  await refuses(h.authenticate(due.secret), "authentication-required");
});

test("authentication fails closed without a pepper, with a bad request ID or store", async () => {
  const h = harness();
  const kim = h.subject();
  const key = h.key(kim, { createdAt: h.clock() - 1000 });
  for (const missing of [undefined, Buffer.alloc(16), "pepper"]) {
    const auth = createApiKeyAuthentication({
      store: h.store,
      config,
      principals: h.directory,
      pepper: missing,
      credentialRevocations: hooked(),
      clock: h.clock,
    });
    await refuses(
      auth.authenticateApiKey(key.secret, { requestId: "r" }),
      "identity-unavailable",
    );
  }
  for (const requestId of [undefined, "", "x".repeat(129), "a\nb", 7])
    await refuses(
      h.auth.authenticateApiKey(key.secret, { requestId }),
      "identity-unavailable",
    );
  assert.deepEqual(h.state.log, []);
  h.state.fail = true;
  await refuses(h.authenticate(key.secret), "identity-unavailable");
  throwsCode(
    () =>
      createApiKeyAuthentication({
        store: h.store,
        config: { ...configInput },
        principals: h.directory,
        pepper,
        credentialRevocations: hooked(),
      }),
    "identity-unavailable",
  );
  assert.throws(
    () =>
      createApiKeyAuthentication({
        store: {},
        config,
        principals: h.directory,
        pepper,
        credentialRevocations: hooked(),
      }),
    /Invalid API key authentication configuration/,
  );
  assert.ok(Object.isFrozen(h.auth));
});

/** Registries a key factory must refuse: none, or one without the hook. */
function unhookedRegistries() {
  const other = createCredentialRevocations();
  other.register("device-token", {
    revokeAll: async () => 0,
    countActive: async (tx, { subjectIds }) => subjectIds.map(() => 0),
  });
  return [
    undefined,
    null,
    {},
    createCredentialRevocations(),
    other,
    { ...hooked(), kinds: () => ["api-key"], revokeAll: undefined },
    {
      ...hooked(),
      kinds() {
        throw new Error("broken");
      },
    },
  ];
}
const NO_HOOK = /api-key hook registered \(registerApiKeyRevocation\)/;

test("key authentication cannot be built where administration could not end keys", () => {
  const h = harness();
  for (const credentialRevocations of unhookedRegistries())
    assert.throws(
      () =>
        createApiKeyAuthentication({
          store: h.store,
          config,
          principals: h.directory,
          pepper,
          credentialRevocations,
          clock: h.clock,
        }),
      NO_HOOK,
    );
});

// ---------------------------------------------------------------------------
// Key services and the revocation hook (store-free paths)
// ---------------------------------------------------------------------------

test("the revocation hook ends and counts keys through the caller's transaction", async () => {
  const calls = [];
  const tx = {
    apiKeys: {
      async revokeAll(input) {
        calls.push(["revokeAll", input]);
        return 2;
      },
      async countActive(input) {
        calls.push(["countActive", input]);
        return input.subjectIds.map((_, i) => i);
      },
    },
  };
  const registry = createCredentialRevocations();
  assert.equal(registerApiKeyRevocation(registry), registry);
  assert.deepEqual(registry.kinds(), ["api-key"]);
  // Registered once; a second registration or a non-registry is an error.
  assert.throws(
    () => registerApiKeyRevocation(registry),
    /Invalid credential revocation hook/,
  );
  for (const bad of [undefined, null, {}, { register: true }])
    assert.throws(
      () => registerApiKeyRevocation(bad),
      /Invalid credential revocation registry/,
    );
  const now = new Date(START);
  assert.equal(
    await registry.revokeAll(tx, {
      subjectId: SUBJECT,
      now,
      reason: "suspension",
    }),
    2,
  );
  assert.deepEqual(
    await registry.countActive(tx, { subjectIds: [SUBJECT, KEY], now }),
    [0, 1],
  );
  assert.deepEqual(calls, [
    ["revokeAll", { subjectId: SUBJECT, now, reason: "suspension" }],
    ["countActive", { subjectIds: [SUBJECT, KEY], now }],
  ]);
  assert.ok(Object.isFrozen(createApiKeyRevoker()));
});

test("key services fail closed before the store: no pepper, an API-key caller, invalid input", async () => {
  const touched = [];
  const store = {
    read: async () => touched.push("read"),
    transaction: async () => touched.push("transaction"),
  };
  const actor = keyActor(START, { sessionId: SESSION });
  delete actor.credential;
  const valid = { name: "Laptop", validity: "30d" };
  const off = createApiKeyServices({
    store,
    tenantId,
    credentialRevocations: hooked(),
    clock: () => START,
  });
  for (const run of [
    () => off.list({ actor }),
    () => off.create({ actor, input: valid, requestId: "r" }),
    () => off.revoke({ actor, keyId: KEY, requestId: "r" }),
  ])
    await refuses(run(), "unavailable");
  const services = createApiKeyServices({
    store,
    tenantId,
    pepper,
    credentialRevocations: hooked(),
    clock: () => START,
  });
  assert.ok(Object.isFrozen(services));
  // No key is issued where administration could not end it.
  for (const credentialRevocations of unhookedRegistries())
    assert.throws(
      () =>
        createApiKeyServices({
          store,
          tenantId,
          pepper,
          credentialRevocations,
          clock: () => START,
        }),
      NO_HOOK,
    );
  const viaKey = keyActor(START);
  for (const run of [
    () => services.list({ actor: viaKey }),
    () => services.create({ actor: viaKey, input: valid, requestId: "r" }),
    () => services.revoke({ actor: viaKey, keyId: KEY, requestId: "r" }),
  ])
    await refuses(run(), "not-found");
  for (const input of [
    undefined,
    null,
    [],
    "x",
    { name: "a" },
    { validity: "7d" },
    { name: "a", validity: "2y" },
    { name: "a", validity: "7d", extra: 1 },
    { name: "", validity: "7d" },
    { name: "   ", validity: "7d" },
    { name: "a".repeat(65), validity: "7d" },
    { name: "a\tb", validity: "7d" },
    { name: "line\nbreak", validity: "7d" },
    { name: "x y", validity: "7d" },
    { name: "x\ud800", validity: "7d" },
    { name: 5, validity: "7d" },
    Object.create({ name: "a", validity: "7d" }),
    JSON.parse('{"name":"a","validity":"7d","__proto__":{}}'),
  ])
    await refuses(
      services.create({ actor, input, requestId: "r" }),
      "invalid-input",
    );
  for (const keyId of [undefined, "nope", KEY.toUpperCase()])
    await refuses(
      services.revoke({ actor, keyId, requestId: "r" }),
      "invalid-input",
    );
  await refuses(
    services.create({ actor, input: valid, requestId: "" }),
    "invalid-input",
  );
  assert.deepEqual(touched, []);
});

// ---------------------------------------------------------------------------
// Routes over HTTP (mounted; served here by a dispatcher with app.mjs's rules)
// ---------------------------------------------------------------------------

const ORIGIN = configInput.origin;
const people = {
  kim: {
    tenantId,
    id: SUBJECT,
    sessionId: SESSION,
    sessionVersion: "1",
    identityVersion: "v",
    expiresAt: Date.now() + 600000,
  },
};
const routeIdentity = {
  async authenticate({ sessionToken }) {
    if (sessionToken === "outage")
      throw new IdentityError("identity-unavailable");
    const actor = people[sessionToken];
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
const sampleSecret = generateApiKeySecret(KEY);
const sampleKey = {
  id: KEY,
  name: "Claude Code on my laptop",
  prefix: apiKeyPrefix(sampleSecret),
  createdAt: iso(START),
  expiresAt: iso(START + 30 * DAY),
  lastUsedAt: null,
  status: "active",
};
function keyServices(overrides = {}) {
  const calls = [];
  const record = (name, result) => async (input) => {
    calls.push([name, input]);
    return typeof result === "function" ? result(input) : result;
  };
  return {
    calls,
    services: {
      list: record(
        "list",
        overrides.list ?? { items: [sampleKey], limit: API_KEY_LIMIT },
      ),
      create: record(
        "create",
        overrides.create ?? { key: sampleKey, secret: sampleSecret },
      ),
      revoke: record("revoke", overrides.revoke ?? { revoked: true }),
    },
  };
}
const fails = (code) => () => {
  throw code === "session-read-only"
    ? new IdentityError(code)
    : new StoreError(code);
};
async function serve(t, dependencies, logger) {
  const match = compileRoutes([apiKeyRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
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
      await route.handler({ req, res, requestId, dependencies, logger });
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
function expectError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code, response.body);
  assert.equal(response.headers["cache-control"], "no-store");
}
const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who}` });
const unsafe = (who, extra = {}) => ({
  ...cookie(who),
  Origin: ORIGIN,
  "X-CSRF-Token": "csrf",
  ...extra,
});
function jsonBody(value, headers = {}) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return {
    body: text,
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(text),
      ...headers,
    },
  };
}
const LIST = "/api/v1/me/api-keys";
const ONE = `/api/v1/me/api-keys/${KEY}`;

test("GET lists the caller's keys after the session checks", async (t) => {
  const stub = keyServices();
  const port = await serve(t, {
    identity: routeIdentity,
    apiKeys: apiKeyAdapter({ apiKeyServices: stub.services }),
  });
  expectError(await call(port, LIST), 401, "authentication-required");
  const expired = await call(port, LIST, { headers: cookie("gone") });
  expectError(expired, 401, "authentication-required");
  assert.match(String(expired.headers["set-cookie"]), /Max-Age=0/);
  const outage = await call(port, LIST, { headers: cookie("outage") });
  expectError(outage, 503, "service-unavailable");
  assert.equal(outage.headers["set-cookie"], undefined);
  expectError(
    await call(port, `${LIST}?limit=5`, { headers: cookie("kim") }),
    400,
    "invalid-request",
  );
  assert.deepEqual(stub.calls, []);
  const ok = await call(port, LIST, { headers: cookie("kim") });
  assert.equal(ok.status, 200, ok.body);
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.deepEqual(ok.json, { items: [sampleKey], limit: 5 });
  assert.deepEqual(stub.calls, [["list", { actor: people.kim }]]);
  // HEAD is not a key route: the foundation refusal (no body on HEAD).
  assert.equal(
    (await call(port, LIST, { method: "HEAD", headers: cookie("kim") })).status,
    401,
  );
  // Service refusals.
  for (const [code, status, published] of [
    ["not-found", 404, "not-found"],
    ["unavailable", 503, "service-unavailable"],
    ["authentication-required", 401, "authentication-required"],
  ]) {
    const failing = await serve(t, {
      identity: routeIdentity,
      apiKeys: apiKeyAdapter({
        apiKeyServices: keyServices({ list: fails(code) }).services,
      }),
    });
    expectError(
      await call(failing, LIST, { headers: cookie("kim") }),
      status,
      published,
    );
  }
  // No key services (for example no valid pepper): 503 after the cookie.
  const bare = await serve(t, { identity: routeIdentity });
  expectError(await call(bare, LIST), 401, "authentication-required");
  expectError(
    await call(bare, LIST, { headers: cookie("kim") }),
    503,
    "service-unavailable",
  );
});

test("POST creates a key: CSRF first, strict headers and body, 201 with the one-time secret", async (t) => {
  const logs = [];
  const stub = keyServices();
  const port = await serve(
    t,
    {
      identity: routeIdentity,
      apiKeys: apiKeyAdapter({ apiKeyServices: stub.services }),
    },
    (entry) => logs.push(entry),
  );
  const input = { name: "Laptop", validity: "90d" };
  // Explicit headers win over the body's, so a test can send a wrong type.
  const post = (headers, body = jsonBody(input)) =>
    call(port, LIST, {
      method: "POST",
      headers: { ...body.headers, ...headers },
      body: body.body,
    });
  expectError(await post({}), 401, "authentication-required");
  expectError(await post(cookie("kim"), jsonBody(input)), 403, "csrf-invalid");
  expectError(
    await post(unsafe("kim", { "X-CSRF-Token": "other" })),
    403,
    "csrf-invalid",
  );
  expectError(
    await post(unsafe("kim", { Origin: "https://evil.example" })),
    403,
    "csrf-invalid",
  );
  for (const extra of [
    { "If-Match": '"x"' },
    { "Idempotency-Key": "k" },
    { "Content-Type": "text/plain" },
  ])
    expectError(await post(unsafe("kim", extra)), 400, "invalid-request");
  expectError(
    await post(unsafe("kim"), jsonBody("{not json")),
    400,
    "invalid-request",
  );
  expectError(
    await post(unsafe("kim"), jsonBody("[1]")),
    400,
    "invalid-request",
  );
  expectError(
    await post(
      unsafe("kim"),
      jsonBody({ name: "x".repeat(API_KEY_BODY_BYTES.create) }),
    ),
    413,
    "request-too-large",
  );
  expectError(
    await call(port, `${LIST}?x=1`, {
      method: "POST",
      headers: { ...unsafe("kim"), ...jsonBody(input).headers },
      body: jsonBody(input).body,
    }),
    400,
    "invalid-request",
  );
  assert.deepEqual(stub.calls, []);
  const created = await post(unsafe("kim", { "X-Request-Id": "client-id" }));
  assert.equal(created.status, 201, created.body);
  assert.equal(created.headers["cache-control"], "no-store");
  assert.deepEqual(created.json, { key: sampleKey, secret: sampleSecret });
  assert.equal(stub.calls.length, 1);
  const [[name, args]] = stub.calls;
  assert.equal(name, "create");
  assert.deepEqual(args.actor, people.kim);
  assert.deepEqual(args.input, input);
  // The audit request ID is the server's, never the client's.
  assert.match(
    args.requestId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.deepEqual(logs, [
    {
      event: "command-audited",
      requestId: "client-id",
      auditRequestId: args.requestId,
    },
  ]);
  assert.doesNotMatch(JSON.stringify(logs), new RegExp(sampleSecret));
  for (const [code, status, published] of [
    ["conflict", 409, "conflict"],
    ["invalid-input", 400, "invalid-request"],
    ["not-found", 404, "not-found"],
    ["unavailable", 503, "service-unavailable"],
    ["session-read-only", 503, "session-read-only"],
  ]) {
    const failing = await serve(t, {
      identity: routeIdentity,
      apiKeys: apiKeyAdapter({
        apiKeyServices: keyServices({ create: fails(code) }).services,
      }),
    });
    expectError(
      await call(failing, LIST, {
        method: "POST",
        headers: { ...unsafe("kim"), ...jsonBody(input).headers },
        body: jsonBody(input).body,
      }),
      status,
      published,
    );
  }
});

test("DELETE revokes one key: 204, no body, no If-Match", async (t) => {
  const stub = keyServices();
  const port = await serve(t, {
    identity: routeIdentity,
    apiKeys: apiKeyAdapter({ apiKeyServices: stub.services }),
  });
  const del = (path, headers, extra = {}) =>
    call(port, path, { method: "DELETE", headers, ...extra });
  expectError(await del(ONE, {}), 401, "authentication-required");
  expectError(await del(ONE, cookie("kim")), 403, "csrf-invalid");
  for (const extra of [{ "If-Match": '"x"' }, { "Idempotency-Key": "k" }])
    expectError(await del(ONE, unsafe("kim", extra)), 400, "invalid-request");
  for (const path of [
    "/api/v1/me/api-keys/nope",
    `/api/v1/me/api-keys/${KEY.toUpperCase()}`,
    `${ONE}?x=1`,
  ])
    expectError(await del(path, unsafe("kim")), 400, "invalid-request");
  expectError(
    await del(
      ONE,
      { ...unsafe("kim"), ...jsonBody({}).headers },
      {
        body: jsonBody({}).body,
      },
    ),
    400,
    "body-not-supported",
  );
  assert.deepEqual(stub.calls, []);
  const done = await del(ONE, unsafe("kim"));
  assert.equal(done.status, 204);
  assert.equal(done.body, "");
  assert.equal(done.headers.etag, undefined);
  assert.equal(done.headers["cache-control"], "no-store");
  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0][0], "revoke");
  assert.deepEqual(stub.calls[0][1].actor, people.kim);
  assert.equal(stub.calls[0][1].keyId, KEY);
  assert.match(stub.calls[0][1].requestId, /^[0-9a-f-]{36}$/);
  for (const [code, status, published] of [
    ["not-found", 404, "not-found"],
    ["session-read-only", 503, "session-read-only"],
    ["unavailable", 503, "service-unavailable"],
  ]) {
    const failing = await serve(t, {
      identity: routeIdentity,
      apiKeys: apiKeyAdapter({
        apiKeyServices: keyServices({ revoke: fails(code) }).services,
      }),
    });
    expectError(
      await call(failing, ONE, { method: "DELETE", headers: unsafe("kim") }),
      status,
      published,
    );
  }
  const bare = await serve(t, { identity: routeIdentity });
  expectError(
    await call(bare, ONE, { method: "DELETE", headers: unsafe("kim") }),
    503,
    "service-unavailable",
  );
});

test("the key routes are mounted exactly and collide with no other route", () => {
  assert.equal(managedRoute(LIST, "GET").name, "me-api-keys-list");
  assert.equal(managedRoute(LIST, "POST").name, "me-api-keys-create");
  assert.equal(
    managedRoute(LIST, "POST").maxBodyBytes,
    API_KEY_BODY_BYTES.create,
  );
  assert.equal(managedRoute(ONE, "DELETE").name, "me-api-keys-revoke");
  // Nothing else answers on these paths: the foundation 401.
  for (const [method, path] of [
    ["PUT", LIST],
    ["DELETE", LIST],
    ["GET", ONE],
    ["POST", ONE],
    ["GET", `${LIST}/`],
    ["GET", "/api/v1/me"],
  ])
    assert.equal(managedRoute(path, method), undefined, `${method} ${path}`);
  assert.doesNotThrow(() =>
    compileRoutes([
      folderRoutes,
      documentRoutes,
      historyRoutes,
      deletionRoutes,
      personalRoutes,
      proposalRoutes,
      moveRoutes,
      copyRoutes,
      adminRoutes,
      apiKeyRoutes,
    ]),
  );
  assert.deepEqual(
    apiKeyRoutes.map((r) => [r.method, r.path, r.maxBodyBytes]),
    [
      ["GET", LIST, undefined],
      ["POST", LIST, API_KEY_BODY_BYTES.create],
      ["DELETE", "/api/v1/me/api-keys/{keyId}", undefined],
    ],
  );
  assert.throws(() => apiKeyAdapter({}), /Invalid managed API key adapter/);
  assert.ok(
    Object.isFrozen(apiKeyAdapter({ apiKeyServices: keyServices().services })),
  );
});

// ---------------------------------------------------------------------------
// The contract (schema/managed-api.v1.json) and the Settings UI's agreed shapes
// ---------------------------------------------------------------------------

test("the contract carries exactly the code's key models, routes and bearer scheme", () => {
  for (const [name, model] of Object.entries(API_KEY_SCHEMAS))
    assert.deepEqual(contract.components.schemas[name], model, name);
  const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([, op]) => op["x-authorization-action"] === "api-key.manage")
      .map(([method, op]) => ({ path, method, op })),
  );
  assert.deepEqual(
    operations.map(({ path, method }) => `${method.toUpperCase()} ${path}`),
    apiKeyRoutes.map((r) => `${r.method} ${r.path}`),
  );
  assert.deepEqual(
    operations.map(({ op }) => op.operationId),
    ["listApiKeys", "createApiKey", "revokeApiKey"],
  );
  for (const { op } of operations) {
    assert.equal(op["x-status"], "implemented", op.operationId);
    assert.equal(op["x-work-item"], "DG-82", op.operationId);
  }
  assert.ok(contract["x-authorization-actions"]["api-key.manage"]);
  // The bearer scheme is the hosted MCP endpoint's, never a route's.
  assert.equal(
    contract.components.securitySchemes.personalApiKey.scheme,
    "bearer",
  );
  assert.match(
    contract.components.schemas.CreatedApiKey.properties.secret.pattern,
    /^\^atlas_/,
  );
  // The doc points at the contract instead of repeating it.
  const doc = readFileSync(
    new URL("../../docs/managed-api-keys.md", import.meta.url),
    "utf8",
  );
  assert.equal(doc.includes("## Proposed contract"), false);
  assert.match(doc, /schema\/managed-api\.v1\.json/);
});

test("server responses and requests satisfy the Settings UI's agreed shapes", () => {
  const variants = [
    sampleKey,
    { ...sampleKey, expiresAt: null, lastUsedAt: iso(START), status: "active" },
    { ...sampleKey, expiresAt: iso(START - 1), status: "expired" },
  ];
  for (const key of variants) {
    validateApiKeyModel("ApiKey", key);
    assert.ok(shapeValidator("ApiKey")(key));
  }
  const list = { items: variants, limit: API_KEY_LIMIT };
  validateApiKeyModel("ApiKeyList", list);
  assert.ok(shapeValidator("ApiKeyList")(list));
  const created = { key: sampleKey, secret: sampleSecret };
  validateApiKeyModel("CreatedApiKey", created);
  assert.ok(shapeValidator("CreatedApiKey")(created));
  // Every request the UI may send for a sensible name is accepted.
  for (const validity of API_KEY_VALIDITIES)
    for (const name of ["Laptop", "Claude Code – work", "😀".repeat(64)]) {
      const input = { name, validity };
      assert.ok(shapeValidator("CreateApiKeyRequest")(input));
      validateApiKeyModel("CreateApiKeyRequest", input);
    }
  // The server is stricter only about control characters.
  const tabbed = { name: "a\tb", validity: "7d" };
  assert.ok(shapeValidator("CreateApiKeyRequest")(tabbed));
  throwsCode(
    () => validateApiKeyModel("CreateApiKeyRequest", tabbed),
    "unavailable",
  );
});
