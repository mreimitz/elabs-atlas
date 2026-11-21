---
type: "Research Output"
title: "Contract draft D: identity port"
description: "Proposal, not a current contract: the adapter interface behind which Entra, Better Auth and the development provider prove who signs in, the subject and grant key with an add-only migration, the admission policy forms, the conformance cases, the configuration keys and setup fields, and what must not change for the Entra adapter."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Contract draft D: identity port

Status: proposal for owner review. `docs/managed-identity.md` stays the current contract. Fixtures: `scripts/tests/fixtures/identity-port/` (conformance cases, configuration keys). Evidence: spikes S2 and S3.

## Where Atlas is today

- One production identity: Microsoft Entra (`server/managed/identity.mjs`), with a live directory check on every request, a 15-minute recheck window and a one-hour read-only grace (owner decision G-REVOCATION).
- One shared way to create a session: `createSessionIssuance({ config, store, directory, clock })` in `server/managed/session-issue.mjs`. Its `issue({ objectId, returnPath, previousSessionToken })` asks the directory for evidence, then creates subject and session in one policy transaction. It requires the object ID to be a UUID.
- One seam for a second provider: `seams.identityProvider`, read by `identityProviderFrom` in `server/managed/composition.mjs`. It accepts only `kind: "development"` with `validateConfig` and `createIdentity`, and only with the development flag.
- Subjects are keyed `(tenant_id, object_id)`, both UUIDs; every grant, invitation, API key and held directory token hangs off the subject row.

The port below is this code with names, not a new design: owner decision 3 keeps Atlas's own sessions, so everything after "who is this" stays as it is.

## The contract

### D1. Adapter interface

An adapter is a module the composition selects by configuration (`ATLAS_IDENTITY_PROVIDER`). It exports:

| Member                         | Contract                                                                                                                         | Today                                                |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `kind`                         | A registered name: `entra`, `better-auth`, `development`. Unknown kinds fail composition.                                        | Only `development` passes the seam.                  |
| `validateConfig(env)`          | Returns the frozen adapter configuration or throws naming the key. No network.                                                   | `validateIdentityConfig`, the development provider's `validateConfig`. |
| `create({ config, store, clock, issuance })` | Returns the three parts below. The adapter never creates sessions itself; it calls `issuance.issue`.               | `createIdentity`, `createEntraIdentity`.             |
| `routes`                       | Optional. Paths under one prefix the adapter owns (`/api/identity/<kind>/...`) and a handler. The server mounts nothing else for it. | The development provider's `handleRequest`.       |

**Part 1, proof.** Turns a browser sign-in into a proven subject.

| Function                                                    | Returns                                                                                   |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `beginLogin({ returnPath, previousSessionToken })`          | A redirect and the login-attempt cookie. The attempt is stored hashed, single use.        |
| `completeLogin({ callbackUrl, bindingToken, previousSessionToken })` | A **proven subject** `{ provider, subject, objectId }`, or a refusal. It then calls `issuance.issue`. |

A proven subject is: the adapter's `kind`, the provider's own stable identifier for the person (text, 1 to 255 characters, never an email address), and the UUID Atlas keys the person by (D2). An adapter whose proof lives in its own cookie (Better Auth) proves the subject in a route it owns and hands a one-time code, bound to the login attempt, to the callback. Spike S2 ran exactly this.

**Part 2, directory.** What Atlas asks about people.

| Function                         | Contract                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `inspect(objectId)`              | **Admission evidence** (below) or a definitive "not eligible", or throws for an outage. Never guesses.              |
| `inspectGroup(id)`, `member(id)` | One group or person by ID, or absent. An adapter without groups returns absent.                                     |
| `search(text)`, `searchMembers`  | Bounded results within `operationBudget` and `operationTimeoutMs`. An adapter may return none and say so in `capabilities`. |
| `capabilities`                   | `{ groups, peopleSearch, administratorEvidence, delegatedAccess }`, booleans. The UI hides what is false.           |

**Admission evidence** keeps today's shape: `{ tenantId, objectId, displayName, groupIds, eligible, complete, identityVersion, eligibilityBasis?, verifiedAt, expiresAt }`. `complete: false` is never admitted. A definitive loss and an outage stay two different answers; only the first revokes.

**Part 3, readiness.** `ready()` answers whether the adapter can prove and inspect right now, without naming a real person; it feeds `/health/ready`.

