---
type: "Roadmap Item"
title: "Table edits at 1,000 a second"
description: "A table keeps 1,000 single-cell edits a second on the reference machine (16 browser sessions, database limited to 2 CPUs), with no edit answered 503 at first try, by halving the database CPU each edit spends (about 4 ms measured, 2 ms needed)."
tags: ["roadmap", "DG-602"]
timestamp: "2026-12-20T07:06:21Z"
status: "done"
depends_on: ["DG-584"]
mcp: "n/a: speed only; the table tool and API keep their contract"
---

# Table edits at 1,000 a second

## Goal

A table keeps 1,000 single-cell edits a second on the reference machine (16 browser sessions, database limited to 2 CPUs), with no edit answered 503 at first try, by halving the database CPU each edit spends (about 4 ms measured, 2 ms needed).

## Why it matters

DG-584 kept about 503 edits a second after three speedups; the owner accepted that on 2026-12-19 and moved the 1,000 goal here (docs/findings/2026-12-19-table-api-edit-rate.md). Busy shared tables need the headroom.

## Milestones

- [x] Profile where an edit's database CPU goes (statements, row lock, change record, sharing check) on main after DG-584
- [x] Cut the per-edit database CPU to about 2 ms without loosening any rights check or the version check
- [x] Re-run the DG-584 edit-rate measurement and keep about 750 single-cell edits a second on one table (owner decision 2026-12-20, lowered from 1,000), recorded as a finding

## Linked research

No linked research yet.
