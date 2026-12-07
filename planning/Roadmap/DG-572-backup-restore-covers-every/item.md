---
type: "Roadmap Item"
title: "Backup restore covers every content kind"
description: "The nightly backup and the operator restore tool carry every kind of content an installation holds, with the full review history, and a failed restore test raises an alert, so a recovery loses nothing a person saved."
tags: ["roadmap", "DG-572"]
timestamp: "2026-12-07T23:32:03Z"
status: "planned"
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
