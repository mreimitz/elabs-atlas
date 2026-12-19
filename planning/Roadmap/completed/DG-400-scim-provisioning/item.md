---
type: "Roadmap Item"
title: "SCIM provisioning"
description: "An organization's identity provider creates, updates and deactivates Atlas accounts and group memberships over SCIM, so access ends when the person leaves."
tags: ["roadmap", "DG-400"]
timestamp: "2026-12-19T20:21:18Z"
status: "done"
depends_on: ["DG-399"]
mcp: "excluded: SCIM is the identity provider's own interface, not a capability for a signed-in person; its 17 operations are the scim family of x-managed-mcp.exclusions (owner 2026-12-02, contract question 9), and the three provisioning-token operations are in the admin family (owner 2026-11-08)"
---

# SCIM provisioning

## Goal

An organization's identity provider creates, updates and deactivates Atlas accounts and group memberships over SCIM, so access ends when the person leaves.

## Why it matters

With single sign-on alone an account lives until someone removes it by hand. Provisioning is what organizations expect for removing access on time.

## Milestones

- [x] SCIM users: create, update, deactivate
- [x] SCIM groups mapped to admission and roles
- [x] A provisioning token, created and revoked by an administrator
- [x] A deactivated person's sessions and personal API keys stop within the recheck window

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. A SCIM client test creates, updates and deactivates a user and a group membership; each change is visible in Atlas.
2. A deactivated person's session ends within the recheck window and their personal API keys stop (contract D, criterion 9).
3. A missing, wrong or revoked provisioning token is refused; the endpoint is not reachable with a session cookie or a personal API key.
4. The API contract for the SCIM endpoint is written before the implementation and its permissions are enforced on the server.

## Steps and checks

The contract is written first (S0): [managed-platform-contract.md](../../../../docs/managed-platform-contract.md), section "SCIM provisioning (DG-400, contract 1.57.0)". Each later slice lands with its own checks; nothing is built until S1. Lead decisions of 2026-12-01 (the owner may override them) and the open lead recommendations are marked there.

- [x] **S0, contract (2026-12-01).** Contract 1.57.0 (assigned by the supervisor at landing; DG-499 holds 1.56.0) reserves the `scimProvisioningToken` security scheme and the closed models `ProvisioningToken`, `ProvisioningTokenList`, `CreateProvisioningTokenRequest`, `CreatedProvisioningToken` and `ScimError`. Checks: `node --test scripts/tests/managed-contract.test.mjs` (new test "DG-400 SCIM provisioning: …": only SCIM routes may use the scheme and the root default never names it, the five models are closed with their full required lists, the secret and prefix patterns, the `scimType` values the plugin emits, a personal API key is not a provisioning secret) and the five version assertions. The operations stay in the contract document until S1 (below), because the contract tests accept an administration or identity operation only once it is mounted.
- [x] **S1, plugin wiring, token operations and storage (built 2026-12-19, API placeholder 1.121.0).** Deferred from S0 and arriving here: the three token operations (`listProvisioningTokens`, `createProvisioningToken`, `revokeProvisioningToken`) and the SCIM operations in `schema/managed-api.v1.json`; the new action `admin.provisioning.manage` in the action registry and in `ADMINISTRATION_ACTIONS` (`server/managed/policy.mjs`); the token operations' rows in the `admin` family of `x-managed-mcp.exclusions` (with `pnpm mcp:reference --check`); their rows in `docs/managed-repeated-requests.md` (create: a second record; revoke: refused when repeated, 404; SCIM routes only if they enter the schema); a contract version bump. Also: `@better-auth/scim` pinned at exactly `1.7.29` in `package.json`; Atlas's adapter in front of the plugin (allowlist, Cookie 403, 262144-byte body limit 413, missing, malformed or `atlas_`-shaped token 401, hash lookup with constant-time compare, discovery included); `verifyBearerToken` as the second check; the engine user hook accepting a SCIM-created user; one add-only migration (first line `-- rollback: add-only`, number given at landing) with the plugin's `auth` tables, the asserted-email marker, the token table in `public` and the runtime role's grants. Checks:
  - a test fails on a version range or another version than `1.7.29`;
  - the action is in the action registry with role `platform-administrator`, and a deny test: a person who is not a platform administrator gets 404 on all three token operations and nothing is written;
  - route unit tests for every refusal: missing, malformed, wrong, revoked and expired token (401 with `WWW-Authenticate`); `Cookie` (403); `atlas_` shape (401, no key lookup); body over 262144 bytes (413); wrong Content-Type (415); over the rate limit (429 with `Retry-After`); another identity kind (404); each with the SCIM error body;
  - the provisioning token is refused on an `/api` route (401 `authentication-required`) and on `/mcp` (401);
  - the five-token cap: a sixth create is 409 `conflict` and the token count and audit log are unchanged;
  - audit records `admin.provisioning-token.create` and `admin.provisioning-token.revoke` written in the operation's transaction, without the secret;
  - with captured server logs over a full create, SCIM request and revoke run: no log line contains the token, its hash or the `Authorization` header;
  - a DB test (`scripts/integration/`) that builds the plugin on an adapter without native transactions and fails when SCIM is mounted anyway or a SCIM write commits; it asserts the `scim-unavailable` log line with reason `no-native-transactions`, and must fail with the start-up check removed;
  - the migration passes `scripts/tests/migration-rollback-marks.test.mjs` and the grants file gives the runtime role exactly the needed rights;
  - the `admin` family's reason text in `x-managed-mcp.exclusions` is updated here to name the provisioning-token operations (S0 left it unchanged, because no operation existed yet).