Everything else of today's `identityAdapter` surface (`authenticate`, `csrf`, `authenticateUnsafe`, `assertUnsafe`, `logout`, cookies `__Host-atlas_session`, `__Host-atlas_csrf`, `__Host-atlas_login`) is **not** part of an adapter. It is the shared session layer and stays one implementation.

### D2. Subject and grant key

Chosen: **every adapter maps its subject to a UUID; the grant key `(tenant_id, object_id)` does not change.** The `subjects` row gains two columns that record where the person came from:

```sql
ALTER TABLE public.subjects
  ADD COLUMN identity_provider text NOT NULL DEFAULT 'entra'
    CHECK (identity_provider ~ '^[a-z][a-z0-9-]{0,31}$'),
  ADD COLUMN external_subject text
    CHECK (external_subject IS NULL OR length(external_subject) BETWEEN 1 AND 255);
CREATE UNIQUE INDEX subjects_provider_subject
  ON public.subjects (tenant_id, identity_provider, COALESCE(external_subject, object_id::text));
```

- Add-only: existing rows become `entra` with no external subject; nothing is rewritten and no grant table changes. The previous release keeps running (spike S3 observed this on a seeded database).
- Entra: `object_id` is the directory object ID, as today. Better Auth: the engine is configured to generate UUID user IDs and that ID is the `object_id` (spike S2: default IDs are refused, UUID IDs work with no schema change). Any other adapter derives the UUID once at first sign-in and stores the provider's identifier in `external_subject`.
- `tenant_id` is the deployment's one organization (owner decision 4). For Entra it stays the directory tenant ID; for other adapters it is a UUID generated at setup and never changed.
- One person, two providers: two subjects. Linking them is out of scope here and listed as an open question.

### D3. Admission policy

Who may get a session once identity is proven. One policy per deployment, chosen at setup:

| Form                | Admits                                                                              | Evidence the adapter must give                 | Today                         |
| ------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------- |
| `directory-groups`  | Members of configured groups, plus people with an active invitation.                | Complete group membership.                     | Entra, the only form today.   |
| `invitation`        | Only people with an active invitation, or already admitted.                         | A verified email address or the provider subject. | Invitations exist (DG-130), as an addition to groups. |
| `domain`            | Anyone whose verified email address is in a configured domain list.                 | A verified email address.                      | New.                          |
| `open`              | Anyone who can sign in. For a personal or evaluation deployment only.               | None beyond proof.                             | New.                          |

The first person to sign in on an empty deployment becomes its administrator only if the setup wizard issued them a one-time setup code; there is no silent first-user rule.

### D4. Conformance

`scripts/tests/fixtures/identity-port/conformance-cases.md` holds the cases as given, when, then, each mapped to the existing test file that proves it for Entra or the development provider today. Every adapter must pass every case that its `capabilities` do not exclude. The suite runs against an adapter plus a fake of its provider, never a live service.

### D5. Configuration and setup

`scripts/tests/fixtures/identity-port/config-keys.json` lists the keys. Rules:

- `ATLAS_IDENTITY_PROVIDER` selects the adapter; absent means `entra`, so today's deployments start unchanged.
- Every existing `ATLAS_ENTRA_*` key keeps its name and meaning.
- The setup wizard writes the same settings to the database; an environment key always wins over a stored value and the wizard shows such a field as fixed. Secrets are accepted by the wizard but never shown again.
- The development provider keeps its refusals: it needs `ATLAS_DEV_IDENTITY=1` and refuses a production origin.

### D6. What the engine needs from the server (from spike S2)

1. **A registered kind** beside `development` (D1).
2. **A route mount** owned by the adapter (D1 `routes`).
3. **Database access:** the adapter gets its own pool from the same connection settings with a stated maximum (`ATLAS_IDENTITY_POOL_MAX`, default 3); the store keeps its pool private.
4. **The subject key rule** (D2).
5. **A table namespace:** the engine's tables live in their own PostgreSQL schema (`auth`), created by an Atlas migration and granted to the application role; the engine's own migration runs only through `atlas-ops`. Today they would share `public` with 108 Atlas tables.
6. **A sign-out rule:** Atlas logout ends the engine's session too; engine sign-out or account deletion ends the Atlas sessions at the next check. Spike S2 saw the two sessions end independently except on account deletion.

### D7. What must stay the same for the Entra adapter

