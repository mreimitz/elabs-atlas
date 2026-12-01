import { StoreError } from "../store-errors.mjs";

/**
 * DG-401 setup state and deployment settings (migrations 112, 115 and 117). The
 * setup service (setup.mjs) is the only caller. Hashes are 32-byte SHA-256
 * digests; no token, session secret, OAuth state, binding secret or plain
 * secret setting ever reaches this module (a pending test sign-in arrives
 * already sealed).
 */
const SETTING_KEY = /^[a-z][a-z0-9-]{0,31}(\.[a-z][a-z0-9-]{0,31}){1,3}$/;
const MAX_KEYS = 64;
const MAX_VALUE_BYTES = 22000;
const MAX_RESULT_BYTES = 2000;

const bad = () => {
  throw new StoreError("invalid-input");
};
const digest = (value) =>
  Buffer.isBuffer(value) && value.length === 32 ? value : bad();
const time = (value) =>
  value instanceof Date && Number.isFinite(value.getTime()) ? value : bad();
const settingKey = (value) =>
  typeof value === "string" && SETTING_KEY.test(value) ? value : bad();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const text = (value, max, { optional = false } = {}) =>
  (optional && value === null) ||
  (typeof value === "string" &&
    value.length > 0 &&
    Buffer.byteLength(value) <= max)
    ? value
    : bad();
const uuid = (value, { optional = false } = {}) =>
  (optional && value === null) ||
  (typeof value === "string" && UUID.test(value))
    ? value
    : bad();

/**
 * The identity a passed test sign-in proved (migration 117), checked to the
 * columns' bounds: `{ issuer, subject, tenantId, objectId, name, email }`,
 * tenant and object IDs both set (Microsoft Entra) or both null.
 */
function testedIdentity(identity) {
  if (!identity || typeof identity !== "object") bad();
  const tenantId = uuid(identity.tenantId, { optional: true });
  const objectId = uuid(identity.objectId, { optional: true });
  if ((tenantId === null) !== (objectId === null)) bad();
  return [
    text(identity.issuer, 512),
    text(identity.subject, 255),
    tenantId,
    objectId,
    text(identity.name, 1024, { optional: true }),
    text(identity.email, 1280, { optional: true }),
  ];
}

