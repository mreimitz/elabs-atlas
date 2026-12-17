---
type: "Roadmap Item"
title: "Backup restore covers every content kind"
description: "The nightly backup and the operator restore tool carry every kind of content an installation holds, with the full review history, and a failed restore test raises an alert, so a recovery loses nothing a person saved."
tags: ["roadmap", "DG-572"]
timestamp: "2026-12-07T23:32:03Z"
status: "active"
mcp: "n/a: operations tooling, no hosted capability"
---

# Backup restore covers every content kind

## Goal

The nightly backup and the operator restore tool carry every kind of content an installation holds, with the full review history, and a failed restore test raises an alert, so a recovery loses nothing a person saved.

## Why it matters

DG-80 delivered backups, a restore tool and a restore job for documents and their revisions; the review history export, restoring blocks, images, comments, tags, publications, proposals, folder requests and theme artwork, and the recovery-test alert were left open when it retired (lead decision 2026-12-06 under the owner's delegation of 2026-12-06). DG-81 holds the alert's runbook text.

## Milestones

- [ ] Full review-history export in the backup
- [ ] A restore tool covering blocks, images, comments, tags, publications, proposals, folder requests and theme artwork
- [ ] Restore and import of charts, stories and whiteboards, including an owned chart's parent link
- [ ] The recovery-test alert from DG-81: a missed or failed restore test alerts the named recipients

## Linked research

No linked research yet.

## Log

- 2026-12-07: Took over the restore and import of charts, stories and whiteboards, including an owned chart's parent link, from [DG-574](/Roadmap/completed/DG-574-chart-owned-by-parent/item.md) (repo lead decision). DG-574 keeps the link in the backup and the operator export.
- 2026-12-17: Plan, approved by the repo lead. Parts land one by one, in this order:
  - **A, register.** `server/managed/backup-coverage.mjs` names every content kind and every database table, with a written reason for each thing left out. Passes when `scripts/tests/backup-coverage.test.mjs` fails for a new kind, a new table or a new column without an entry.
  - **C1, text of all kinds.** Passes when the database test restores each of the 13 kinds, a chart comes back on its own document, story or whiteboard, and a private draft or anything from a Personal area is readable by nobody but the person it belonged to.
  - **B, review history.** Earlier publications, closed proposals and decided folder requests, with the exact bytes they refer to. Passes when a backup of an installation with review history holds each of them, unchanged history is not written again, and an older backup still restores and says what it lacks. The sizes go in this log.
  - **C2, images, blocks, tags, comments and theme artwork; C3, publications, proposals and folder requests.** Passes when each comes back with its original people and dates, a restore never counts as a new approval, and an open proposal comes back open.
  - **D, alert.** Passes when a missed or failed restore test fires the alert in its test.
- 2026-12-17: Product calls. Earlier saved versions that were never published or proposed stay out of the nightly backup: the owner decided on 2026-10-05 that it writes the current version of each document, and PostgreSQL's own recovery covers the rest. Access grants and folder owners stay out (owner decision 2026-11-24), and so do profiles: a person's name comes from the sign-in record. The tool still works on a running server and never overwrites.
