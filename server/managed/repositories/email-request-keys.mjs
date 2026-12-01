import { row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";

/** The email writes that take an optional Idempotency-Key (DG-504). */
export const EMAIL_KEY_OPERATIONS = Object.freeze([
  "sendShareEmail",
  "sendDocumentShareEmail",
  "sendInvitationEmail",
]);
/** A claim lives this long after it was made (migration 119). */
export const EMAIL_KEY_LIFETIME = "24 hours";

function identity({ tenantId, actorId, operation, key }) {
  requireUuid(tenantId);
  requireUuid(actorId);
  requireUuid(key);
  if (!EMAIL_KEY_OPERATIONS.includes(operation))
    throw new StoreError("invalid-input");
  return [tenantId, actorId, operation, key];
}

/**
 * Claims of the keyed email writes (migration 119). A claim is made in its
 * own committed transaction before any email is sent, so a second server
 * sees it at once; `finish` stores the answer and `release` gives the key
 * back when nothing was sent.
 */
export function emailRequestKeyRepositories(tx) {
  return {
    emailRequestKeys: {
      /**
       * Claims the key, or reports the earlier claim. Serialized per key
       * (advisory lock until commit). Deletes up to 100 expired rows of any
       * person first, skipping rows another transaction holds; an expired
       * row it skipped is ignored, and replaced when its key is claimed again.
       *
       * Answers `{ claimed: true }` for a new key, `{ result }` for a
       * finished send with the same request. The same key with another
       * request is `idempotency-conflict`; a send still running (or stopped
       * by a crash mid-send) is `idempotency-in-progress` until it expires.
       */
      async claim({ fingerprint, ...key }) {
        tx.write();
        const values = identity(key);
        if (!/^sha256:[a-f0-9]{64}$/.test(fingerprint))
          throw new StoreError("invalid-input");
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          JSON.stringify(["email-request-key", ...values]),
        ]);
        await tx.query(
          `DELETE FROM email_request_keys WHERE ctid IN(SELECT ctid FROM email_request_keys WHERE created_at<=clock_timestamp()-interval '${EMAIL_KEY_LIFETIME}' ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED)`,
        );
        const earlier = row(
          (
            await tx.query(
              `SELECT fingerprint,state,result,created_at<=clock_timestamp()-interval '${EMAIL_KEY_LIFETIME}' AS expired FROM email_request_keys WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4`,
              values,
            )
          ).rows[0],
        );
        if (earlier && !earlier.expired) {
          if (earlier.fingerprint !== fingerprint)
            throw new StoreError("idempotency-conflict");
          if (earlier.state !== "done")
            throw new StoreError("idempotency-in-progress");
          return { result: earlier.result };
        }
        if (earlier)
          await tx.query(
            "DELETE FROM email_request_keys WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4",
            values,
          );
        await tx.query(
          "INSERT INTO email_request_keys(tenant_id,actor_id,operation,key,fingerprint,state) VALUES($1,$2,$3,$4,$5,'sending')",
          [...values, fingerprint],
        );
        return { claimed: true };
      },
      /** Stores the finished send's answer for replay. */
      async finish({ result, ...key }) {
        tx.write();
        const values = identity(key);
        if (result === null || typeof result !== "object")
          throw new StoreError("invalid-input");
        await tx.query(
          "UPDATE email_request_keys SET result=$5,state='done' WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4 AND state='sending'",
          [...values, JSON.stringify(result)],
        );
      },
      /** Gives a claim back: its send sent nothing. */
      async release(key) {
        tx.write();
        await tx.query(
          "DELETE FROM email_request_keys WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4 AND state='sending'",
          identity(key),
        );
      },
    },
  };
}
