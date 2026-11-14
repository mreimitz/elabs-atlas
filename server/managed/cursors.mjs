import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Opaque public pagination cursors (B8).
 *
 * Internal services page with `{items,nextPosition,exhausted}` and internal scan
 * positions (UUIDs, history `{createdAt,id}`, directory continuations). Those
 * positions must never reach a client in plaintext, so every public cursor is an
 * AES-256-GCM envelope:
 *
 *   base64url( version | keyIdLength | keyId | salt(16) | nonce(12) | ciphertext | tag(16) )
 *
 * The header (version, key ID) is additional authenticated data. Each cursor uses
 * a fresh HKDF-SHA256 subkey derived from the configured key and a random salt,
 * so the configured secret never encrypts directly and random-nonce reuse bounds
 * apply per subkey rather than per configured key.
 *
 * The encrypted payload binds purpose (route kind), tenant, actor, session and
 * identity evidence, normalized filters, page limit, policy version and expiry.
 * Every decode failure surfaces as the same public `CursorError`; the internal
 * reason goes only to the optional `onReject` structured-log hook.
 *
 * Configuration (wired later, not read here): `ATLAS_CURSOR_KEYS`, a comma
 * separated keyring `keyId:base64url(32 bytes)`; the first entry is current and
 * encrypts, later entries are previous keys accepted for decode only. Parse it
 * with `parseCursorKeyring`. The value is a secret and belongs in the deployment
 * secret store, never in the image, logs or errors.
 */

export const CURSOR_ENVELOPE_VERSION = 1;
/** Matches `nextCursor.maxLength` in `schema/managed-api.v1.json`. */
export const MAX_CURSOR_LENGTH = 4096;
export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;
export const DEFAULT_CURSOR_TTL_MS = 15 * 60 * 1000;
export const MAX_CURSOR_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_CURSOR_KEYS = 4;

const KEY_BYTES = 32;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_KEY_ID = 16;
const KEY_ID = /^[A-Za-z0-9_-]{1,16}$/;
const PURPOSE = /^[a-z][a-z0-9.-]{0,63}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const HKDF_INFO = Buffer.from("atlas-public-cursor-v1");
const MAX_CANONICAL_DEPTH = 32;
const MAX_BINDING_STRING = 512;
const MAX_FILTER_BYTES = 16384;
const PAYLOAD_KEYS = ["b", "e", "l", "p", "pv", "v"];
const CONTEXT_KEYS = [
  "actorId",
  "expiresAt",
  "identityVersion",
  "policyVersion",
  "sessionId",
  "sessionVersion",
  "tenantId",
];

const PUBLIC_MESSAGE = "The cursor is invalid or expired. Restart the listing.";

/**
 * The single public cursor failure. It deliberately carries no reason, so a
 * transport cannot accidentally reveal tamper/expiry/binding distinctions.
 */
export class CursorError extends Error {
  constructor() {
    super(PUBLIC_MESSAGE);
    this.name = "CursorError";
    this.code = "invalid-cursor";
    this.status = 400;
  }
}

/** Request validation failure for the `limit` query parameter. */
export class PageLimitError extends Error {
  constructor() {
    super("The page limit must be an integer from 1 to 100.");
    this.name = "PageLimitError";
    this.code = "invalid-request";
    this.status = 400;
  }
}

const plainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  (Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null);

/**
 * Deterministic JSON for plain data: sorted object keys, no undefined, no
 * non-finite numbers, no non-plain objects and well-formed strings only.
 */
export function canonicalCursorJson(value, depth = 0) {
  if (depth > MAX_CANONICAL_DEPTH) throw new TypeError("cursor-data-too-deep");
  if (value === null || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "string") {
    if (!value.isWellFormed()) throw new TypeError("cursor-data-invalid");
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("cursor-data-invalid");
    return JSON.stringify(value);
  }
  if (Array.isArray(value))
    return `[${value.map((v) => canonicalCursorJson(v, depth + 1)).join(",")}]`;
  if (plainObject(value))
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${canonicalCursorJson(key, depth + 1)}:${canonicalCursorJson(
            value[key],
            depth + 1,
          )}`,
      )
      .join(",")}}`;
  throw new TypeError("cursor-data-invalid");
}

const sha256 = (text) => createHash("sha256").update(text).digest();

/** Stable digest of normalized filters; callers normalize before binding. */
export function filterDigest(filters) {
  const text = canonicalCursorJson(filters ?? {});
  if (Buffer.byteLength(text) > MAX_FILTER_BYTES)
    throw new TypeError("cursor-filters-too-large");
  return sha256(text).toString("base64url");
}

