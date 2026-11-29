import { row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * Class of the transaction-scoped advisory lock that serializes key creation
 * for one person. The database guard of `api_keys` takes the same lock on
 * every insert (migration 010), so the count before an insert cannot race.
 */
export const API_KEY_LOCK_CLASS = 742913010;
/** Every value `api_keys.revoke_reason` allows. */
export const API_KEY_REVOKE_REASONS = Object.freeze([
  "owner",
  "suspension",
  "sign-out",
  "eligibility-lost",
]);
// Reasons that end every active key of a person at once.
const BULK_REASONS = Object.freeze([
  "suspension",
  "sign-out",
  "eligibility-lost",
]);
// Columns a caller may see. The secret hash leaves the repository only
// through `find`, for authentication.
const PUBLIC_COLUMNS =
  "id,name,prefix,created_at,expires_at,last_used_at,version";

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const instant = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();
const version = (value) =>
  typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value) ? value : bad();
// Evidence of the last SUCCESSFUL directory eligibility check, as persisted
// for sessions: a complete, sorted, unique lowercase group list.
function evidenceValues(evidence) {
  const { checkedAt, identityVersion, groupIds } = evidence ?? {};
  instant(checkedAt);
  if (
    typeof identityVersion !== "string" ||
    !identityVersion.length ||
    identityVersion.length > 128 ||
    !Array.isArray(groupIds) ||
    groupIds.some(
      (id, i) =>
        typeof id !== "string" ||
        !UUID.test(id) ||
        (i > 0 && groupIds[i - 1] >= id),
    )
  )
    bad();
  return [checkedAt, identityVersion, JSON.stringify(groupIds)];
}

/**
 * Personal API keys (migration 010). Every method takes the caller's
 * transaction; revocations need the exclusive policy lock, like session
 * revocations. Secrets never reach this layer, only their hashes.
 */
