---
type: "Roadmap Item"
title: "Publish approval and grant add at their write targets"
description: "Approving a proposal (publish) and adding a folder grant reach the statement targets DG-342 left open: approve 115 (measured 153), grant add 47 (measured 48), both enforced in the write statement budget suite with ceilings lowered by its rule."
tags: ["roadmap", "DG-344"]
timestamp: "2026-11-12T19:39:52Z"
status: "done"
mcp: "n/a: server-internal statement cost, no new capability"
---

# Publish approval and grant add at their write targets

## Goal

Approving a proposal (publish) and adding a folder grant reach the statement targets DG-342 left open: approve 115 (measured 153), grant add 47 (measured 48), both enforced in the write statement budget suite with ceilings lowered by its rule.

## Why it matters

Approval is the slowest write in Atlas: about 153 statements at roughly 2.2 ms each in production, most of them a projection that re-reads facts per item. The owner reported write processes as slow (2026-11-12); DG-342 recorded these two routes as the remaining gap.

## Milestones

- [x] Approve at target: the approval projection reads its facts as sets (one facts batch for the whole approval, not one per item), with no access decision remembered between requests and no change to the policy evaluator, epoch or FOR SHARE read. Check: managed-write-statement-budget measures approve at or below 115 and enforces it; managed-review and publish suites stay green; a differential or deep-equal test proves the projection's answer is unchanged.
- [x] Grant add at target: grant add at or below 47, enforced. Check: the write budget suite enforces it.

## Linked research

- [RS-28](/Research/RS-28-hosted-read-path-concept/topic.md)
