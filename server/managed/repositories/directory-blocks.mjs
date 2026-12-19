import { StoreError } from "../store-errors.mjs";
import { historySchema } from "./common.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * Class of the per-person advisory lock the API key guard takes (migration
 * 010) and the directory block, session and key guards take (162). Taking it
 * first serializes a SCIM deactivation with that person's new sessions and
 * keys.
 */
export const SUBJECT_CREDENTIAL_LOCK_CLASS = 742913010;

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const instant = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();

/**
 * The identity provider's directory blocks (DG-400 slice S2, migration 162):
 * one row per person its SCIM client deactivated, kept apart from an
 * administrator's suspension. Every method takes the caller's transaction.
 * Rows are inserted and deleted, never updated.
 */
export function directoryBlockRepositories(tx) {
  return {
    directoryBlocks: {
      /**
       * The tenant's person with this object ID, locked for credential
       * changes until the transaction ends, and whether the directory blocks
       * them; null when Atlas has no such person.
       */
      async lockSubject({ tenantId, objectId }) {
        tx.write();
        uuid(tenantId);
        uuid(objectId);
        const found = (
          await tx.query(
            "SELECT id FROM subjects WHERE tenant_id=$1 AND object_id=$2",
            [tenantId, objectId],
          )
        ).rows[0];
        if (!found) return null;
        await tx.query(
          `SELECT pg_advisory_xact_lock(${SUBJECT_CREDENTIAL_LOCK_CLASS}, hashtext($1))`,
          [found.id],
        );
        const blocked = (
          await tx.query(
            "SELECT EXISTS(SELECT 1 FROM subject_directory_blocks WHERE subject_id=$1) AS blocked",
            [found.id],
          )
        ).rows[0].blocked;
        return { id: found.id, blocked: blocked === true };
      },
      /**
       * Whether the directory blocks this person. False on a database before
       * schema 162, which has no blocks.
       */
      async blocked(subjectId) {
        uuid(subjectId);
        if (!(await historySchema(tx)).directoryBlocks) return false;
        return (
          (
            await tx.query(
              "SELECT EXISTS(SELECT 1 FROM subject_directory_blocks WHERE subject_id=$1) AS blocked",
              [subjectId],
            )
          ).rows[0].blocked === true
        );
      },
      /** Records the block; false when the person was already blocked. */
      async block({ tenantId, subjectId, tokenId, at }) {
        tx.write();
        uuid(tenantId);
        uuid(subjectId);
        uuid(tokenId);
        instant(at);
        return (
          (
            await tx.query(
              "INSERT INTO subject_directory_blocks(subject_id,tenant_id,token_id,blocked_at) VALUES($1,$2,$3,$4) ON CONFLICT (subject_id) DO NOTHING",
              [subjectId, tenantId, tokenId, at],
            )
          ).rowCount === 1
        );
      },
      /** Lifts the block; false when the person was not blocked. */
      async lift({ tenantId, subjectId }) {
        tx.write();
        uuid(tenantId);
        uuid(subjectId);
        return (
          (
            await tx.query(
              "DELETE FROM subject_directory_blocks WHERE subject_id=$1 AND tenant_id=$2",
              [subjectId, tenantId],
            )
          ).rowCount === 1
        );
      },
    },
  };
}
