import { randomUUID } from "node:crypto";
import { currentRequestId } from "../request-id.mjs";
import { currentScimAdmissionChanges } from "./scim.mjs";

/**
 * DG-400 slice S3: SCIM groups decide admission (contract "SCIM
 * provisioning", "Groups decide admission", docs/managed-platform-contract.md).
 * The plugin's projection (`SCIMOptions.projection`, 1.7.29):
 *
 *  - `roles.map` turns a SCIM group whose `externalId` is one of the single
 *    sign-on administrator groups into `atlas.administrator`, one of the
 *    admission groups into `atlas.member`, and any other group into nothing.
 *    Display names never match. A group without an `externalId` admits
 *    nobody; the first time this process meets such a group it logs
 *    `scim-group-unmatched` with reason `no-external-id` and the group's SCIM
 *    ID (never its name), so an identity provider that sends no group
 *    `externalId` is visible in the log.
 *  - `reconcileUser` runs inside the engine's SCIM transaction on every user
 *    write and every membership-changing group write, with the person's
 *    aggregate `active` and the grants the roles produced (the plugin maps
 *    roles only for active SCIM users). It writes the admission decision
 *    `auth."atlasSsoMember"` through the hook's `database`: present with the
 *    administrator flag while active and in an admission or administrator
 *    group, deleted otherwise.
 *  - `afterCommit` (Atlas's own; the SCIM mount calls it once the engine
 *    answered with success) audits `scim.admission.change` with
 *    `{userId, admitted, administrator}` for each person whose decision the
 *    request changed, in one Atlas transaction on the tenant, the token's
 *    creator as actor. The request context keeps each person's state before
 *    the request and after its last write, so a person reconciled twice is
 *    audited once and one whose decision ended where it began is not audited.
 *    A retried engine transaction records each person once, with its last
 *    attempt's decision; a rolled-back request audits nothing.
 */
export const SCIM_ROLES = Object.freeze({
  member: "atlas.member",
  administrator: "atlas.administrator",
});
export const SCIM_ADMISSION_AUDIT_ACTION = "scim.admission.change";
/** The engine's single sign-on member model (better-auth.mjs, migration 113). */
const SSO_MEMBER_MODEL = "atlasSsoMember";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Bounds the groups this process remembers having logged.
const LOGGED_GROUPS_MAX = 1000;

/**
 * `sso` is the single sign-on configuration (its `admissionGroups` and
 * `administratorGroups`), `store` the Atlas store, `tenantId` the one
 * tenant, `clock` milliseconds and `log(entry)` the server log.
 */
export function createScimAdmissionProjection({
  sso,
  store,
  tenantId,
  clock = Date.now,
  log,
}) {
  if (
    !Array.isArray(sso?.admissionGroups) ||
    !Array.isArray(sso?.administratorGroups)
  )
    throw new TypeError("SCIM admission needs the single sign-on groups.");
  if (typeof store?.transaction !== "function")
    throw new TypeError("SCIM admission needs a store.");
  if (typeof tenantId !== "string" || !UUID.test(tenantId))
    throw new TypeError("SCIM admission needs the tenant ID.");
  if (typeof clock !== "function")
    throw new TypeError("SCIM admission needs a clock.");
  const logged = new Set();
  const unmatched = (groupId) => {
    if (typeof groupId !== "string" || logged.has(groupId)) return;
    if (logged.size >= LOGGED_GROUPS_MAX) logged.clear();
    logged.add(groupId);
    try {
      log?.({
        event: "scim-group-unmatched",
        reason: "no-external-id",
        groupId,
      });
    } catch {
      // A failing logger never changes the decision.
    }
  };
  return Object.freeze({
    roles: Object.freeze({
      map(input) {
        const externalId = input?.source?.externalId;
        if (typeof externalId !== "string" || externalId === "") {
          unmatched(input?.source?.id);
          return [];
        }
        if (sso.administratorGroups.includes(externalId))
          return [SCIM_ROLES.administrator];
        if (sso.admissionGroups.includes(externalId))
          return [SCIM_ROLES.member];
        return [];
      },
      exists({ role }) {
        return role === SCIM_ROLES.member || role === SCIM_ROLES.administrator;
      },
    }),
    async reconcileUser(input, context) {
      const changes = currentScimAdmissionChanges();
      const userId = input?.userId;
      if (typeof userId !== "string" || !UUID.test(userId))
        throw new TypeError("SCIM projection state without a user ID.");
      if (typeof input.active !== "boolean")
        throw new TypeError("SCIM projection state without an active flag.");
      const database = context?.database;
      if (typeof database?.findOne !== "function")
        throw new TypeError("SCIM projection needs the database.");
      const roles = new Set(
        (Array.isArray(input.grants) ? input.grants : []).map(
          (grant) => grant?.role,
        ),
      );
      const administrator = input.active && roles.has(SCIM_ROLES.administrator);
      const admitted =
        administrator || (input.active && roles.has(SCIM_ROLES.member));
      const member = await database.findOne({
        model: SSO_MEMBER_MODEL,
        where: [{ field: "userId", value: userId }],
      });
      const was = {
        admitted: Boolean(member),
        administrator: member?.administrator === true,
      };
      const decidedAt = new Date(clock());
      if (!admitted) {
        if (member)
          await database.deleteMany({
            model: SSO_MEMBER_MODEL,
            where: [{ field: "userId", value: userId }],
          });
      } else if (!member)
        await database.create({
          model: SSO_MEMBER_MODEL,
          data: { userId, administrator, decidedAt },
        });
      else if (was.administrator !== administrator)
        await database.update({
          model: SSO_MEMBER_MODEL,
          where: [{ field: "id", value: member.id }],
          update: { administrator, decidedAt },
        });
      // The request's first look at this person is the baseline. A later
      // call that finds the state the previous call wrote continues the same
      // engine attempt and keeps it; any other state means the engine rolled
      // back and retried, so this call's state is the new baseline.
      const seen = changes.get(userId);
      const before =
        seen &&
        seen.after.admitted === was.admitted &&
        seen.after.administrator === was.administrator
          ? seen.before
          : was;
      changes.set(userId, { before, after: { admitted, administrator } });
    },
    async afterCommit({ tokenId, admissionChanges }) {
      if (!(admissionChanges instanceof Map)) return;
      const entries = [...admissionChanges]
        .filter(
          ([, { before, after }]) =>
            before.admitted !== after.admitted ||
            before.administrator !== after.administrator,
        )
        .map(([userId, { after }]) => [userId, after]);
      if (entries.length === 0) return;
      if (typeof tokenId !== "string" || !UUID.test(tokenId))
        throw new TypeError("SCIM admission audit without a token ID.");
      const requestId = currentRequestId() ?? randomUUID();
      await store.transaction(async (tx) => {
        const actorId = await tx.provisioningTokens.creator({
          tenantId,
          id: tokenId,
        });
        if (!actorId)
          throw new Error("The SCIM request's token is not this tenant's.");
        for (const [userId, { admitted, administrator }] of entries)
          await tx.audit.append({
            actorId,
            action: SCIM_ADMISSION_AUDIT_ACTION,
            resourceId: tenantId,
            requestId,
            details: { userId, admitted, administrator },
          });
      });
    },
  });
}
