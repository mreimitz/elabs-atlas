---
type: "Roadmap"
title: "Live editing: delivery order, dependencies and proof before build"
description: "Delivery order of DG-653 to DG-662 with DG-530 as their parent and DG-627 rewritten: lock counters, Redis and more than one replica, four spikes, the contract with its work packages, then live documents, the kinds with objects, the field pages and every remaining kind, and long offline. Nothing is shipped; nothing is built before the spikes and the contract."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T17:40:00Z"
status: "planned"
---

# Live editing

**Place in the order (owner decisions 2027-01-01):** Round 2, lane C, after governed reuse. DG-653 starts in "Now", because its counters need weeks of use. DG-660 waits for DG-665 of the people parts. See the [implementation plan](2027-01-01-implementation-plan.md).

The owner asked on 2026-12-31 for the roadmap items of the live-editing plan. Nothing here is shipped; every new item is `planned`, and [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md) stays `active` as their parent.

Research: [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md), above all the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md) with the owner's 21 decisions, the [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), the [market gap review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-market-gaps.md) and the [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html).

## Delivery order

| Level | Item | Needs | What it delivers | MCP | Size |
| --- | --- | --- | --- | --- | --- |
| 0 | [DG-653](/Roadmap/DG-653-draft-lock-counters/item.md) Lock counters | none | How often the lock gets in the way, per kind and day; the baseline | in-item | S |
| 0 | [DG-654](/Roadmap/DG-654-redis-and-shared-limits/item.md) Redis and more than one replica | none; the owner's choice of server first | Redis in every installation, limits counted once, the app proven on three replicas | n/a | L |
| 0 | [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md) Spike A: live text between replicas | none | Whether the engine holds, and which relay to build | n/a | M |
| 0 | [DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md) Spike B: the visual editor bridge | none | Bridge, or one person per paragraph | n/a | M |
| 1 | [DG-657](/Roadmap/DG-657-live-spike-assistant/item.md) Spike C: an assistant in a live draft | DG-655 | Whether the rules for assistants hold | n/a | M |
| 1 | [DG-658](/Roadmap/DG-658-live-spike-load/item.md) Spike D: load | DG-655 | Whether it holds at 500 online and 100 editing, and where it breaks | n/a | M |
| 2 | [DG-659](/Roadmap/DG-659-live-editing-contract/item.md) Contract, mockups, work packages | DG-653, DG-655 to DG-658 | What implementers build from; the phases split into one-worktree items | n/a | M |
| 3 | [DG-660](/Roadmap/DG-660-live-documents/item.md) Live documents | DG-654, DG-659, DG-664, DG-665 | Documents live for people and assistants; the lock gone for documents | in-item | L |
| 4 | [DG-661](/Roadmap/DG-661-live-object-kinds/item.md) Diagrams, charts, stories, whiteboards | DG-660, DG-164; the whiteboard also DG-532 | Each of these kinds live completely | in-item | L |
| 4 | [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md) Long offline | DG-660 | Work done offline for hours merges on return | in-item | M |
| 5 | [DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md) Field pages and the remaining kinds | DG-661 | Every kind live; the lock removed; the rule for new kinds enforced | in-item | L |

```text
DG-653 ------------------+
DG-655 -+-> DG-657 ------+
        +-> DG-658 ------+-> DG-659 -+
DG-656 ------------------+           +-> DG-660 -+-> DG-661 -> DG-662
DG-654 ------------------------------+           +-> DG-627
                              DG-164 ------------^ (into DG-661)
```

DG-653, DG-654, DG-655 and DG-656 can start now and run in parallel. DG-660 also needs the face and the card of the [people plan](2026-12-31-people-parts-plan.md) (DG-664, DG-665), which run beside the spikes. DG-657 and DG-658 run in parallel after DG-655.

## Why this order

- **Proof before contract.** Every number in the plan is a target. Two spikes can overturn it: the visual editor bridge (DG-656) and the load test (DG-658).
- **Counters first** (owner decision D18): they run while the spikes do, so the contract can name a success target.
- **The platform before live editing at size** (D19, D20): the app runs on one replica today because its limits are counted per process. DG-654 changes that for all of Atlas, not only for live editing.
- **Documents first, completely** (D15): the first release must help where people work, in the visual editor, and not only people who edit source text.
- **Each kind completely** (D16): a kind is released when all its views are live. Until then a view that is not live keeps one editor at a time.
- **After each editor** (D17): the diagram canvas waits for DG-164, the whiteboard for DG-532 and its editing items.

## Where the decisions land

| Decisions | Item |
| --- | --- |
| D1 Yjs, D2 a stream of its own, D6 requests and events, D7 30 days | tested in DG-655, fixed in DG-659 |
| D5 two people in one paragraph, D9 the paragraph first | DG-656, then DG-660 |
| D3 assistants in the first release, D4 the typing zone, D11 pause, D12 the asset's setting | DG-657, then DG-660 |
| D18 evidence | DG-653 |
| D19 the size, D20 Redis required | DG-654, DG-658 |
| D13 one's own cursor, D14 follow, D15 documents first, D16 lock per view, D21 folder rules | DG-660 |
| D10 "Changed by X" for object edits | DG-661 |
| D17 after each editor | the needs of DG-661 |
| D8 the earlier order | replaced by D15 |

## Owner steps

- Choose the Redis server the templates name (first milestone of DG-654).
- Say yes to changing PRODUCT.md: policy N4 and the Hosting row (DG-654).
- Go, or change course, after the spikes (first milestone of DG-659).
- Answer the six choices the prototype still assumes (DG-659).
- Read the lock counters on the live server; listed in [DG-456](/Roadmap/DG-456-pilot-acceptance/item.md) when DG-653 retires.
- The order of kinds inside DG-661 is a proposal that has not been asked.

## Still open

The plan's section 5 lists what has only a proposed fix: everyone leaves while the text is invalid, an update that claims another author, authorship without a keystroke log, editing alone, purge and export. Each is closed with a rule in DG-659.

## Mockups

The [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html) covers all 16 kinds, people and assistants, light and dark. It does not yet show decisions D11 to D21; DG-659 brings it up to date and gives each build item its pictures.

## Size

Rough estimates, not commitments: the four spikes about one to two weeks each, in two parallel pairs; the contract one to two weeks; live documents eight to ten weeks; the kinds with objects five to six; the rest three to four. On the critical path that is about five to six months.
