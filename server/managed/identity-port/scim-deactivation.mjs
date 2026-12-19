import { randomUUID } from "node:crypto";
import { currentRequestId } from "../request-id.mjs";
import { currentScimTokenId } from "./scim.mjs";

/**
 * DG-400 slice S2: what Atlas does when the identity provider's SCIM client
 * deactivates or reactivates a person (contract "SCIM provisioning",
 * "Deactivation", docs/managed-platform-contract.md). The engine's plugin
 * calls `identity.reconcileUser` inside its own transaction after every
 * change of a provisioned person, with the person's resulting state.
 *
 * Two parts, in this order:
 *
 *  1. Engine: on `active: false` the person's single sign-on member row
 *     (`auth."atlasSsoMember"`) is deleted through the plugin's transaction,
 *     so the next sign-in decides admission afresh. `active: true` writes
 *     nothing there.
 *  2. Atlas, last, in one policy transaction: a deactivation revokes every
 *     Atlas session and API key of the person (reason `suspension`), records
 *     the directory block (migration 162) and audits
 *     `scim.user.deactivate`; a reactivation deletes the block and audits
 *     `scim.user.reactivate`, both on the tenant with `{subjectId, tokenId}`
     and the token's creator as actor. A person Atlas does not know, or one already in
 *     the requested state, writes nothing and is not audited, so a repeated
 *     request converges without a second audit row.
 *
 * The directory block is not an administrator's suspension: a reactivation
 * never lifts that one, and revoked sessions and keys stay revoked.
 *
 * Both parts need the verified token of the running SCIM request; without it
 * the hook throws before writing, and the request fails with 500.
 */
export const SCIM_USER_AUDIT_ACTIONS = Object.freeze({
  deactivate: "scim.user.deactivate",
  reactivate: "scim.user.reactivate",
});
/** The engine's single sign-on member model (better-auth.mjs, migration 113). */
const SSO_MEMBER_MODEL = "atlasSsoMember";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The plugin's `identity` option. `store` runs Atlas's policy transaction,
 * `tenantId` is the one tenant, `clock` answers milliseconds, and
 * `credentialRevocations` is the composition's shared registry (the same one
 * an administrator's suspension uses); without it only API keys are revoked.
 */
export function createScimIdentityHooks({
  store,
  tenantId,
  clock,
  credentialRevocations,
}) {
  if (typeof store?.transaction !== "function")
    throw new TypeError("SCIM identity hooks need a store.");
  if (typeof tenantId !== "string" || !UUID.test(tenantId))
    throw new TypeError("SCIM identity hooks need the tenant ID.");
  if (typeof clock !== "function")
    throw new TypeError("SCIM identity hooks need a clock.");
  if (
    credentialRevocations != null &&
    typeof credentialRevocations.revokeAll !== "function"
  )
    throw new TypeError("Invalid credential revocation registry.");
  // Without the composition's registry (a test composition), the API keys
  // are revoked directly, as the registry's API key hook does.
  const revokeCredentials = credentialRevocations
    ? (tx, input) => credentialRevocations.revokeAll(tx, input)
    : (tx, input) => tx.apiKeys.revokeAll(input);
  return Object.freeze({
    async reconcileUser(input, context) {
      const tokenId = currentScimTokenId();
      const requestId = currentRequestId() ?? randomUUID();
      const userId = input?.userId;
      if (typeof userId !== "string" || !UUID.test(userId))
        throw new TypeError("SCIM identity state without a user ID.");
      if (typeof input.active !== "boolean")
        throw new TypeError("SCIM identity state without an active flag.");
      if (typeof context?.database?.deleteMany !== "function")
        throw new TypeError("SCIM identity reconciliation needs the database.");
      const active = input.active;
      if (!active)
        await context.database.deleteMany({
          model: SSO_MEMBER_MODEL,
          where: [{ field: "userId", value: userId }],
        });
      await store.transaction(
        async (tx) => {
          const subject = await tx.directoryBlocks.lockSubject({
            tenantId,
            objectId: userId.toLowerCase(),
          });
          if (!subject || subject.blocked === !active) return;
          const actorId = await tx.provisioningTokens.creator({
            tenantId,
            id: tokenId,
          });
          if (!actorId)
            throw new Error("The SCIM request's token is not this tenant's.");
          const now = new Date(clock());
          if (active) {
            await tx.directoryBlocks.lift({ tenantId, subjectId: subject.id });
            await tx.audit.append({
              actorId,
              action: SCIM_USER_AUDIT_ACTIONS.reactivate,
              resourceId: tenantId,
              requestId,
              details: { subjectId: subject.id, tokenId },
            });
            return;
          }
          await revokeCredentials(tx, {
            subjectId: subject.id,
            now,
            reason: "suspension",
          });
          await tx.sessions.revokeAll({
            subjectId: subject.id,
            now,
          });
          await tx.directoryBlocks.block({
            tenantId,
            subjectId: subject.id,
            tokenId,
            at: now,
          });
          await tx.audit.append({
            actorId,
            action: SCIM_USER_AUDIT_ACTIONS.deactivate,
            resourceId: tenantId,
            requestId,
            details: { subjectId: subject.id, tokenId },
          });
          tx.outbox.enqueue({
            type: "access.revoked",
            resourceId: subject.id,
            requestId,
          });
        },
        { policyMutation: true },
      );
    },
  });
}
