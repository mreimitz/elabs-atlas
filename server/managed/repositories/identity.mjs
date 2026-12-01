import { randomUUID } from "node:crypto";
import { hash, row, requireRow } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Contract D2 (schema 103): the provider-name shape of `identity_provider`
// and the bounds of `external_subject`, as the table's checks hold them.
export const IDENTITY_PROVIDER_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
export const EXTERNAL_SUBJECT_MAX = 255;
// Schema 104 (subjects_external_subject_text): no whitespace and no control
// character in an external subject, the same characters the table refuses.
export const EXTERNAL_SUBJECT_REFUSED =
  /[\s\p{Cc}\u0080-\u009f\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/u;
/** True for an external subject the subject key accepts (schema 103, 104). */
export const validExternalSubject = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= EXTERNAL_SUBJECT_MAX &&
  !EXTERNAL_SUBJECT_REFUSED.test(value);
// The subject key columns of an upsert: `identityProvider` absent records
// 'entra', the column's default (a person a grant or invitation names before
// they first sign in); `externalSubject` absent or null means the
// provider's subject is the object ID. Anything else is refused before SQL.
function subjectKeyValues({ identityProvider, externalSubject }) {
  if (
    (identityProvider !== undefined &&
      (typeof identityProvider !== "string" ||
        !IDENTITY_PROVIDER_PATTERN.test(identityProvider))) ||
    (externalSubject !== undefined &&
      externalSubject !== null &&
      !validExternalSubject(externalSubject))
  )
    throw new StoreError("invalid-input");
  return [identityProvider ?? "entra", externalSubject ?? null];
}
// Evidence of the last SUCCESSFUL directory eligibility check (G-REVOCATION).
// Only a complete, sorted, unique lowercase group list may be persisted.
export function eligibilityValues(eligibility) {
  const { checkedAt, identityVersion, groupIds } = eligibility ?? {};
  if (
    !(checkedAt instanceof Date) ||
    !Number.isFinite(+checkedAt) ||
    typeof identityVersion !== "string" ||
    !identityVersion.length ||
    identityVersion.length > 128 ||
    !Array.isArray(groupIds) ||
    groupIds.some(
      (id, i) =>
        typeof id !== "string" ||
        !uuid.test(id) ||
        (i > 0 && groupIds[i - 1] >= id),
    )
  )
    throw new StoreError("invalid-input");
  return [checkedAt, identityVersion, JSON.stringify(groupIds)];
}
// Whether the subject `s` holds an active invitation (schema 20): eligibility
// evidence next to the configured groups (DG-130).
const INVITED =
  "EXISTS(SELECT 1 FROM subject_invitations i WHERE i.subject_id=s.id AND i.cancelled_at IS NULL) AS invited";
/**
 * DG-337: the row `subjects.get` reads (`SELECT s.*,` the invitation flag),
 * column by column in the table's order, for a statement that reads it next
 * to other rows (the session recheck, read-models `getWithSession`) and so
 * cannot select `s.*`. `id` is the SQL of the subject ID. The managed-store
 * suite proves it returns exactly what `get` returns, column order included,
 * and that it names every column of the table.
 */
export const SUBJECT_COLUMNS = [
  "id",
  "tenant_id",
  "object_id",
  "display_name",
  "created_at",
  "eligibility_revoked_at",
  "admin_version",
  "admin_changed_xid",
  "atlas_administrator",
  "suspended_at",
  "suspended_by",
  "suspension_reason",
  "last_sign_in_at",
  "marker_color",
  // Schema 103 (DG-396, contract D2): where the person came from.
  "identity_provider",
  "external_subject",
];
// The two schema 103 key columns are read through the row's JSON, so the
// statement also runs on a database before migration 103 (the current
// server keeps working on an older schema, and the suites that check a
// state before a migration rely on it): both are text, so on 103 the value
// is the column's own; before 103 it is NULL. Names and order stay those of
// SUBJECT_COLUMNS.
const SUBJECT_KEY_COLUMNS = new Set(["identity_provider", "external_subject"]);
export const subjectRowSql = (id) =>
  `SELECT ${SUBJECT_COLUMNS.map((c) =>
    SUBJECT_KEY_COLUMNS.has(c) ? `to_jsonb(s)->>'${c}' AS ${c}` : `s.${c}`,
  ).join()},${INVITED} FROM subjects s WHERE s.id=${id}`;
// DG-337: per transaction, the actor's subject row its session recheck read
// in the same statement as the session (`rememberSubjectRow`).
const subjectRows = new WeakMap();
/**
 * DG-337: `subjects.get(value.id)` of `tx` answers from `value` (the raw row
 * of `subjectRowSql`, as `get`'s statement returns it) while `current()`
 * is true; the session recheck passes "this transaction has not written
 * since the statement" (read-models `writeGeneration`). Once it is false
 * the row is dropped and `get` reads again. Never kept across transactions:
 * the memo belongs to `tx`. A later call replaces it.
 */
export function rememberSubjectRow(tx, value, current) {
  if (
    !tx ||
    typeof tx !== "object" ||
    !value ||
    typeof value.id !== "string" ||
    typeof current !== "function"
  )
    return;
  subjectRows.set(tx, { value: { ...value }, current });
}

export function identityRepositories(tx) {
  // Ends every unrevoked session of the subject (also already expired ones,
  // so none can count as live again). The caller holds the exclusive policy
  // lock; returns the number of sessions revoked.
  async function revokeSessions(subjectId, now) {
    tx.policyWrite();
    if (!(now instanceof Date) || !Number.isFinite(+now))
      throw new StoreError("invalid-input");
    if (typeof subjectId !== "string" || !uuid.test(subjectId))
      throw new StoreError("invalid-input");
    return (
      await tx.query(
        "UPDATE sessions SET revoked_at=$2,version=version+1 WHERE subject_id=$1 AND revoked_at IS NULL",
        [subjectId, now],
      )
    ).rowCount;
  }
  return {
    subjects: {
      // A known person (tenant, object ID) keeps the provider and external
      // subject recorded when the row was created: a sign-in only renews the
      // display name, so no existing row's key is ever rewritten. A new row
      // whose (tenant, provider, external subject or object ID) another
      // person already holds is refused by subjects_provider_subject
      // (StoreError "conflict"), nothing written.
      async upsert({
        tenantId,
        objectId,
        displayName,
        identityProvider,
        externalSubject,
      }) {
        tx.write();
        const values = [randomUUID(), tenantId, objectId, displayName];
        // No key passed (a grant or invitation names the person, or a
        // database before schema 103): the statement names only the
        // columns it named before 103, so the table's defaults ('entra',
        // NULL) record the same key and an older schema still accepts it.
        const keyed =
          identityProvider !== undefined || externalSubject !== undefined;
        if (keyed)
          values.push(
            ...subjectKeyValues({ identityProvider, externalSubject }),
          );
        return row(
          (
            await tx.query(
              keyed
                ? "INSERT INTO subjects(id,tenant_id,object_id,display_name,identity_provider,external_subject) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,object_id) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING *"
                : "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,object_id) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING *",
              values,
            )
          ).rows[0],
        );
      },
      async get(id) {
        const known = subjectRows.get(tx);
        if (known?.value.id === id) {
          if (known.current()) return requireRow(known.value);
          subjectRows.delete(tx);
        }
        return requireRow(
          (
            await tx.query(
              `SELECT s.*,${INVITED} FROM subjects s WHERE s.id=$1`,
              [id],
            )
          ).rows[0],
        );
      },
      // Whether the subject holds an active invitation now (DG-130): the
      // in-transaction recheck of invitation-based evidence.
      async invited(id) {
        return (
          (
            await tx.query(
              "SELECT EXISTS(SELECT 1 FROM subject_invitations WHERE subject_id=$1 AND cancelled_at IS NULL) AS invited",
              [id],
            )
          ).rows[0]?.invited === true
        );
      },
      async find({ tenantId, objectId }) {
        return row(
          (
            await tx.query(
              `SELECT s.*,${INVITED} FROM subjects s WHERE s.tenant_id=$1 AND s.object_id=$2`,
              [tenantId, objectId],
            )
          ).rows[0],
        );
      },
    },
    // DG-397: the Better Auth engine's own sessions (schema 105, "auth"),
    // ended inside the Atlas logout transaction so both end, or neither.
    identityEngine: {
      async endSessions(userId) {
        tx.write();
        if (typeof userId !== "string" || !uuid.test(userId))
          throw new StoreError("invalid-input");
        return (
          await tx.query('DELETE FROM "auth"."session" WHERE "userId"=$1', [
            userId,
          ])
        ).rowCount;
      },
    },
    sessions: {
      async create({
        subjectId,
        tokenHash,
        csrfHash,
        absoluteExpiresAt,
        idleExpiresAt,
        eligibility,
      }) {
        tx.write();
        const values = [
          randomUUID(),
          subjectId,
          hash(tokenHash),
          hash(csrfHash),
          absoluteExpiresAt,
          idleExpiresAt,
        ];
        // Without evidence the statement names only pre-007 columns.
        return row(
          (
            await tx.query(
              eligibility === undefined
                ? "INSERT INTO sessions(id,subject_id,token_hash,csrf_hash,absolute_expires_at,idle_expires_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *"
                : "INSERT INTO sessions(id,subject_id,token_hash,csrf_hash,absolute_expires_at,idle_expires_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",
              eligibility === undefined
                ? values
                : [...values, ...eligibilityValues(eligibility)],
            )
          ).rows[0],
        );
      },
      async findValid({ tokenHash, now = new Date() }) {
        return row(
          (
            await tx.query(
              "SELECT * FROM sessions WHERE token_hash=$1 AND revoked_at IS NULL AND absolute_expires_at>$2 AND idle_expires_at>$2",
              [hash(tokenHash), now],
            )
          ).rows[0],
        );
      },
      async getValid({ id, version, now = new Date() }) {
        return row(
          (
            await tx.query(
              "SELECT * FROM sessions WHERE id=$1 AND version=$2 AND revoked_at IS NULL AND absolute_expires_at>$3 AND idle_expires_at>$3",
              [id, version, now],
            )
          ).rows[0],
        );
      },
      async revoke({ id, now = new Date() }) {
        tx.write();
        return requireRow(
          (
            await tx.query(
              "UPDATE sessions SET revoked_at=$2,version=version+1 WHERE id=$1 RETURNING *",
              [id, now],
            )
          ).rows[0],
        );
      },
      // A successful check advances the shared evidence monotonically: an
      // older check committed after a newer one never replaces it. Evidence
      // checked at or before the subject's recorded revocation is refused
      // (no row), so a racing check cannot refresh a revoked identity.
      async touch({
        id,
        version,
        idleExpiresAt,
        now = new Date(),
        eligibility,
      }) {
        tx.write();
        if (eligibility === undefined)
          return row(
            (
              await tx.query(
                "UPDATE sessions SET idle_expires_at=LEAST($3,absolute_expires_at) WHERE id=$1 AND version=$2 AND revoked_at IS NULL AND absolute_expires_at>$4 AND idle_expires_at>$4 RETURNING *",
                [id, version, idleExpiresAt, now],
              )
            ).rows[0],
          );
        return row(
          (
            await tx.query(
              "UPDATE sessions SET idle_expires_at=LEAST($3,absolute_expires_at),eligibility_checked_at=CASE WHEN eligibility_checked_at IS NULL OR $5::timestamptz>=eligibility_checked_at THEN $5::timestamptz ELSE eligibility_checked_at END,eligibility_identity_version=CASE WHEN eligibility_checked_at IS NULL OR $5::timestamptz>=eligibility_checked_at THEN $6::text ELSE eligibility_identity_version END,eligibility_group_ids=CASE WHEN eligibility_checked_at IS NULL OR $5::timestamptz>=eligibility_checked_at THEN $7::jsonb ELSE eligibility_group_ids END WHERE id=$1 AND version=$2 AND revoked_at IS NULL AND absolute_expires_at>$4 AND idle_expires_at>$4 AND NOT EXISTS(SELECT 1 FROM subjects s WHERE s.id=sessions.subject_id AND s.eligibility_revoked_at>=$5::timestamptz) RETURNING *",
              [
                id,
                version,
                idleExpiresAt,
                now,
                ...eligibilityValues(eligibility),
              ],
            )
          ).rows[0],
        );
      },
      // Positive loss of eligibility: record the (monotonic) revocation time
      // on the subject and revoke every active session of the subject.
      async revokeSubject({ subjectId, now = new Date() }) {
        tx.policyWrite();
        if (!(now instanceof Date) || !Number.isFinite(+now))
          throw new StoreError("invalid-input");
        await tx.query(
          "UPDATE subjects SET eligibility_revoked_at=GREATEST(COALESCE(eligibility_revoked_at,$2),$2) WHERE id=$1",
          [subjectId, now],
        );
        return revokeSessions(subjectId, now);
      },
      // Administrative end of every session of a subject (suspension, forced
      // sign-out): the same session revocation as a loss of eligibility, but
      // without recording one, because the directory still allows the person.
      async revokeAll({ subjectId, now = new Date() }) {
        return revokeSessions(subjectId, now);
      },
    },
    loginAttempts: {
      async create({
        now = new Date(),
        stateHash,
        bindingHash,
        nonce,
        pkceVerifier,
        returnPath,
        expiresAt,
      }) {
        tx.write();
        if (
          typeof returnPath !== "string" ||
          !returnPath.startsWith("/") ||
          returnPath.startsWith("//") ||
          returnPath.includes("\\") ||
          [...returnPath].some((character) => character.codePointAt(0) < 32)
        )
          throw new StoreError("invalid-input");
        await tx.query(
          "INSERT INTO login_attempts(state_hash,binding_hash,nonce,pkce_verifier,return_path,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
          [
            hash(stateHash),
            hash(bindingHash),
            nonce,
            pkceVerifier,
            returnPath,
            expiresAt,
          ],
        );
        // Bounded cleanup in the inserting transaction: each new anonymous
        // attempt removes up to 100 expired ones, skipping rows another
        // transaction is consuming. Same pattern as move-preview expiry.
        if (!(now instanceof Date) || !Number.isFinite(+now))
          throw new StoreError("invalid-input");
        await tx.query(
          "DELETE FROM login_attempts WHERE state_hash IN(SELECT state_hash FROM login_attempts WHERE expires_at<=$1 ORDER BY expires_at,state_hash LIMIT 100 FOR UPDATE SKIP LOCKED)",
          [now],
        );
      },
      async consume({ stateHash, bindingHash, now = new Date() }) {
        tx.write();
        return row(
          (
            await tx.query(
              "DELETE FROM login_attempts WHERE state_hash=$1 AND binding_hash=$2 AND expires_at>$3 RETURNING *",
              [hash(stateHash), hash(bindingHash), now],
            )
          ).rows[0],
        );
      },
    },
  };
}
