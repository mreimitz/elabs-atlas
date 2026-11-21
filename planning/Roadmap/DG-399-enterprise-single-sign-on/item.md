---
type: "Roadmap Item"
title: "Enterprise single sign-on over OIDC or SAML"
description: "An organization signs in through its own identity provider over OIDC or SAML, with passwords switched off, a break-glass administrator, and groups or claims mapped to admission and roles."
tags: ["roadmap", "DG-399"]
timestamp: "2026-11-21T17:17:02Z"
status: "planned"
depends_on: ["DG-397"]
mcp: "excluded: sign-in and administration are not offered over MCP (owner 2026-11-08)"
---

# Enterprise single sign-on over OIDC or SAML

## Goal

An organization signs in through its own identity provider over OIDC or SAML, with passwords switched off, a break-glass administrator, and groups or claims mapped to admission and roles.

## Why it matters

Organizations other than Microsoft Entra customers need single sign-on, and they need the guarantees they are used to: no local passwords, and a way back in when the provider is down.

## Milestones

- [ ] OIDC provider form with test sign-in
- [ ] SAML provider form with test sign-in
- [ ] Passwords off for everyone except the break-glass administrator, whose use is recorded
- [ ] Group or claim mapping to admission (the directory-groups form) and to the administrator role

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. Contract D, criterion 3: every conformance case passes for the adapter in OIDC and in SAML mode, minus the cases its `capabilities` exclude.
2. Contract D, criterion 7, for directory groups: a person in a mapped group is admitted and a person outside is refused.
3. Contract D, criterion 8: an environment key overrides the stored setting.
4. With single sign-on on, a password sign-in is refused for every account except the break-glass administrator, and that sign-in writes an audit record.
5. A sign-in against a test OIDC provider and a test SAML provider is shown in a browser.

## Dependencies

- DG-397

## Notes

- The Entra adapter stays the supported path for Microsoft Entra; this item does not replace it.

## Owner decisions (2026-11-21, question round)

- The directory-groups admission form stays for Entra and for this item's group or claim mapping; `domain` and `open` are not built (see DG-398).

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
