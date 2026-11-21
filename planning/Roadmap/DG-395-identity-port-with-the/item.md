---
type: "Roadmap Item"
title: "Identity port with the Entra adapter"
description: "Sign-in, directory lookups and readiness go through one identity interface, and today's Microsoft Entra code becomes its first adapter with no change in behaviour."
tags: ["roadmap", "DG-395"]
timestamp: "2026-11-21T17:16:56Z"
status: "planned"
mcp: "n/a: internal restructuring, no hosted capability added or changed"
---

# Identity port with the Entra adapter

## Goal

Sign-in, directory lookups and readiness go through one identity interface, and today's Microsoft Entra code becomes its first adapter with no change in behaviour.

## Why it matters

Atlas can only offer other ways to sign in when the server stops calling Entra directly. Doing the port first, with Entra alone behind it, proves the interface without changing anything a user sees.

## Milestones

- [ ] Adapter interface of contract D1: kind, validateConfig, create, routes; proof, directory with capabilities, readiness
- [ ] Entra adapter wrapping today's code; the development sign-in as the second adapter
- [ ] Conformance cases as a suite that every adapter runs
- [ ] ATLAS_IDENTITY_PROVIDER absent means today's configuration

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. Contract D, criterion 1: composition accepts the kinds `entra` and `development` (and `better-auth` once its item lands) and refuses any other with the kind named; the development refusals still apply only to `development`.
2. Contract D, criterion 2: with `ATLAS_IDENTITY_PROVIDER` absent, today's configuration starts unchanged and every test file of D7 passes unmodified.
3. Contract D, criterion 3: every conformance case of `scripts/tests/fixtures/identity-port/conformance-cases.md` passes for the Entra and development adapters, minus the cases their `capabilities` exclude.
4. Contract D, criterion 9, for Entra: personal API keys work as before and stop when the person is no longer admitted.
5. The hosted browser proof (`scripts/tests/managed-e2e-browser.mjs`) passes unchanged.

## Dependencies

None.

## Notes

- No migration in this item.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