| Behaviour                                                                                             | Proof today                                            |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| G-REVOCATION: recheck window, read-only grace, definitive loss revokes every session before the 401.  | `scripts/tests/managed-revocation-window.test.mjs`     |
| Login protocol: state, nonce, PKCE, browser binding, single-use attempt deleted before token exchange. | `scripts/tests/managed-identity.test.mjs`              |
| Delegated directory access and held directory tokens.                                                 | `scripts/tests/managed-delegated-directory.test.mjs`, `scripts/tests/managed-held-directory-tokens.test.mjs` |
| Personal API keys act as the person and die with the person's eligibility.                            | `scripts/tests/managed-api-keys.test.mjs`              |
| People and group search bounds.                                                                       | `scripts/tests/managed-directory-search.test.mjs`      |
| Cookies, CSRF and logout.                                                                             | `scripts/tests/managed-identity.test.mjs`, `scripts/tests/session-contract.test.mjs` |

The Entra adapter item is a move behind the interface with these files unchanged and green; any edit to them is a finding, not a refactor.

## Options compared

**The subject key.**

| Option                                                            | For                                                                                     | Against                                                                 |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A. Keep the UUID key; adapters map to a UUID (chosen)             | Add-only migration of two columns; no grant table changes; previous release keeps running (S3). | A provider with non-UUID identifiers needs a derived UUID and a lookup. |
| B. Re-key subjects and every grant table by provider plus subject text | The key says what it is.                                                            | 44 migrations mention subjects; needs an expand, copy and contract sequence across releases; nothing gained for users. |

**How the engine's proof reaches Atlas.**

| Option                                                     | For                                                        | Against                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| 1. Adapter-owned bridge route and one-time code (chosen)   | Shared callback and session code unchanged; ran in S2.     | One more redirect at sign-in.                               |
| 2. Pass the request to `completeLogin`                     | No extra route.                                            | Every adapter can then read any cookie; widens the shared interface for one adapter. |
| 3. Use the engine's session as the Atlas session           | One session.                                               | Against owner decision 3; loses G-REVOCATION and the read-only grace. |

## Acceptance criteria

1. Composition accepts the kinds `entra`, `better-auth` and `development` and refuses any other with the kind named; the development refusals still apply only to `development`.
2. With `ATLAS_IDENTITY_PROVIDER` absent, today's configuration starts unchanged and every test file of D7 passes unmodified.
3. Every conformance case passes for each adapter, minus the cases its `capabilities` exclude.
4. The subject migration is add-only: on a seeded database row counts and existing subject rows are unchanged, the previous release answers ready afterwards, and the three constraints refuse a duplicate external subject, a duplicate object ID and a malformed provider name. The session recheck's subject column list and its guard test change in the same item (spike S3: that test fails otherwise), and a signed-in request against the previous release passes after the migration.
5. A Better Auth sign-in ends in an Atlas session with the standard three cookies; Atlas logout leaves no engine session; deleting the engine account ends the Atlas session within the recheck window.
6. The engine's tables are in their own schema; `public` gains no table from it.
7. Each admission form has a test that admits the right person and refuses the wrong one, and a deployment cannot start without a form.
8. An environment key overrides the stored setting and the setup wizard shows that field as fixed.
9. Personal API keys work the same under every adapter and stop when the person is no longer admitted.

## Open questions

1. Account linking: may one person sign in through two providers and be one subject? Proposed: no, not in the first version.
2. Does the `open` admission form ship at all, or only `invitation` and `domain` beside the group form?
3. The engine's table namespace: a separate schema (proposed) needs Better Auth to accept a schema setting; this was not tested.
4. The immediate 401 after account deletion in S2 was not traced; the criterion says "within the recheck window" until it is.
5. People search and administrator evidence for Better Auth: from the engine's user table and an Atlas-side administrator list, or left out of the Personal tier?
6. Who generates and stores the tenant UUID for a non-Entra deployment: the setup wizard (proposed) or an environment key?

# Citations

- Session issuance and the provider seam: `server/managed/session-issue.mjs`, `server/managed/composition.mjs`, `server/managed/dev-identity.mjs`.
- Entra identity and its contract: `server/managed/identity.mjs`, `docs/managed-identity.md`.
- Subject tables and migrations: `server/managed/migrations/`, `server/managed/schema-version.mjs`.
- Spikes: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-spike-s2-better-auth-bridge.md`, `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-spike-s3-subject-key-migration.md`.
- Owner decisions 2, 3 and 4: `planning/Research/RS-35-open-source-distribution/topic.md`.
