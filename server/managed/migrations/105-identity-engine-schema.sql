-- DG-397 (contract D6, needs 3 and 5): the tables of the Better Auth
-- identity engine (server/managed/identity-port/better-auth.mjs), in their
-- own schema "auth", so schema public gains no table from the engine and a
-- future engine table name can never collide with an Atlas table.
--
-- The engine never runs its own migration: these tables are its schema for
-- the pinned engine version (better-auth 1.7.29) with the adapter's options
-- (UUID user IDs, the atlasOwner field), written here so they are versioned
-- and checksummed like every other Atlas table. scripts/integration/
-- managed-better-auth.test.mjs asks the engine's migration planner whether
-- anything is missing and fails if it finds a table, column or index to
-- add; an engine upgrade that changes its schema appends a migration.
--
-- The engine connects with its own pool whose search_path is "auth" only.
-- Names are the engine's own (camelCase, quoted; "user" is a reserved word).
-- Deleting a user deletes their engine sessions and accounts (ON DELETE
-- CASCADE, as the engine declares); Atlas's own rows for the person are
-- untouched and the person loses access at the next directory check.
CREATE SCHEMA "auth";
CREATE TABLE "auth"."user" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL,
  "image" text,
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  -- The deployment owner (owner decision 2026-11-21: the first account is
  -- the administrator). The engine never accepts it as input.
  "atlasOwner" boolean DEFAULT false NOT NULL
);
-- At most one owner per deployment.
CREATE UNIQUE INDEX "user_one_owner" ON "auth"."user" ("atlasOwner") WHERE "atlasOwner";
CREATE TABLE "auth"."session" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "token" text NOT NULL UNIQUE,
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamptz NOT NULL,
  "ipAddress" text,
  "userAgent" text,
  "userId" uuid NOT NULL REFERENCES "auth"."user" ("id") ON DELETE CASCADE
);
CREATE INDEX "session_userId_idx" ON "auth"."session" ("userId");
CREATE TABLE "auth"."account" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" uuid NOT NULL REFERENCES "auth"."user" ("id") ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope" text,
  "password" text,
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX "account_userId_idx" ON "auth"."account" ("userId");
CREATE TABLE "auth"."verification" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX "verification_identifier_idx" ON "auth"."verification" ("identifier");
