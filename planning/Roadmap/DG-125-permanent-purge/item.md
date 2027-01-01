---
type: "Roadmap Item"
title: "Permanent purge under approved retention"
description: "Once the retention periods are decided (G-RETENTION, with G-OPS for named operators), record them in docs/managed-data-handling.md and implement configurable permanent purge of trashed content, accounting for derivative records, pinned assets, legal holds if required and retained backups."
tags: ["roadmap", "DG-125", "internal-v1", "azure-internal", "M3", "P0"]
timestamp: "2026-12-02T09:00:00Z"
status: "active"
depends_on: ["DG-65"]
mcp: "excluded: admin operations are not offered over MCP (owner 2026-11-08)"
milestone: "Alongside"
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

## Progress (2026-12-02)

Owner decision 2026-12-01: build the purge switched off. It never runs without a configured retention period, and no period may be set until gate G-RETENTION records one.

- Built: milestones 2 and 3 (the operator purge command, the database unlock for purge runs only, and the boundary, unit and database tests), rebased onto `main` 531a5d42 on branch `wp/DG-125`.
- Migration number: `124-trash-purge.sql`, after [DG-493](../completed/DG-493-home-pins/item.md)'s 123. The number is a placeholder until landing; if another item lands a 124 first, rename again and update the supported schema version and every reference.
- MCP: excluded by the owner on 2026-11-08 (admin operations are not offered over MCP); no HTTP route and no tool.
- Left: milestone 1 (retention periods and named operators, after the G-RETENTION and G-OPS owner decisions); adding the purge command to the operations image once a period is set. The item stays `active` until then.

## Milestones

- [ ] Retention periods and named operators recorded in docs/managed-data-handling.md (after the G-RETENTION and G-OPS owner decisions)
- [x] Configurable purge with controlled-clock boundary tests; no purge runs while the policy is unset
- [x] Purge never removes an asset or revision needed by a retained document or recoverable backup

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
