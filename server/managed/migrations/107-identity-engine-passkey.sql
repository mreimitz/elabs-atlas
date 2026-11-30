-- DG-397 B1b (owner 2026-11-30: an optional passkey for the owner account):
-- the passkey table of the Better Auth passkey plugin (@better-auth/passkey,
-- pinned exactly to the engine's version 1.7.29), in schema "auth" with the
-- engine's other tables (migration 105), never in public.
--
-- Columns and names are the plugin's own schema for that version (camelCase,
-- quoted), with the adapter's UUID IDs. scripts/integration/
-- managed-better-auth.test.mjs asks the engine's migration planner, with the
-- plugin, whether anything is missing and fails if it finds a table, column
-- or index to add.
--
-- One row per registered passkey: the WebAuthn credential ID (the sign-in
-- looks the passkey up by it; unique here, which the plugin only indexes, so
-- one credential can never name two rows), its public key (COSE, base64), the
-- signature counter (the runtime's one UPDATE here), and what the
-- authenticator reported. Deleting a user deletes their passkeys (ON DELETE
-- CASCADE, as for sessions and accounts). The WebAuthn challenges live in
-- auth.verification (migration 105) for five minutes.
CREATE TABLE "auth"."passkey" (
  "id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
  "name" text,
  "publicKey" text NOT NULL,
  "userId" uuid NOT NULL REFERENCES "auth"."user" ("id") ON DELETE CASCADE,
  "credentialID" text NOT NULL UNIQUE,
  "counter" integer NOT NULL,
  "deviceType" text NOT NULL,
  "backedUp" boolean NOT NULL,
  "transports" text,
  "createdAt" timestamptz DEFAULT CURRENT_TIMESTAMP,
  "aaguid" text
);
CREATE INDEX "passkey_userId_idx" ON "auth"."passkey" ("userId");
