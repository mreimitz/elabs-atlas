---
type: "Roadmap Item"
title: "Database roles on Neon: plaintext password literal"
description: "scripts/db-roles-managed.mjs creates and re-passwords its login roles on a Neon administrator database, while every other provider keeps the locally computed SCRAM-SHA-256 verifier."
tags: ["roadmap", "DG-582"]
timestamp: "2026-12-17T16:10:00Z"
status: "active"
mcp: "n/a: a deployment script for the database administrator, no hosted capability"
---

# Database roles on Neon: plaintext password literal

## Goal

scripts/db-roles-managed.mjs creates and re-passwords its login roles on a Neon administrator database, while every other provider keeps the locally computed SCRAM-SHA-256 verifier.

## Why it matters

Neon's compute forwards each role change's PASSWORD literal to its control plane, which refuses a pre-hashed verifier; the roles phase failed with role-create XX000 on a Vercel and Neon edition deploy on 2026-12-17, which had to pre-create the roles by hand.

## Milestones

- [x] Auto-detect Neon (role neon_superuser) with an ATLAS_DB_PASSWORD_FORMAT override (auto, scram, plaintext); Neon gets an escaped plaintext literal for create and password reset, others the verifier; the report names passwordFormat.
- [x] Unit tests against a fake Neon server that refuses verifiers, with fail-without-fix proof, and a db-roles integration subtest for the detection, the override and the server-side hash.
- [x] Document the Neon path and the new variable in docs/managed-deployment.md; record that a live Neon run belongs to pilot acceptance (DG-456).

## Evidence

- `scripts/tests/managed-db-roles-neon.test.mjs` (4 tests) passes; with the plaintext branch of `passwordLiteral` reverted, tests 1, 3 and 4 fail (the fake Neon server answers the verifier with XX000), restored they pass.
- `scripts/integration/managed-db-roles.test.mjs` passes 24 of 24 against a disposable local PostgreSQL 16 (Docker was not available in the builder's container), including the new subtest for detection, override and the server-side hash.
- `pnpm gate`: every step green except two unit tests that fail identically on the unchanged base in that container (`managed-import-history`: git 2.43 date format; `managed-packaging`: runs as root).
- Retirement waits for the supervisor's proof run (`pnpm check`). The live Neon run is a DG-456 step.
- 2026-12-17: the owner reported that the roles phase on this branch now works on their Neon deploy (details not captured; see the DG-456 milestone).

## Linked research

No linked research yet.
