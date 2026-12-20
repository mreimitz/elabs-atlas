import { StoreError } from "../store-errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * Class of the transaction-scoped advisory lock that serializes token
 * creation for one tenant (`lockTenant`), so the count of active tokens
 * before an insert cannot race.
 */
export const PROVISIONING_TOKEN_LOCK_CLASS = 742913048;
// Columns a caller may see. The secret hash leaves the repository only
// through `lookup`, for authentication.
const PUBLIC_COLUMNS =
  "id,name,prefix,created_by,created_at,expires_at,last_used_at";
// Active: not revoked and not yet expired at `now`.
const ACTIVE = "tenant_id=$1 AND revoked_at IS NULL AND expires_at>$2";

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const instant = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();
// As the table's checks: 1 to 64 characters; "atlas-scim-" and six more.
const name = (value) =>
  typeof value === "string" && value.length && [...value].length <= 64
    ? value
    : bad();
const prefix = (value) =>
  typeof value === "string" &&
  [...value].length === 17 &&
  value.startsWith("atlas-scim-")
    ? value
    : bad();
const secretHash = (value) =>
  Buffer.isBuffer(value) && value.length === 32 ? value : bad();
const date = (value) => (value instanceof Date ? value : new Date(value));
// A row as callers see it: camelCase, instants as Dates (not the ISO
// strings of common.mjs `row`), lastUsedAt null when never used.
const publicToken = (r) => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  createdBy: r.created_by,
  createdAt: date(r.created_at),
  expiresAt: date(r.expires_at),
  lastUsedAt: r.last_used_at == null ? null : date(r.last_used_at),
});

/**
 * SCIM provisioning tokens (DG-400, migration 161). Every method takes the
 * caller's transaction. Secrets never reach this layer, only their SHA-256.
 * Tokens are revoked, never deleted.
 */
