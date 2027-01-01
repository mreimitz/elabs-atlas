---
type: "Roadmap Item"
title: "Long offline editing of shared drafts"
description: "Let an editor keep working on a shared Atlas draft while offline for hours, queue those edits, and merge them into the shared draft on return without losing or duplicating any edit."
tags: ["roadmap", "DG-627"]
timestamp: "2026-12-31T15:22:21Z"
status: "planned"
milestone: "R2-C"
depends_on: ["DG-660"]
mcp: "in-item"
---

# Long offline editing of shared drafts

## Goal

Let an editor keep working on a shared Atlas draft while offline for hours, queue those edits, and merge them into the shared draft on return without losing or duplicating any edit.

## Why it matters

Live editing ([DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md)) covers short outages by itself. With Yjs for typed text (owner decision D1 of 2026-12-31) and a draft's live state kept for 30 days after the last person left (D7), text written offline merges without a question as long as that live state still exists. What remains is here: keeping the work safely on the person's computer, the return after the live state has ended, and object edits made while offline.

## Milestones

- [ ] A durable local copy of a live draft in the browser, bounded in size, that survives a reload and a restart, and is cleared on sign-out and when access is lost. Proof: browser test
- [ ] Return while the live state exists: typed text merges with no question, on both sides. Proof: a real browser offline for eight hours against managed persistence, with edits on both sides; the final text holds every edit once
- [ ] Return after the live state has ended: the person's work is merged as text with the merges Atlas has, and today's "Keep mine / Use theirs" appears only for a real overlap. Proof: the same browser test with the live state ended in between
- [ ] Object edits made offline follow the rule of [DG-661](/Roadmap/DG-661-live-object-kinds/item.md): replayed only if the object has not changed since; otherwise the person gets "Changed by X" with their own version to put back. Proof: browser test per object kind that is live
- [ ] A person who lost access while offline merges nothing, and their local work stays downloadable on their computer. Proof: browser test with access removed in between
- [ ] The document bar shows the state once: "Offline: your changes are kept on this computer", then what was merged on return

## Scope

In: the above, for every kind that is live when this item is built.

Out: editing a draft that was never opened on that computer; offline work for assistants (an assistant has no offline state).

**Size:** M: one to two weeks.

**Needs:** [DG-660](/Roadmap/DG-660-live-documents/item.md) Live documents. Object kinds are covered as [DG-661](/Roadmap/DG-661-live-object-kinds/item.md) lands; this item does not wait for it.

**Needed by:** nothing; it is the last milestone of [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md).

## MCP

The return after an ended live state uses the same merge a whole-text write over MCP gets in [DG-660](/Roadmap/DG-660-live-documents/item.md). If this item adds a route of its own, it reaches MCP here, with its row in `docs/managed-mcp.md`.

## Test / gate

`pnpm gate`, the database suites the change reaches, and its walk step with `--only`. The eight-hour run is done once, at the end.

## For the coding agent

- Build from the contract of [DG-659](/Roadmap/DG-659-live-editing-contract/item.md). The comparison this item once asked for, a CRDT against a longer operation log, is answered by owner decisions D1 and D7.
- Nothing is merged for a person the server no longer lets in; check on the server, at the moment of return.
- Follow `.claude/CLAUDE.md`: list the checks with time estimates first, one squash commit, READY to the supervisor.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md) sections 1 and 3, [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md) section 3.1
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
