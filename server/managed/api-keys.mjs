import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { setActingPerson } from "./acting-person.mjs";
import { persistedEligibilityBasis } from "./directory.mjs";
import { requireIdentityConfig } from "./identity-config.mjs";
import { IdentityError } from "./identity-errors.mjs";
import { StoreError } from "./store-errors.mjs";
import {
  ALL_TOOL_GROUPS,
  DEFAULT_TOOL_GROUPS,
  TOOL_GROUPS,
} from "./mcp/groups.mjs";
import {
  API_KEY_CREDENTIAL,
  commandAudit,
  createServiceContext,
  rememberAuthenticatedKey,
} from "./service-context.mjs";
export { API_KEY_CREDENTIAL } from "./service-context.mjs";

/**
 * Personal API keys (owner decisions 2026-10-04; DG-82). A person holds at
 * most five active keys, each valid for 7, 30, 90 or 180 days, one year
 * (365 days) or without expiry, revocable at any time and shown once. An
 * external AI session presents a key to the hosted MCP endpoint
 * (routes/mcp.mjs) and acts as that person: `createApiKeyAuthentication`
 * turns the key into an actor every existing service accepts and rechecks in
 * its own transaction (`recheckApiKey` in service-context.mjs).
 *
 * Storage (migration 010) keeps only an HMAC-SHA-256 of the secret under the
 * server pepper `ATLAS_API_KEY_PEPPER`. Without a valid pepper every key
 * service and key authentication fails closed (503). The HTTP routes are in
 * routes/api-keys.mjs; composition.mjs wires routes, authentication and the
 * revocation hook. The contract is schema/managed-api.v1.json, whose
 * schemas equal API_KEY_SCHEMAS (docs/managed-api-keys.md).
 */
export const API_KEY_LIMIT = 5;
/** Most keys one list response carries (active ones always included). */
export const API_KEY_LIST_MAX = 100;
const DAY = 86400000;
/** Validity choices and their exact durations; `never` does not expire. */
export const API_KEY_VALIDITY_MS = Object.freeze({
  "7d": 7 * DAY,
  "30d": 30 * DAY,
  "90d": 90 * DAY,
  "180d": 180 * DAY,
  "1y": 365 * DAY,
  never: null,
});
export const API_KEY_VALIDITIES = Object.freeze(
  Object.keys(API_KEY_VALIDITY_MS),
);
export const API_KEY_AUDIT_ACTIONS = Object.freeze({
  create: "api-key.create",
  revoke: "api-key.revoke",
});
/**
 * The contract's authorization action of the key routes
 * (`x-authorization-actions`). Like ADMINISTRATION_ACTIONS it is outside
 * POLICY_ACTIONS and so never a Session capability: the key services
 * decide it themselves (own keys, browser session only).
 */
export const API_KEY_ACTIONS = Object.freeze(["api-key.manage"]);
/** A key records its last use at most once per this interval. */
export const API_KEY_LAST_USED_INTERVAL_MS = 60000;
/**
 * Stored evidence is re-checked this long before it stops authorizing
 * (`apiKeyEvidenceTiming`), so a request never starts on evidence that ends
 * inside its service transaction.
 */
export const API_KEY_EVIDENCE_REFRESH_MARGIN_MS = 60000;
/**
 * DG-592, the early sign-in check of work that outlives its call (`refreshEarly`): it is asked
 * for when less than `maxMs`, or less than `share` of the evidence's lifetime when that is
 * shorter, is left. After a check the directory did not answer, the next one waits `pauseMs`.
 * No call waits longer than `waitMs` for one: an MCP call has 11 seconds in all
 * (MCP_CALL_BUDGET_MS), a directory request up to 30 (`networkTimeoutMs`).
 */
export const API_KEY_EARLY_CHECK = Object.freeze({
  maxMs: 600000,
  share: 0.6,
  waitMs: 3000,
  pauseMs: 30000,
});
/**
 * How long a key's stored evidence of the last successful directory check
 * authorizes requests without a new check, for a validated identity
 * configuration: `{lifetimeMs, freshForMs, earlyMs}`.
 *
 * - `lifetimeMs`: the evidence authorizes (full access) until `checkedAt +
 *   lifetimeMs`, the configured evidence age (`evidenceMaxAgeMs`,
 *   `ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS`), never more than the re-check
 *   window. A session's live check authorizes exactly as long.
 * - `freshForMs`: stored evidence younger than this is used without asking
 *   the directory: the lifetime minus the refresh margin, or half the
 *   lifetime when that is longer. Older evidence is re-checked live.
 * - `earlyMs`: only `refreshEarly` uses it; it asks when less than this is
 *   left. For 5-minute evidence 3 minutes, so a check is asked for at most
 *   once in 2 minutes; for 30-second evidence 18 seconds.
 *
 * A directory outage is different and follows the sessions: the stored
 * evidence keeps full access until the re-check window ends, then read-only
 * grace for at most `outageGraceMs`.
 */