export function provisioningTokenRepositories(tx) {
  return {
    provisioningTokens: {
      /** The tenant's active tokens at `now`, newest first; no limit. */
      async listActive({ tenantId, now }) {
        uuid(tenantId);
        instant(now);
        return (
          await tx.query(
            `SELECT ${PUBLIC_COLUMNS} FROM provisioning_tokens WHERE ${ACTIVE} ORDER BY created_at DESC,id DESC`,
            [tenantId, now],
          )
        ).rows.map(publicToken);
      },
      /** Serializes token creation for one tenant until the transaction ends. */
      async lockTenant({ tenantId }) {
        tx.write();
        uuid(tenantId);
        await tx.query(
          `SELECT pg_advisory_xact_lock(${PROVISIONING_TOKEN_LOCK_CLASS}, hashtext($1))`,
          [tenantId],
        );
      },
      /** How many of the tenant's tokens are active at `now`. */
      async countActive({ tenantId, now }) {
        uuid(tenantId);
        instant(now);
        return (
          await tx.query(
            `SELECT count(*)::int AS n FROM provisioning_tokens WHERE ${ACTIVE}`,
            [tenantId, now],
          )
        ).rows[0].n;
      },
      /**
       * Whether any of the tenant's tokens, revoked and expired ones
       * included, ever made a successful SCIM write: SCIM is in use from the
       * identity provider's first successful SCIM write on (DG-617, contract
       * "Groups decide admission"). Reads only.
       */
      async anyWritten({ tenantId }) {
        uuid(tenantId);
        return (
          (
            await tx.query(
              "SELECT EXISTS(SELECT 1 FROM provisioning_tokens WHERE tenant_id=$1 AND first_write_at IS NOT NULL) AS found",
              [tenantId],
            )
          ).rows[0].found === true
        );
      },
      /**
       * Records the first successful SCIM write made with the tenant's token
       * at `at` (migration 163, DG-617); a token whose first write is
       * already recorded keeps it, revoked or not. True when this call
       * recorded it; false when it was recorded before or the tenant has no
       * such token.
       */
      async recordFirstWrite({ tenantId, id, at }) {
        tx.write();
        uuid(tenantId);
        uuid(id);
        instant(at);
        const { rowCount } = await tx.query(
          "UPDATE provisioning_tokens SET first_write_at=$3 WHERE tenant_id=$1 AND id=$2 AND first_write_at IS NULL",
          [tenantId, id, at],
        );
        return rowCount === 1;
      },
      /**
       * Inserts a new token; `secretHash` is the 32-byte SHA-256 of the
       * secret. Answers the token as `listActive` shows it.
       */
      async create({
        id,
        tenantId,
        name: tokenName,
        prefix: tokenPrefix,
        secretHash: hash,
        createdBy,
        createdAt,
        expiresAt,
      }) {
        tx.write();
        uuid(id);
        uuid(tenantId);
        name(tokenName);
        prefix(tokenPrefix);
        secretHash(hash);
        uuid(createdBy);
        instant(createdAt);
        instant(expiresAt);
        if (+expiresAt <= +createdAt) bad();
        return publicToken(
          (
            await tx.query(
              `INSERT INTO provisioning_tokens(id,tenant_id,name,prefix,secret_hash,created_by,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${PUBLIC_COLUMNS}`,
              [
                id,
                tenantId,
                tokenName,
                tokenPrefix,
                hash,
                createdBy,
                createdAt,
                expiresAt,
              ],
            )
          ).rows[0],
        );
      },
      /**
       * Revokes one unrevoked token of the tenant (also an expired one).
       * False when there is no such token: unknown, another tenant's or
       * already revoked.
       */
      async revoke({ tenantId, id, revokedAt }) {
        tx.write();
        uuid(tenantId);
        uuid(id);
        instant(revokedAt);
        const { rowCount } = await tx.query(
          "UPDATE provisioning_tokens SET revoked_at=$3 WHERE tenant_id=$1 AND id=$2 AND revoked_at IS NULL",
          [tenantId, id, revokedAt],
        );
        return rowCount === 1;
      },
      /**
       * The token whose tenant, prefix and secret hash all match, with what
       * authentication needs to decide; null when none does. Revoked and
       * expired tokens are answered too: the caller decides. Reads only.
       */
      async lookup({ tenantId, prefix: tokenPrefix, secretHash: hash }) {
        uuid(tenantId);
        prefix(tokenPrefix);
        secretHash(hash);
        const found = (
          await tx.query(
            "SELECT id,secret_hash,expires_at,revoked_at FROM provisioning_tokens WHERE tenant_id=$1 AND prefix=$2 AND secret_hash=$3",
            [tenantId, tokenPrefix, hash],
          )
        ).rows[0];
        if (!found) return null;
        return {
          id: found.id,
          secretHash: Buffer.from(found.secret_hash),
          expiresAt: date(found.expires_at),
          revokedAt: found.revoked_at == null ? null : date(found.revoked_at),
        };
      },
      /**
       * The administrator who created the tenant's token (revoked or not):
       * the actor a SCIM change made with it is audited as (DG-400 S2);
       * null when the tenant has no such token. Reads only.
       */
      async creator({ tenantId, id }) {
        uuid(tenantId);
        uuid(id);
        return (
          (
            await tx.query(
              "SELECT created_by FROM provisioning_tokens WHERE tenant_id=$1 AND id=$2",
              [tenantId, id],
            )
          ).rows[0]?.created_by ?? null
        );
      },
      /**
       * Records a use of an unrevoked token at `at`, at most once a minute:
       * a use within a minute of the recorded one changes nothing.
       */
      async recordUse({ id, at }) {
        tx.write();
        uuid(id);
        instant(at);
        await tx.query(
          "UPDATE provisioning_tokens SET last_used_at=$2 WHERE id=$1 AND revoked_at IS NULL AND (last_used_at IS NULL OR last_used_at<=$2::timestamptz-interval '1 minute')",
          [id, at],
        );
      },
    },
  };
}
