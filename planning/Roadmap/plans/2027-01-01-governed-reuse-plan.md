---
type: "Roadmap"
title: "Governed reuse and Lineage: delivery order and dependencies"
description: "Delivery order of DG-684 to DG-692: two measurements and a design study first, then Lineage to read, look-alikes on create and the reuse rate, then standing and Confirm, what changed since a person last presented, reach and the weekly note, and the hold. Thirteen owner decisions of 1 January 2027 are recorded. Two items can start now. Nothing is shipped, and nothing is placed in the ordered delivery of the current roadmap."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T17:10:00Z"
status: "planned"
---

# Governed reuse and Lineage

The owner asked on 1 January 2027 for reuse of assets in other assets to become a real, governed capability of Atlas, with asset lineage as a core feature, and at the end of that day for the roadmap. Nine items, each written in full. Nothing here is shipped; every item is `planned`.

Research: [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md). Read in this order: [Reuse people feel](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-reuse-people-feel.md) (why, and the three moments), [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (six slices, facts from the real schema), [placement on today's screens](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-reuse-in-the-current-ui.md) (where it sits, every way into the modal, every action), [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md) (what to build from).

**Placed in the ordered delivery** on 1 January 2027 as lane C of round 1, beside the tables launch and the shared editor parts; see the [implementation plan](2027-01-01-implementation-plan.md). Dependencies win over the order, so DG-688 and DG-691 start when the editor parts they need have landed.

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
| 3 | [DG-690](/Roadmap/DG-690-hold-a-part/item.md) Hold a part, and hold all for today | DG-689 | Hold a part at a version, let it go, hold all for today; a removed part | in-item | L |

```text
DG-684 -+-> DG-686  (with DG-685)
        +-> DG-687 ---------------+
        +-> DG-692                |
DG-685 ---> DG-686                v
DG-676, DG-679 ---> DG-688 -+-> DG-691  (with DG-679, DG-681)
                            +-> DG-689 ---> DG-690 -+
                                                    +-> DG-632  (with DG-691, behind DG-647)
```

## What can start now

- [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md): its first two milestones need a person with read access to the hosted database.
- [DG-685](/Roadmap/DG-685-lineage-study/item.md): no server work, no user path.

## What waits for work outside this plan

| Item | Waits for | Why |
| --- | --- | --- |
| DG-688 | [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md), [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) | The stamp and the source line are parts of the shared editor parts. Built there once, used here |
| DG-691 | [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md), [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md) | The publish check, the record row and the request card are parts of the shared editor parts |

The hold no longer waits for the trial (owner decision 2027-01-01). The other way round: [DG-632](/Roadmap/DG-632-reference-pins/item.md) now needs DG-690 for the hold and DG-691 for the impact list, and still waits for the trial [DG-647](/Roadmap/DG-647-project-picture-trial/item.md).

## Why this order

- **Measure first.** Two thresholds (is an offer good enough to ask assistants with; how large is a hub) and one doubt (can an edge point at a copy) are cheap to settle and expensive to guess.
- **Look before build.** The prototypes are hand-drawn. One study in the real components costs a week or two and keeps three later items from copying a look Atlas does not have.
- **What only reads comes before what changes rules.** DG-686, DG-687 and DG-692 read what exists or add a table of their own. DG-688 changes who owns an asset after approval. DG-690 changes what a reference shows.
- **The moment people feel first is DG-687.** It is the owner's first pain (assistants build from scratch) and the one that fills the graph, so it does not wait for Lineage.
- **The hold is last** only because it lives in the note DG-689 builds. Until it lands, DG-689 tells a presenter what changed, and Update pins stays the way to take it.

## Settled by the owner on 1 January 2027

Thirteen answers, recorded with the options not chosen in the [owner decisions](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-owner-decisions-for-the-roadmap.md).

| Question | Decided | Item |
| --- | --- | --- |
| What the approver keeps | Full co-owner: edit, publish, confirm | DG-688 |
| A team as owner | No, always one person | DG-688 |
| Default review interval | None until a folder owner sets one | DG-688 |
| The one reference rule | Everything follows; an approval sets holds | DG-690, DG-632 |
| The hold before the trial | Yes, cut loose from DG-632 | DG-690 |
| Where the impact list is built | In DG-691 | DG-691, DG-632 |
| Numbers that include what a viewer may not open | Exact for owners and publishers, rounded for readers | DG-686 |
| What one hold covers | Every use of that part in the asset; replaces "one block" of D66 | DG-690 |
| A version that removes a part in use | Warned about and let through | DG-691, DG-690 |
| "Taken back" for "Withdrawn" | Everywhere, the contract and MCP included | DG-688 |
| "Hold all for today" | Kept; it ends by itself, as an exception to D66 | DG-690 |
| Who the co-owner is | The approver of the current publication only | DG-688 |
| A co-owner's approval | Counts as confirming; the stamp names who | DG-688 |

## Its place in the order

Settled on 1 January 2027: governed reuse leads, as lane C of round 1 in the [implementation plan](2027-01-01-implementation-plan.md). Live editing takes the lane when this deliverable is done.

## Not in this plan

The filter and paths to matches; the reach check as a gate; Replace; diagrams and tables that follow; live travel on other people's screens; the list of near-identical assets; a person's own saved views; the phone drill-down. They are the second release of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md), section 5.