function bindingString(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_BINDING_STRING &&
    value.isWellFormed()
  );
}

function validateContext(context, { requirePolicy }) {
  if (!plainObject(context)) throw new TypeError("cursor-context-invalid");
  for (const key of Object.keys(context))
    if (!CONTEXT_KEYS.includes(key))
      throw new TypeError("cursor-context-invalid");
  for (const key of [
    "tenantId",
    "actorId",
    "sessionId",
    "sessionVersion",
    "identityVersion",
  ])
    if (!bindingString(context[key]))
      throw new TypeError("cursor-context-invalid");
  if (
    context.policyVersion !== undefined
      ? !bindingString(context.policyVersion)
      : requirePolicy
  )
    throw new TypeError("cursor-context-invalid");
  if (!Number.isSafeInteger(context.expiresAt) || context.expiresAt <= 0)
    throw new TypeError("cursor-context-invalid");
}

function bindingDigest(purpose, context, filters) {
  return sha256(
    canonicalCursorJson({
      actorId: context.actorId,
      filters: filterDigest(filters),
      identityVersion: context.identityVersion,
      purpose,
      sessionId: context.sessionId,
      sessionVersion: context.sessionVersion,
      tenantId: context.tenantId,
    }),
  );
}

/**
 * Cursor binding context from a rechecked managed actor. `policyVersion` is
 * optional here: a caller that only learns the current policy version inside
 * its read transaction verifies it afterwards in `pagination.page`.
 */
export function cursorContextFromActor(actor, { tenantId, policyVersion }) {
  const context = {
    tenantId,
    actorId: actor?.id,
    sessionId: actor?.sessionId,
    sessionVersion: actor?.sessionVersion,
    identityVersion: actor?.identityVersion,
    expiresAt: actor?.expiresAt,
  };
  if (policyVersion !== undefined) context.policyVersion = policyVersion;
  validateContext(context, { requirePolicy: false });
  return context;
}

function decodeKey(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    if (value.length !== KEY_BYTES) throw new Error("Invalid cursor key.");
    return Buffer.from(value);
  }
  if (typeof value !== "string" || !BASE64URL.test(value))
    throw new Error("Invalid cursor key.");
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== KEY_BYTES || bytes.toString("base64url") !== value)
    throw new Error("Invalid cursor key.");
  return bytes;
}

/**
 * `{current, ring}` of a parsed keyring (`[{id,key}]`, current first): the
 * current key ID and a Map of key ID to 32 key bytes. Shared with the held
 * directory token seal (token-seal.mjs), which derives its own subkeys.
 */
export function normalizeKeyring(keys) {
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_CURSOR_KEYS)
    throw new Error("Invalid cursor keyring.");
  const ring = new Map();
  for (const entry of keys) {
    if (!plainObject(entry) || !KEY_ID.test(entry.id ?? ""))
      throw new Error("Invalid cursor keyring.");
    if (ring.has(entry.id)) throw new Error("Invalid cursor keyring.");
    ring.set(entry.id, decodeKey(entry.key));
  }
  return { current: keys[0].id, ring };
}

/**
 * Parses `ATLAS_CURSOR_KEYS` (`id:base64url32[,id:base64url32...]`, current
 * first). Errors never echo key material.
 */
export function parseCursorKeyring(text) {
  if (typeof text !== "string" || !text || text.length > 1024)
    throw new Error("Invalid ATLAS_CURSOR_KEYS configuration.");
  const keys = text.split(",").map((part) => {
    const separator = part.indexOf(":");
    if (separator < 1)
      throw new Error("Invalid ATLAS_CURSOR_KEYS configuration.");
    return { id: part.slice(0, separator), key: part.slice(separator + 1) };
  });
  try {
    normalizeKeyring(keys);
  } catch {
    throw new Error("Invalid ATLAS_CURSOR_KEYS configuration.");
  }
  return keys;
}

/** Normalizes the public `limit` query value: absent means the default 50. */
export function normalizePageLimit(value) {
  if (value === undefined || value === null) return DEFAULT_PAGE_LIMIT;
  let limit = value;
  if (typeof value === "string") {
    if (!/^[1-9][0-9]{0,2}$/.test(value)) throw new PageLimitError();
    limit = Number(value);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT)
    throw new PageLimitError();
  return limit;
}

function subkey(key, salt) {
  return Buffer.from(hkdfSync("sha256", key, salt, HKDF_INFO, KEY_BYTES));
}

