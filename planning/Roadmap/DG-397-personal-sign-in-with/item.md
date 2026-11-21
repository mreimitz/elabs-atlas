---
type: "Roadmap Item"
title: "Personal sign-in with Better Auth"
description: "A deployment without any corporate identity provider works for one person: an owner account with a password and, optionally, a passkey, through a Better Auth adapter of the identity port."
tags: ["roadmap", "DG-397"]
timestamp: "2026-11-21T17:16:59Z"
status: "planned"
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
- [ ] Browser proof of sign-in, sign-out and account deletion

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. Contract D, criterion 1: composition accepts the kind `better-auth`.
2. Contract D, criterion 3: every conformance case passes for the Better Auth adapter, minus the cases its `capabilities` exclude.
3. Contract D, criterion 5: a Better Auth sign-in ends in an Atlas session with the standard three cookies; Atlas logout leaves no engine session; deleting the engine account ends the Atlas session within the recheck window.
4. Contract D, criterion 6: the engine's tables are in their own schema; `public` gains no table from it.
5. Contract D, criterion 9: personal API keys work the same under this adapter and stop when the person is no longer admitted.
6. Sign-in, sign-out and a passkey sign-in are shown in a browser (spike S2 ran without a browser and with email and password only).

## Dependencies

- DG-395
- DG-396

## Notes

- Spike S2 result: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-spike-s2-better-auth-bridge.md` (Better Auth 1.7.27; the version is re-checked when the item starts).
- Until the setup wizard item lands, the owner account is created by the means this item defines for tests; the wizard then becomes the supported way.

## Owner decisions (2026-11-21, question round)

- One person belongs to exactly one sign-in method in the first version; accounts are not linked across providers.
- Atlas keeps its own administrator list: the first account is the administrator and can make others administrators. People search for sharing lists the people who already have an account.
- The organization's identifier for a deployment without Entra is created by the setup wizard (DG-401), not by an environment key.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
