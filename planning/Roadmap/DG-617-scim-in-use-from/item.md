---
type: "Roadmap Item"
title: "SCIM in use from the first successful SCIM write, not the first token"
description: "Groups decide admission only once the identity provider has written to Atlas over SCIM, so creating the first provisioning token no longer signs out every single sign-on person the provider has not provisioned yet, the creating administrator included."
tags: ["roadmap", "DG-617"]
timestamp: "2026-12-19T19:57:02Z"
status: "planned"
priority: "P1"
mcp: "n/a: SCIM and the provisioning tokens are excluded from MCP (owner 2026-11-08, admin family)"
---

# SCIM in use from the first successful SCIM write, not the first token

## Goal

Groups decide admission only once the identity provider has written to Atlas over SCIM, so creating the first provisioning token no longer signs out every single sign-on person the provider has not provisioned yet, the creating administrator included.

## Why it matters

Today the first provisioning token switches admission to SCIM groups at once (DG-400 S3 contract, 'Groups decide admission': 'from the first provisioning token created'). The administrator who creates it is signed out before they can enter it in the identity provider, and every single sign-on person loses access until the provider pushes them. DG-400 S4 warns about this in the create dialog and holds the sign-in screen until the secret is copied (lead decision 2026-12-19).

## Milestones

- [ ] Contract: rewrite the 'Groups decide admission' line in docs/managed-platform-contract.md so SCIM is in use from the first successful SCIM user or group write, and say whether revoking every token switches back.
- [ ] Server: change createScimInUse (server/managed/provisioning-tokens.mjs) to record and read the first successful SCIM write, with an add-only migration if a marker is needed; unit tests with fail-without-fix proof.
- [ ] Checks: the DB suites managed-scim, managed-better-auth and managed-identity; the S4 create dialog's warning reworded to the new rule; the walk step ssoProvisioningWalk.

## Linked research

No linked research yet.