export function apiKeyRepositories(tx) {
  return {
    apiKeys: {
      /**
       * DG-334: the MCP tool groups stored on a usable key of the person
       * (migration 086); null for any other key. A listing preference only.
       */
      async toolGroups({ id, subjectId }) {
        uuid(id);
        uuid(subjectId);
        const found = (
          await tx.query(
            "SELECT tool_groups FROM api_keys WHERE id=$1 AND subject_id=$2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())",
            [id, subjectId],
          )
        ).rows[0];
        return found ? [...found.tool_groups] : null;
      },
      /**
       * DG-334: stores `groups` (already validated, core included) on a
       * usable key of the person; null for any other key. The version stays:
       * the selection is no revocation and grants nothing.
       */
      async setToolGroups({ id, subjectId, groups }) {
        tx.write();
        uuid(id);
        uuid(subjectId);
        const found = (
          await tx.query(
            "UPDATE api_keys SET tool_groups=$3::text[] WHERE id=$1 AND subject_id=$2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now()) RETURNING tool_groups",
            [id, subjectId, groups],
          )
        ).rows[0];
        return found ? [...found.tool_groups] : null;
      },
      /** Serializes key creation for one person until the transaction ends. */
      async lockSubject({ subjectId }) {
        tx.write();
        uuid(subjectId);
        await tx.query(
          `SELECT pg_advisory_xact_lock(${API_KEY_LOCK_CLASS}, hashtext($1))`,
          [subjectId],
        );
      },
      /** Active (unrevoked, unexpired at `now`) keys per person, aligned with `subjectIds`. */
      async countActive({ subjectIds, now }) {
        if (!Array.isArray(subjectIds) || subjectIds.length > 1000) bad();
        subjectIds.forEach(uuid);
        instant(now);
        if (!subjectIds.length) return [];
        const counts = new Map(
          (
            await tx.query(
              "SELECT subject_id,count(*)::int AS n FROM api_keys WHERE subject_id=ANY($1::uuid[]) AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>$2) GROUP BY subject_id",
              [subjectIds, now],
            )
          ).rows.map((r) => [r.subject_id, r.n]),
        );
        return subjectIds.map((id) => counts.get(id) ?? 0);
      },
      /**
       * The person's unrevoked keys: active ones first, then expired ones,
       * each newest first; at most `limit`.
       */
      async list({ tenantId, subjectId, now, limit }) {
        uuid(tenantId);
        uuid(subjectId);
        instant(now);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) bad();
        return (
          await tx.query(
            `SELECT ${PUBLIC_COLUMNS} FROM api_keys WHERE tenant_id=$1 AND subject_id=$2 AND revoked_at IS NULL ORDER BY (expires_at IS NULL OR expires_at>$3) DESC,created_at DESC,id DESC LIMIT $4`,
            [tenantId, subjectId, now, limit],
          )
        ).rows.map(row);
      },
      /**
       * Inserts a new key. The database guard refuses a sixth active key of
       * the person (`conflict`), a suspended person and evidence that does
       * not postdate a recorded loss of eligibility (`invalid-input`).
       */
      async create({
        id,
        tenantId,
        subjectId,
        name,
        prefix,
        secretHash,
        createdAt,
        expiresAt,
        evidence,
      }) {
        tx.write();
        uuid(id);
        uuid(tenantId);
        uuid(subjectId);
        instant(createdAt);
        if (expiresAt !== null) instant(expiresAt);
        if (
          typeof name !== "string" ||
          typeof prefix !== "string" ||
          typeof secretHash !== "string" ||
          !/^[a-f0-9]{64}$/.test(secretHash)
        )
          bad();
        try {
          return row(
            (
              await tx.query(
                `INSERT INTO api_keys(id,tenant_id,subject_id,name,prefix,secret_hash,created_at,expires_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) RETURNING ${PUBLIC_COLUMNS}`,
                [
                  id,
                  tenantId,
                  subjectId,
                  name,
                  prefix,
                  secretHash,
                  createdAt,
                  expiresAt,
                  ...evidenceValues(evidence),
                ],
              )
            ).rows[0],
          );
        } catch (error) {
          if (error?.code === "23514" && error?.message === "api key limit")
            throw new StoreError("conflict");
          throw error;
        }
      },
      /**
       * The person revokes one of their own unrevoked keys (also an expired
       * one). Null when there is no such key: unknown, another person's or
       * already revoked.
       */
      async revoke({ tenantId, subjectId, id, now }) {
        tx.policyWrite();
        uuid(tenantId);
        uuid(subjectId);
        uuid(id);
        instant(now);
        return row(
          (
            await tx.query(
              "UPDATE api_keys SET revoked_at=GREATEST($4,created_at),revoked_by=subject_id,revoke_reason='owner',version=version+1 WHERE id=$1 AND tenant_id=$2 AND subject_id=$3 AND revoked_at IS NULL RETURNING id,prefix,version",
              [id, tenantId, subjectId, now],
            )
          ).rows[0],
        );
      },
      /**
       * Ends every active key of the person (suspension, forced sign-out,
       * loss of eligibility); returns how many. Expired keys stay expired.
       */
      async revokeAll({ subjectId, now, reason }) {
        tx.policyWrite();
        uuid(subjectId);
        instant(now);
        if (!BULK_REASONS.includes(reason)) bad();
        return (
          await tx.query(
            "UPDATE api_keys SET revoked_at=GREATEST($2,created_at),revoke_reason=$3,version=version+1 WHERE subject_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>$2)",
            [subjectId, now, reason],
          )
        ).rowCount;
      },
      /**
       * One key with its person's state, for authentication; null when
       * unknown. It carries the secret hash: never hand it to a caller.
       */
      async find({ id }) {
        uuid(id);
        return row(
          (
            await tx.query(
              "SELECT k.id,k.tenant_id,k.subject_id,k.secret_hash,k.created_at,k.expires_at,k.last_used_at,k.revoked_at,k.version,k.eligibility_checked_at,k.eligibility_identity_version,k.eligibility_group_ids,s.tenant_id AS subject_tenant_id,s.object_id AS subject_object_id,s.display_name AS subject_display_name,s.suspended_at AS subject_suspended_at,s.eligibility_revoked_at AS subject_eligibility_revoked_at,EXISTS(SELECT 1 FROM subject_invitations i WHERE i.subject_id=s.id AND i.cancelled_at IS NULL) AS subject_invited FROM api_keys k JOIN subjects s ON s.id=k.subject_id WHERE k.id=$1",
              [id],
            )
          ).rows[0],
        );
      },
      /**
       * The key of an API-key actor while it is usable at `now` (same
       * version, unrevoked, unexpired), with its person's suspension and loss
       * state; null otherwise.
       */
      async getValid({ id, version: expected, now }) {
        uuid(id);
        version(expected);
        instant(now);
        return row(
          (
            await tx.query(
              "SELECT k.id,k.tenant_id,k.subject_id,k.created_at,k.expires_at,k.version,k.eligibility_checked_at,k.eligibility_identity_version,k.eligibility_group_ids,s.suspended_at AS subject_suspended_at,s.eligibility_revoked_at AS subject_eligibility_revoked_at FROM api_keys k JOIN subjects s ON s.id=k.subject_id WHERE k.id=$1 AND k.version=$2 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>$3)",
              [id, expected, now],
            )
          ).rows[0],
        );
      },
      /**
       * Binds the key to the current write transaction for audit
       * attribution: every audit row the transaction writes from now on
       * names the key (`audit.api_key_id`), and the database refuses one for
       * anyone but the key's person (migration 010). The binding is
       * transaction-local and ends with the transaction. It is a SELECT, so
       * it changes no row and never advances the policy epoch.
       */
      async bindAudit({ id }) {
        tx.write();
        uuid(id);
        const bound = (
          await tx.query(
            "SELECT set_config('atlas.api_key_id',$1,true) AS bound",
            [id],
          )
        ).rows[0]?.bound;
        if (bound !== id) throw new StoreError("unavailable");
      },
      /**
       * Records a use of a usable key: the last use at most once per
       * `minIntervalMs`, and the evidence of a live successful check, which
       * only advances (an older check committed late never replaces a newer
       * one) and is refused when it does not postdate a recorded loss of
       * eligibility. Returns the row as stored (its evidence columns are the
       * newer of the stored and the given evidence), or null when the key,
       * its version or its person is no longer usable.
       */
      async recordUse({ id, version: expected, now, minIntervalMs, evidence }) {
        tx.write();
        uuid(id);
        version(expected);
        instant(now);
        if (
          !Number.isSafeInteger(minIntervalMs) ||
          minIntervalMs < 0 ||
          minIntervalMs > 3600000
        )
          bad();
        const [checkedAt, identityVersion, groupIds] =
          evidence === undefined
            ? [null, null, null]
            : evidenceValues(evidence);
        return row(
          (
            await tx.query(
              "UPDATE api_keys SET last_used_at=CASE WHEN last_used_at IS NULL OR last_used_at<=$3::timestamptz-$4::interval THEN GREATEST($3::timestamptz,created_at) ELSE last_used_at END,eligibility_checked_at=CASE WHEN $5::timestamptz IS NOT NULL AND $5::timestamptz>=eligibility_checked_at THEN $5::timestamptz ELSE eligibility_checked_at END,eligibility_identity_version=CASE WHEN $5::timestamptz IS NOT NULL AND $5::timestamptz>=eligibility_checked_at THEN $6::text ELSE eligibility_identity_version END,eligibility_group_ids=CASE WHEN $5::timestamptz IS NOT NULL AND $5::timestamptz>=eligibility_checked_at THEN $7::jsonb ELSE eligibility_group_ids END WHERE id=$1 AND version=$2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>$3::timestamptz) AND NOT EXISTS(SELECT 1 FROM subjects s WHERE s.id=api_keys.subject_id AND (s.suspended_at IS NOT NULL OR ($5::timestamptz IS NOT NULL AND s.eligibility_revoked_at>=$5::timestamptz))) RETURNING id,version,last_used_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids",
              [
                id,
                expected,
                now,
                `${minIntervalMs} milliseconds`,
                checkedAt,
                identityVersion,
                groupIds,
              ],
            )
          ).rows[0],
        );
      },
    },
  };
}