export function setupRepositories(tx) {
  return {
    setup: Object.freeze({
      /**
       * Whether setup is open: never completed, and no person (subject) and
       * no owner account of the identity engine exists.
       */
      async open() {
        const { rows } = await tx.query(
          `SELECT NOT EXISTS (SELECT 1 FROM public.setup_state WHERE completed_at IS NOT NULL)
             AND NOT EXISTS (SELECT 1 FROM public.subjects)
             AND NOT EXISTS (SELECT 1 FROM auth."user" WHERE "atlasOwner") AS open`,
        );
        return rows[0]?.open === true;
      },
      /** The state row (locked FOR UPDATE with `lock`), or null. */
      async state({ lock = false } = {}) {
        if (lock) tx.write();
        const { rows } = await tx.query(
          `SELECT token_hash, token_issued_at, token_used_at, session_hash, session_expires_at, completed_at,
             sign_in_result, sign_in_tested, mail_tested, tested_issuer, tested_subject, tested_tenant_id,
             tested_object_id, tested_name, tested_email
           FROM public.setup_state WHERE singleton${lock ? " FOR UPDATE" : ""}`,
        );
        return rows[0] ?? null;
      },
      /**
       * A new token: its hash replaces the old, any use, session and pending
       * test sign-in end. The tested digests stay: they describe values,
       * not a session.
       */
      async issueToken(hash, at) {
        tx.write();
        await tx.query(
          `INSERT INTO public.setup_state(singleton, token_hash, token_issued_at) VALUES (true, $1, $2)
           ON CONFLICT (singleton) DO UPDATE SET token_hash = EXCLUDED.token_hash, token_issued_at = EXCLUDED.token_issued_at,
             token_used_at = NULL, session_hash = NULL, session_expires_at = NULL,
             probe_state_hash = NULL, probe_binding_hash = NULL, probe_draft = NULL, probe_expires_at = NULL
           WHERE setup_state.completed_at IS NULL`,
          [digest(hash), time(at)],
        );
      },
      /** Marks the token used and holds the new session's hash; true when it was unused. */
      async useToken(sessionHash, expiresAt, at) {
        tx.write();
        const { rowCount } = await tx.query(
          `UPDATE public.setup_state SET token_used_at = $3, session_hash = $1, session_expires_at = $2
           WHERE singleton AND completed_at IS NULL AND token_hash IS NOT NULL AND token_used_at IS NULL`,
          [digest(sessionHash), time(expiresAt), time(at)],
        );
        return rowCount === 1;
      },
      /**
       * Holds one pending test sign-in (replacing any earlier one) and clears
       * the last result; true when held (setup incomplete, a session live).
       * `sealed` is the sealed attempt.
       */
      async holdProbe({ stateHash, bindingHash, sealed, expiresAt }) {
        if (
          typeof sealed !== "string" ||
          Buffer.byteLength(sealed) > MAX_VALUE_BYTES
        )
          bad();
        tx.write();
        const { rowCount } = await tx.query(
          `UPDATE public.setup_state SET probe_state_hash = $1, probe_binding_hash = $2, probe_draft = $3,
             probe_expires_at = $4, sign_in_result = NULL
           WHERE singleton AND completed_at IS NULL AND session_hash IS NOT NULL`,
          [digest(stateHash), digest(bindingHash), sealed, time(expiresAt)],
        );
        return rowCount === 1;
      },
      /**
       * Spends the pending test sign-in whose state and binding hashes both
       * match and which has not expired at `at`: returns its sealed attempt
       * and clears it, so it works once. Null for anything else (none, a
       * mismatch, expired, or setup complete); nothing changes then.
       */
      async takeProbe({ stateHash, bindingHash, at }) {
        tx.write();
        const { rows } = await tx.query(
          `SELECT probe_draft FROM public.setup_state
           WHERE singleton AND completed_at IS NULL AND probe_state_hash = $1 AND probe_binding_hash = $2
             AND probe_expires_at > $3
           FOR UPDATE`,
          [digest(stateHash), digest(bindingHash), time(at)],
        );
        if (!rows[0]) return null;
        await tx.query(
          `UPDATE public.setup_state SET probe_state_hash = NULL, probe_binding_hash = NULL, probe_draft = NULL,
             probe_expires_at = NULL
           WHERE singleton AND completed_at IS NULL`,
        );
        return rows[0].probe_draft;
      },
      /**
       * Records a test sign-in's outcome (a JSON ProbeResult) and, when it
       * passed, the digest of the values it tested and the identity that
       * signed in (both or neither; else null): the identity is always
       * written and cleared with its test.
       */
      async recordSignInResult(result, tested, identity = null) {
        if (
          typeof result !== "string" ||
          Buffer.byteLength(result) > MAX_RESULT_BYTES ||
          (tested === null) !== (identity === null)
        )
          bad();
        const who =
          identity === null
            ? [null, null, null, null, null, null]
            : testedIdentity(identity);
        tx.write();
        await tx.query(
          `UPDATE public.setup_state SET sign_in_result = $1, sign_in_tested = $2, tested_issuer = $3,
             tested_subject = $4, tested_tenant_id = $5, tested_object_id = $6, tested_name = $7, tested_email = $8
           WHERE singleton AND completed_at IS NULL`,
          [result, tested === null ? null : digest(tested), ...who],
        );
      },
      /**
       * Clears the last test sign-in's record (its result, tested digest
       * and identity): the values it proved are no longer the ones Atlas
       * would use.
       */
      async clearSignInTest() {
        tx.write();
        await tx.query(
          `UPDATE public.setup_state SET sign_in_result = NULL, sign_in_tested = NULL, tested_issuer = NULL,
             tested_subject = NULL, tested_tenant_id = NULL, tested_object_id = NULL, tested_name = NULL,
             tested_email = NULL
           WHERE singleton AND completed_at IS NULL`,
        );
      },
      /**
       * Creates the identity engine's owner (schema 105) for a Google
       * account: the owner user and its Google account row, keyed by the
       * account's subject so a later Google sign-in finds it. The email
       * address (one Google verified) is the user row's, which the engine
       * requires; it never matches anyone. Returns the user's ID.
       */
      async createGoogleOwner({ subject, name, email, at }) {
        text(subject, 255);
        text(name, 1024);
        text(email, 1280);
        time(at);
        tx.write();
        const { rows } = await tx.query(
          `INSERT INTO "auth"."user"(name, email, "emailVerified", "createdAt", "updatedAt", "atlasOwner")
           VALUES ($1, $2, true, $3, $3, true) RETURNING id`,
          [name, email, at],
        );
        await tx.query(
          `INSERT INTO "auth"."account"("accountId", "providerId", "userId", "createdAt", "updatedAt")
           VALUES ($1, 'google', $2, $3, $3)`,
          [subject, rows[0].id, at],
        );
        return rows[0].id;
      },
      /**
       * DG-401 (owner decision 2026-12-01): creates the identity engine's
       * owner (schema 105) from a typed email address and password: the
       * owner user, its address taken as confirmed (whoever holds the setup
       * session names it), and its password account, as the engine's own
       * email sign-up writes them (`accountId` is the user's ID). The
       * password arrives hashed by the engine's hasher and is stored only in
       * that account row. Returns the user's ID.
       */
      async createPasswordOwner({ name, email, passwordHash, at }) {
        text(name, 1024);
        text(email, 1280);
        text(passwordHash, 1024);
        time(at);
        tx.write();
        const { rows } = await tx.query(
          `INSERT INTO "auth"."user"(name, email, "emailVerified", "createdAt", "updatedAt", "atlasOwner")
           VALUES ($1, $2, true, $3, $3, true) RETURNING id`,
          [name, email, at],
        );
        await tx.query(
          `INSERT INTO "auth"."account"("accountId", "providerId", "userId", password, "createdAt", "updatedAt")
           VALUES ($1, 'credential', $2, $3, $4, $4)`,
          [String(rows[0].id), rows[0].id, passwordHash, at],
        );
        return rows[0].id;
      },
      /**
       * Completes setup at `at`, once: ends the session, the pending test,
       * both tested digests and the tested identity in the same update
       * (migration 117's guard accepts completion only so, and only once an
       * administrator exists). True when this call completed it.
       */
      async complete(at) {
        time(at);
        tx.write();
        const { rowCount } = await tx.query(
          `UPDATE public.setup_state SET completed_at = $1, session_hash = NULL, session_expires_at = NULL,
             probe_state_hash = NULL, probe_binding_hash = NULL, probe_draft = NULL, probe_expires_at = NULL,
             sign_in_tested = NULL, mail_tested = NULL, tested_issuer = NULL, tested_subject = NULL,
             tested_tenant_id = NULL, tested_object_id = NULL, tested_name = NULL, tested_email = NULL
           WHERE singleton AND completed_at IS NULL AND session_hash IS NOT NULL`,
          [at],
        );
        return rowCount === 1;
      },
      /** Records the digest of the mail values that last passed a test (or null). */
      async recordMailTested(tested) {
        tx.write();
        await tx.query(
          `UPDATE public.setup_state SET mail_tested = $1 WHERE singleton AND completed_at IS NULL`,
          [tested === null ? null : digest(tested)],
        );
      },
      /** A Map from each stored key of `keys` to `{ value, sealed }`. */
      async settings(keys) {
        if (!Array.isArray(keys) || keys.length > MAX_KEYS) bad();
        keys.forEach(settingKey);
        if (keys.length === 0) return new Map();
        const { rows } = await tx.query(
          "SELECT key, value, sealed FROM public.deployment_settings WHERE key = ANY($1::text[])",
          [keys],
        );
        return new Map(
          rows.map((row) => [
            row.key,
            { value: row.value, sealed: row.sealed },
          ]),
        );
      },
      /** Stores one setting; a sealed value is already sealed text. */
      async putSetting(key, value, sealed, at) {
        if (
          typeof value !== "string" ||
          Buffer.byteLength(value) > MAX_VALUE_BYTES ||
          typeof sealed !== "boolean"
        )
          bad();
        tx.write();
        await tx.query(
          `INSERT INTO public.deployment_settings(key, value, sealed, updated_at) VALUES ($1, $2, $3, $4)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, sealed = EXCLUDED.sealed, updated_at = EXCLUDED.updated_at`,
          [settingKey(key), value, sealed, time(at)],
        );
      },
      /**
       * DG-399 D7a: replaces one setting only while it still holds
       * `expected` (a compare-and-swap, so one use spends it); true when it
       * did. A missing row is never written.
       */
      async replaceSetting(key, expected, value, sealed, at) {
        if (
          typeof expected !== "string" ||
          typeof value !== "string" ||
          Buffer.byteLength(value) > MAX_VALUE_BYTES ||
          typeof sealed !== "boolean"
        )
          bad();
        tx.write();
        const { rowCount } = await tx.query(
          "UPDATE public.deployment_settings SET value = $3, sealed = $4, updated_at = $5 WHERE key = $1 AND value = $2",
          [settingKey(key), expected, value, sealed, time(at)],
        );
        return rowCount === 1;
      },
    }),
  };
}
