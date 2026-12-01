---
type: "Roadmap Item"
title: "Stored email-and-password setting applied at server start"
description: "The email-and-password sign-in choice saved by the setup wizard takes effect when the server starts, not only through the environment."
tags: ["roadmap", "DG-509"]
timestamp: "2026-12-01T18:00:00Z"
status: "active"
mcp: "n/a: start-up configuration, no new hosted capability"
---

# Stored email-and-password setting applied at server start

## Goal

The email-and-password sign-in choice saved by the setup wizard takes effect when the server starts, not only through the environment.

## Why it matters

Gap found by the DG-401 review on 2026-12-01: the wizard stores the setting but a restarted server does not apply it.

## Milestones

- [ ] Start-up reads the stored setting and turns email-and-password sign-in on or off accordingly, with a DB integration test and fail-without-fix proof
- [ ] An environment value (`ATLAS_AUTH_EMAIL_PASSWORD`, `true`, `false` or unset; unset means true) wins over the stored one; `false` without Google and without single sign-on stops the start in plain words; with single sign-on the setting changes nothing
- [ ] Off and no single sign-on: the owner still signs in with a password through the existing break-glass gate (`localSignInGate`, audited `auth.break-glass.sign-in`), anyone else's password sign-in is refused, and a passkey stays everyone's
- [ ] The sign-in page, when the server says email and password are the owner's alone (`GET methods` `password: false`, contract 1.55.0): Google first as the one accent, the form under "Owner sign-in" and "Email and password are for this Atlas's owner only.", naming nobody; "Forgot password?" stays; no new control; a walk step proves it
- [ ] Off: a reset request answers the same for every address but mails only the owner; invitations carry no link (the accept route is not mounted, a new email invitation is `not-sent` or Google only)

## Log

- 2026-12-01: Option A taken (supervisor relaying the owner): the environment wins, default true, single sign-on unchanged, the break-glass rule reused rather than a second one, `password` optional in the methods answer (API minor), `mcp` stays `n/a`.
- 2026-12-01: Page ruling (b): keep the password form for the owner under owner wording, Google first, "Forgot password?" kept, no new control. The reset request answers alike for everyone but mails only the owner while the setting is off. The words are on the sign-in page only and never name the owner.
- 2026-12-01: Reading of "reuse the same rule": the existing gate (`localSignInGate`) now also applies, without single sign-on, to the password method only when the setting is off. A passkey stays everyone's then, because a Google person may have registered one and the methods answer keeps `passkey: true`; with single sign-on the gate covers both methods as before.
- 2026-12-01: Closed, owner 2026-12-01: accept, pilot note (DG-456; the docs say to check who still signs in with a password before turning it off). Was the open question (review finding): turning the setting off takes password sign-in from every non-owner who already had it, and Google under the same address is refused (no account linking), so only a registered passkey still signs them in. Documented in `docs/managed-identity.md`; no migration path is built. The "needs Google or single sign-on" check runs after the stored setup is applied, so Google saved only in the wizard satisfies it.

## Linked research

No linked research yet.
