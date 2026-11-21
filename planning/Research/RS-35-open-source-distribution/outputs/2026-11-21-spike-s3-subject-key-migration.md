---
type: "Research Output"
title: "Spike S3: subject key migration"
description: "Result of applying the add-only subject migration of contract draft D to a seeded throwaway database and running eight identity-related database suites on it: existing rows and the running previous server were unaffected, seven suites passed, and one test failed because the session recheck names every subjects column."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Spike S3: subject key migration

Status: ran on 2026-11-21 against throwaway PostgreSQL 16 containers on this machine. **Production data was not available**; every observation is on a database the development harness seeded or a test suite created. Nothing merged. Worktree `.claude/worktrees/rs35-s2s3` at base `f407d017341aa9d6901389a4c401bc5bad61de5c`; scratch in `.evidence/rs35-s3/` (git-ignored): the migration, `seeded.mjs`, `seeded-result.json`, `db-suites.log`.

## Question

Can the subject key be generalized for other identity providers by adding to the schema only, so that existing data, grants and the previous release are untouched (contract draft D, option A)?

## What ran

The draft migration, numbered 096 for the spike only:

```sql
ALTER TABLE public.subjects
  ADD COLUMN identity_provider text NOT NULL DEFAULT 'entra'
    CHECK (identity_provider ~ '^[a-z][a-z0-9-]{0,31}$'),
  ADD COLUMN external_subject text
    CHECK (external_subject IS NULL OR length(external_subject) BETWEEN 1 AND 255);
CREATE UNIQUE INDEX subjects_provider_subject
  ON public.subjects (tenant_id, identity_provider, COALESCE(external_subject, object_id::text));
```

1. **Seeded database.** `node scripts/dev-managed.mjs --ephemeral --port 0 --json` started the hosted server at schema 95 with its seed (4 subjects, 6 folder grants, 2 sessions, 3 documents). The migration was applied with `psql` while that server kept running; counts, a fingerprint of the subject rows, readiness and the login start were read before and after; four inserts probed the constraints.
2. **Database suites.** With the migration in the worktree's migrations folder and the supported schema version raised to 96, the database runner ran eight suites: `managed-store`, `managed-identity`, `managed-auth-routes`, `managed-administration`, `managed-invitations`, `managed-api-keys`, `managed-held-directory-tokens`, `managed-db-roles`. The changed-file gate ran in the same worktree before (156 of 993 unit tests).

## What was observed

1. **Existing data untouched.** The migration applied in 105 ms. Row counts were the same before and after, the subject rows' fingerprint was unchanged, and all four existing subjects read `entra` with no external subject.
2. **The previous server kept working.** The schema 95 server, still running, answered ready (200) and started a login (302) after the migration.
3. **The constraints hold.** A subject of another provider with a new UUID was accepted. A second subject with the same external subject was refused by `subjects_provider_subject`; the same object ID again by the existing `subjects_tenant_id_object_id_key`; a malformed provider name by the check constraint.
4. **Seven of eight suites passed** on schema 96: storage (25 tests), sign-in routes (7), administration (14), invitations (9), API keys (13), database roles (11), held directory tokens (5). The changed-file gate passed (exit 0).
5. **One test failed, as a guard should.** In `managed-identity`, "DG-337: the session recheck's subject row answers the administrator evidence of its transaction until it writes" compares the code's list of subject columns (`SUBJECT_COLUMNS`) with the table's columns and found the two new ones missing. The other tests of that suite passed. The real migration therefore ships with that column list extended in the same change; the spike did not make that change, so the suite was not seen green.

## What stays unverified

- Production data: size, real row shapes, and the lock time of `ALTER TABLE` and the index build on the production table.
- The change reaches 20 database suites; 12 were not run (more than eight is a proof run, which belongs to the test supervisor).
- `managed-identity` with the column list extended; and whether the previous release's own recheck, which names the old columns explicitly, has any other place that assumes the exact column set. The running schema 95 server answered ready and started a login, but no signed-in request was made against it after the migration.
- Backup, export and restore with the new columns; the import of an export taken before the migration.
- A real sign-in of a second provider writing the new columns (spike S2 ran without them).

## What it means for contract D

- Option A stands: two added columns and one index, no change to any grant table.
- The acceptance criterion gains one line: the session recheck's column list and its guard test change with the migration, and a signed-in request against the previous release passes after the migration.

# Citations

- Subjects table and its guard test: `server/managed/migrations/`, `scripts/integration/managed-identity.test.mjs`.
- Database runner and the suite limit: `scripts/test-managed-db.mjs`, `docs/testing.md`.
- Development harness: `scripts/dev-managed.mjs`.
- Contract draft D: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md`.
