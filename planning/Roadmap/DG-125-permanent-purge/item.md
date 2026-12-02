---
type: "Roadmap Item"
title: "Permanent purge under approved retention"
description: "Once the retention periods are decided (G-RETENTION, with G-OPS for named operators), record them in docs/managed-data-handling.md and implement configurable permanent purge of trashed content, accounting for derivative records, pinned assets, legal holds if required and retained backups."
tags: ["roadmap", "DG-125", "internal-v1", "azure-internal", "M3", "P0"]
timestamp: "2026-12-02T04:58:14Z"
status: "planned"
depends_on: ["DG-65"]
mcp: "excluded: admin operations are not offered over MCP (owner 2026-11-08)"
milestone: "M3"
priority: "P0"
release: "internal-v1"
track: "azure-internal"
---

# Permanent purge under approved retention

## Goal

Once the retention periods are decided (G-RETENTION, with G-OPS for named operators), record them in docs/managed-data-handling.md and implement configurable permanent purge of trashed content, accounting for derivative records, pinned assets, legal holds if required and retained backups.

## Why it matters

Trash, restore and deny-purge shipped in DG-65; nothing is ever permanently deleted until the retention decision exists. Split out of DG-65 by owner decision on 2026-10-10 so the blocker is visible on its own.

## Amendment (2026-10-10): Personal, Shared and Public areas

Per the [areas plan](../plans/2026-10-10-personal-shared-public-areas-plan.md): the Public root, its fixed children and the fixed Personal children carry a database-guarded slot ([DG-126](../completed/DG-126-public-area-personal-folders/item.md)) and can never be deleted or purged; purge skips them rather than failing. Trash moves to the final sidebar section above the account footer ([DG-127](../completed/DG-127-sidebar-personal-shared-public/item.md)), a UI change only.

## Progress (2026-12-01)

Owner decision 2026-12-01: build the purge switched off. It never runs without a configured retention period, and no period may be set until gate G-RETENTION records one. Status stays `planned` on `main` because none of the code is on `main` yet.

- Built, parked, not on `main`: milestones 2 and 3 (the operator purge command, the database unlock for purge runs only, and the boundary, unit and database tests) at commit `d8db1fb2` on branch `wp/DG-125`, based on `d0c28209`. Its own `item.md` and `log.md` there record the design, the `file_import_jobs` finding and the operations-image follow-up.
- Migration number: the branch carries it as `123-trash-purge.sql`. [DG-493](../completed/DG-493-home-pins/item.md) takes 123, so this item takes **124**, renamed only on a `main` that already holds DG-493's migration 123.
- Left: milestone 1 (retention periods and named operators, after the G-RETENTION and G-OPS owner decisions); the official database suite run after the rename; landing; adding the purge command to the operations image once a period is set.
- Next concrete step, once DG-493 has landed: rebase `wp/DG-125` onto `main`, `git mv` the migration to `124-trash-purge.sql`, set the supported schema version to 124 and update every "123" reference, rerun the migration inventory and order unit tests, run `node scripts/test-managed-db.mjs --suite managed-trash-purge` once (Bash timeout 600 s), then send READY.

## Milestones

- [ ] Retention periods and named operators recorded in docs/managed-data-handling.md (after the G-RETENTION and G-OPS owner decisions)
- [ ] Configurable purge with controlled-clock boundary tests; no purge runs while the policy is unset
- [ ] Purge never removes an asset or revision needed by a retained document or recoverable backup

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