export function apiKeyEvidenceTiming(config) {
  requireIdentityConfig(config);
  const lifetimeMs = Math.min(config.recheckWindowMs, config.evidenceMaxAgeMs);
  return Object.freeze({
    lifetimeMs,
    freshForMs: Math.max(
      lifetimeMs - API_KEY_EVIDENCE_REFRESH_MARGIN_MS,
      Math.ceil(lifetimeMs / 2),
    ),
    earlyMs: Math.min(
      API_KEY_EARLY_CHECK.maxMs,
      Math.floor(lifetimeMs * API_KEY_EARLY_CHECK.share),
    ),
  });
}
/**
 * DG-592: when somebody whose sign-in check holds `leftMs` more has to ask for the status of
 * running work again, so that it does not end with the check: `{minutes, text}`. `minutes` are
 * those left, one of them kept in reserve, and at least 1. With less than two minutes left no
 * such promise holds, and the text says so. For an answer `leftMs` comes from the actor the call
 * worked with (`writableUntil` minus now); a text that stands before any call takes `earlyMs`.
 */
export function statusCallAdvice(leftMs) {
  const spare = Math.floor(
    (leftMs - API_KEY_EVIDENCE_REFRESH_MARGIN_MS) / 60000,
  );
  const minutes = Math.max(1, spare);
  const every = minutes === 1 ? "minute" : `${minutes} minutes`;
  return Object.freeze({
    minutes,
    text:
      spare >= 1
        ? `Call status at least every ${every} until the import has ended, or it may stop.`
        : "Little time is left before the import may stop. Call status again now, then at least every minute until it has ended.",
  });
}
/** Visible start of a secret: "atlas_" and six characters of the key ID. */
export const API_KEY_PREFIX_LENGTH = 12;

const SECRET_SCHEME = "atlas_";
// "atlas_" + base64url(16 key ID bytes ‖ 32 random bytes): 48 bytes encode to
// exactly 64 characters with no padding bits, so every match is canonical.
const SECRET_PATTERN = /^atlas_[A-Za-z0-9_-]{64}$/;
const HASH_DOMAIN = "atlas.api-key.v1\n";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PEPPER_TEXT = /^[A-Za-z0-9_-]{43,512}$/;
const UNKNOWN_KEY_HASH = Buffer.alloc(32);

const invalid = () => new StoreError("invalid-input");

/**
 * Decodes `ATLAS_API_KEY_PEPPER`: canonical unpadded base64url of at least
 * 32 bytes. The error never carries the value.
 */
export function parseApiKeyPepper(text) {
  if (typeof text !== "string" || !PEPPER_TEXT.test(text))
    throw new Error("Invalid API key pepper.");
  const bytes = Buffer.from(text, "base64url");
  if (bytes.length < 32 || bytes.toString("base64url") !== text)
    throw new Error("Invalid API key pepper.");
  return bytes;
}
/**
 * Sanitized pepper status for composition and readiness reporting:
 * `unconfigured`, `configured` or `invalid`. The decoded `pepper` is
 * non-enumerable (null unless configured), so serializing or logging the
 * result never includes it.
 */
export function apiKeyPepperFrom(text) {
  let status = "unconfigured",
    pepper = null;
  if (text !== undefined && text !== null && text !== "")
    try {
      pepper = parseApiKeyPepper(text);
      status = "configured";
    } catch {
      status = "invalid";
    }
  const result = { status };
  Object.defineProperty(result, "pepper", { value: pepper, enumerable: false });
  return Object.freeze(result);
}
const validPepper = (pepper) => Buffer.isBuffer(pepper) && pepper.length >= 32;

