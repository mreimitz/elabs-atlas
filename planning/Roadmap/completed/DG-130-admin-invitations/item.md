---
type: "Roadmap Item"
title: "Administrator invitations and user administration"
description: "An Atlas administrator can invite any enabled organization employee, who can then sign in even without company group membership; cancelling the invitation removes that access at once. The Users screen shows invited people and their state."
tags: ["roadmap", "DG-130", "internal-v1", "azure-internal", "M2", "P0"]
timestamp: "2026-10-11T20:11:55Z"
status: "done"
depends_on: ["DG-72", "DG-73"]
effort: "M"
milestone: "M2"
priority: "P0"
release: "internal-v1"
track: "azure-internal"
---

# Administrator invitations and user administration

## Goal

An Atlas administrator can invite any enabled organization employee, who can then sign in even without company group membership; cancelling the invitation removes that access at once. The Users screen shows invited people and their state.

## Why it matters

The owner needs to onboard colleagues today without waiting for IT to change group membership, and needs one dependable place to manage people.

## Owner decisions (2026-10-11)

- An invitation admits the person: eligibility becomes "enabled member of the organization tenant (never a guest, a disabled account or another tenant) **and** (member of a configured eligibility group **or** holder of an active Atlas invitation)". This amends the earlier rule that only company-managed Entra groups decide access.
- The first Azure deployment uses real the organization (Entra) sign-in; the test sign-in stays in the local Docker hosted mode.
- The administrator copies an invitation message with the Atlas address, or (owner decision 2026-10-11, superseding "no email") sends it as an email from their own mailbox with the delegated Microsoft Graph permission `Mail.Send`, asked only when someone first sends one. No application permission or shared mailbox.

## Steps and checks

1. Storage: invitations per subject (who invited, when, cancelled), audited, behind the administration policy transaction.
2. Identity: sign-in, the per-request eligibility re-check, personal API keys and colleague search accept an active invitation as eligibility evidence; cancelling an invitation of a person who is not otherwise eligible revokes their sessions and keys at once. Negative tests: guest, disabled, other tenant, cancelled invitation, suspended invitee.
3. Administration API: admin-only directory search over enabled tenant members, invite, cancel invitation; `AdminUser` reports the invitation. Contract, schema and contract tests change together.
4. UI: Settings → Administration → Users gains "Invite colleague" (directory search, invite, copy invitation message, cancel invitation) and shows invited people; local hosted mode has a test user outside the company group to try it.
5. Evidence: `pnpm check`, managed database tests, image smoke, and the hosted browser walk covering invite → sign-in → cancel → refusal.

## Acceptance

- An invited person outside every eligibility group signs in; after cancellation the next request is refused and their API keys stop working.
- Guests, disabled accounts and other tenants cannot be invited or admitted.
- Non-administrators get 404 on every new route.
- Live Entra behaviour is recorded under DG-123, not claimed here.

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
