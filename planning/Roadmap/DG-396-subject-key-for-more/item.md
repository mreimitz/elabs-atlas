---
type: "Roadmap Item"
title: "Subject key for more than one identity provider"
description: "A person's record says which identity provider it came from and holds that provider's own identifier, added to the schema without touching any existing row or grant."
tags: ["roadmap", "DG-396"]
timestamp: "2026-11-29T16:30:00Z"
status: "planned"
depends_on: ["DG-395"]
mcp: "n/a: schema change, no hosted capability"
---

# Subject key for more than one identity provider

## Goal

A person's record says which identity provider it came from and holds that provider's own identifier, added to the schema without touching any existing row or grant.

## Why it matters

Today a person is keyed by an Entra object ID. Another provider needs its own identifier, and the owner decided (2026-11-21) to keep today's key and add to it, so existing data and the previous release are untouched.

## Milestones

- [ ] Add-only migration: identity_provider and external_subject on subjects, one unique index
- [ ] The session recheck's subject column list and its guard test extended in the same change
- [ ] Previous release proven against the migrated database, including a signed-in request
- [ ] Backup, export and restore carry the new columns

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. Contract D, criterion 4: the migration is add-only; on a seeded database row counts and existing subject rows are unchanged, the previous release answers ready afterwards, and the three constraints refuse a duplicate external subject, a duplicate object ID and a malformed provider name.
2. The session recheck's subject column list and its guard test change in this item (spike S3: `managed-identity` fails otherwise), and a signed-in request against the previous release passes after the migration.
3. An export taken before the migration imports after it; an export taken after it carries the two columns.
4. Every database suite the change reaches is green in the supervisor's proof run (spike S3 ran 8 of 20).
5. Conformance case 25 of `scripts/tests/fixtures/identity-port/conformance-cases.md` (two people with the same provider subject: the second is refused by the unique index) runs in the identity port suite for every adapter. DG-395 left it out because it needs this item's index (DG-395 review, 2026-11-29).

## Dependencies

- DG-395

## Notes

- Draft migration and its result: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-spike-s3-subject-key-migration.md`.
- Not verified by the spike: production data (size, lock time of the table change and the index build). The item measures it on a copy before release.

## Owner decisions (2026-11-21, question round)

- Nothing but the local test database and the first-edition copy needs migrating (owner, 2026-11-21). The add-only form is kept; the proof against the previous release becomes a release rule only from version 1.0.0.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
