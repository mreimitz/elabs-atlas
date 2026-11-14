import { StoreError } from "../store-errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEALED = /^[A-Za-z0-9_-]{64,22000}$/;
/** Expired rows of a tenant one save removes at most. */
export const HELD_TOKEN_SWEEP_LIMIT = 100;

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value.toLowerCase() : bad();
const time = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();
const sealedText = (value) =>
  typeof value === "string" && SEALED.test(value) ? value : bad();

/**
 * Held directory tokens (migration 038): one sealed delegated refresh token
 * per person, never in plain text (the seal is server/managed/token-seal.mjs).
 * `holdUntil` is the end of the sign-in's absolute session and doubles as the
 * row's generation: a rotation or a conditional removal names it, so it
 * never touches a row a later sign-in wrote.
 */
export function heldDirectoryTokenRepositories(tx) {
  return {
    heldDirectoryTokens: {
      /**
       * `{sealed, holdUntil}` of the person, or null. A row whose hold has
       * ended is deleted here and never returned.
       */
      async get({ tenantId, objectId, now }) {
        tx.write();
        const values = [uuid(tenantId), uuid(objectId)];
        await tx.query(
          "DELETE FROM held_directory_tokens WHERE tenant_id=$1 AND object_id=$2 AND hold_until<=$3",
          [...values, time(now)],
        );
        const found = (
          await tx.query(
            "SELECT sealed,hold_until FROM held_directory_tokens WHERE tenant_id=$1 AND object_id=$2",
            values,
          )
        ).rows[0];
        return found
          ? { sealed: found.sealed, holdUntil: new Date(found.hold_until) }
          : null;
      },
      /**
       * Stores the sealed token of a sign-in, replacing the person's row
       * unless that row belongs to a later sign-in. Also removes a bounded
       * batch of the tenant's expired rows. True when this row is stored.
       */
      async save({ tenantId, objectId, sealed, holdUntil, now }) {
        tx.write();
        const tenant = uuid(tenantId);
        time(now);
        if (+time(holdUntil) <= +now) bad();
        await tx.query(
          "DELETE FROM held_directory_tokens WHERE (tenant_id,object_id) IN (SELECT tenant_id,object_id FROM held_directory_tokens WHERE tenant_id=$1 AND hold_until<=$2 LIMIT $3)",
          [tenant, now, HELD_TOKEN_SWEEP_LIMIT],
        );
        return (
          (
            await tx.query(
              "INSERT INTO held_directory_tokens(tenant_id,object_id,sealed,hold_until) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,object_id) DO UPDATE SET sealed=EXCLUDED.sealed,hold_until=EXCLUDED.hold_until,updated_at=clock_timestamp() WHERE held_directory_tokens.hold_until<=EXCLUDED.hold_until",
              [tenant, uuid(objectId), sealedText(sealed), holdUntil],
            )
          ).rowCount === 1
        );
      },
      /**
       * Replaces the sealed token of the sign-in that ends at `holdUntil`
       * (Entra rotated it). No row of that sign-in (signed out, signed in
       * again, removed): nothing changes. True when it was replaced.
       */
      async rotate({ tenantId, objectId, sealed, holdUntil }) {
        tx.write();
        return (
          (
            await tx.query(
              "UPDATE held_directory_tokens SET sealed=$3,updated_at=clock_timestamp() WHERE tenant_id=$1 AND object_id=$2 AND hold_until=$4",
              [
                uuid(tenantId),
                uuid(objectId),
                sealedText(sealed),
                time(holdUntil),
              ],
            )
          ).rowCount === 1
        );
      },
      /**
       * Deletes the person's row; with `holdUntil`, only the row of that
       * sign-in. Returns the number of rows deleted.
       */
      async remove({ tenantId, objectId, holdUntil }) {
        tx.write();
        const values = [uuid(tenantId), uuid(objectId)];
        return (
          holdUntil === undefined
            ? await tx.query(
                "DELETE FROM held_directory_tokens WHERE tenant_id=$1 AND object_id=$2",
                values,
              )
            : await tx.query(
                "DELETE FROM held_directory_tokens WHERE tenant_id=$1 AND object_id=$2 AND hold_until=$3",
                [...values, time(holdUntil)],
              )
        ).rowCount;
      },
    },
  };
}
