---
type: "Roadmap Item"
title: "Setup wizard on an empty database"
description: "A new deployment is configured in the browser: organization and branding, the way people sign in with a test sign-in, email with a test message, and the first administrator, protected by a one-time token printed in the server log."
tags: ["roadmap", "DG-401"]
timestamp: "2026-11-21T17:17:05Z"
status: "planned"
depends_on: ["DG-397", "DG-403"]
mcp: "n/a: runs before any person or API key exists; no capability for a signed-in person"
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

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