const uuidFromBytes = (bytes) => {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
/**
 * A new secret for key `keyId`: "atlas_" + base64url(16 key ID bytes ‖ 32
 * bytes from crypto.randomBytes), 70 characters. Only the 32 random bytes
 * are secret; the embedded key ID locates the row.
 */
export function generateApiKeySecret(keyId) {
  if (typeof keyId !== "string" || !UUID.test(keyId)) throw invalid();
  return (
    SECRET_SCHEME +
    Buffer.concat([
      Buffer.from(keyId.replaceAll("-", ""), "hex"),
      randomBytes(32),
    ]).toString("base64url")
  );
}
/** `{keyId}` of a well-formed secret; null for anything else. */
export function parseApiKeySecret(secret) {
  if (typeof secret !== "string" || !SECRET_PATTERN.test(secret)) return null;
  const bytes = Buffer.from(secret.slice(SECRET_SCHEME.length), "base64url");
  if (bytes.length !== 48) return null;
  return { keyId: uuidFromBytes(bytes.subarray(0, 16)) };
}
/** The first 12 characters of a secret; derived from the key ID only. */
export const apiKeyPrefix = (secret) => secret.slice(0, API_KEY_PREFIX_LENGTH);
/** Hex HMAC-SHA-256 of a secret under the pepper, with a domain prefix. */
export function hashApiKeySecret(pepper, secret) {
  if (!validPepper(pepper) || typeof secret !== "string") throw invalid();
  return createHmac("sha256", pepper)
    .update(HASH_DOMAIN)
    .update(secret, "utf8")
    .digest("hex");
}
/** Expiry time (ms) of a key created at `createdAt` with `validity`; null for `never`. */
export function apiKeyExpiry(createdAt, validity) {
  if (
    !Number.isFinite(createdAt) ||
    typeof validity !== "string" ||
    !Object.hasOwn(API_KEY_VALIDITY_MS, validity)
  )
    throw invalid();
  const duration = API_KEY_VALIDITY_MS[validity];
  return duration === null ? null : createdAt + duration;
}
/** `active` until the expiry passes, then `expired`. */
export function apiKeyStatus(expiresAt, now) {
  return expiresAt === null || Date.parse(expiresAt) > now
    ? "active"
    : "expired";
}

// C0 and C1 controls, DEL and the Unicode line and paragraph separators.
const lineBreaking = (character) => {
  const code = character.codePointAt(0);
  return (
    code < 32 ||
    (code >= 127 && code <= 159) ||
    code === 0x2028 ||
    code === 0x2029
  );
};
/** One line of 1..64 code points of plain text, not only whitespace. */
export function apiKeyName(value) {
  if (typeof value !== "string" || !value.isWellFormed()) throw invalid();
  const characters = [...value];
  if (
    characters.length < 1 ||
    characters.length > 64 ||
    characters.some(lineBreaking) ||
    !/[^\s]/u.test(value)
  )
    throw invalid();
  return value;
}

const ONE_LINE =
  "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*[^\\s\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029][^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$";
const time = { type: "string", format: "date-time", maxLength: 64 };
const nameSchema = {
  type: "string",
  minLength: 1,
  maxLength: 64,
  pattern: ONE_LINE,
  description:
    "The person's label for the key. One line of plain text, not only whitespace.",
};
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
/** The contract's `components.schemas` for keys (schema/managed-api.v1.json). */
export const API_KEY_SCHEMAS = deepFreeze({
  ApiKey: {
    type: "object",
    description:
      "One of the signed-in person's API keys, without its secret. Revoked keys are never listed.",
    properties: {
      id: { type: "string", format: "uuid", maxLength: 36 },
      name: nameSchema,
      prefix: {
        type: "string",
        pattern: "^atlas_[A-Za-z0-9_-]{6}$",
        description:
          "The first 12 characters of the secret, to recognize the key. Derived from the key ID; not secret.",
      },
      createdAt: time,
      expiresAt: {
        anyOf: [time, { type: "null" }],
        description: "null: the key never expires.",
      },
      lastUsedAt: {
        anyOf: [time, { type: "null" }],
        description:
          "Last successful authentication with the key, recorded at most once per minute.",
      },
      status: { type: "string", enum: ["active", "expired"] },
    },
    required: [
      "id",
      "name",
      "prefix",
      "createdAt",
      "expiresAt",
      "lastUsedAt",
      "status",
    ],
    additionalProperties: false,
  },
  ApiKeyList: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: { $ref: "#/components/schemas/ApiKey" },
        maxItems: 100,
        description:
          "Active keys first, then expired ones, each newest first; at most 100.",
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 100,
        description: "The most active keys one person may hold (5).",
      },
    },
    required: ["items", "limit"],
    additionalProperties: false,
  },
  CreateApiKeyRequest: {
    type: "object",
    properties: {
      name: nameSchema,
      validity: { type: "string", enum: [...API_KEY_VALIDITIES] },
    },
    required: ["name", "validity"],
    additionalProperties: false,
  },
  CreatedApiKey: {
    type: "object",
    properties: {
      key: { $ref: "#/components/schemas/ApiKey" },
      secret: {
        type: "string",
        pattern: "^atlas_[A-Za-z0-9_-]{64}$",
        minLength: 70,
        maxLength: 70,
        description:
          "Present the secret as 'Authorization: Bearer <secret>'. Returned only in this response; the server keeps a keyed hash and can never show it again.",
      },
    },
    required: ["key", "secret"],
    additionalProperties: false,
  },
});

const ajv = new Ajv2020({ strict: true, allErrors: false });
addFormats(ajv);
ajv.addSchema({
  $id: "urn:atlas:managed-api-keys:v1",
  $defs: JSON.parse(
    JSON.stringify(API_KEY_SCHEMAS).replaceAll(
      "#/components/schemas/",
      "#/$defs/",
    ),
  ),
});
const validators = Object.fromEntries(
  Object.keys(API_KEY_SCHEMAS).map((name) => [
    name,
    ajv.compile({ $ref: `urn:atlas:managed-api-keys:v1#/$defs/${name}` }),
  ]),
);
/** A response model that fails its schema is a server defect, never sent. */
export function validateApiKeyModel(name, value) {
  if (!validators[name]?.(value)) throw new StoreError("unavailable");
  return value;
}
function createRequest(input) {
  if (
    !input ||
    Object.getPrototypeOf(input) !== Object.prototype ||
    !validators.CreateApiKeyRequest(input)
  )
    throw invalid();
  return { name: apiKeyName(input.name), validity: input.validity };
}
function apiKeyModel(record, now) {
  return {
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    lastUsedAt: record.lastUsedAt,
    status: apiKeyStatus(record.expiresAt, now),
  };
}

/**
 * Key management for the signed-in person:
 * `createApiKeyServices({store,tenantId,pepper,credentialRevocations,clock?,
 * limits?,readBudget?})`.
 *
 * `credentialRevocations` is the registry composition shares with
 * `createAdminServices`; construction throws unless the "api-key" hook is
 * registered on it (`registerApiKeyRevocation`), so keys cannot be issued
 * by a composition in which administration could not end them.
 *
 * Every method rechecks the caller in its own transaction through the
 * service context, so create and revoke are refused during read-only
 * directory-outage grace (`session-read-only`). Only a browser session
 * manages keys: an actor authenticated with an API key gets `not-found`, so
 * a key can neither mint a longer-lived key nor revoke others. Without a
 * valid `pepper` every method fails closed with `unavailable`.
 *
 * - `list({actor})` → ApiKeyList: unrevoked keys, never secrets or hashes.
 * - `create({actor,input,requestId})` → CreatedApiKey with the only copy of
 *   the secret; `conflict` at five active keys. Audited `api-key.create`.
 * - `revoke({actor,keyId,requestId})` → `{revoked:true}`; `not-found` for an
 *   unknown, another person's or an already revoked key. Audited
 *   `api-key.revoke`; exclusive policy transaction.
 */
