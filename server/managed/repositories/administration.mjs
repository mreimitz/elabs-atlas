import { randomUUID } from "node:crypto";
import { row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { ELIGIBILITY, LAST_CHECK } from "./subject-eligibility.mjs";

/**
 * Administration storage (schema 9). Internal, unfiltered and tenant-scoped:
 * the administration services authorize before anything reaches a caller,
 * and nothing here reads folder or document content.
 *
 * "Last known eligibility" comes only from stored evidence, never from the
 * directory: the latest successful eligibility check persisted with any of
 * the person's sessions (`sessions.eligibility_checked_at`) against the
 * recorded positive loss (`subjects.eligibility_revoked_at`). Both are taken
 * from the identity layer's clock, so they compare consistently. A person
 * without either is `unknown`.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUSES = ["active", "suspended", "invited", "all"];
// DG-198: `invited` is a pending invitation: an active invitation, not
// suspended, never signed in.
const STATUS_FILTER = Object.freeze({
  active: " AND suspended_at IS NULL",
  suspended: " AND suspended_at IS NOT NULL",
  invited:
    " AND suspended_at IS NULL AND last_sign_in_at IS NULL AND EXISTS(SELECT 1 FROM subject_invitations i WHERE i.subject_id=subjects.id AND i.cancelled_at IS NULL)",
  all: "",
});
const bad = () => {
  throw new StoreError("invalid-input");
};
function uuid(value) {
  if (typeof value !== "string" || !UUID.test(value)) bad();
  return value;
}
function uuids(values, max = 1000) {
  if (!Array.isArray(values) || values.length > max) bad();
  values.forEach(uuid);
  return values;
}
function instant(value) {
  if (!(value instanceof Date) || !Number.isFinite(+value)) bad();
  return value;
}
function version(value) {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,18}$/.test(value)) bad();
  return value;
}
function limit(value, max = 101) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) bad();
  return value;
}
// A subject that cannot be an accountable owner by stored evidence alone, as
// seen by the administrator bound to `viewer` (a SQL parameter): recorded as
// ineligible, or suspended by another administrator. Separation of duties:
// a suspension never qualifies a folder for the administrator who made it.
const standsAsideFor = (viewer) =>
  `((s.suspended_at IS NOT NULL AND s.suspended_by<>${viewer}) OR (${ELIGIBILITY})='ineligible')`;

/** Internal administration record of one subject row. */
function record(r) {
  const v = row(r);
  return {
    id: v.id,
    tenantId: v.tenantId,
    objectId: v.objectId,
    displayName: v.displayName,
    adminVersion: String(v.adminVersion),
    atlasAdministrator: v.atlasAdministrator === true,
    suspendedAt: v.suspendedAt ?? null,
    lastSignInAt: v.lastSignInAt ?? null,
    eligibility: v.eligibility,
    groupMember: v.groupMember === true,
    activeSessions: Number(v.activeSessions),
    // The contract's 3–254 characters; any other stored value is unknown, not a broken list.
    email:
      typeof v.email === "string" &&
      v.email.length >= 3 &&
      v.email.length <= 254
        ? v.email
        : null,
    // The active invitation (schema 20), or null.
    invitation:
      v.invitationAt == null
        ? null
        : {
            invitedAt: v.invitationAt,
            invitedBy: { id: v.invitationBy, displayName: v.invitationByName },
          },
  };
}
// The active invitation of a subject `s`, as a lateral join `inv`.
const ACTIVE_INVITATION =
  "LEFT JOIN LATERAL (SELECT i.invited_at,i.invited_by,b.display_name AS inviter_name FROM subject_invitations i JOIN subjects b ON b.id=i.invited_by WHERE i.subject_id=s.id AND i.cancelled_at IS NULL) inv ON true";

// DG-507: the person's stored sign-in address, known only for Atlas's own
// sign-in (the identity engine's user, whose ID is the subject's object ID;
// better-auth.mjs signs a subject out by it). Under Microsoft Entra or the
// development sign-in no engine user exists and the address is null.
// DG-585: the table people search (comments.mjs `searchPeople`) shares it.
export const ENGINE_USER = 'LEFT JOIN auth."user" u ON u.id=s.object_id';

export function administrationRepositories(tx) {
  async function records({ tenantId, ids, adminGroupId = null, now }) {
    uuid(tenantId);
    uuids(ids);
    instant(now);
    if (adminGroupId !== null) uuid(adminGroupId);
    if (!ids.length) return [];
    const rows = (
      await tx.query(
        `SELECT s.id,s.tenant_id,s.object_id,s.display_name,s.admin_version,s.atlas_administrator,s.suspended_at,s.last_sign_in_at,${ELIGIBILITY} AS eligibility,
          ($3::text IS NOT NULL AND COALESCE((SELECT x.eligibility_group_ids FROM sessions x WHERE x.subject_id=s.id AND x.eligibility_checked_at IS NOT NULL ORDER BY x.eligibility_checked_at DESC LIMIT 1) @> jsonb_build_array($3::text),false)) AS group_member,
          (SELECT count(*) FROM sessions x WHERE x.subject_id=s.id AND x.revoked_at IS NULL AND x.absolute_expires_at>$4 AND x.idle_expires_at>$4) AS active_sessions,
          inv.invited_at AS invitation_at,inv.invited_by AS invitation_by,inv.inviter_name AS invitation_by_name,
          u.email AS email
         FROM subjects s ${LAST_CHECK} ${ACTIVE_INVITATION} ${ENGINE_USER} WHERE s.tenant_id=$1 AND s.id=ANY($2::uuid[])`,
        [tenantId, ids, adminGroupId, now],
      )
    ).rows.map(record);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  }
  return {
    administration: {
      /** One subject's administration record, or null when unknown in the tenant. */
      async user({ tenantId, id, adminGroupId = null, now }) {
        return (
          (
            await records({ tenantId, ids: [uuid(id)], adminGroupId, now })
          )[0] ?? null
        );
      },
      /** Records for known subject IDs, in the given order; unknown IDs are omitted. */
      users: records,
      /** The subject with this directory object ID in the tenant, or null. */
      async findByObject({ tenantId, objectId, adminGroupId = null, now }) {
        uuid(tenantId);
        uuid(objectId);
        const found = (
          await tx.query(
            "SELECT id FROM subjects WHERE tenant_id=$1 AND object_id=$2",
            [tenantId, objectId],
          )
        ).rows[0];
        return found
          ? (await records({ tenantId, ids: [found.id], adminGroupId, now }))[0]
          : null;
      },
      /**
       * Subject IDs of the tenant in ID order after `after`, at most `limit`
       * (callers ask for one more than a page as look-ahead), filtered by
       * `STATUS_FILTER` (suspension, or a pending invitation). No totals.
       */
      async listUserIds({ tenantId, status, after, limit: max }) {
        uuid(tenantId);
        if (!STATUSES.includes(status)) bad();
        if (after !== null) uuid(after);
        limit(max);
        return (
          await tx.query(
            `SELECT id FROM subjects WHERE tenant_id=$1 AND ($2::uuid IS NULL OR id>$2)${STATUS_FILTER[status]} ORDER BY id LIMIT $3`,
            [tenantId, after, max],
          )
        ).rows.map((r) => r.id);
      },
      /** Row lock on the administration aggregate; null when unknown in the tenant. */
      async lock({ tenantId, id }) {
        tx.write();
        uuid(tenantId);
        uuid(id);
        const found = (
          await tx.query(
            "SELECT id,admin_version,atlas_administrator,suspended_at FROM subjects WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
            [tenantId, id],
          )
        ).rows[0];
        if (!found) return null;
        return {
          id: found.id,
          adminVersion: String(found.admin_version),
          atlasAdministrator: found.atlas_administrator === true,
          suspended: found.suspended_at !== null,
        };
      },
      /**
       * Effective Atlas administrators other than `excludeId`: an active
       * grant, not suspended and not last known ineligible. Group-based
       * administrators are not counted here.
       */
      async countAtlasAdministrators({ tenantId, excludeId = null }) {
        uuid(tenantId);
        if (excludeId !== null) uuid(excludeId);
        return Number(
          (
            await tx.query(
              `SELECT count(*) AS n FROM subjects s ${LAST_CHECK} WHERE s.tenant_id=$1 AND s.atlas_administrator AND s.suspended_at IS NULL AND ($2::uuid IS NULL OR s.id<>$2) AND (${ELIGIBILITY})<>'ineligible'`,
              [tenantId, excludeId],
            )
          ).rows[0].n,
        );
      },
      /**
       * Suspends (`suspension` = `{by,reason}`) or reinstates (`null`) under
       * the expected aggregate version, advancing it by one. The caller has
       * revoked the person's sessions and credentials and appends the audit
       * row for the returned version in the same transaction.
       */
      async setSuspension({ tenantId, id, expectedVersion, suspension }) {
        tx.policyWrite();
        uuid(tenantId);
        uuid(id);
        version(expectedVersion);
        if (suspension !== null) {
          uuid(suspension?.by);
          if (typeof suspension.reason !== "string") bad();
        }
        const changed = (
          await tx.query(
            suspension === null
              ? "UPDATE subjects SET suspended_at=NULL,suspended_by=NULL,suspension_reason=NULL,admin_version=admin_version+1 WHERE tenant_id=$1 AND id=$2 AND admin_version=$3 AND suspended_at IS NOT NULL RETURNING admin_version"
              : "UPDATE subjects SET suspended_at=clock_timestamp(),suspended_by=$4,suspension_reason=$5,admin_version=admin_version+1 WHERE tenant_id=$1 AND id=$2 AND admin_version=$3 AND suspended_at IS NULL RETURNING admin_version",
            suspension === null
              ? [tenantId, id, expectedVersion]
              : [
                  tenantId,
                  id,
                  expectedVersion,
                  suspension.by,
                  suspension.reason,
                ],
          )
        ).rows[0];
        if (!changed) throw new StoreError("precondition-failed");
        return String(changed.admin_version);
      },
      /**
       * Records an active Atlas administrator grant and advances the version.
       * `via` is `administrator` (an administrator granting a colleague) or
       * `operator` (the bootstrap CLI). Returns `{grantId,version}`.
       */
      async grant({ tenantId, id, expectedVersion, grantedBy, via }) {
        tx.policyWrite();
        uuid(tenantId);
        uuid(id);
        uuid(grantedBy);
        version(expectedVersion);
        if (!["administrator", "operator"].includes(via)) bad();
        const changed = (
          await tx.query(
            "UPDATE subjects SET atlas_administrator=true,admin_version=admin_version+1 WHERE tenant_id=$1 AND id=$2 AND admin_version=$3 AND NOT atlas_administrator AND suspended_at IS NULL RETURNING admin_version",
            [tenantId, id, expectedVersion],
          )
        ).rows[0];
        if (!changed) throw new StoreError("precondition-failed");
        const grantId = randomUUID();
        await tx.query(
          "INSERT INTO administrator_grants(id,subject_id,granted_by,granted_via) VALUES($1,$2,$3,$4)",
          [grantId, id, grantedBy, via],
        );
        return { grantId, version: String(changed.admin_version) };
      },
      /**
       * Records an active invitation (schema 20) by `invitedBy` and advances
       * the version. `precondition-failed` when the version moved or the
       * person is suspended; the database refuses a second active invitation.
       * Returns `{invitationId,version}`.
       */
      async invite({ tenantId, id, expectedVersion, invitedBy }) {
        tx.policyWrite();
        uuid(tenantId);
        uuid(id);
        uuid(invitedBy);
        version(expectedVersion);
        const changed = (
          await tx.query(
            "UPDATE subjects SET admin_version=admin_version+1 WHERE tenant_id=$1 AND id=$2 AND admin_version=$3 AND suspended_at IS NULL AND NOT EXISTS(SELECT 1 FROM subject_invitations WHERE subject_id=$2 AND cancelled_at IS NULL) RETURNING admin_version",
            [tenantId, id, expectedVersion],
          )
        ).rows[0];
        if (!changed) throw new StoreError("precondition-failed");
        const invitationId = randomUUID();
        await tx.query(
          "INSERT INTO subject_invitations(id,subject_id,invited_by) VALUES($1,$2,$3)",
          [invitationId, id, invitedBy],
        );
        return { invitationId, version: String(changed.admin_version) };
      },
      /** Cancels the active invitation (history is kept) and advances the version. */
      async cancelInvitation({ tenantId, id, expectedVersion, cancelledBy }) {
        tx.policyWrite();
        uuid(tenantId);
        uuid(id);
        uuid(cancelledBy);
        version(expectedVersion);
        const changed = (
          await tx.query(
            "UPDATE subjects SET admin_version=admin_version+1 WHERE tenant_id=$1 AND id=$2 AND admin_version=$3 AND EXISTS(SELECT 1 FROM subject_invitations WHERE subject_id=$2 AND cancelled_at IS NULL) RETURNING admin_version",
            [tenantId, id, expectedVersion],
          )
        ).rows[0];
        if (!changed) throw new StoreError("precondition-failed");
        const cancelled = (
          await tx.query(
            "UPDATE subject_invitations SET cancelled_at=clock_timestamp(),cancelled_by=$2 WHERE subject_id=$1 AND cancelled_at IS NULL RETURNING id",
            [id, cancelledBy],
          )
        ).rows;
        if (cancelled.length !== 1) throw new StoreError("unavailable");
        return {
          invitationId: cancelled[0].id,
          version: String(changed.admin_version),
        };
      },
      /**
       * Subjects of the tenant with these directory object IDs:
       * `Map(objectId → {subjectId, invited})`. Unknown IDs are absent.
       */
      async byObjects({ tenantId, objectIds }) {
        uuid(tenantId);
        uuids(objectIds, 100);
        if (!objectIds.length) return new Map();
        return new Map(
          (
            await tx.query(
              "SELECT s.id,s.object_id,EXISTS(SELECT 1 FROM subject_invitations i WHERE i.subject_id=s.id AND i.cancelled_at IS NULL) AS invited FROM subjects s WHERE s.tenant_id=$1 AND s.object_id=ANY($2::uuid[])",
              [tenantId, objectIds],
            )
          ).rows.map((r) => [
            r.object_id,
            { subjectId: r.id, invited: r.invited === true },
          ]),
        );
      },
      /** Revokes the active grant (history is kept) and advances the version. */
      async revoke({ tenantId, id, expectedVersion, revokedBy, via }) {
        tx.policyWrite();
        uuid(tenantId);
        uuid(id);
        uuid(revokedBy);
        version(expectedVersion);
        if (!["administrator", "operator"].includes(via)) bad();
        const changed = (
          await tx.query(
            "UPDATE subjects SET atlas_administrator=false,admin_version=admin_version+1 WHERE tenant_id=$1 AND id=$2 AND admin_version=$3 AND atlas_administrator RETURNING admin_version",
            [tenantId, id, expectedVersion],
          )
        ).rows[0];
        if (!changed) throw new StoreError("precondition-failed");
        const revoked = (
          await tx.query(
            "UPDATE administrator_grants SET revoked_at=clock_timestamp(),revoked_by=$2,revoked_via=$3 WHERE subject_id=$1 AND revoked_at IS NULL RETURNING id",
            [id, revokedBy, via],
          )
        ).rows;
        if (revoked.length !== 1) throw new StoreError("unavailable");
        return {
          grantId: revoked[0].id,
          version: String(changed.admin_version),
        };
      },
      /**
       * Stored standing of subjects for orphan detection and recovery, by
       * ID: frozen `{standing,eligibility,suspendedBy}`. `eligibility` is the
       * last known `eligible`, `ineligible` or `unknown`; `standing` is
       * `suspended` for a suspended person and `eligibility` otherwise;
       * `suspendedBy` is the subject ID of the administrator who suspended
       * the person (null when not suspended), so callers can keep a
       * suspension from counting for the administrator who made it.
       * Unknown IDs are absent.
       */
      async standing({ tenantId, ids }) {
        uuid(tenantId);
        uuids(ids);
        if (!ids.length) return new Map();
        return new Map(
          (
            await tx.query(
              `SELECT s.id,${ELIGIBILITY} AS eligibility,s.suspended_at IS NOT NULL AS suspended,s.suspended_by FROM subjects s ${LAST_CHECK} WHERE s.tenant_id=$1 AND s.id=ANY($2::uuid[])`,
              [tenantId, ids],
            )
          ).rows.map((r) => {
            // The schema keeps suspended_at and suspended_by set together.
            if (r.suspended !== (r.suspended_by !== null))
              throw new StoreError("unavailable");
            return [
              r.id,
              Object.freeze({
                standing: r.suspended ? "suspended" : r.eligibility,
                eligibility: r.eligibility,
                suspendedBy: r.suspended ? r.suspended_by : null,
              }),
            ];
          }),
        );
      },
      /**
       * Orphan candidates for the administrator `viewerId`, in folder ID
       * order: folders that are neither Personal roots nor fixed Public
       * folders and whose own explicit owners all stand aside by stored
       * evidence (last known ineligible, or suspended by an administrator
       * other than `viewerId`). A necessary condition only; the service
       * checks the inherited path, owner groups, the Personal tree and the
       * Public tree. Folder IDs only, no names or content. A folder in the
       * Trash (GitHub #16) is no orphan: it comes back only through its
       * Trash entry.
       *
       * DG-262: also a folder outside the Personal trees holding a live
       * project file with an explicit owner who stands aside so (the project
       * owner always holds folder-owner on the project folder); the service
       * checks that this person is the project's `owner`.
       */
      async orphanCandidates({ tenantId, viewerId, after, limit: max }) {
        uuid(tenantId);
        uuid(viewerId);
        if (after !== null) uuid(after);
        limit(max);
        const ids = (
          await tx.query(
            `SELECT f.id FROM folders f WHERE ($2::uuid IS NULL OR f.id>$2) AND f.deleted_at IS NULL AND f.personal_owner_id IS NULL AND (f.slot IS NULL OR f.slot NOT LIKE 'public-%')
              AND EXISTS(SELECT 1 FROM folder_owners o JOIN subjects s ON s.id=o.subject_id WHERE o.folder_id=f.id AND s.tenant_id=$1)
              AND (NOT EXISTS(SELECT 1 FROM folder_owners o JOIN subjects s ON s.id=o.subject_id ${LAST_CHECK} WHERE o.folder_id=f.id AND NOT ${standsAsideFor("$4::uuid")})
                OR (EXISTS(SELECT 1 FROM documents d WHERE d.folder_id=f.id AND d.kind='project' AND d.deleted_at IS NULL)
                  AND EXISTS(SELECT 1 FROM folder_owners o JOIN subjects s ON s.id=o.subject_id ${LAST_CHECK} WHERE o.folder_id=f.id AND s.tenant_id=$1 AND ${standsAsideFor("$4::uuid")})))
             ORDER BY f.id LIMIT $3`,
            [tenantId, after, max, viewerId],
          )
        ).rows.map((r) => r.id);
        return { items: ids, exhausted: ids.length < max };
      },
      /**
       * DG-397 B3 (schema 110): the open email invitations of the tenant,
       * oldest first, with the inviter's name. At most 500 (an open
       * invitation is a pending step, not a directory).
       */
      async openEmailInvitations({ tenantId }) {
        uuid(tenantId);
        return (
          await tx.query(
            `SELECT e.id,e.email,e.invited_by,e.invited_at,s.display_name AS invited_by_name
              FROM email_invitations e JOIN subjects s ON s.id=e.invited_by
             WHERE e.tenant_id=$1 AND e.cancelled_at IS NULL AND e.consumed_at IS NULL
             ORDER BY e.invited_at,e.id LIMIT 500`,
            [tenantId],
          )
        ).rows.map(emailInvitationRecord);
      },
      /**
       * Records an open email invitation. The address must already be
       * normalised (`normaliseInvitationEmail`); a second open invitation for
       * it is refused by the partial unique index (`conflict`).
       */
      async inviteEmail({ tenantId, email, invitedBy, tokenHash = null }) {
        tx.write();
        uuid(tenantId);
        uuid(invitedBy);
        if (normaliseInvitationEmail(email) !== email) bad();
        // DG-398 (schema 116): the SHA-256 hash of the invitation link's
        // token, never the token.
        if (tokenHash !== null && !TOKEN_HASH.test(tokenHash)) bad();
        const created = (
          await tx.query(
            `WITH e AS (INSERT INTO email_invitations(id,tenant_id,email,invited_by,token_hash) VALUES($1,$2,$3,$4,$5) RETURNING id,email,invited_by,invited_at)
             SELECT e.*,s.display_name AS invited_by_name FROM e JOIN subjects s ON s.id=e.invited_by`,
            [randomUUID(), tenantId, email, invitedBy, tokenHash],
          )
        ).rows[0];
        return emailInvitationRecord(created);
      },
      /** Cancels an open email invitation; `not-found` when it is not open in the tenant. */
      async cancelEmailInvitation({ tenantId, id, cancelledBy }) {
        tx.write();
        uuid(tenantId);
        uuid(id);
        uuid(cancelledBy);
        const cancelled = (
          await tx.query(
            `WITH e AS (UPDATE email_invitations SET cancelled_at=clock_timestamp(),cancelled_by=$3 WHERE tenant_id=$1 AND id=$2 AND cancelled_at IS NULL AND consumed_at IS NULL RETURNING id,email,invited_by,invited_at)
             SELECT e.*,s.display_name AS invited_by_name FROM e JOIN subjects s ON s.id=e.invited_by`,
            [tenantId, id, cancelledBy],
          )
        ).rows[0];
        if (!cancelled) throw new StoreError("not-found");
        return emailInvitationRecord(cancelled);
      },
      /**
       * The open invitation for a normalised address, locked for this
       * transaction (the sign-in that consumes it), or null.
       */
      async lockOpenEmailInvitation({ tenantId, email }) {
        tx.write();
        uuid(tenantId);
        if (normaliseInvitationEmail(email) !== email) return null;
        const found = (
          await tx.query(
            "SELECT id,email,invited_by,invited_at,token_hash FROM email_invitations WHERE tenant_id=$1 AND email=$2 AND cancelled_at IS NULL AND consumed_at IS NULL FOR UPDATE",
            [tenantId, email],
          )
        ).rows[0];
        // `tokenHash` (schema 116) stays inside the server: the admission
        // compares it, no answer carries it.
        return found
          ? { ...emailInvitationRecord(found), tokenHash: found.token_hash }
          : null;
      },
      /**
       * DG-398: the open invitation `id` of the tenant with its address and
       * link token hash (null before schema 116), for the invitation accept
       * route; null when it is not open.
       */
      async openEmailInvitation({ tenantId, id }) {
        uuid(tenantId);
        uuid(id);
        const found = (
          await tx.query(
            "SELECT id,email,token_hash FROM email_invitations WHERE tenant_id=$1 AND id=$2 AND cancelled_at IS NULL AND consumed_at IS NULL",
            [tenantId, id],
          )
        ).rows[0];
        return found
          ? { id: found.id, email: found.email, tokenHash: found.token_hash }
          : null;
      },
      /** Marks a locked open invitation consumed by `consumedBy`. */
      async consumeEmailInvitation({ tenantId, id, consumedBy }) {
        tx.write();
        uuid(tenantId);
        uuid(id);
        uuid(consumedBy);
        const consumed = (
          await tx.query(
            "UPDATE email_invitations SET consumed_at=clock_timestamp(),consumed_by=$3 WHERE tenant_id=$1 AND id=$2 AND cancelled_at IS NULL AND consumed_at IS NULL RETURNING id",
            [tenantId, id, consumedBy],
          )
        ).rows[0];
        if (!consumed) throw new StoreError("conflict");
      },
    },
  };
}

// DG-398 (schema 116): an invitation link token's SHA-256 hash, lower-case hex.
const TOKEN_HASH = /^[0-9a-f]{64}$/;

/**
 * DG-397 B3: an invitation address as stored (schema 110): trimmed, lower
 * case, one `@` with text on both sides, no space or control character, 3 to
 * 254 characters. Null for anything else.
 */
export function normaliseInvitationEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (!/^[^@\s\p{Cc}]+@[^@\s\p{Cc}]+$/u.test(email)) return null;
  return email;
}

function emailInvitationRecord(r) {
  return {
    id: r.id,
    email: r.email,
    invitedBy: r.invited_by,
    invitedByName: r.invited_by_name ?? null,
    invitedAt: new Date(r.invited_at).toISOString(),
  };
}