function header(keyId) {
  const id = Buffer.from(keyId, "ascii");
  return Buffer.concat([Buffer.from([CURSOR_ENVELOPE_VERSION, id.length]), id]);
}

/**
 * `createCursorCodec({keys,ttlMs?,clock?,onReject?})`.
 *
 * - `keys`: `[{id,key}]`, current key first, at most four entries; `key` is 32
 *   bytes (Buffer or base64url).
 * - `ttlMs`: cursor lifetime, capped by the actor evidence expiry.
 * - `onReject({reason,purpose})`: internal structured-log hook. It never
 *   receives cursor text, positions, filters or identities.
 */
export function createCursorCodec({
  keys,
  ttlMs = DEFAULT_CURSOR_TTL_MS,
  clock = Date.now,
  onReject,
} = {}) {
  const { current, ring } = normalizeKeyring(keys);
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > MAX_CURSOR_TTL_MS)
    throw new Error("Invalid cursor lifetime.");
  if (typeof clock !== "function") throw new Error("Invalid cursor clock.");
  if (onReject !== undefined && typeof onReject !== "function")
    throw new Error("Invalid cursor reject hook.");

  const reject = (reason, purpose) => {
    try {
      onReject?.({ reason, purpose });
    } catch {
      // Logging must not change the public outcome.
    }
    return new CursorError();
  };

  function encode({ purpose, context, filters, limit, position }) {
    if (typeof purpose !== "string" || !PURPOSE.test(purpose))
      throw new TypeError("cursor-purpose-invalid");
    validateContext(context, { requirePolicy: true });
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT)
      throw new TypeError("cursor-limit-invalid");
    if (position === null || position === undefined)
      throw new TypeError("cursor-position-required");
    const now = clock();
    const expiresAt = Math.min(now + ttlMs, context.expiresAt);
    if (!Number.isSafeInteger(now) || expiresAt <= now)
      throw new TypeError("cursor-context-expired");
    const plaintext = Buffer.from(
      canonicalCursorJson({
        b: bindingDigest(purpose, context, filters).toString("base64url"),
        e: expiresAt,
        l: limit,
        p: position,
        pv: context.policyVersion,
        v: CURSOR_ENVELOPE_VERSION,
      }),
    );
    const aad = header(current),
      salt = randomBytes(SALT_BYTES),
      nonce = randomBytes(NONCE_BYTES),
      cipher = createCipheriv(
        "aes-256-gcm",
        subkey(ring.get(current), salt),
        nonce,
        { authTagLength: TAG_BYTES },
      );
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
    ]);
    const cursor = Buffer.concat([
      aad,
      salt,
      nonce,
      ciphertext,
      cipher.getAuthTag(),
    ]).toString("base64url");
    // A position that cannot fit the public schema is a server defect, not a
    // client error, and must never be truncated.
    if (cursor.length > MAX_CURSOR_LENGTH)
      throw new RangeError("cursor-position-too-large");
    return cursor;
  }

  function open(cursor, purpose) {
    if (
      typeof cursor !== "string" ||
      cursor.length < 1 ||
      cursor.length > MAX_CURSOR_LENGTH ||
      !BASE64URL.test(cursor)
    )
      throw reject("malformed", purpose);
    const bytes = Buffer.from(cursor, "base64url");
    if (bytes.toString("base64url") !== cursor)
      throw reject("malformed", purpose);
    if (bytes.length < 2) throw reject("malformed", purpose);
    if (bytes[0] !== CURSOR_ENVELOPE_VERSION)
      throw reject("unsupported-version", purpose);
    const idLength = bytes[1];
    if (idLength < 1 || idLength > MAX_KEY_ID)
      throw reject("malformed", purpose);
    const bodyStart = 2 + idLength;
    if (bytes.length < bodyStart + SALT_BYTES + NONCE_BYTES + TAG_BYTES + 1)
      throw reject("malformed", purpose);
    const keyId = bytes.subarray(2, bodyStart).toString("latin1");
    const key = KEY_ID.test(keyId) ? ring.get(keyId) : undefined;
    if (!key) throw reject("unknown-key", purpose);
    const salt = bytes.subarray(bodyStart, bodyStart + SALT_BYTES),
      nonce = bytes.subarray(
        bodyStart + SALT_BYTES,
        bodyStart + SALT_BYTES + NONCE_BYTES,
      ),
      ciphertext = bytes.subarray(
        bodyStart + SALT_BYTES + NONCE_BYTES,
        bytes.length - TAG_BYTES,
      ),
      tag = bytes.subarray(bytes.length - TAG_BYTES);
    let plaintext;
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        subkey(key, salt),
        nonce,
        { authTagLength: TAG_BYTES },
      );
      decipher.setAAD(bytes.subarray(0, bodyStart));
      decipher.setAuthTag(tag);
      plaintext = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
    } catch {
      throw reject("authentication-failed", purpose);
    }
    let payload;
    try {
      payload = JSON.parse(plaintext.toString("utf8"));
    } catch {
      throw reject("invalid-payload", purpose);
    }
    if (
      !plainObject(payload) ||
      Object.keys(payload).sort().join() !== PAYLOAD_KEYS.join() ||
      payload.v !== CURSOR_ENVELOPE_VERSION ||
      typeof payload.b !== "string" ||
      !Number.isSafeInteger(payload.e) ||
      !Number.isInteger(payload.l) ||
      payload.l < 1 ||
      payload.l > MAX_PAGE_LIMIT ||
      !bindingString(payload.pv) ||
      payload.p === null
    )
      throw reject("invalid-payload", purpose);
    return payload;
  }

  /**
   * Verifies a public cursor against the current request and returns the
   * internal position. When `context.policyVersion` is omitted the bound policy
   * version is returned for verification after the read (see `pagination`).
   */
  function decode(cursor, { purpose, context, filters, limit }) {
    if (typeof purpose !== "string" || !PURPOSE.test(purpose))
      throw new TypeError("cursor-purpose-invalid");
    validateContext(context, { requirePolicy: false });
    const payload = open(cursor, purpose);
    const expected = bindingDigest(purpose, context, filters),
      actual = Buffer.from(payload.b, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw reject("binding-mismatch", purpose);
    if (limit !== undefined && limit !== payload.l)
      throw reject("limit-mismatch", purpose);
    if (clock() >= payload.e) throw reject("expired", purpose);
    if (
      context.policyVersion !== undefined &&
      context.policyVersion !== payload.pv
    )
      throw reject("policy-changed", purpose);
    return {
      position: payload.p,
      limit: payload.l,
      policyVersion: payload.pv,
    };
  }

  return Object.freeze({ encode, decode, reject });
}

