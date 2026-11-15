---
type: "Roadmap Item"
title: "DB suites run in the full run's order when selected"
description: "A --suite selection of the DB integration suites (as the gate passes for the suites a change reaches) runs in the full run's order, whatever order the names come in, so a suite that checks the database before a migration never runs after one that migrated it."
tags: ["roadmap", "DG-265"]
timestamp: "2026-10-27T00:29:38Z"
status: "done"
---

# DB suites run in the full run's order when selected

## Goal

A --suite selection of the DB integration suites (as the gate passes for the suites a change reaches) runs in the full run's order, whatever order the names come in, so a suite that checks the database before a migration never runs after one that migrated it.

## Why it matters

Supervisor report 2026-10-27: the gate names the reached suites sorted by file name, the runner ran them in that order, and managed-store failed its fails-closed-before-migration check after earlier suites had migrated the shared database; a gate --db run went red on order, not code.

## Milestones

- [x] The runner orders a --suite selection by the full run's order; --list prints that order; a test fails without the fix
- [x] Gates: pnpm gate --full green

## Linked research

No linked research yet.
