-- rollback: add-only
-- DG-400 slice S1 (SCIM provisioning): the storage an identity provider's
-- SCIM 2.0 client writes through. It changes nothing that exists.
--
-- Schema "auth" gets the seven tables of the SCIM plugin of the Better Auth
-- engine (@better-auth/scim 1.7.29), exactly as the engine's migration
-- planner expects them: quoted camelCase names, uuid ids, a uuid column with
-- ON DELETE CASCADE for every reference, UNIQUE for every unique field and an
-- index "<table>_<field>_idx" for every indexed one. The plugin's managed
-- connection tables (scimManagedConnection, scimManagedCredential,
-- scimManagedConnectionEvent) are not created: Atlas configures its one
-- connection itself and never turns managed connections on.
--
-- "atlasAssertedEmail" is Atlas's own table there (like "atlasSsoMember",
-- migration 113): per engine user, the email address the identity provider
-- last asserted for that person, through single sign-on or SCIM, and when.
-- Deleting the engine user deletes the row.
--
-- public.provisioning_tokens holds the bearer tokens the identity provider's
-- SCIM client presents. Only a SHA-256 of the secret is stored, never the
-- secret; the 17-character prefix ("atlas-scim-" and six characters) finds
-- the row. Rows are kept after revocation and never deleted. Like sessions
-- and api_keys, the table stays out of the content backup.
--
-- Rollback: additive, and no older code reads the new tables. Deploy the
-- previous release and nothing else: it keeps serving schema 161, because
-- every migration past its own is add-only (DG-457), and the tables stay in
-- place unused. No database step and no restore.
CREATE TABLE "auth"."scimConnectionBinding" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "connectionId" text NOT NULL,
  "connectionKey" text NOT NULL UNIQUE,
  "provisioningDomainId" text NOT NULL,
  "createdAt" timestamptz NOT NULL,
  "decommissionedAt" timestamptz,
  "decommissionStatus" text DEFAULT 'active' NOT NULL,
  "decommissionCursorUserId" text,
  "decommissionReconciledUserCount" integer DEFAULT 0 NOT NULL,
  "decommissionBatchCount" integer DEFAULT 0 NOT NULL,
  "decommissionRevision" integer DEFAULT 0 NOT NULL,
  "decommissionCompletedAt" timestamptz,
  "decommissionLeaseId" text,
  "decommissionLeaseExpiresAt" timestamptz
);
CREATE INDEX "scimConnectionBinding_connectionId_idx" ON "auth"."scimConnectionBinding" ("connectionId");

CREATE TABLE "auth"."scimIdentityTombstone" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "connectionId" text NOT NULL,
  "provisioningDomainId" text NOT NULL,
  "externalId" text NOT NULL,
  "externalIdKey" text NOT NULL UNIQUE,
  "userId" uuid NOT NULL REFERENCES "auth"."user" ("id") ON DELETE CASCADE,
  "profile" text NOT NULL,
  "deletedAt" timestamptz NOT NULL
);
CREATE INDEX "scimIdentityTombstone_connectionId_idx" ON "auth"."scimIdentityTombstone" ("connectionId");
CREATE INDEX "scimIdentityTombstone_provisioningDomainId_idx" ON "auth"."scimIdentityTombstone" ("provisioningDomainId");
CREATE INDEX "scimIdentityTombstone_userId_idx" ON "auth"."scimIdentityTombstone" ("userId");

CREATE TABLE "auth"."scimSubject" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "userId" uuid NOT NULL UNIQUE REFERENCES "auth"."user" ("id") ON DELETE CASCADE,
  "profileSourceId" text,
  "revision" integer NOT NULL,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX "scimSubject_profileSourceId_idx" ON "auth"."scimSubject" ("profileSourceId");

CREATE TABLE "auth"."scimUser" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "connectionId" text NOT NULL,
  "provisioningDomainId" text NOT NULL,
  "userId" uuid NOT NULL REFERENCES "auth"."user" ("id") ON DELETE CASCADE,
  "connectionUserKey" text NOT NULL UNIQUE,
  "userName" text NOT NULL,
  "userNameKey" text NOT NULL UNIQUE,
  "primaryEmail" text NOT NULL,
  "workEmailValueIndex" text NOT NULL,
  "emailValueIndex" text NOT NULL,
  "displayName" text NOT NULL,
  "formattedName" text NOT NULL,
  "givenName" text,
  "familyName" text,
  "serializedEmails" text NOT NULL,
  "serializedAttributes" text,
  "externalId" text,
  "externalIdKey" text UNIQUE,
  "active" boolean NOT NULL,
  "orderKey" text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX "scimUser_connectionId_idx" ON "auth"."scimUser" ("connectionId");