export function createApiKeyServices({
  pepper,
  credentialRevocations,
  ...config
} = {}) {
  requireApiKeyRevocation(credentialRevocations);
  const c = createServiceContext(config),
    { store, settings } = c,
    tenantId = settings.tenantId,
    ready = validPepper(pepper);
  const begin = (actor) => {
    if (!ready) throw new StoreError("unavailable");
    if (actor?.credential !== undefined) throw new StoreError("not-found");
  };
  return Object.freeze({
    async list({ actor } = {}) {
      begin(actor);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const records = await tx.apiKeys.list({
          tenantId,
          subjectId: actor.id,
          now: new Date(state.now),
          limit: API_KEY_LIST_MAX,
        });
        return validateApiKeyModel("ApiKeyList", {
          items: records.map((record) => apiKeyModel(record, state.now)),
          limit: API_KEY_LIMIT,
        });
      });
    },
    async create({ actor, input, requestId } = {}) {
      begin(actor);
      const { name, validity } = createRequest(input);
      const audit = commandAudit(
        actor,
        API_KEY_AUDIT_ACTIONS.create,
        requestId,
      );
      const id = randomUUID(),
        secret = generateApiKeySecret(id),
        prefix = apiKeyPrefix(secret),
        secretHash = hashApiKeySecret(pepper, secret);
      return store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await tx.apiKeys.lockSubject({ subjectId: actor.id });
        const now = new Date(state.now);
        const [active] = await tx.apiKeys.countActive({
          subjectIds: [actor.id],
          now,
        });
        if (active >= API_KEY_LIMIT) throw new StoreError("conflict");
        const expiresAt = apiKeyExpiry(state.now, validity);
        // The key starts with the evidence that authorized this request: the
        // last successful eligibility check behind the creating session.
        const record = await tx.apiKeys.create({
          id,
          tenantId,
          subjectId: actor.id,
          name,
          prefix,
          secretHash,
          createdAt: now,
          expiresAt: expiresAt === null ? null : new Date(expiresAt),
          evidence: {
            checkedAt: new Date(actor.verifiedAt),
            identityVersion: actor.identityVersion,
            groupIds: actor.groupIds,
          },
        });
        const created = validateApiKeyModel("CreatedApiKey", {
          key: apiKeyModel(record, state.now),
          secret,
        });
        await tx.audit.append({
          ...audit,
          resourceId: id,
          resourceVersion: record.version,
          details: { name, prefix, validity, expiresAt: record.expiresAt },
        });
        return created;
      });
    },
    async revoke({ actor, keyId, requestId } = {}) {
      begin(actor);
      if (typeof keyId !== "string" || !UUID.test(keyId)) throw invalid();
      const audit = commandAudit(
        actor,
        API_KEY_AUDIT_ACTIONS.revoke,
        requestId,
      );
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          const record = await tx.apiKeys.revoke({
            tenantId,
            subjectId: actor.id,
            id: keyId,
            now: new Date(state.now),
          });
          if (!record) throw new StoreError("not-found");
          await tx.audit.append({
            ...audit,
            resourceId: keyId,
            resourceVersion: record.version,
            details: { prefix: record.prefix },
          });
          return { revoked: true };
        },
        { policyMutation: true },
      );
    },
  });
}

/**
 * Credential revocation hook for `createCredentialRevocations()`
 * (identity.mjs), registered as "api-key" by `registerApiKeyRevocation`.
 * With it, suspension and forced sign-out end the person's active keys in
 * their own transaction and report how many, and administration listings
 * count active keys. These numbers come only from the hook.
 *
 * The revocation itself does not depend on it: the database ends every
 * active key when a suspension, a loss of eligibility or a forced sign-out
 * is recorded (migration 010), so no key outlives any of them even in a
 * composition without the hook (which then reports 0).
 */
export function createApiKeyRevoker() {
  return Object.freeze({
    revokeAll: (tx, { subjectId, now, reason }) =>
      tx.apiKeys.revokeAll({ subjectId, now, reason }),
    countActive: (tx, { subjectIds, now }) =>
      tx.apiKeys.countActive({ subjectIds, now }),
  });
}
/**
 * Registers `createApiKeyRevoker()` as "api-key" on the shared credential
 * revocation registry and returns the registry. Composition calls it once
 * and passes the same registry to `createAdminServices`,
 * `createApiKeyServices` and `createApiKeyAuthentication`; the key factories
 * refuse a registry without the hook. A second registration throws.
 */
