import { row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
export function movePreviewRepositories(tx) {
  return {
    movePreviews: {
      async insert(v) {
        tx.write();
        for (const k of [
          "id",
          "tenantId",
          "actorId",
          "sessionId",
          "resourceId",
          "destinationFolderId",
        ])
          requireUuid(v[k]);
        const actor = await tx.subjects.get(v.actorId);
        if (actor.tenantId !== v.tenantId)
          throw new StoreError("invalid-input");
        await tx.query(
          "INSERT INTO move_previews(id,tenant_id,actor_id,session_id,session_version,identity_version,policy_epoch,resource_kind,resource_id,resource_version,destination_folder_id,destination_version,proof_digest,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
          [
            v.id,
            v.tenantId,
            v.actorId,
            v.sessionId,
            v.sessionVersion,
            v.identityVersion,
            v.policyEpoch,
            v.resourceKind,
            v.resourceId,
            v.resourceVersion,
            v.destinationFolderId,
            v.destinationVersion,
            v.proofDigest,
            v.expiresAt,
          ],
        );
        return v;
      },
      async get({ tenantId, id }) {
        requireUuid(tenantId);
        requireUuid(id);
        return row(
          (
            await tx.query(
              "SELECT * FROM move_previews WHERE tenant_id=$1 AND id=$2",
              [tenantId, id],
            )
          ).rows[0],
        );
      },
      async consume({ tenantId, id }) {
        tx.write();
        return (
          (
            await tx.query(
              "DELETE FROM move_previews WHERE tenant_id=$1 AND id=$2",
              [tenantId, id],
            )
          ).rowCount === 1
        );
      },
      /**
       * Per-actor cap on live previews. Serializes the actor's previews for
       * this transaction (advisory lock, released at commit or rollback),
       * removes the actor's expired rows oldest first, then reports whether
       * fewer than `maxLive` unexpired rows remain. The cleanup skips rows
       * another transaction holds (as the global sweep does), so the two
       * never wait on each other; a skipped expired row is not live.
       */
      async admit({ tenantId, actorId, now, maxLive }) {
        tx.write();
        requireUuid(tenantId);
        requireUuid(actorId);
        if (
          !Number.isInteger(maxLive) ||
          maxLive < 1 ||
          maxLive > 1000 ||
          !Number.isFinite(now)
        )
          throw new StoreError("invalid-input");
        await tx.query(
          "SELECT pg_advisory_xact_lock(742913005, hashtext($1))",
          [`${tenantId}\n${actorId}`],
        );
        await tx.query(
          "DELETE FROM move_previews WHERE id IN(SELECT id FROM move_previews WHERE tenant_id=$1 AND actor_id=$2 AND expires_at<=$3 ORDER BY expires_at,id LIMIT 1000 FOR UPDATE SKIP LOCKED)",
          [tenantId, actorId, new Date(now)],
        );
        const live = (
          await tx.query(
            "SELECT count(*)::int AS n FROM (SELECT 1 FROM move_previews WHERE tenant_id=$1 AND actor_id=$2 AND expires_at>$3 LIMIT $4) AS live",
            [tenantId, actorId, new Date(now), maxLive],
          )
        ).rows[0].n;
        return live < maxLive;
      },
      async deleteExpired({ now, limit = 100 }) {
        tx.write();
        if (
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 100 ||
          !Number.isFinite(now)
        )
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            "DELETE FROM move_previews WHERE id IN(SELECT id FROM move_previews WHERE expires_at<=$1 ORDER BY expires_at,id LIMIT $2 FOR UPDATE SKIP LOCKED)",
            [new Date(now), limit],
          )
        ).rowCount;
      },
    },
  };
}
