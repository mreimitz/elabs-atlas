---
type: "Roadmap Item"
title: "SCIM provisioning"
description: "An organization's identity provider creates, updates and deactivates Atlas accounts and group memberships over SCIM, so access ends when the person leaves."
tags: ["roadmap", "DG-400"]
timestamp: "2026-11-21T17:17:04Z"
status: "planned"
depends_on: ["DG-399"]
mcp: "n/a: SCIM is its own interface for an identity provider; no capability for a signed-in person"
---

# SCIM provisioning

## Goal

An organization's identity provider creates, updates and deactivates Atlas accounts and group memberships over SCIM, so access ends when the person leaves.

## Why it matters

With single sign-on alone an account lives until someone removes it by hand. Provisioning is what organizations expect for removing access on time.

## Milestones

- [ ] SCIM users: create, update, deactivate
- [ ] SCIM groups mapped to admission and roles
- [ ] A provisioning token, created and revoked by an administrator
- [ ] A deactivated person's sessions and personal API keys stop within the recheck window

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. A SCIM client test creates, updates and deactivates a user and a group membership; each change is visible in Atlas.
2. A deactivated person's session ends within the recheck window and their personal API keys stop (contract D, criterion 9).
3. A missing, wrong or revoked provisioning token is refused; the endpoint is not reachable with a session cookie or a personal API key.
4. The API contract for the SCIM endpoint is written before the implementation and its permissions are enforced on the server.

## Dependencies

- DG-399

## Notes

- Contract D does not specify SCIM beyond the directory capabilities; this item writes that part of the contract first.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
