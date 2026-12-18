---
type: "Roadmap Item"
title: "Sharing changes get their turn under load"
description: "A change to who may open something succeeds within two seconds while other people keep saving, at 60 saves a second and while everyone types without pause."
tags: ["roadmap", "DG-582"]
timestamp: "2026-12-18T16:00:27Z"
status: "active"
mcp: "n/a: performance and reliability fix, no new capability"
---

# Sharing changes get their turn under load

## Goal

A change to who may open something succeeds within two seconds while other people keep saving, at 60 saves a second and while everyone types without pause.

## Why it matters

Every hosted transaction holds the single policy row in shared mode, and a sharing or folder change needs it alone. New transactions join the shared lock while the change still waits, so under steady load the change never gets its turn. Measured on 2026-12-17 at commit c82d733f84 through the real store, with the three attempts of DG-152 in place: at 20 edits a second 2 of 6 sharing changes were refused, at 30 all of them. DG-152 covered single long reads, not a steady stream. User tables (RS-45) will create many more small writes, so this comes before them.

## Milestones

- [x] A database test keeps a steady stream of saves running, changes a folder's sharing meanwhile, and fails before the fix at 30 saves a second
- [x] At least two designs are measured and the choice is recorded, among them a fair queue in which a waiting change is served before later transactions
- [x] At 60 saves a second with two server processes (one process at 40, the most it sustains; owner decision 2026-12-18) and while 20 people type without pause on one and on two processes, 20 of 20 sharing changes succeed, the slowest within two seconds
- [x] A removed right or a revoked session is still refused on the very next request, proven by a test that fails when the check is taken out
- [x] A save takes no more database round trips than before, or the added cost is measured and accepted by the owner
- [x] docs/managed-storage.md describes the new behaviour under contention

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md)

## Log

- 2026-12-17: Created on the owner's decision to repair this before user tables.
  - Where: `server/managed/postgres.mjs`, stage `policy-lock`. Every transaction reads `policy_state` `FOR SHARE`, a policy change `FOR UPDATE`. PostgreSQL lets new shared holders join while the change waits.
  - Evidence: [study 2](/Research/RS-45-user-tables/notes/2026-12-17-study-2-scale.md), section 4, with the [script](/Research/RS-45-user-tables/notes/evidence/2-scale-atlas-path.mjs). Two shared cores, 2.2 ms added per round trip.
  - Why the three attempts of DG-152 do not help: each attempt starts again behind a lock that is never free.
  - Designs to compare, none tried yet: (a) a fair queue in front of the policy row, for example an advisory lock that a change takes alone and everyone else passes through; (b) ordinary saves decide without the shared lock and recheck the policy epoch, the session and its version in the statement that writes. (a) is smaller. (b) also serves the row edits of user tables, but touches every write path.
