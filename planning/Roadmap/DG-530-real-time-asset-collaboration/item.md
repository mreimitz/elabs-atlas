---
type: "Roadmap Item"
title: "Real-time collaboration across Atlas assets"
description: "Let authorized people and their assistants edit the same Atlas asset draft simultaneously. Cover every editable managed asset kind, including Whiteboards, with the native editing operations of each kind. This item is the parent of the live-editing track."
tags: ["roadmap", "DG-530"]
timestamp: "2026-12-31T15:22:21Z"
status: "active"
milestone: "R2-C"
mcp: "in-item"
---

# Real-time collaboration across Atlas assets

## Goal

Let authorized people and their assistants edit the same Atlas asset draft simultaneously. Cover every editable managed asset kind, including Whiteboards, with the native editing operations of each kind. This item is the parent of the live-editing track.

## Why it matters

Teams can work on the same draft without handing off the editor lock or losing concurrent changes. Consistent access, history and publishing rules make the experience predictable across Atlas.

## Scope

The work is done in the items of the [delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md); this item is done when all of them are.

How it is built was decided by the owner on 2026-12-31 in 21 decisions, recorded with the options that were weighed in the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 1. In short:

- The source text stays the truth. Typed text is merged by Yjs with the server as the only relay (D1); edits to objects and fields are commands the server runs in order (D10).
- Assistants that write over MCP take part from the first release, with rules of their own (D3, D4, D11, D12).
- The first release makes documents live completely; then the kinds with objects, each completely; then the field pages and every remaining kind (D15). A view that is not live yet stays one editor at a time (D16). Live work on a view starts once that editor's own item has landed (D17).
- Proven for about 500 people online and 100 editing at once on 2 to 4 replicas (D19), with Redis required in every installation (D20) and rules set per folder (D21).
- Nothing is built before the spikes have run and the contract is written from their numbers.

No longer applies:

- The start gate of 2026-12-20, which made milestone 2 wait for the change stream in production. Live editing has a stream of its own (D2).
- Server-ordered operations for typed text, and the eight slices of the [December build plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-20-collaboration-service-build-plan.md). That plan is not to be built from.

Kept: the managed kind registry as the coverage checklist; the existing draft, permission and publication boundaries; readers see checkpoints only; approval into a draft with other active editors stays refused (owner decision 2026-12-20). The [lock and presence model](/Roadmap/completed/DG-204-draft-lock-presence/item.md) stays for every view that is not live yet and is removed with the last one. The first Whiteboard release has its own single-editor acceptance criteria and can ship independently. Workshop features such as timers, voting and breakout activities require separate product scope.

## Milestones

- [x] Inventory the managed asset kinds and every editable surface. Define shared draft admission, presence, sync, conflict and publication rules. Compare synchronization approaches on a text-first editor and an object-based editor before choosing a shared contract.
- [ ] Proof before contract: the lock counters ([DG-653](/Roadmap/DG-653-draft-lock-counters/item.md)), the four spikes ([DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md), [DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md), [DG-657](/Roadmap/DG-657-live-spike-assistant/item.md), [DG-658](/Roadmap/DG-658-live-spike-load/item.md)) and the contract with its work packages ([DG-659](/Roadmap/DG-659-live-editing-contract/item.md)), with the owner's go
- [ ] The platform runs on more than one replica, with Redis ([DG-654](/Roadmap/DG-654-redis-and-shared-limits/item.md))
- [ ] Documents are live for people and assistants ([DG-660](/Roadmap/DG-660-live-documents/item.md))
- [ ] Diagrams and components, charts, stories and whiteboards are live ([DG-661](/Roadmap/DG-661-live-object-kinds/item.md))
- [ ] Every remaining kind is live, the lock is removed, and a new kind cannot ship without live editing ([DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md))
- [ ] Work done offline for hours merges on return ([DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md))

## Acceptance

- Exercise two authorized editors on each supported managed kind using its normal
  edit route. Both clients converge on the shared draft after independent changes.
  Concurrent changes to the same target follow the documented conflict rules with
  a visible recovery path for displaced edits.
- Disconnect and reconnect one editor with pending changes, retry a committed edit,
  and revoke another participant's access during the same draft. Check final content
  and revision attribution, access enforcement, and absence of lost or duplicated
  operations. Run with a real browser and managed persistence.
- Save a checkpoint and reopen it through history. Verify that read-only and
  approved views continue to resolve according to existing policies and that
  publication uses the ordinary review and approval flow.
- Exercise existing MCP writes during an active draft. Any admitted edit uses the
  shared concurrency rules. Refused edits return a documented, recoverable result.
  Verify negotiated versions, retry behavior and managed contract coverage.
- At the size of owner decision D19, on three replicas, the marks of [DG-658](/Roadmap/DG-658-live-spike-load/item.md) hold
  against the built feature.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), [gap review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-market-gaps.md), [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html)
- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
