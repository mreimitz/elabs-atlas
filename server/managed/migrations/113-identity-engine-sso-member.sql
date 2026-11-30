-- rollback: add-only
-- DG-399 deliverable A (enterprise single sign-on over OIDC): Atlas's own
-- table in the Better Auth engine's schema "auth" (migration 105), never in
-- public. It changes nothing that exists.
--
-- One row per person a mapped directory group admitted at their last single
-- sign-on (server/managed/identity-port/better-auth.mjs, SSO_MEMBER_MODEL,
-- declared to the engine as a plugin schema so every engine adapter knows
-- it): the engine user, whether one of the person's groups was an
-- administrator group, and when that was decided. The directory reads the row
-- on every recheck; a sign-in the mapped groups refuse deletes it, and the
-- next recheck then ends the person's sessions and personal API keys.
-- Deleting the engine user deletes the row (ON DELETE CASCADE).
--
-- The single sign-on plugin's own provider table ("ssoProvider") is not
-- created: the one provider comes from the ATLAS_AUTH_SSO_* keys (the
-- plugin's `defaultSSO`), and no reachable route reads that table. Stored
-- provider settings are DG-401's.
--
-- Rollback: additive, and no older code reads the table. Deploy the previous
-- release and nothing else: it keeps serving schema 113, because every
-- migration past its own is add-only (DG-457), and the table stays in place
-- unused. No database step and no restore.
CREATE TABLE "auth"."atlasSsoMember" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "userId" uuid NOT NULL UNIQUE REFERENCES "auth"."user" ("id") ON DELETE CASCADE,
  "administrator" boolean NOT NULL,
  "decidedAt" timestamptz NOT NULL
);
