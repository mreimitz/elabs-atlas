---
type: "Roadmap Item"
title: "Setup wizard on an empty database"
description: "A new deployment is configured in the browser: organization and branding, the way people sign in with a test sign-in, email with a test message, and the first administrator, protected by a one-time token printed in the server log."
tags: ["roadmap", "DG-401"]
timestamp: "2026-11-29T21:22:53Z"
status: "active"
depends_on: ["DG-397", "DG-403"]
mcp: "excluded: the setup routes exchangeSetupToken, getSetupState and putSetupOrganization (API contract 1.40.0) startSetupSignInTest, putSetupSignIn, testSetupMail and putSetupMail (1.41.0) and completeSetup (1.43.0; its administrator body 1.49.0), family setup, run before any person or API key exists (owner 2026-11-30)"
---

# Setup wizard on an empty database

## Goal

A new deployment is configured in the browser: organization and branding, the way people sign in with a test sign-in, email with a test message, and the first administrator, protected by a one-time token printed in the server log.

## Why it matters

Without it a first start needs a list of environment keys and a database command. The wizard is what makes a self-hosted Atlas usable by someone who did not build it.

## Milestones

- [ ] The wizard appears only on an empty database and only with the one-time token from the server log
- [ ] Steps: organization and branding; identity mode with provider form and test sign-in; email with test message; first administrator
- [ ] A setting fixed by an environment key is shown as fixed
- [ ] After completion the wizard is gone and cannot be reopened
- [ ] Setup can create the first administrator from an email address and a password: whoever holds the one-time setup link becomes the administrator (owner decision 2026-12-01; a slice after C2 with a contract version of its own)

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. Contract D, criterion 8: an environment key overrides the stored setting and the setup wizard shows that field as fixed.
2. Without the token, with a wrong token, or on a database that already has an administrator, every wizard route is refused.
3. The token is printed once, works once, and is never written to a log after its first use.
4. A browser run on an empty database ends with a signed-in administrator; the test sign-in and the test message each report success or the provider's error in plain words.
5. The Enterprise provider form appears in the wizard once the single sign-on item has landed.

## Dependencies

- DG-397
- DG-403

## Notes

- Built in three slices. Slice A (server core): the one-time token, the setup session, the organization step and stored deployment settings, migration `112-setup.sql` (renumbered to main's next free number when it lands), contract 1.40.0. Slice B: the test sign-in and the SMTP test message. Slice C: completion, the first administrator, applying stored settings at start, the browser screens and the browser step on an empty database.
- Every refusal of a setup route is one uniform 404, including a spent token; the screen says "This setup link is no longer valid; restart Atlas for a new one" (supervisor 2026-11-30).
- Test sign-in drafts held on the setup state expire after 15 minutes and are cleared at completion; the test sign-in callback verifies state and nonce like a real sign-in (supervisor 2026-11-30, slice B).
- Slice B (lead decisions 2026-11-30): the test sign-in returns to the production callback addresses and the setup wizard takes a callback only while setup is open and only when its Lax binding cookie, the one state, the nonce and PKCE match one pending, unexpired test, spent once; every other callback goes to identity unchanged. Sign-in and mail values are saved only when a test passed with exactly those values (digest match); admission and domain edits need no new test. Provider discovery and token calls reach only that provider's own hosts. Migration `115-setup-tests.sql` (renumbered by landing order) and contract 1.41.0. The runtime's first insert into `setup_state` now names only the singleton and token columns.
- Criterion 4 runs as its own named step on an ephemeral empty database, which the gate can run and `docs/testing.md` documents (supervisor 2026-11-30, slice C).
- Slice C2: the walk step `setupWizardWalk` checks only the organization pack's fallback name in the served page; the escaping of a stored organization name in the entry page's meta tags is proved by its unit test, not by the walk (supervisor 2026-12-01).
- The email-and-password slice (contract 1.49.0): `completeSetup` takes `{administrator: {email, password, name?}}` only when the stored sign-in is Atlas's own with email and password on (409 `administrator-not-offered` otherwise; 422 `administrator-required` when email and password is the only way in). The password goes through the identity engine's own rules and hasher (12 to 128 characters, as sign-up), never reaches `setup_state`, logs, audit details or error bodies, and the owner row and completion are one transaction. The walk step `setupPasswordWalk` runs it in the browser on an empty database; the DB suite `managed-db-roles` proves the owner row and that the password appears in no log or audit row.
- Google optional when email and password is on: the carry-over from DG-397 (owner decision 2026-11-29) is done in the same slice. Neither Google nor email and password is 422 `no-sign-in-method`; one Google key alone is refused; blank keys write no environment key; the wizard offers the typed administrator whenever email and password is on and the tested Google account only when Google is on.
- Open: the stored `personal.email-password` setting is not yet applied at start; the identity engine keeps password sign-in on whatever is stored. No item carries this yet.

## Owner decisions (2026-11-30)

- Completion writes to the database; the done screen says "restart Atlas", and the next start composes from the database. There is no hot recompose.
- A stored secret is sealed under the existing `ATLAS_CURSOR_KEYS` keyring (as feedback settings are). While the keyring is missing the wizard refuses to store a secret and says why in plain words.
- Organization step: the name and the short name are stored and override the pack's name; the logo is deferred and its field stays hidden. The stored name is read in one function, so dropping it is a small change.
- MCP: the setup routes stay off MCP (an exclusion in the contract, family `setup`): setup runs before any person or API key exists.
- Open sign-up stays hidden: its form is built behind `capabilities.admission.open = false`, so turning it on is a one-line change.

## Owner decisions (2026-12-01)

- Email and password name the first administrator only when Atlas runs its own sign-in. A Microsoft Entra deployment keeps the tested Entra identity as its first administrator; a password owner under Entra stays with DG-399, the break-glass owner.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