export function registerApiKeyRevocation(credentialRevocations) {
  if (typeof credentialRevocations?.register !== "function")
    throw new Error("Invalid credential revocation registry.");
  credentialRevocations.register(API_KEY_CREDENTIAL, createApiKeyRevoker());
  return credentialRevocations;
}
function requireApiKeyRevocation(credentialRevocations) {
  let kinds;
  try {
    kinds = credentialRevocations.kinds();
  } catch {
    kinds = null;
  }
  if (
    typeof credentialRevocations?.revokeAll !== "function" ||
    typeof credentialRevocations?.countActive !== "function" ||
    !Array.isArray(kinds) ||
    !kinds.includes(API_KEY_CREDENTIAL)
  )
    throw new Error(
      "API keys require the shared credential revocation registry with the api-key hook registered (registerApiKeyRevocation).",
    );
}

const validRequestId = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 128 &&
  ![...value].some(
    (character) =>
      character.codePointAt(0) < 32 || character.codePointAt(0) === 127,
  );

/**
 * API key authentication for the hosted MCP endpoint (routes/mcp.mjs; the
 * composition follows it with the mcp.connect decision, mcp/connect.mjs):
 * `createApiKeyAuthentication({store,config,principals,pepper,
 * credentialRevocations,clock?})` returns
 * `{authenticateApiKey(secret,{requestId}), refreshEarly(actor,{requestId})}`.
 * The first resolves to an actor or rejects with IdentityError
 * `authentication-required` (401) or `identity-unavailable` (503).
 *
 * - `config`: the validated identity configuration (tenant, eligibility
 *   groups, membership mode, `evidenceMaxAgeMs`, `recheckWindowMs`,
 *   `outageGraceMs`).
 * - `principals`: the identity's directory principal inspection
 *   (`identity.principals`), the same Graph client and loss/outage semantics
 *   as sign-in.
 * - `credentialRevocations`: the registry shared with administration; as
 *   for the key services, construction throws unless the "api-key" hook is
 *   registered on it.
 *
 * Refused (401): a malformed, unknown, wrong, revoked or expired key; a
 * suspended person; a key created before a recorded loss of eligibility; an
 * incomplete or ineligible live answer. The secret is compared as a keyed
 * hash in constant time.
 *
 * G-REVOCATION, as for sessions: the key's persisted evidence of the last
 * successful check is used while it is fresh (`apiKeyEvidenceTiming`:
 * younger than the configured evidence age minus a refresh margin, so a
 * request never straddles its end) and then authorizes until the evidence
 * age ends, exactly as long as a session's live check would; otherwise the
 * directory is asked. A live success persists new evidence and authorizes
 * writes for at most its own evidence age. A positive loss revokes every key
 * and every session of the person at once (and emits `access.revoked`)
 * before the 401. An outage keeps full access while the persisted evidence
 * is inside the re-check window, then read-only for at most
 * `outageGraceMs`, then 503 (delegated access: full access however old the
 * evidence is, owner decision 2026-10-20); persisted evidence must still match the current
 * eligibility configuration. The last use is recorded at most once a minute.
 *
 * The actor has the session actor's shape plus `credential: "api-key"`;
 * `sessionId`/`sessionVersion` name the key and its version. Services
 * recheck it in every transaction (`recheckApiKey`); the read transactions of
 * one MCP call reuse that call's first full recheck (`callScopedActor` in
 * service-context.mjs). With `admit`, a fresh key is admitted in the very
 * transaction that read it.
 */
