---
type: "Roadmap Item"
title: "Erasure of table answers and rows"
description: "An answer or a row can be erased for good, with its changes, link entries and entries in shown states, writing a receipt without content; a person exports and erases their own answers under My answers; an administrator erases one person's answers seeing counts only; erased data is re-erased after a backup restore from the receipts."
tags: ["roadmap", "DG-615"]
timestamp: "2026-12-20T12:59:12Z"
status: "done"
depends_on: ["DG-594"]
mcp: "in-item"
---

# Erasure of table answers and rows

## Goal

An answer or a row can be erased for good, with its changes, link entries and entries in shown states, writing a receipt without content; a person exports and erases their own answers under My answers; an administrator erases one person's answers seeing counts only; erased data is re-erased after a backup restore from the receipts.

## Why it matters

Erasure is required for answers with personal data and is Atlas's first permanent deletion. It waits for the retention decision (G-RETENTION), so [DG-594](../DG-594-table-history-and-erasure/item.md) moved it here and shipped the rest (plan 2026-12-18, risk row: G-RETENTION is not decided).

## Milestones

- [x] Erase an answer or row for good with its changes, link entries and comments, writing a receipt without content: built and switched off (slices S2 and S4). Using it waits for the retention decision (G-RETENTION) and the owner's switch-on, moved to [DG-456](../../DG-456-pilot-acceptance/item.md) with the open conditions below; erasing shown-state entries with the row is [DG-588](../../DG-588-table-publishing/item.md)'s, recorded in its log, since shown states do not exist yet
- [x] Any path that deletes a private answer keeps the `"@private": true` mark on the `before` side of its change (DG-594 log, product call 1), or erases the changes too, so a table restore never adds the answer back; a DB test shows it
- [x] My answers lets a person export and erase their own answers
- [x] An administrator can erase one person's answers seeing counts only
- [x] Erased data in backups is re-erased after a restore from the receipts
- [x] MCP table erase, documented in docs/managed-mcp.md with the contract version raised; the served skill's references/tables.md gains erasure

## Open conditions before switch-on

Erasure stays off (`ATLAS_TABLE_ERASURE`) until each of these holds, besides G-RETENTION:

- A row's entries in shown states are erased with the row (DG-588 log, 2026-12-20). Row comments, with their pictures, are erased with the row since slice S4 (migration 166).
- Every route that erases goes through the table row services, never `eraseRows` directly (S2 review, orchestrator), by one of three ways in, each with its own rights check: erasing rows, through `write` (`table.rows.write`); erasing one's own answers, through `eraseMyAnswers` (the table is one the person may open now and the row is their own form answer, decided in the erase's statement); an administrator erasing one person's answers, through `eraseUserAnswers` (`admin.user.answers.erase`, Trash included). The erasure call-site test pins these.
- A person sees and erases their answers in a table they cannot open (or can no longer open), through the form's own fields (DG-590), or the owner accepts that an administrator erases those on request (review F2, 2026-12-20).

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md)
