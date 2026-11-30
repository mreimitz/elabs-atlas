---
type: "Roadmap Item"
title: "Personal sign-in with Better Auth"
description: "A deployment without any corporate identity provider works for one person: an owner account with a password and, optionally, a passkey, through a Better Auth adapter of the identity port."
tags: ["roadmap", "DG-397"]
timestamp: "2026-11-30T23:00:00Z"
status: "active"
depends_on: ["DG-395", "DG-396"]
mcp: "excluded: sign-in and administration are not offered over MCP (owner 2026-11-08)"
---

# Personal sign-in with Better Auth

## Goal

A deployment without any corporate identity provider works for one person: an owner account with a password and, optionally, a passkey, through a Better Auth adapter of the identity port.

## Why it matters

An open-source Atlas must start on a laptop or a small server without a Microsoft tenant. Spike S2 showed a Better Auth sign-in can be exchanged into an ordinary Atlas session.

## Milestones

- [ ] Better Auth adapter: the six needs of contract D6 (UUID identifiers, registered kind, route mount, pool rule, own table schema, sign-out rule)
- [ ] Owner account with email and password; sign-in ends in an Atlas session with the standard cookies
- [ ] Optional passkey for the owner account
- [ ] Optional sign-in with Google (owner 2026-11-29): on when `ATLAS_AUTH_GOOGLE_CLIENT_ID` and `ATLAS_AUTH_GOOGLE_CLIENT_SECRET` are both set; a deployment without them starts with email and password only
- [ ] Browser proof of sign-in, sign-out and account deletion

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. Contract D, criterion 1: composition accepts the kind `better-auth`.
2. Contract D, criterion 3: every conformance case passes for the Better Auth adapter, minus the cases its `capabilities` exclude.
3. Contract D, criterion 5: a Better Auth sign-in ends in an Atlas session with the standard three cookies; Atlas logout leaves no engine session; deleting the engine account ends the Atlas session within the recheck window.
4. Contract D, criterion 6: the engine's tables are in their own schema; `public` gains no table from it.
5. Contract D, criterion 9: personal API keys work the same under this adapter and stop when the person is no longer admitted.
6. Sign-in, sign-out and a passkey sign-in are shown in a browser (spike S2 ran without a browser and with email and password only).
7. Google sign-in (owner 2026-11-29): with both Google keys set, a Google sign-in through the engine's callback route ends in an Atlas session with the standard three cookies and the subject key `better-auth` plus the engine's user ID; with neither key set the server starts and offers email and password only; with exactly one of the two set, the server refuses to start and names the missing key. The callback path is written into the identity contract, so the setup wizard can show it.

## Dependencies

- DG-395
- DG-396

## Notes

- Spike S2 result: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-spike-s2-better-auth-bridge.md` (Better Auth 1.7.27; the version is re-checked when the item starts).
- Until the setup wizard item lands, the owner account is created by the means this item defines for tests; the wizard then becomes the supported way.
- Until B3, a Google person who was not admitted left a `user` row and a `google` account row in the engine's schema. B3 (branch wp/DG-397-b3) refuses that creation in the engine's `user.create.before` hook: only the owner claim or a verified Google address with an open email invitation gets an engine user. The Atlas admission (subject, DG-130 invitation, consumed email invitation, audit) commits first and the engine insert follows, on two database pools; if the engine insert then fails, a consumed email invitation and an invited subject remain for an object ID no engine user has, and the administrator invites the address again.
- The Google leg of the browser proof (a Google sign-in through the engine's callback in a browser) needs a real Google client and moves to DG-456 (pilot acceptance); `scripts/tests/managed-personal-sign-in-browser.mjs` covers email and password, the passkey, sign-out, the email invitation and the account deletion (B4).
- Rollback of migration 110 (`110-email-invitations.sql`, B3): additive, no older code reads the table, so no data change is needed. Deploy the previous release and, as the migrator, `DROP TABLE public.email_invitations`, `DROP FUNCTION public.guard_email_invitation()` and delete the `schema_migrations` row of version 110 (the previous release refuses schema 110 at readiness). Open email invitations are lost; consumed ones already became subject invitations (schema 20), which stay.

## Owner decisions (2026-11-21, question round)

- One person belongs to exactly one sign-in method in the first version; accounts are not linked across providers.
- Atlas keeps its own administrator list: the first account is the administrator and can make others administrators. People search for sharing lists the people who already have an account.
- The organization's identifier for a deployment without Entra is created by the setup wizard (DG-401), not by an environment key.

## Owner decisions (2026-11-29)

- Google sign-in is built in this item and is optional: a deployment without a Google client still starts, with email and password only (owner, 2026-11-29, answering the setup prototype's question).

## Owner decisions (2026-11-30)

- A person other than the owner is admitted by an invitation by email (B3): the administrator invites an email address, and the engine creates a user only for the owner claim or an open invitation for that address, so a refused person leaves no rows. This needs migration 110 (assigned by the test supervisor), with a database test; its rollback note goes in this item.
- The sign-in gate goes straight to the personal sign-in form on a deployment without a corporate provider; there is no extra "Sign in" step.
- The buttons "Sign in with a passkey" and "Sign in with Google" keep their full wording as a recorded exception to the short-label rule (`.claude/rules/ui-controls.md`): they are the well-known sign-in phrases people look for, and Google's branding guideline asks for "Sign in with Google". No other label inherits it.
- An open invitation by email stays valid when the administrator who sent it is suspended or removed. The Users tab shows who sent each open invitation, so an administrator can cancel one by hand. Cancelling a person's open invitations together with the person stays an open question for later.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
