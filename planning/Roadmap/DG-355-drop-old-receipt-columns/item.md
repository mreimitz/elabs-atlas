---
type: "Roadmap Item"
title: "Open-source split: drop the organization-named receipt columns"
description: "The three catalog receipt columns that carry an organization's name, and the trigger that mirrors them to their neutral twins, leave the database once no server revision that reads them can serve."
tags: ["roadmap", "DG-355"]
timestamp: "2026-11-14T04:21:36Z"
status: "planned"
mcp: "n/a: database cleanup, no hosted capability"
---

# Open-source split: drop the organization-named receipt columns

## Goal

The three catalog receipt columns that carry an organization's name, and the trigger that mirrors them to their neutral twins, leave the database once no server revision that reads them can serve.

## Why it matters

DG-354 added neutral receipt columns beside the old ones (migration 093) instead of renaming, so a rollout could fall back to the previous revision. The old columns and the trigger are dead weight after that window and keep an organization name in the live schema.

## Milestones

- [ ] Confirm on production that every serving revision is at schema version 93 or later and reads only the neutral columns
- [ ] A new migration drops the mirror trigger and the three old columns; migration 093 and the earlier files stay byte-identical
- [ ] The forbidden-word guard exempts the new migration by hash if it must name the old columns; reword the rollout note carried from 093 (the readiness check requires the exact schema version, so the previous revision reports unhealthy after migrating)
- [ ] Acceptance check: the receipts DB suites pass on the migrated schema; hosted catalog store behaves as before

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
