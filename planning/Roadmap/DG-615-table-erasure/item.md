---
type: "Roadmap Item"
title: "Erasure of table answers and rows"
description: "An answer or a row can be erased for good, with its changes, link entries and entries in shown states, writing a receipt without content; a person exports and erases their own answers under My answers; an administrator erases one person's answers seeing counts only; erased data is re-erased after a backup restore from the receipts."
tags: ["roadmap", "DG-615"]
timestamp: "2026-12-20T10:30:00Z"
status: "active"
depends_on: ["DG-594"]
mcp: "in-item"
---

# Erasure of table answers and rows

## Goal

An answer or a row can be erased for good, with its changes, link entries and entries in shown states, writing a receipt without content; a person exports and erases their own answers under My answers; an administrator erases one person's answers seeing counts only; erased data is re-erased after a backup restore from the receipts.

## Why it matters

Erasure is required for answers with personal data and is Atlas's first permanent deletion. It waits for the retention decision (G-RETENTION), so [DG-594](../completed/DG-594-table-history-and-erasure/item.md) moved it here and shipped the rest (plan 2026-12-18, risk row: G-RETENTION is not decided).

## Milestones

- [ ] Blocked until G-RETENTION is decided: erase an answer or row for good with its changes, link entries and shown-state entries, writing a receipt without content
- [x] Any path that deletes a private answer keeps the `"@private": true` mark on the `before` side of its change (DG-594 log, product call 1), or erases the changes too, so a table restore never adds the answer back; a DB test shows it
- [ ] My answers lets a person export and erase their own answers
- [ ] An administrator can erase one person's answers seeing counts only
- [ ] Erased data in backups is re-erased after a restore from the receipts
- [ ] MCP table erase, documented in docs/managed-mcp.md with the contract version raised; the served skill's references/tables.md gains erasure

## Open conditions before switch-on

Erasure stays off (`ATLAS_TABLE_ERASURE`) until each of these holds, besides G-RETENTION:

- A row's entries in shown states are erased with the row (DG-588 log, 2026-12-20). Row comments, with their pictures, are erased with the row since slice S4 (migration 166).
- Every route that erases goes through the table row services' rights check (`write`), never `eraseRows` directly (S2 review, orchestrator).

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md)
