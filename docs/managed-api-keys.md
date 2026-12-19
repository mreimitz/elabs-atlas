# Personal API keys

Status: **implemented and mounted** (DG-82). Owner decisions of 2026-10-04: a person manages their own API keys in Settings → Personal, and an external AI session connects to the hosted Atlas MCP server ([managed-mcp.md](managed-mcp.md)) only with such a key, acting as that person with everything the person can do in the app. This page describes the key storage, the key services and routes, key authentication for the hosted MCP endpoint, and how composition wires them. The contract is `schema/managed-api.v1.json` (operations `listApiKeys`, `createApiKey`, `revokeApiKey`, models `ApiKey`, `ApiKeyList`, `CreateApiKeyRequest`, `CreatedApiKey`, action `api-key.manage`, security scheme `personalApiKey`).

What exists:

- Schema 10 (`server/managed/migrations/010-api-keys.sql`): the `api_keys` table and its database guards, the triggers that end a person's keys with their access, and the `audit.api_key_id` attribution. Deploying it needs a [database grant](#configuration-and-operations) for the runtime role, which store readiness checks ([managed-storage.md](managed-storage.md#personal-api-keys-schema-10)).
- `server/managed/api-keys.mjs`: secret format, pepper parsing, the key services (`createApiKeyServices`), the credential revocation hook (`createApiKeyRevoker`, registered with `registerApiKeyRevocation`) and key authentication (`createApiKeyAuthentication`).
- `server/managed/service-context.mjs`: every service rechecks an API-key actor against its key row (`recheckApiKey`) instead of a session row, and binds the key to each write transaction for audit attribution.
- `server/managed/routes/api-keys.mjs`: the three routes (`apiKeyRoutes`, `apiKeyAdapter`), mounted in `routes/index.mjs`.
- Composition (`server/managed/composition.mjs`, see [composition](#composition)): one credential revocation registry with the key hook for administration, the key services and key authentication; the key routes' services when the pepper is valid; the hosted MCP endpoint's bearer authentication when its operator switch `ATLAS_MCP_ENABLED` is on.

Keys do not depend on the hosted MCP operator switch (`ATLAS_MCP_ENABLED`, off by default; [managed-mcp.md](managed-mcp.md#operator-switch)): with it off, people still create, list and revoke keys, and suspension, forced sign-out and eligibility loss still end them, but `/mcp` answers 503 `mcp-disabled` to every key. Still open: the decision gate `G-HOSTED-MCP` (security and Technical Owner sign-off) is not recorded, real deployments keep the switch off until it is, and no deployment exists. Everything here is verified locally only (unit suites, PostgreSQL suites, `pnpm dev:managed` in a browser); see [Evidence](#evidence).

## Keys

- **Limit.** A person holds at most **5 active** keys. Active means not revoked and not expired. A sixth create is 409 `conflict`. Expired keys do not count.
- **Validity.** `7d`, `30d`, `90d`, `180d`, `1y` or `never`. A key expires exactly 7, 30, 90, 180 or 365 days after its creation (`1y` is 365 days, not a calendar year), or never. The database refuses any other duration.
- **Name.** 1 to 64 Unicode code points of one-line plain text, not only whitespace: no C0 or C1 control characters (tab and line breaks included), no DEL, no line or paragraph separator (U+2028, U+2029), no lone surrogate. The Settings UI trims the name before sending; the server stores what it receives.
- **Secret.** `atlas_` followed by the unpadded base64url encoding of 48 bytes: the 16 bytes of the key ID, then 32 bytes from `crypto.randomBytes`. 70 characters in total. Only the 32 random bytes are secret; the embedded key ID lets the server find the key without searching. The secret is returned once, in the create response, and never again.
- **Prefix.** The first 12 characters of the secret (`atlas_` plus 6 characters of the key ID), shown so a person can recognize a key. It is derived from the key ID and reveals nothing of the secret part.
- **Listing.** The person's own unrevoked keys: active ones first, then expired ones, each newest first, at most 100. Revoked keys are never listed. A list never carries a secret or a hash.
- **Revocation.** The person may revoke any of their unrevoked keys, active or expired, at once. A revoked key can never be used or listed again. An unknown key, another person's key and an already revoked key are all 404 `not-found`, so nobody learns whether someone else's key exists.
- **Who manages keys.** Only a signed-in browser session (cookie, exact `Origin`, `X-CSRF-Token`). The key services refuse an actor that authenticated with an API key (`not-found`), so a key can neither create a longer-lived key nor revoke the person's other keys. See [open decisions](#open-decisions).

## Storage

`api_keys` stores per key: ID, tenant, person (`subject_id`), name, prefix, `secret_hash`, `created_at`, `expires_at` (null: never), `last_used_at`, `revoked_at`, `revoked_by`, `revoke_reason` (`owner`, `suspension`, `sign-out` or `eligibility-lost`), `version`, and the eligibility evidence of the last successful directory check for this key (`eligibility_checked_at`, `eligibility_identity_version`, `eligibility_group_ids`), the same evidence sessions keep since schema 7.

- **Hash, never the secret.** `secret_hash` is the hex HMAC-SHA-256 of `"atlas.api-key.v1\n" + secret` under the server pepper. The secret itself is not stored or logged anywhere. Authentication computes the hash of the presented secret before any lookup and compares it in constant time (`timingSafeEqual`), also against a dummy value when the key ID is unknown. The lookup is by the key ID embedded in the secret (the primary key); that an ID exists is not secret.
- **Times** (`created_at`, `expires_at`, `last_used_at`, revocation) come from the server clock of the request, like session expiry.
- **Rows are permanent.** Keys are revoked, never deleted, so audit rows and move previews keep pointing at an existing key. A row trigger refuses `DELETE`; `TRUNCATE` skips row triggers, so the runtime role must never hold it (see the [database grant](#configuration-and-operations)).
- **Audit attribution.** `audit.api_key_id` (nullable, a foreign key to `api_keys`) names the key behind every audited action that came through a key; see [audit attribution](#audit-attribution).

Database guarantees (migration 010), independent of the application code:

- At most five active keys per person: every insert takes the same transaction-scoped advisory lock as the services (per person) and counts the person's active keys at the new key's creation time.
- A new key starts unrevoked, unused and at version 1, for a person in the same tenant who is not suspended, with evidence that is not newer than the key and that postdates any recorded loss of eligibility.
- Identity, secret hash and expiry never change. The last use and the evidence only advance. A revocation is final and advances the version by exactly one.
- **A suspension, a recorded positive loss of eligibility or a forced sign-out ends every active key of the person in the same transaction**, whatever recorded it (administration, session authentication, sign-in or key authentication). A forced sign-out leaves no mark on the person's row, so its trigger fires on the sign-out's audit row (`admin.user.sign-out` on the person). Administration revokes the keys itself first through the registered hook, so these triggers normally find nothing to do; they guarantee that no active key outlives any of the three, even in a composition without the hook. Restoring the person (lifting a suspension, regaining eligibility, signing in again) does not revive a key; they create a new one.
- Audit rows name a key only through the database: the application cannot write `audit.api_key_id`, and a transaction bound to a key cannot write an audit row for anyone but the key's person.
- Move previews may name an API key instead of a session as the credential that made them (see [service recheck](#service-recheck)). The foreign key from `move_previews.session_id` to `sessions` is replaced by a check that the credential is a session **or** a key **of the preview's actor**, which is stricter than before. Sessions and keys are never deleted.

## Key services

`createApiKeyServices({store, tenantId, pepper, credentialRevocations, clock?, limits?, readBudget?})` returns `{list, create, revoke}`. Construction throws unless `credentialRevocations` has the `"api-key"` hook (see [revocation](#revocation-with-the-persons-access)). Every method rechecks the caller in its own transaction through the service context, so create and revoke are refused with `session-read-only` during directory-outage grace, and list keeps working.

- `list({actor})` → `ApiKeyList`.
- `create({actor, input, requestId})` → `CreatedApiKey`. Validates `CreateApiKeyRequest` strictly, takes the per-person lock, counts active keys, inserts the key with the evidence of the creating session (its last successful eligibility check), writes the audit row and returns the only copy of the secret. A response that does not match its schema rolls the creation back.
- `revoke({actor, keyId, requestId})` → `{revoked: true}`, in an exclusive policy transaction (the policy epoch advances, as for logout, so open cursors restart).

Audit (one row per command, same transaction, no secret or hash): `api-key.create` on the key ID with `{name, prefix, validity, expiresAt}`; `api-key.revoke` on the key ID with `{prefix}`. Both come from a browser session, so their `api_key_id` is null. Suspension (`admin.user.suspend`) and forced sign-out (`admin.user.sign-out`) record how many keys the hook revoked (`revokedApiKeys`). A loss of eligibility seen through a key writes no audit row, as for sessions, and emits `access.revoked` for the person.

Without a valid pepper every method fails closed with `unavailable` (503) before touching the store.

## Revocation with the person's access

`createApiKeyRevoker()` returns the hook `{revokeAll(tx, {subjectId, now, reason}), countActive(tx, {subjectIds, now})}` for the credential revocation registry (`createCredentialRevocations()` in `identity.mjs`). `registerApiKeyRevocation(registry)` registers it as `"api-key"` and returns the registry. Composition calls it once and passes **the same registry** to `createAdminServices`, `createApiKeyServices` and `createApiKeyAuthentication`. Both key factories throw at construction unless the registry has the `"api-key"` hook, so no composition can issue or accept keys while lacking it.

Which guarantee comes from where:

| Guarantee                                                                | Enforced by                                                                                         |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Suspension ends every active key                                         | Database (trigger on the person's row), and the hook first                                          |
| A recorded loss of eligibility ends every active key                     | Database (trigger on the person's row); key authentication also revokes first when it sees the loss |
| Forced sign-out ends every active key                                    | Database (trigger on the sign-out's audit row), and the hook first                                  |
| A suspended or no longer eligible person's key is refused on every use   | Key authentication and every service recheck                                                        |
| `revokedApiKeys` in suspension and sign-out results and their audit rows | The hook only                                                                                       |
| `activeApiKeys` in administration listings                               | The hook only                                                                                       |

With the hook (the composition the key factories enforce), suspension and forced sign-out revoke the person's active keys inside their own transaction, before anything else, and report the number; a hook failure rolls the administrative change back. If administration were ever composed with a different registry than the key factories, no key would survive, but the reported and listed numbers would be 0. Composition therefore passes one registry to all three, and `scripts/integration/managed-admin-mounted.test.mjs` proves it on PostgreSQL: a person's two keys, created through the mounted routes and used through the composed `/mcp`, are reported in a forced sign-out's `revokedApiKeys` and refused afterwards, and a suspension ends a third.

## Key authentication

`createApiKeyAuthentication({store, config, principals, pepper, credentialRevocations, clock?})` returns `{authenticateApiKey(secret, {requestId})}` for the hosted MCP endpoint (`POST {origin}/mcp`, JSON-RPC 2.0, header `Authorization: Bearer <secret>`; [managed-mcp.md](managed-mcp.md)). `config` is the validated identity configuration and `principals` the identity's directory inspection (`identity.principals`: the same Graph client, bounds and loss/outage semantics as sign-in). `credentialRevocations` is the registry shared with administration; construction throws without its `"api-key"` hook. `requestId` is the server's request ID; it names the `access.revoked` event of a loss.

Refused with 401 `authentication-required`: a malformed, unknown, wrong, revoked or expired key; a key of another tenant; a suspended person; a key created before a recorded loss of eligibility of its person; an incomplete or inconsistent directory answer. Refused with 503 (`identity-unavailable`, published as `service-unavailable`): no valid pepper, the store unavailable, or a directory outage beyond the grace below.

Eligibility follows G-REVOCATION, the decision for sessions:

- **Evidence lifetime.** Evidence of a successful check authorizes for the configured evidence age, `ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS` (at most 5 minutes, never more than the re-check window), exactly as long as a session's live check does (`apiKeyEvidenceTiming`).
- **Fresh evidence.** The key's persisted evidence of the last successful check is used without a directory call while it is younger than that age minus a refresh margin of one minute, or half the age when that is longer: 4 minutes for 5-minute evidence. Fresh evidence then authorizes reads and writes until its age ends, so at least the margin remains for the request's service transactions. The evidence must also postdate any recorded loss and match the **current** eligibility configuration (its identity version is recomputed from the stored groups, the eligibility groups and the membership mode). The directory is therefore asked about a key in use at least every 4 minutes with 5-minute evidence, so group changes (folder grants, the administrator group) reach a key's actions within that time, as they reach a session's within its evidence age.
- **Re-check.** Otherwise the directory is asked. A live success persists new evidence (monotonically, never older than what is stored, refused when not newer than a recorded loss) and authorizes writes for at most its evidence age.
- **Positive loss.** A definitive "no longer eligible" revokes every active key and every session of the person in one exclusive policy transaction, records the loss, emits `access.revoked`, and then refuses (401).
- **Directory outage.** Only when the directory cannot answer, the persisted evidence decides as for sessions: full access while it is inside the re-check window (15 minutes), then read-only for at most one further hour (`outageGraceMs`), then 503 until a check succeeds. Writes in grace are refused by the central gate in `service-context.mjs` with 503 `session-read-only`, exactly as for sessions. With `delegated` directory access a re-check needs the person's held sign-in token, which a release or restart drops; there the key keeps full access on its persisted evidence however old it is, with no window and no grace, so an AI client works regardless of when its person last signed in (owner decision 2026-10-20). Only a revoked or expired key, a suspended person, a loss of eligibility recorded at or after the key's creation or its last check, or evidence that no longer matches the eligibility configuration stops it. Accepted risk: someone who leaves the company keeps a working key until it expires, it is revoked, or an administrator suspends them, because without a held token Atlas cannot ask the directory (the application has no directory permission of its own).
- **Last use** is recorded at most once per minute, in the same small write that persists live evidence. A use inside the minute and inside the fresh window touches no row.

The actor has the shape of a session actor (tenant and object ID, display name, complete sorted `groupIds`, `eligible`, `complete`, `identityVersion`, `verifiedAt`, `expiresAt`, `writableUntil`, Atlas subject `id`) plus `credential: "api-key"`. Its `sessionId` and `sessionVersion` name the key and its version.

## Service recheck

Every managed service rechecks its actor inside its own transaction through `service-context.mjs`. An actor without `credential` is a browser session and goes to `identity.recheckSession` unchanged. An actor with `credential: "api-key"` goes to `recheckApiKey`: the key must still be the same version, unrevoked and unexpired; its person not suspended and without a loss recorded since the actor's evidence or the key's creation; and the key's persisted evidence must be the actor's (same identity version, checked no earlier). In a write transaction it then binds the key for [audit attribution](#audit-attribution). Any other credential is refused. The same read-only grace gate follows both.

Because `sessionId`/`sessionVersion` name the key, everything services bind to a credential binds to the key: cursors, prepared commands, folder search continuations and move previews. The session-like record the recheck returns expires with the earlier of the key's expiry and the actor's evidence, which bounds move previews and search continuations. A cursor opened with one key does not work with a session or another key.

Policy is unchanged: an API-key actor gets exactly the permissions the person has, decided by the same policy evaluation in the same transaction as for a browser session, including administration for an administrator.

## Audit attribution

An audited action that came through an API key names that key in its audit row (`audit.api_key_id`), next to the person (`actor_id`). Null means a browser session, the operator or the system acted; every row from before schema 10 is null, as no key existed then. Audit rows are immutable, so attribution is recorded when the row is written and cannot be added later.

- **How.** `recheckApiKey` opens every write transaction of a key actor and binds the key to that transaction only (the transaction-local PostgreSQL setting `atlas.api_key_id`, through `tx.apiKeys.bindAudit`). A trigger copies it into each audit row the transaction writes, whichever service or repository writes it, so a new service cannot forget it. The binding is a `SELECT`, changes no row and never advances the policy epoch. Read transactions write no audit rows and bind nothing. A transaction serves one actor.
- **Guards.** The application cannot write the column (an explicit value is refused), and a bound transaction cannot write an audit row whose actor is not the key's person.
- **Use.** After a leaked key or a misbehaving AI session, `SELECT * FROM audit WHERE api_key_id = $1 ORDER BY created_at` lists everything audited through that key (an index serves it). Reads are not audited, for keys or sessions; `last_used_at` records the most recent use. Session IDs are not recorded in audit rows.

## Configuration and operations

- **Database grant (deploying schema 10).** Migrate with the migration role as for every schema, then grant the runtime role `SELECT, INSERT, UPDATE` on `public.api_keys` in addition to its existing grants, and withhold `DELETE` and `TRUNCATE`. Nothing else needs a new grant: the runtime role's existing `audit` grant covers the new `audit.api_key_id` column, its foreign key check runs with the table owner's rights, and the trigger functions need no `EXECUTE`. The migration creates no roles.
- **Needed for every schema 10 deployment.** The schema 10 triggers run with the rights of the role whose statement fires them. They are not `SECURITY DEFINER`, because the runtime role needs these rights for the key services anyway. So every suspension, forced sign-out and recorded loss of eligibility updates `api_keys`, also for a person without keys, and every move preview reads it, also one made in a browser session. Without the grant these fail with 503 `service-unavailable` and change nothing, even when no pepper is configured.
- **Readiness.** The store reports ready only when the runtime role holds each of `SELECT`, `INSERT` and `UPDATE` on `api_keys`, checked one by one next to the column probe. `INSERT` is needed only to create keys, but an incomplete grant must fail at deployment, not at the first suspension. Without the grant `/health/ready` stays 503. As for every schema, a schema 9 image is not ready against a schema 10 database, nor a schema 10 image against a schema 9 one.
- `ATLAS_API_KEY_PEPPER` (read by `server/managed/config.mjs`): canonical unpadded base64url of at least 32 random bytes (43 or more characters), for example `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. It is a deployment secret like the cursor keyring; store it with the other runtime secrets, never in the image or a repository.
- `apiKeyPepperFrom(text)` turns the raw value into a sanitized status `unconfigured`, `configured` or `invalid` (the decoded pepper is non-enumerable and never serialized). Composition reports it as `apiKeys` in its status and in the `managed-services-composed` log entry, next to `store`, `identity` and `cursors`, never the value. A missing or invalid pepper does not change readiness of the rest of the server (the public `/health/ready` body stays `{status, mode}`); see [open decisions](#open-decisions).
- **Replacing the pepper invalidates every existing key** (their hashes no longer match). There is no pepper rotation; people create new keys.
- `pnpm dev:managed` generates a development pepper with its other development secrets in `~/<devStateDir>/secrets.json` (a secrets file from before API keys gets one added on the next start) and passes it to composition.

## Errors

| Situation                                                              | Status | Code                      |
| ---------------------------------------------------------------------- | ------ | ------------------------- |
| No session cookie, or the session is no longer valid                   | 401    | `authentication-required` |
| Wrong or missing `Origin` / `X-CSRF-Token` (POST, DELETE)              | 403    | `csrf-invalid`            |
| Query parameter, `If-Match`, `Idempotency-Key`, invalid body or key ID | 400    | `invalid-request`         |
| Body over 4 KiB                                                        | 413    | `request-too-large`       |
| Body on DELETE                                                         | 400    | `body-not-supported`      |
| Five active keys already (create)                                      | 409    | `conflict`                |
| Unknown, other person's or revoked key (revoke)                        | 404    | `not-found`               |
| Request authenticated with an API key                                  | 404    | `not-found`               |
| Directory-outage grace (create, revoke)                                | 503    | `session-read-only`       |
| No valid pepper, store or identity unavailable                         | 503    | `service-unavailable`     |

Retry: 503 is retryable; nothing was written. A create that failed after the request was sent may still have created the key (for example a lost response): the key is then listed, and its secret is gone, so the person revokes it and creates another.

## Composition

`composeManagedServices` (`server/managed/composition.mjs`) wires keys once:

- `apiKeyPepperFrom(services.apiKeyPepper)` decodes the pepper; only its status is reported (`apiKeys`).
- One `registerApiKeyRevocation(createCredentialRevocations())` registry, whatever the pepper, passed to `createAdminServices`, `createApiKeyServices` and `createApiKeyAuthentication`, and kept as the result's `credentialRevocations` (never a route dependency). Keys created under an earlier pepper therefore still end with their person's access and are counted.
- With a valid pepper, `dependencies.apiKeys = apiKeyAdapter({apiKeyServices: createApiKeyServices({store, clock, tenantId, pepper, credentialRevocations})})`. Without one the key routes have no services and answer 503 `service-unavailable` after the session cookie check; the Settings UI then shows "API keys are not available on this server yet".
- With the operator switch on, the hosted MCP endpoint's bearer authentication: `createApiKeyAuthentication({store, config: identityConfig, principals: identity.principals, pepper, credentialRevocations, clock})` followed by the `mcp.connect` policy decision ([managed-mcp.md](managed-mcp.md#authentication-and-request-order)). Without a valid pepper it refuses every key with 503. With the switch off it is not built, and `/mcp` is 503 `mcp-disabled` before any key is looked up.
- Everything above exists only with a store, a valid identity configuration and valid cursor keys, like the other `/api/v1` adapters.

`node --test scripts/tests/managed-composition-routes.test.mjs` checks the one registry, the factories' inputs, the frozen adapters, the pepper statuses and that every secret `generateApiKeySecret` issues passes the MCP bearer parser (`API_KEY_SECRET`); `scripts/integration/managed-admin-mounted.test.mjs` runs the composition on PostgreSQL (see [revocation](#revocation-with-the-persons-access)).

## Open decisions

1. **Key management needs a browser session.** A request authenticated with an API key cannot list, create or revoke keys (404). The owner decision says a key acts with everything the person can do; this exception keeps a leaked key from minting a longer-lived key. Everything else (read, create, save, delete and restore, move including acknowledged widening, share, proposals including approval, history restore, administration for administrators) is available to a key through the hosted MCP tools.
2. **API keys authenticate `/mcp` and the picture links.** The `personalApiKey` scheme is for the hosted MCP endpoint and for the links an assistant gets to a slide's picture (`getStoryRenderImage`, owner decision 2026-11-07), a chart's picture (`getChartRenderImage`, owner decision 2026-12-07), a whiteboard's exported file (`getWhiteboardExport`, owner decision 2026-12-05) and a design draft's preview pictures and PDF (`getDesignDraftPicture`, `getDesignDraftPdf`, owner decision 2026-12-18). A link opens only for the person it was drawn for. Every other `/api` route keeps requiring a browser session. The link to a diagram's picture (`getDiagramRenderImage`, DG-343) is not among them: it opens only in the person's signed-in browser, and a key there is 401 until the owner decides otherwise (the switch for it is built and off).
3. **Pepper and readiness.** A missing pepper leaves keys unavailable (503) but does not make the server unready, because hosted MCP is optional. Make it a readiness condition only if keys become mandatory.
4. **No audit of reads or individual uses.** Every audited action that came through a key names the key ([audit attribution](#audit-attribution)); reads are not audited, for keys as for sessions, and a use only updates `last_used_at` (at most once a minute). Recording browser session IDs in audit rows, or auditing MCP reads, would be a separate decision.
5. **Rate limits of failed authentications.** The hosted MCP endpoint bounds requests per key, per person and per process and bounds concurrent first authentications of unknown keys ([managed-mcp.md](managed-mcp.md#limits)); there is no per-source limit of failed attempts in the server. It belongs at ingress (G-AZURE), a precondition of exposing `/mcp`.
6. **Pepper rotation** is not supported; replacing the pepper invalidates all keys.

## Evidence

- `node --test scripts/tests/managed-api-keys.test.mjs`: secret and pepper formats, hashing, validity and expiry math, names, the service recheck dispatch and its refusals, the audit binding (write transactions only, never for a refused key or a session), grace for key actors, evidence timing from the configured evidence age, key authentication (fresh evidence without a directory call, re-check of evidence older than its freshness inside the window, live re-check, positive loss, outage with full access, read-only grace and refusal, configuration change, last-use throttling, refusals), the revocation hook and its registration, both key factories refusing a registry without the hook, the routes over HTTP with stub services (order of checks, error mapping, no secrets in logs), that exactly these routes are mounted, that the contract carries the code's models and routes, and that the JSON matches the Settings UI's agreed shapes.
- `node scripts/test-managed-db.mjs --api-keys-only` on a disposable PostgreSQL: create five then 409, the database limit guard, list without secrets or hashes, revoke, expiry, authentication success and refusals (revoked, expired, suspended, wrong secret), evidence re-checked live after 4 of its 5 minutes, outage grace (reads work, writes refused, then refused), positive loss revoking keys and sessions, suspension and forced sign-out through the administration services revoking keys when the hook is registered, and the database ending them when it is not (forced sign-out by an administrator acting through her own key), a loss recorded through a session revoking keys, last-use throttling, audit rows without secrets, a key actor creating a document in its Personal area, reading it, and moving it with every resulting audit row naming the key, the attribution guards (no explicit value, no other person, transaction-local, no epoch change), the permanence guards, and a runtime role with exactly the documented grant: the store is ready; a key's whole life, a write through a key naming it in audit, a forced sign-out, a suspension through the hook and one of a person without keys without the hook, a browser session's move preview and a positive loss seen through a key all work; `DELETE` and `TRUNCATE` are refused; and without any one of `SELECT`, `INSERT` or `UPDATE` the store is not ready and the suspension, loss recording, key creation or move preview that needs it fails and writes nothing.
- `node scripts/test-managed-db.mjs --administration-only` (`managed-admin-mounted.test.mjs`): the composed, mounted server with keys created through `POST /api/v1/me/api-keys`, used through the composed `/mcp`, refused for a session cookie alone, revoked and counted by forced sign-out and suspension, and not revived by reactivation.
- `node scripts/tests/managed-e2e-browser.mjs` (headless Chromium against `pnpm dev:managed`): Bea creates a key in Settings → Personal (secret shown once), an MCP client session with it lists Bea's areas, reads and creates diagrams, the list then shows the key's last use, revoking it in Settings and a suspension by an administrator each end it (401), and the administrator's Users list shows the active key count falling to 0 ([managed-server.md](managed-server.md#administration)).

Neither database suite contacts Entra or Graph. Live directory behavior (G-IDENTITY) and a deployed endpoint are not covered.