export function createApiKeyAuthentication({
  store,
  config,
  principals,
  pepper,
  credentialRevocations,
  clock = Date.now,
} = {}) {
  requireIdentityConfig(config);
  if (
    typeof store?.read !== "function" ||
    typeof store?.transaction !== "function" ||
    typeof principals?.inspect !== "function" ||
    typeof clock !== "function"
  )
    throw new Error("Invalid API key authentication configuration.");
  requireApiKeyRevocation(credentialRevocations);
  const ready = validPepper(pepper);
  const { lifetimeMs, freshForMs, earlyMs } = apiKeyEvidenceTiming(config);
  const windowMs = config.recheckWindowMs;
  // Delegated access (owner decisions 2026-10-11 and 2026-10-20): Atlas can
  // ask the directory about a person only while this process holds their
  // sign-in token, which every release drops. A valid key then keeps working
  // on its last successful check, however old: only a revoked or expired
  // key, a suspension or a recorded loss of eligibility stops it.
  const delegated = config.directoryAccess === "delegated";
  const refused = () => new IdentityError("authentication-required");

  // Persisted evidence of the key's last successful check, or null when it
  // cannot be used: malformed, from the future, not newer than a recorded
  // loss, or not matching the current eligibility configuration. Its
  // writableUntil is the end of the re-check window, which only a directory
  // outage uses; fresh evidence is bounded by its lifetime instead.
  function persistedEvidence(found, now) {
    const checkedAt = Date.parse(found.eligibilityCheckedAt);
    const groupIds = found.eligibilityGroupIds;
    const lostAt =
      found.subjectEligibilityRevokedAt == null
        ? -Infinity
        : Date.parse(found.subjectEligibilityRevokedAt);
    if (
      !Number.isFinite(checkedAt) ||
      checkedAt > now ||
      !(lostAt < checkedAt) ||
      typeof found.eligibilityIdentityVersion !== "string" ||
      !Array.isArray(groupIds) ||
      groupIds.some((id) => typeof id !== "string")
    )
      return null;
    // Invitation evidence (DG-130) also needs the invitation active now.
    const basis = persistedEligibilityBasis(
      config,
      found.subjectObjectId,
      groupIds,
      found.eligibilityIdentityVersion,
      found.subjectInvited === true,
    );
    if (basis === null) return null;
    return {
      ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
      displayName: found.subjectDisplayName,
      groupIds: [...groupIds],
      identityVersion: found.eligibilityIdentityVersion,
      verifiedAt: checkedAt,
      writableUntil: checkedAt + windowMs,
    };
  }
  function liveEvidence(live, found, now) {
    if (
      !live ||
      live.tenantId !== config.tenantId ||
      live.objectId !== found.subjectObjectId ||
      live.eligible !== true ||
      live.complete !== true ||
      typeof live.displayName !== "string" ||
      typeof live.identityVersion !== "string" ||
      !Array.isArray(live.groupIds) ||
      !Number.isFinite(live.verifiedAt) ||
      live.verifiedAt > now ||
      !Number.isFinite(live.expiresAt) ||
      live.expiresAt <= now
    )
      throw refused();
    if (
      live.eligibilityBasis !== undefined &&
      live.eligibilityBasis !== "invitation"
    )
      throw refused();
    return {
      ...(live.eligibilityBasis === "invitation"
        ? { eligibilityBasis: "invitation" }
        : {}),
      displayName: live.displayName,
      groupIds: [...live.groupIds],
      identityVersion: live.identityVersion,
      verifiedAt: live.verifiedAt,
      expiresAt: live.expiresAt,
      writableUntil: Math.min(live.verifiedAt + windowMs, live.expiresAt),
    };
  }

  // The stored key as read for `presented` at `now`: refuses a wrong secret
  // (compared in constant time, also for an unknown key) and every refused
  // state; returns the usable persisted evidence (or null) and, when that
  // evidence is fresh, the evidence that authorizes without the directory.
  function examine(found, presented, now) {
    const expected = found
      ? Buffer.from(found.secretHash, "hex")
      : UNKNOWN_KEY_HASH;
    if (!timingSafeEqual(presented, expected) || !found) throw refused();
    return usable(found, now);
  }
  // The rest of `examine`, for a key whose secret was compared before.
  function usable(found, now) {
    const lostAt =
      found.subjectEligibilityRevokedAt == null
        ? -Infinity
        : Date.parse(found.subjectEligibilityRevokedAt);
    if (
      found.tenantId !== config.tenantId ||
      found.subjectTenantId !== config.tenantId ||
      found.revokedAt !== null ||
      (found.expiresAt !== null && !(Date.parse(found.expiresAt) > now)) ||
      found.subjectSuspendedAt !== null ||
      !(lostAt < Date.parse(found.createdAt))
    )
      throw refused();
    const persisted = persistedEvidence(found, now);
    if (!persisted || !(now - persisted.verifiedAt < freshForMs))
      return { persisted, fresh: null };
    // Fresh: authorizes exactly as long as a live check's evidence.
    const ends = persisted.verifiedAt + lifetimeMs;
    return {
      persisted,
      fresh: { ...persisted, expiresAt: ends, writableUntil: ends },
    };
  }
  function actorOf(found, evidence) {
    return {
      ...(evidence.eligibilityBasis === "invitation"
        ? { eligibilityBasis: "invitation" }
        : {}),
      tenantId: config.tenantId,
      objectId: found.subjectObjectId,
      displayName: evidence.displayName,
      groupIds: [...evidence.groupIds],
      eligible: true,
      complete: true,
      identityVersion: evidence.identityVersion,
      verifiedAt: evidence.verifiedAt,
      expiresAt: evidence.expiresAt,
      writableUntil: evidence.writableUntil,
      id: found.subjectId,
      sessionId: found.id,
      sessionVersion: String(found.version),
      credential: API_KEY_CREDENTIAL,
    };
  }
  // DG-339 (event-time refinements), as storedActor for sessions: a live
  // check acts with the evidence the key row holds after its own write
  // (`stored`, the row recordUse returned), never with evidence the row does
  // not hold. Two checks of one key may overlap: the stored evidence is
  // monotonic, so an older check that commits after a newer one stores
  // nothing, and its own (possibly wider) groups were never stored, so no
  // access mark records them (migration 087 marks a person when a key's
  // stored groups change). Such a check answers with the stored evidence
  // (the stored check's groups, identity version and check time); its expiry
  // is the earlier of the stored evidence's lifetime and its own, and its
  // write access ends with the earlier of the stored check's re-check window
  // and its own, never after that expiry. A check whose evidence is what the
  // row holds keeps its own evidence.
  function storedEvidence(found, stored, evidence) {
    if (
      Date.parse(stored?.eligibilityCheckedAt) === evidence.verifiedAt &&
      stored.eligibilityIdentityVersion === evidence.identityVersion &&
      Array.isArray(stored.eligibilityGroupIds) &&
      stored.eligibilityGroupIds.length === evidence.groupIds.length &&
      stored.eligibilityGroupIds.every((id, i) => id === evidence.groupIds[i])
    )
      return evidence;
    const held = stored
      ? persistedEvidence(
          {
            ...found,
            eligibilityCheckedAt: stored.eligibilityCheckedAt,
            eligibilityIdentityVersion: stored.eligibilityIdentityVersion,
            eligibilityGroupIds: stored.eligibilityGroupIds,
          },
          clock(),
        )
      : null;
    if (!held) throw refused();
    const expiresAt = Math.min(
      held.verifiedAt + lifetimeMs,
      evidence.expiresAt,
    );
    return {
      ...held,
      expiresAt,
      writableUntil: Math.min(
        held.writableUntil,
        evidence.writableUntil,
        expiresAt,
      ),
    };
  }

  /** The directory's answer about the key's person, or null when it gives none (an outage). A
   * definite loss ends every key and session of the person first, then refuses. */
  async function askDirectory(found, requestId) {
    let answer = null;
    try {
      answer = await principals.inspect(found.subjectObjectId, undefined, {
        invited: found.subjectInvited === true,
      });
    } catch (error) {
      if (error?.code === "authentication-required") {
        await store.transaction(
          async (tx) => {
            const at = new Date(clock());
            await tx.apiKeys.revokeAll({
              subjectId: found.subjectId,
              now: at,
              reason: "eligibility-lost",
            });
            await tx.sessions.revokeSubject({
              subjectId: found.subjectId,
              now: at,
            });
            tx.outbox.enqueue({
              type: "access.revoked",
              resourceId: found.subjectId,
              requestId,
            });
          },
          { policyMutation: true },
        );
        throw refused();
      }
    }
    // A basic profile (delegated access) never backs a key: no answer.
    return answer?.profileOnly === true ? null : answer;
  }
  /** Records the use and, with `evidence`, a live check; refuses a key that ended meanwhile. */
  async function record(found, now, evidence) {
    const recorded = await store.transaction(async (tx) =>
      tx.apiKeys.recordUse({
        id: found.id,
        version: found.version,
        now: new Date(now),
        minIntervalMs: API_KEY_LAST_USED_INTERVAL_MS,
        ...(evidence
          ? {
              evidence: {
                checkedAt: new Date(evidence.verifiedAt),
                identityVersion: evidence.identityVersion,
                groupIds: evidence.groupIds,
              },
            }
          : {}),
      }),
    );
    if (!recorded) throw refused();
    return recorded;
  }

  /**
   * `admit(tx, actor) -> actor`, optional: the endpoint's own admission of
   * the authenticated actor (the hosted MCP endpoint's `mcp.connect`
   * decision), run in a read transaction. With fresh stored evidence it runs
   * in the transaction that read the key, so one MCP request opens one
   * transaction for both; otherwise in its own read transaction once the
   * directory has answered. Its result is what this resolves to.
   */
  async function authenticateApiKey(secret, { requestId, admit } = {}) {
    try {
      if (
        !ready ||
        !validRequestId(requestId) ||
        (admit !== undefined && typeof admit !== "function")
      )
        throw new IdentityError("identity-unavailable");
      const parsed = parseApiKeySecret(secret);
      if (!parsed) throw refused();
      const presented = Buffer.from(hashApiKeySecret(pepper, secret), "hex");
      let seen,
        admitted = null;
      const found = await store.read(async (tx) => {
        const row = await tx.apiKeys.find({ id: parsed.keyId });
        seen = examine(row, presented, clock());
        if (admit && seen.fresh) {
          // Directory reads later in this request act as the key's owner.
          setActingPerson(row.subjectObjectId);
          // The admission's credential recheck takes this row instead of
          // reading the key again (DG-332: one key read per MCP call).
          const forget = rememberAuthenticatedKey(tx, row);
          try {
            admitted = { actor: await admit(tx, actorOf(row, seen.fresh)) };
          } finally {
            forget();
          }
        }
        return row;
      });
      let now = clock();
      const { persisted } = seen;
      let evidence,
        live = false;
      if (seen.fresh) {
        evidence = seen.fresh;
      } else {
        const answer = await askDirectory(found, requestId);
        now = clock();
        if (answer !== null) {
          evidence = liveEvidence(answer, found, now);
          live = true;
        } else {
          // Directory outage: the persisted evidence decides, never longer
          // than the window plus the outage grace.
          if (!persisted) throw new IdentityError("identity-unavailable");
          if (delegated) {
            // Authorizes this request as a fresh check would; the next one
            // decides again.
            const ends = now + lifetimeMs;
            evidence = { ...persisted, expiresAt: ends, writableUntil: ends };
          } else {
            if (now >= persisted.writableUntil + config.outageGraceMs)
              throw new IdentityError("identity-unavailable");
            evidence = {
              ...persisted,
              expiresAt: persisted.writableUntil + config.outageGraceMs,
            };
          }
        }
      }
      const lastUsed =
        found.lastUsedAt === null ? -Infinity : Date.parse(found.lastUsedAt);
      let recorded = null;
      if (live || !(now - lastUsed < API_KEY_LAST_USED_INTERVAL_MS)) {
        recorded = await record(found, now, live ? evidence : null);
      }
      // Directory reads later in this request act as the key's owner.
      setActingPerson(found.subjectObjectId);
      if (admitted) return admitted.actor;
      const actor = actorOf(
        found,
        live ? storedEvidence(found, recorded, evidence) : evidence,
      );
      return admit ? await store.read((tx) => admit(tx, actor)) : actor;
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      throw new IdentityError("identity-unavailable");
    }
  }

  /**
   * Early checks by key id and version: `{ check }` while one runs, `{ until }` after one the
   * directory did not answer. Kept by this process alone.
   */
  const early = new Map();
  /** One early check: the key's actor with newer evidence, or null without an answer. */
  async function checkEarly(actor, requestId) {
    const found = await store.read((tx) =>
      tx.apiKeys.find({ id: actor.sessionId }),
    );
    if (
      !found ||
      String(found.version) !== actor.sessionVersion ||
      found.subjectId !== actor.id ||
      found.subjectObjectId !== actor.objectId
    )
      throw refused();
    // Somebody else's check may have been stored since this actor was made.
    const { fresh } = usable(found, clock());
    if (fresh && !(fresh.writableUntil - clock() < earlyMs))
      return actorOf(found, fresh);
    const answer = await askDirectory(found, requestId);
    if (answer === null) return null;
    const now = clock();
    const evidence = liveEvidence(answer, found, now);
    const recorded = await record(found, now, evidence);
    return actorOf(found, storedEvidence(found, recorded, evidence));
  }
  /**
   * DG-592: the actor of a call that starts or continues work which outlives it, with a newer
   * directory check when less than `earlyMs` is left of its own (`apiKeyEvidenceTiming`); in
   * every other case the actor given. No other call may use it: an ordinary one is checked by
   * `authenticateApiKey` alone.
   *
   * One check runs for a key at a time, and the calls that come meanwhile share its answer. A
   * directory that does not answer changes nothing: the actor stays with the end it had, and
   * nobody asks early for that key for `API_KEY_EARLY_CHECK.pauseMs`. Every other answer counts
   * as in `authenticateApiKey`: a loss ends the person's keys and sessions (401), an incomplete
   * answer refuses the call (401), and neither falls back to the check there was.
   *
   * A call that waited `API_KEY_EARLY_CHECK.waitMs` goes on as without an answer. The check runs
   * on without it: its answer is stored, its loss ends the keys, its failure starts the pause.
   */
  async function refreshEarly(actor, { requestId } = {}) {
    if (actor?.credential !== API_KEY_CREDENTIAL) return actor;
    if (!(actor.writableUntil - clock() < earlyMs)) return actor;
    try {
      if (!validRequestId(requestId))
        throw new IdentityError("identity-unavailable");
      const key = `${actor.sessionId} ${actor.sessionVersion}`;
      let entry = early.get(key);
      if (entry?.until > clock()) return actor;
      if (!entry?.check) {
        for (const [id, { until }] of early)
          if (until <= clock()) early.delete(id);
        entry = { check: checkEarly(actor, requestId) };
        early.set(key, entry);
        entry.check.then(
          (fresh) =>
            fresh
              ? early.delete(key)
              : early.set(key, {
                  until: clock() + API_KEY_EARLY_CHECK.pauseMs,
                }),
          () => early.delete(key),
        );
      }
      let timer;
      const waited = new Promise((resolve) => {
        timer = setTimeout(resolve, API_KEY_EARLY_CHECK.waitMs, null);
      });
      const fresh = await Promise.race([entry.check, waited]).finally(() =>
        clearTimeout(timer),
      );
      return fresh ? { ...fresh, groupIds: [...fresh.groupIds] } : actor;
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      throw new IdentityError("identity-unavailable");
    }
  }
  return Object.freeze({ authenticateApiKey, refreshEarly });
}

