---
type: "Roadmap Item"
title: "Heading ids on publication copies"
description: "A folder publication's copies and a single document's approval into Public store every id-less Markdown heading with a {#id}, as saves do since DG-317 and DG-408, with the folder publication's snapshot hash covering the stored bytes."
tags: ["roadmap", "DG-425"]
timestamp: "2026-11-22T22:18:28Z"
status: "active"
mcp: "n/a: server writes stay inside existing calls, no new capability"
---

# Heading ids on publication copies

## Goal

A folder publication's copies and a single document's approval into Public store every id-less Markdown heading with a {#id}, as saves do since DG-317 and DG-408, with the folder publication's snapshot hash covering the stored bytes.

## Why it matters

DG-408 found that migration 084's check_folder_publication_outcome trigger requires each copy's publication content_hash to equal the snapshot item's exact bytes, so adding ids at copy time failed approval with 23514. Heads stored before DG-317 still publish without ids, so readers of those publications cannot comment on their sections.

## Milestones

- [ ] Ids are added inside the snapshot (deterministic, seeded through addMissingHeadingIds' randomId, so the twice-run plan agrees), the copy's head ids given back, within the statement-cost limits; a DB test that fails without the wiring
- [x] Single-document approvals into Public moved to DG-434 (implementer default 2026-11-22: they need a migration that widens migration 072's approval-integrity check; see log.md)
- [ ] Gates: pnpm gate and the DB suites the change reaches (managed-folder-publications, the approval suites)

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
