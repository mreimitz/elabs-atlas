import { StoreError } from "../store-errors.mjs";

/**
 * DG-401 setup state and deployment settings (migration 112). The setup
 * service (setup.mjs) is the only caller. Hashes are 32-byte SHA-256
 * digests; no token, session secret or plain secret setting ever reaches
 * this module.
 */
const SETTING_KEY = /^[a-z][a-z0-9-]{0,31}(\.[a-z][a-z0-9-]{0,31}){1,3}$/;
const MAX_KEYS = 64;
const MAX_VALUE_BYTES = 22000;

const bad = () => {
  throw new StoreError("invalid-input");
};
const digest = (value) =>
  Buffer.isBuffer(value) && value.length === 32 ? value : bad();
const time = (value) =>
  value instanceof Date && Number.isFinite(value.getTime()) ? value : bad();
const settingKey = (value) =>
  typeof value === "string" && SETTING_KEY.test(value) ? value : bad();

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
          `SELECT token_hash, token_issued_at, token_used_at, session_hash, session_expires_at, completed_at FROM public.setup_state WHERE singleton${lock ? " FOR UPDATE" : ""}`,
        );
        return rows[0] ?? null;
      },
      /** A new token: its hash replaces the old, any use and session end. */
      async issueToken(hash, at) {
        tx.write();
        await tx.query(
          `INSERT INTO public.setup_state(singleton, token_hash, token_issued_at) VALUES (true, $1, $2)
           ON CONFLICT (singleton) DO UPDATE SET token_hash = EXCLUDED.token_hash, token_issued_at = EXCLUDED.token_issued_at,
             token_used_at = NULL, session_hash = NULL, session_expires_at = NULL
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
    }),
  };
}