/**
 * DG-334 (owner decision 2026-11-11): the MCP tool groups remembered on the
 * personal API key an actor authenticated with. `read({actor})` returns the
 * stored groups; `write({actor, groups})` stores `groups` (known group names;
 * core is always added; "all" for every group) and returns what it stored.
 * Only the key the request acts as, while usable; anything else is
 * not-found. The groups shape the MCP tools/list only: they grant nothing
 * and the key's version, and so its bindings, stay unchanged.
 */
export function createApiKeyToolGroups({ store, ...config } = {}) {
  if (
    typeof store?.read !== "function" ||
    typeof store?.transaction !== "function"
  )
    throw new Error("Invalid API key tool group configuration.");
  // A save is a write like any other: it passes the service gate (current
  // key, eligibility, the read-only grace) before it touches the key's row.
  const c = createServiceContext({ store, ...config });
  const keyOf = (actor) => {
    if (
      actor?.credential !== API_KEY_CREDENTIAL ||
      typeof actor.sessionId !== "string" ||
      typeof actor.id !== "string"
    )
      throw new StoreError("not-found");
    return { id: actor.sessionId, subjectId: actor.id };
  };
  const found = (groups) => {
    if (!groups) throw new StoreError("not-found");
    return TOOL_GROUPS.filter((group) => groups.includes(group));
  };
  return Object.freeze({
    async read({ actor } = {}) {
      const key = keyOf(actor);
      return found(await store.read((tx) => tx.apiKeys.toolGroups(key)));
    },
    async write({ actor, groups } = {}) {
      const key = keyOf(actor);
      if (
        !Array.isArray(groups) ||
        groups.some(
          (group) => group !== ALL_TOOL_GROUPS && !TOOL_GROUPS.includes(group),
        )
      )
        throw new StoreError("invalid-input");
      const wanted = groups.includes(ALL_TOOL_GROUPS)
        ? [...TOOL_GROUPS]
        : TOOL_GROUPS.filter(
            (group) =>
              DEFAULT_TOOL_GROUPS.includes(group) || groups.includes(group),
          );
      return found(
        await store.transaction(async (tx) => {
          await c.authenticate(tx, actor);
          return tx.apiKeys.setToolGroups({ ...key, groups: wanted });
        }),
      );
    },
  });
}
