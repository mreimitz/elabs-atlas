---
type: "Roadmap Item"
title: "Team sign-in: invite anyone by email"
description: "A deployment on Better Auth admits more people than its owner: an administrator invites a person by email address, and the deployment states which form of admission it uses."
tags: ["roadmap", "DG-398"]
timestamp: "2026-11-21T17:17:01Z"
status: "planned"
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

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
