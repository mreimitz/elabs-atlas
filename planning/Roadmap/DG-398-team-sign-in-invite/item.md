---
type: "Roadmap Item"
title: "Team sign-in: invite anyone by email"
description: "A deployment on Better Auth admits more people than its owner: an administrator invites a person by email address, and the deployment states which form of admission it uses."
tags: ["roadmap", "DG-398"]
timestamp: "2026-11-30T22:10:00Z"
status: "active"
depends_on: ["DG-397", "DG-403"]
mcp: "excluded: sign-in and administration are not offered over MCP (owner 2026-11-08)"
---

# Team sign-in: invite anyone by email

## Goal

A deployment on Better Auth admits more people than its owner: an administrator invites a person by email address, and the deployment states which form of admission it uses.

## Why it matters

A small team without a corporate directory needs a way in for colleagues. Admission must be an explicit choice, because a server that admits by default is open to anyone who finds it.

## Milestones

- [ ] Admission forms of contract D3: invitation, domain, open (directory groups stays with Entra and Enterprise sign-in)
- [ ] Invitation by email address through the mail port, with the copy-link path when no mail is configured
- [ ] Verification and password-reset messages through the mail port, in the Atlas email design
- [ ] A deployment refuses to start without an admission form

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. Contract D, criterion 7: each admission form has a test that admits the right person and refuses the wrong one, and a deployment cannot start without a form.
2. Contract E, mail criterion 4: Better Auth's verification and password-reset messages go through the mail port and the same design.
3. Contract E, mail criterion 3, for invitations: with the `none` adapter the invitation is a link to copy and no request is refused with a server error.
4. An invited person signs in, and a person who was not invited is refused, in a browser.

## Dependencies

- DG-397
- DG-403

## Owner decisions (2026-11-21, question round)

- **Invitation is the only admission form** for a deployment without a company directory. The `domain` and `open` forms of contract D3 are not built. This narrows milestone 1 and acceptance 1 to: an invited person is admitted, anyone else is refused, and no setting admits by default.

## Owner decisions (2026-11-30)

- **Password reset (Q1).** Self-service "Forgot password" only, from the system sender, through the mail port, in the Atlas email design. The answer is the same whatever the address. Google and single sign-on people get no email, and a reset never creates a password account. Without a usable system sender no Forgot link is shown and the reset request sends nothing (the reset routes answer 404). Links are single-use, live 30 minutes and are rate-limited by the engine's limiter, keyed by `X-Atlas-Client-Address`. No administrator-issued reset. The runtime may update only a password account's password (column-limited `UPDATE` on `auth.account`, with a roles test).
- **Address verification (Q2).** Accepting an invitation marks the address verified, with no confirmation email. The engine's verification message still goes through the mail port and the Atlas design, proven by a test that drives the callback directly.
- **Plan accepted.** The `ATLAS_ADMISSION_POLICY` setting; an add-only migration storing the invitation token's hash; the invitation accept route; the mail port's invitation recipient form; delivery as sent, copy-link or not-sent, never a server error; a contract version bump. The invitation token stays out of logs and audit, only its hash is stored, and it is compared in constant time.
- **Owner decision 2026-11-30 (password reset sessions): sign out everywhere.** A successful password reset ends every open Atlas browser session of that person, not only the engine's sessions; the person's personal API keys keep working. The reset email says the link works once, for 30 minutes, and signs the person out of Atlas in every browser, and promises nothing about keys.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
