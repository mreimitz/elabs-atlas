---
type: "Roadmap Item"
title: "Count how often the draft lock gets in the way"
description: "Atlas counts, per asset kind and day, how often the one-editor draft lock blocks or interrupts work, so the live-editing build is judged against a measured baseline."
tags: ["roadmap", "DG-653"]
timestamp: "2026-12-31T15:19:11Z"
status: "planned"
milestone: "Now"
mcp: "in-item"
---

# Count how often the draft lock gets in the way

## Goal

Atlas counts, per asset kind and day, how often the one-editor draft lock blocks or interrupts work, so the live-editing build is judged against a measured baseline.

## Why it matters

Owner decision D18 of 2026-12-31 ([plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 1): the live-editing plan had no evidence of how often the lock hurts and no number to say it worked. The counters are added now and read when the spikes end; [DG-659](/Roadmap/DG-659-live-editing-contract/item.md) sets the success target from them, and they are read again after each live release.

## Milestones

- [ ] The server counts these events per asset kind and UTC day, with no person and no document recorded: a take-over request (`POST /api/v1/documents/{documentId}/lock/takeover-request`), a request answered with no (`…/lock/answer`), a take-over (`…/lock/takeover`), a write refused with `locked` (`refuseLockedRevision` in `server/managed/lock-services.mjs`) split into browser and MCP, and a save that ends in the save conflict (409 or 412 under `If-Match`). Proof: database suite; each event raises exactly its counter, and a refused write still changes nothing
- [ ] The daily rollup carries the counters and stays safe to repeat, like every daily job (`server/managed/stats-rollup.mjs`). Proof: database suite; the rollup run twice for one day gives the same rows
- [ ] Administrators read them on the Statistics page by kind and period, and in the existing statistics download (`GET /api/v1/admin/statistics`). Proof: walk step on the Statistics page
- [ ] Over MCP an administrator reads the same numbers where the statistics read is offered; row in `docs/managed-mcp.md`, contract version raised. If the administrator statistics are excluded from MCP, the contract records that exclusion instead. Proof: database suite over MCP
- [ ] `docs/managed-runbooks.md` says how to read the baseline: which numbers, over which period (at least 14 days), and how to compare them after a live release

## Scope

In: the counters, their rollup, and where administrators read them.

Out: any change to the lock; counts per person or per document (the counters must not become a record of who worked where); alerts.

**Size:** S: under one week.

**Needs:** nothing. It can start now.

**Needed by:** [DG-659](/Roadmap/DG-659-live-editing-contract/item.md), for the baseline and the success target. Reading the numbers on the live server is an owner step; when this item retires, that step is listed in [DG-456](/Roadmap/DG-456-pilot-acceptance/item.md).

## MCP

The administrator statistics read gains the counters, or the contract records the exclusion.

## Test / gate

`pnpm gate`, the database suites for statistics and the lock that the change reaches (`pnpm gate --db`), and the walk step for the Statistics page. Builders run only the test files they wrote or changed.

## For the coding agent

- A counter must never fail a request: if it cannot be written, log it and answer as before.
- Add tables or columns in a new migration; rename nothing that exists.
- Count where the event is decided on the server, not in the browser.
- Follow `.claude/CLAUDE.md`: list the checks with time estimates first, one squash commit, READY to the supervisor.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md), in particular the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), sections 1 (D18) and 5
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