CREATE INDEX "scimUser_provisioningDomainId_idx" ON "auth"."scimUser" ("provisioningDomainId");
CREATE INDEX "scimUser_userId_idx" ON "auth"."scimUser" ("userId");

CREATE TABLE "auth"."scimProjectionGrant" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "connectionId" text NOT NULL,
  "provisioningDomainId" text NOT NULL,
  "scimUserId" uuid NOT NULL REFERENCES "auth"."scimUser" ("id") ON DELETE CASCADE,
  "userId" uuid NOT NULL REFERENCES "auth"."user" ("id") ON DELETE CASCADE,
  "sourceKind" text NOT NULL,
  "sourceId" text NOT NULL,
  "sourceValue" text,
  "role" text NOT NULL,
  "grantKey" text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX "scimProjectionGrant_connectionId_idx" ON "auth"."scimProjectionGrant" ("connectionId");
CREATE INDEX "scimProjectionGrant_provisioningDomainId_idx" ON "auth"."scimProjectionGrant" ("provisioningDomainId");
CREATE INDEX "scimProjectionGrant_scimUserId_idx" ON "auth"."scimProjectionGrant" ("scimUserId");
CREATE INDEX "scimProjectionGrant_userId_idx" ON "auth"."scimProjectionGrant" ("userId");

CREATE TABLE "auth"."scimGroup" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "connectionId" text NOT NULL,
  "provisioningDomainId" text NOT NULL,
  "revision" integer DEFAULT 0 NOT NULL,
  "displayName" text NOT NULL,
  "displayNameKey" text NOT NULL UNIQUE,
  "externalId" text,
  "externalIdKey" text UNIQUE,
  "orderKey" text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX "scimGroup_connectionId_idx" ON "auth"."scimGroup" ("connectionId");
CREATE INDEX "scimGroup_provisioningDomainId_idx" ON "auth"."scimGroup" ("provisioningDomainId");

CREATE TABLE "auth"."scimGroupMember" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "connectionId" text NOT NULL,
  "groupId" uuid NOT NULL REFERENCES "auth"."scimGroup" ("id") ON DELETE CASCADE,
  "scimUserId" uuid NOT NULL REFERENCES "auth"."scimUser" ("id") ON DELETE CASCADE,
  "membershipKey" text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL
);
CREATE INDEX "scimGroupMember_connectionId_idx" ON "auth"."scimGroupMember" ("connectionId");
CREATE INDEX "scimGroupMember_groupId_idx" ON "auth"."scimGroupMember" ("groupId");
CREATE INDEX "scimGroupMember_scimUserId_idx" ON "auth"."scimGroupMember" ("scimUserId");

CREATE TABLE "auth"."atlasAssertedEmail" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "userId" uuid NOT NULL UNIQUE REFERENCES "auth"."user" ("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "source" text NOT NULL CONSTRAINT "atlasAssertedEmail_source" CHECK ("source" IN ('sso', 'scim')),
  "assertedAt" timestamptz NOT NULL
);

-- One row per provisioning token, kept after revocation and never deleted.
-- tenant_id has no foreign key, as for api_keys (010). created_at, expires_at,
-- last_used_at and revoked_at come from the server clock of the request.
CREATE TABLE public.provisioning_tokens (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT provisioning_tokens_name CHECK (length(name) BETWEEN 1 AND 64),
  prefix text NOT NULL CONSTRAINT provisioning_tokens_prefix CHECK (length(prefix) = 17 AND left(prefix, 11) = 'atlas-scim-'),
  secret_hash bytea NOT NULL UNIQUE CONSTRAINT provisioning_tokens_secret_hash CHECK (octet_length(secret_hash) = 32),
  created_by uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT provisioning_tokens_validity CHECK (expires_at > created_at)
);
-- A tenant's active tokens, newest first (the list and the five-token cap).
CREATE INDEX provisioning_tokens_active ON public.provisioning_tokens (tenant_id, created_at DESC) WHERE revoked_at IS NULL;