- [x] **S2, deactivation: engine part and one Atlas transaction (built 2026-12-19, migration placeholder 162; the block is a separate table, `public.subject_directory_blocks`).** In the plugin (1.7.29) every user write runs `projection.reconcileUser` first (on `active: false` it has already deleted the admission decision), then the hook `identity.reconcileUser`, and after the hook only the session deletion (inactive only), the connection fence and the commit, all in one engine transaction. The hook has two parts; the S2 adapter passes the verified token ID to it in a request-scoped async context (a hook run without it throws: 500, nothing changed). The engine part, through the hook's `database` inside the engine's SCIM transaction, deletes the admission decision `auth."atlasSsoMember"` on `active: false` again (a no-op after the projection, so that the hook alone closes access). The Atlas part, last in the hook, is one Atlas policy transaction that only blocks the subject and revokes all of the person's Atlas sessions and personal API keys (on `active: true`: lifts the directory's block). It is driven by the hook's `active`, idempotent, and a no-op (no write, no `scim.user.*` audit) when the subject is already in that state; on a change its audit is written in the same Atlas transaction. Decide and record how the block is stored (the existing suspension columns, or a separate directory block with the same database guarantees; lead recommends the separate block). Checks:
  - a DB test that deactivates a signed-in person with two sessions and two keys and asserts, right after the SCIM answer and with no re-check, that both sessions and both keys are refused and the subject is blocked; revert proof: with the revocation reverted the test fails;
  - a DB test that makes the Atlas transaction fail: the answer is 500 and nothing changed on either side;
  - a DB test that injects the failure after the hook (a `deleteUserSessions` that throws), so that Atlas has committed and the engine rolls back: the answer is 500, the person's sessions and keys are refused, and a repeat of the same request answers success and converges (engine inactive, Atlas blocked, no second `scim.user.deactivate` audit);
  - the same for reactivation, where `deleteUserSessions` does not run: the connection fence or the commit fails (for example a test-database trigger on `auth."scimConnectionBinding"` that raises), so that the Atlas unblock has committed and the engine rolls back; every sign-in is still refused (the engine user stays inactive and has no admission decision), and a repeat converges;
  - a reconcile that does not change `active` (a name update) writes nothing in Atlas and records no audit;
  - reactivation keeps an administrator's suspension: a person both suspended by an administrator and deactivated by SCIM stays refused after `active: true`;
  - audit records `scim.user.deactivate` and `scim.user.reactivate` only on a change;
  - fail-without-fix proof for each new test (revert only the hook, see the test fail, restore, see it pass).
- [x] **S3, groups decide admission and linking.** The plugin's role mapper turns a SCIM group whose `externalId` is in the admission or administrator groups into `atlas.member` or `atlas.administrator`; `projection.reconcileUser`, called on every user write and on every membership-changing group write (group writes call only the projection, never `identity.reconcileUser`) with the user's aggregate `active`, writes `auth."atlasSsoMember"` through the hook's `database` in the SCIM transaction only when `active` is true, and deletes it otherwise and on the last admission group's loss; while SCIM is in use a single sign-on sign-in no longer writes the decision from its claim, and a person without a SCIM decision or with an inactive SCIM user is refused (the break-glass owner excepted). Linking per the contract: only on an email the identity provider asserted (the S1 marker), profile mode `manage`, never to a password, Google or owner account. Before the owner confirms matching on `externalId` only, verify with the pilot's identity provider that its group push sends a group `externalId`. "Visible in Atlas" for acceptance 1 means, measured after the SCIM answer: a created user who then signs in once gets an Atlas person with the SCIM name and email; an update to name or email shows in Administration's people list after that person's next sign-in; a membership added to an admission group admits a person who was refused before, and one removed refuses them at the next re-check (within 15 minutes); a membership in an administrator group gives `deploymentRole: "platform-administrator"` in `GET /api/session` at the next re-check, and its removal takes it away; a deactivation refuses the person's next request at once. Checks:
  - DB tests for each of those observations, each with fail-without-fix proof;
  - a sign-in whose claim disagrees with SCIM (SCIM wins);
  - linking both ways, and the refused takeovers (password, Google, owner, an address without the marker);
  - audit `scim.admission.change` written only when a decision changes;
  - a group add for an inactive user writes no admission decision;
  - a SCIM client test that drives the routes end to end over HTTP (acceptance 1).
- [x] **S4, Administration screen.** A Provisioning section under Administration (platform administrators only) lists tokens, creates one (the secret shown once, with copy) and revokes one, and shows the SCIM base address to enter in the identity provider. Checks: the screen's unit tests (the secret is not kept after the dialog closes; the five-token cap shows its message), a walk step for create, copy and revoke (`pnpm gate --walk -- --only <step>`), and the hosted browser proof `scripts/tests/managed-e2e-browser.mjs` still passing.
- [x] **Revocation-window inventory (S1, S2 and S3).** Every new `.transaction(` site is classified in `scripts/tests/managed-revocation-window.test.mjs` and its pinned per-file count bumped in the same slice: the token create and revoke gate with `c.authenticate(tx)`; the verifier's last-use record on the token table and the hook's Atlas transaction (deactivation and reactivation) are reviewed identity-layer exemptions with a stated reason, as the personal API key authentication and the single sign-on sign-in are. The admission decision is written in the engine's transaction, not an Atlas one; S3's admission audit, written after the engine committed, adds one reviewed exemption (no session: the actor is the token's creator).

## Dependencies

- DG-399

## Notes

- Contract D does not specify SCIM beyond the directory capabilities; this item writes that part of the contract first.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