/**
 * Wraps internal `{items,nextPosition,exhausted}` service pages into the public
 * `{items,nextCursor}` page shape of `schema/managed-api.v1.json`.
 *
 * `begin` resolves the request (`limit` default 50, max 100) and decodes an
 * optional cursor. `page` must receive the policy version the service actually
 * evaluated: if it differs from the cursor's bound version the page is
 * discarded with the generic cursor error, so stale content is never returned.
 * The service still reauthorizes every page; the cursor grants nothing.
 */
export function createCursorPagination(codec) {
  if (!codec || typeof codec.encode !== "function")
    throw new Error("Invalid cursor codec.");
  return Object.freeze({
    begin({ purpose, context, filters, cursor, limit }) {
      const requested =
        limit === undefined || limit === null
          ? undefined
          : normalizePageLimit(limit);
      if (cursor === undefined || cursor === null)
        return Object.freeze({
          purpose,
          position: null,
          limit: requested ?? DEFAULT_PAGE_LIMIT,
          policyVersion: null,
        });
      const opened = codec.decode(cursor, {
        purpose,
        context,
        filters,
        limit: requested,
      });
      return Object.freeze({ purpose, ...opened });
    },
    page({ request, context, filters, result, project = (item) => item }) {
      if (
        !plainObject(result) ||
        !Array.isArray(result.items) ||
        typeof result.exhausted !== "boolean" ||
        result.items.length > request.limit
      )
        throw new TypeError("internal-page-invalid");
      validateContext(context, { requirePolicy: true });
      if (
        request.policyVersion !== null &&
        request.policyVersion !== context.policyVersion
      )
        throw codec.reject("policy-changed", request.purpose);
      if (result.exhausted) {
        if (result.nextPosition !== null && result.nextPosition !== undefined)
          throw new TypeError("internal-page-invalid");
        return { items: result.items.map(project), nextCursor: null };
      }
      // A truncated scan never becomes a fake terminal page.
      if (result.nextPosition === null || result.nextPosition === undefined)
        throw new TypeError("internal-page-invalid");
      return {
        items: result.items.map(project),
        nextCursor: codec.encode({
          purpose: request.purpose,
          context,
          filters,
          limit: request.limit,
          position: result.nextPosition,
        }),
      };
    },
  });
}
