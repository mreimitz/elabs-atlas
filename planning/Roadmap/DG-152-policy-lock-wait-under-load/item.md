---
type: "Roadmap Item"
title: "Policy lock waits no longer fail requests under load"
description: "Under concurrent use, no hosted request answers 503 because its transaction waited for the policy row lock, and the full hosted browser walk's 5xx sweep passes with no policy-lock failures."
tags: ["roadmap", "DG-152", "v2", "V2"]
timestamp: "2026-11-11T08:56:59Z"
status: "active"
deferred_by: "V2 parallel authoring track; fix planned at the owner's request on 2026-10-16 when DG-137, DG-138, DG-139, DG-140 and DG-143 retired with the policy-lock 503 recorded as a gap"
milestone: "V2"
release: "v2"
depends_on: []
mcp: "n/a: performance fix, no new capability"
---

# Policy lock waits no longer fail requests under load

## Goal

Under concurrent use, no hosted request answers 503 because its transaction waited for the policy row lock, and the full hosted browser walk's 5xx sweep passes with no policy-lock failures.

## Why it matters

Every managed transaction takes the single policy_state row lock (FOR SHARE for ordinary work, FOR UPDATE for a policy change such as creating a folder) and gives up after the lock timeout of about 2 s with PostgreSQL 55P03, which the server answers as 503 transaction-retry-required at stage policy-lock. Long reads holding the shared lock, such as library-list at about 2.4 s under load, make a waiting policy change time out, and reads queued behind that change time out too. The full hosted walk on main c688cf3a (2026-10-16) failed 4 of 722 checks this way (three POST /api/v1/folders and one GET /api/v1/personal), up from 1 or 2 in earlier walks; the walk retries and succeeds, but the live server's users would see the 503. The owner accepted the gap for DG-136 on 2026-10-15 and for DG-137, DG-138, DG-139, DG-140 and DG-143 on 2026-10-16, asking for this fix to be planned.

## Milestones

- [x] A database test reproduces the failure (concurrent long reads plus a folder create) and records the policy lock wait, and fails before the fix
- [x] Ordinary reads and policy changes no longer fail on the policy lock under that load; the chosen design (shorter lock holds, a narrower lock, or a bounded server-side retry) is compared against at least one alternative and recorded
- [ ] The full hosted browser walk on main passes its 5xx sweep with no policy-lock 503 in two consecutive runs
- [x] docs/managed-storage.md describes the policy lock's behaviour under contention

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
