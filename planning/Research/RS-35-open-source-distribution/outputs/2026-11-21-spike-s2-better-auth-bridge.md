---
type: "Research Output"
title: "Spike S2: Better Auth bridge"
description: "Result of mounting Better Auth 1.7.27 beside the managed server's identity code in a development harness: an email and password sign-in was exchanged into a normal Atlas session through the existing shared session issuance, with four changes the identity port contract must make."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Spike S2: Better Auth bridge

Status: ran on 2026-11-21 against a throwaway PostgreSQL 16 container on a loopback port. Development harness only (`ATLAS_DEV_IDENTITY=1`); no product code changed and nothing merged. Scratch: `.evidence/rs35-s2/` (git-ignored): `bridge.mjs`, `run.sh`, three run logs and `result.json`.

## Question

Can Better Auth prove who signs in, and Atlas then issue its own session through `createSessionIssuance` with a provider passed as `seams.identityProvider` (owner decisions 2 and 3)?

## What ran

- Better Auth pinned to **1.7.27**, the `latest` tag on npm on 2026-11-21 (release candidates and the 1.8 beta were not used). Email and password enabled, base path `/api/better-auth`, its Node handler (`better-auth/node`) on a plain `node:http` server.
- The Atlas side from the worktree `.claude/worktrees/rs35-s2s3` at base `f407d017341aa9d6901389a4c401bc5bad61de5c`: `migrateManaged`, `createPostgresStore`, `composeManagedServices` with `seams: { store, identityProvider }`, and the composed `dependencies.identity` adapter for login, callback, authentication and logout.
- The bridge provider, modelled on the development provider: `createEntraIdentity` over a directory that reads Better Auth's `user` table, plus `createSessionIssuance`. `beginLogin` records a real login attempt and redirects to a bridge route; the bridge route reads the Better Auth session and issues a one-time code bound to the attempt; the real callback consumes attempt and code and calls `issuance.issue`.
- A scripted client: sign up, sign out, sign in with email and password, start the Atlas login, follow the bridge and the callback, read `whoami`.

## What was observed

1. **The exchange works.** Sign-in 200, login 302, bridge 303, callback 303 to `/`, and `whoami` answered the person with an Atlas subject ID. The `subjects` row carries the development tenant ID and the Better Auth user ID as `object_id`.
2. **Tables.** Atlas's migrations create 108 tables. Better Auth's own migration (`getMigrations(...).runMigrations()`) added four in the same `public` schema: `user`, `session`, `account`, `verification`. No name collides today (Atlas has `sessions` and `subjects`, plural). The Atlas store still reported ready afterwards. Better Auth keeps no migration ledger of its own beside Atlas's `schema_migrations`; it compares the live schema with its configuration each time.
3. **Cookies.** Better Auth set `better-auth.session_token` (`HttpOnly; SameSite=Lax; Path=/`, seven days, no `Secure` on the http loopback origin) and cleared `better-auth.session_data` and `better-auth.dont_remember` on sign-out. Atlas set `__Host-atlas_login`, then `__Host-atlas_session` and `__Host-atlas_csrf`, unchanged. The names do not overlap and neither side reads the other's cookie. Better Auth's CSRF defence is an origin check on its own routes; Atlas's CSRF cookie and header stay the only defence on Atlas routes.
4. **The two sessions are independent.**
   - Better Auth sign-out left the Atlas session valid (`whoami` 200).
   - Atlas logout (204) left the Better Auth session valid (`get-session` still returned a session).
   - Deleting the Better Auth account ended the Atlas session: the next request answered 401 and the session row was revoked (1 of 1). The revocation therefore reaches Better Auth accounts through the directory's `inspect`, the same path G-REVOCATION uses for Entra.
5. **Default Better Auth user IDs are refused.** With Better Auth's default IDs (32 characters, not a UUID) the callback answered 401: `issuance.issue` requires `objectIdPattern`. With `advanced.database.generateId` returning a UUID the flow works without any schema change.
6. **The seam refuses any provider that is not the development one.** A provider with `kind: "better-auth"` fails composition with "Invalid identity provider seam." The spike had to claim `kind: "development"` and set the development flag.
7. **The store does not hand out its connection pool.** Its surface is `ready`, `read`, `transaction`, `exclusiveIdle`, `close`. The spike gave Better Auth a second `pg` pool on the same connection string, so "the existing pg pool" of the task was not literally possible.
8. **`completeLogin` sees no request.** It receives `{ callbackUrl, bindingToken, previousSessionToken }` only. A provider whose proof lives in its own cookie needs its own route before the callback; the spike's bridge route and one-time code are that route.

## What stays unverified

- A browser was not used; the client was a script with its own cookie jar. `__Host-` cookie behaviour in a browser on https with both cookie families was not observed.
- Only email and password. No email verification, password reset, passkeys, social sign-in, organization plugin, SSO or SCIM plugin.
- Why the request right after the account deletion already answered 401, inside the 15-minute recheck window, was not traced; the spike's clock had just been advanced past the window, which may have left the session due for a check.
- Better Auth schema upgrades between versions, and its tables under Atlas's backup, restore and role grants (the Atlas application role), were not tested. The spike connected as the database owner.
- People search, group principals and administrator evidence over Better Auth's tables: the spike's directory returned empty results for all three.
- Load, rate limiting and account lockout.

## What the bridge needs from the identity port contract

1. A supported provider kind beside `development`, selected by configuration, with the development refusals kept for the development provider only.
2. A provider-owned route mount (the role `handleRequest` plays for the development provider) for the engine's own endpoints and for the bridge step.
3. A way to share the database: either the store lends a pool to the adapter, or the adapter gets its own pool from the same configuration with a stated connection budget.
4. A subject key the session issuance accepts for non-UUID identifiers, or the rule that every adapter maps its subject to a UUID (spike S3 tests the second).
5. A namespace rule for the engine's tables (a separate PostgreSQL schema or a prefix), since they share `public` today and one future name clash would block an upgrade.
6. A sign-out rule: Atlas logout must also end the engine's session, otherwise the next "Sign in" silently signs the person back in.

# Citations

- Shared session issuance: `server/managed/session-issue.mjs`.
- Identity, recheck and revocation: `server/managed/identity.mjs`, `docs/managed-identity.md`.
- Development provider and the provider seam: `server/managed/dev-identity.mjs`, `server/managed/composition.mjs` (`identityProviderFrom`).
- Store surface: `server/managed/postgres.mjs`.
- Owner decisions 2 and 3: `planning/Research/RS-35-open-source-distribution/topic.md`.
