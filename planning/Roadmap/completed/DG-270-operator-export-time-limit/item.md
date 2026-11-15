---
type: "Roadmap Item"
title: "Operator export overall time limit"
description: "An operator export (preview or apply, with or without history) stops as a whole after a fixed overall time limit, records no receipt, returns no bytes and writes no file, and the command line says plainly that it ran out of time and how to export a smaller part."
tags: ["roadmap", "DG-270"]
timestamp: "2026-11-02T01:06:59Z"
status: "done"
---

# Operator export overall time limit

## Goal

An operator export (preview or apply, with or without history) stops as a whole after a fixed overall time limit, records no receipt, returns no bytes and writes no file, and the command line says plainly that it ran out of time and how to export a smaller part.

## Why it matters

Since DG-74 an operator export has no overall time limit: a very large export can run for as long as its run limits allow. Proposed limit: 15 minutes, the decided eligibility re-check window (G-REVOCATION), so an export never runs longer than the window in which a person who lost eligibility may still be treated as eligible. Parked by the owner on 2026-10-27 (relayed by the supervisor session) while DG-74 retired; a working version with unit and database tests is kept unmerged as commit cf6a0b58 on branch wp/DG-74-export (`exportDeadline` in the operator export services; the command-line message was not in it).

## Owner decision (2026-11-01)

The overall limit is 15 minutes, matching the G-REVOCATION eligibility re-check window. An operator may only shorten it for one run, never lengthen it: a longer limit is refused with a clear message rather than clamped (decided by the owner on 2026-11-01, relayed by the supervisor session).

## Milestones

- [x] Owner confirms the limit (proposed: 15 minutes, matching the G-REVOCATION eligibility re-check window) and whether an operator may only shorten it
- [x] Preview and apply fail as a whole with deadline-exceeded when the limit passes, including inside the receipt transaction, which then rolls back: a database test shows no receipt and no returned bytes
- [x] The export command prints a plain out-of-time message and writes no output directory, with a unit test

## Linked research

No linked research yet.
