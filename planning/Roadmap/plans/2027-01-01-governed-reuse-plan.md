---
type: "Roadmap"
title: "Governed reuse and Lineage: delivery order and dependencies"
description: "Delivery order of DG-684 to DG-692: two measurements and a design study first, then Lineage to read, look-alikes on create and the reuse rate, then standing and Confirm, what changed since a person last presented, reach and the weekly note, and last the hold, which waits for the reference rule. Two items can start now. Nothing is shipped, and nothing is placed in the ordered delivery of the current roadmap."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T16:00:00Z"
status: "planned"
---

# Governed reuse and Lineage

The owner asked on 1 January 2027 for reuse of assets in other assets to become a real, governed capability of Atlas, with asset lineage as a core feature, and at the end of that day for the roadmap. Nine items, each written in full. Nothing here is shipped; every item is `planned`.

Research: [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md). Read in this order: [Reuse people feel](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-reuse-people-feel.md) (why, and the three moments), [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (six slices, facts from the real schema), [placement on today's screens](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-reuse-in-the-current-ui.md) (where it sits, every way into the modal, every action), [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md) (what to build from).

**Not placed in the ordered delivery.** The table "Ordered delivery" of the [current roadmap](current.md) is the owner's order and is unchanged. Until he places these items there, the work-package runner starts none of them by itself; an item starts when he names it.

## Delivery order

| Level | Item | Needs | What it delivers | MCP | Size |
| --- | --- | --- | --- | --- | --- |
| 0 | [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) Reuse baseline | none | How thin the graph is, today's reuse rate, whether an edge can point at a copy, whether matching by words is good enough | n/a | S |
| 0 | [DG-685](/Roadmap/DG-685-lineage-study/item.md) Lineage study | none | The modal, the mark, the card and the list in Atlas's own components, behind a development flag; the owner's yes to the new controls | n/a | M |
| 1 | [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) Lineage | DG-684, DG-685 | The mark on every asset, the Lineage modal to walk parts and uses, the list in Details; replaces Used in | in-item | L |
| 1 | [DG-687](/Roadmap/DG-687-already-in-atlas/item.md) Already in Atlas | DG-684 | "Already in Atlas" in the Create window, search and picker ranked by trust, one question to assistants | in-item | L |
| 1 | [DG-692](/Roadmap/DG-692-reuse-rate/item.md) The reuse rate | DG-684 | The share of new assets that build on an existing part, people and assistants, with three guards | in-item | S |
| 1 | [DG-688](/Roadmap/DG-688-standing-and-confirm/item.md) Standing and Confirm | DG-676, DG-679 | Draft, Published, Confirmed, Needs review; Confirm; the owner stays the author; owner and standing on the source line | in-item | L |
| 2 | [DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md) What changed since you last showed it | DG-688 | "3 parts changed since you last showed this", a before and after, one line at Play | in-item | M |
| 2 | [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md) Reach, receipt, requests and the weekly note | DG-679, DG-681, DG-687, DG-688 | Reach before publishing, the receipt, requests on an asset, the weekly note | in-item | L |
| 3 | [DG-690](/Roadmap/DG-690-hold-a-part/item.md) Hold a part, and hold all for today | DG-632, DG-689 | Hold a part at a version, let it go, hold all for today | in-item | L |

```text
DG-684 -+-> DG-686  (with DG-685)
        +-> DG-687 ---------------+
        +-> DG-692                |
DG-685 ---> DG-686                v
DG-676, DG-679 ---> DG-688 -+-> DG-691  (with DG-679, DG-681)
                            +-> DG-689 ---> DG-690  (with DG-632, behind DG-647)
```

## What can start now

- [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md): its first two milestones need a person with read access to the hosted database.
- [DG-685](/Roadmap/DG-685-lineage-study/item.md): no server work, no user path.

## What waits for work outside this plan

| Item | Waits for | Why |
| --- | --- | --- |
| DG-688 | [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md), [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) | The stamp and the source line are parts of the shared editor parts. Built there once, used here |
| DG-691 | [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md), [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md) | The publish check, the record row and the request card are parts of the shared editor parts |
| DG-690 | [DG-632](/Roadmap/DG-632-reference-pins/item.md), and through it [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) | The hold is the reference rule. The owner decides in the trial whether that rule is built |

## Why this order

- **Measure first.** Two thresholds (is an offer good enough to ask assistants with; how large is a hub) and one doubt (can an edge point at a copy) are cheap to settle and expensive to guess.
- **Look before build.** The prototypes are hand-drawn. One study in the real components costs a week or two and keeps three later items from copying a look Atlas does not have.
- **What only reads comes before what changes rules.** DG-686, DG-687 and DG-692 read what exists or add a table of their own. DG-688 changes who owns an asset after approval. DG-690 changes what a reference shows.
- **The moment people feel first is DG-687.** It is the owner's first pain (assistants build from scratch) and the one that fills the graph, so it does not wait for Lineage.
- **The hold is last** because it is the one piece the trial protects, not because it matters least. Until it lands, DG-689 tells a presenter what changed, and Update pins stays the way to take it.

## To settle, by the owner

1. Where this plan goes in the ordered delivery of the current roadmap.
2. The four points that follow from "the owner stays the author" (DG-688).
3. One rule from DG-632 and the decision "follows the latest, with a hold" (DG-690), and where the impact list is built, in DG-632 or in DG-691.
4. The decisions taken under delegation on 1 January 2027, four of which change an earlier rule; they are listed in the [explorer note](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-explorer-design.md), section 4.

## Not in this plan

The filter and paths to matches; the reach check as a gate; Replace; diagrams and tables that follow; live travel on other people's screens; the list of near-identical assets; a person's own saved views; the phone drill-down. They are the second release of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md), section 5.
