---
type: "Roadmap Item"
title: "Pins on every reference"
description: "Every reference follows the latest published version; approving a spec holds its parts at the approved version, readers can switch to \"as approved\", and a changed part raises a re-approval card instead of silently changing or blocking an approved spec."
tags: ["roadmap", "DG-632"]
timestamp: "2027-01-01T16:30:00Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-647", "DG-690", "DG-691"]
mcp: "in-item"
---

# Pins on every reference

## Goal

Every reference follows the latest published version; approving a spec holds its parts at the approved version, readers can switch to "as approved", and a changed part raises a re-approval card instead of silently changing or blocking an approved spec.

## Why it matters

Reuse is one of Atlas's two core value props, and today the word pinned means five different things. People and agents need one rule they can predict: an agent always gets the approved version.

## Owner decisions of 1 January 2027

Three answers of that day change this item; they are recorded with the options not chosen in the [owner decisions](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-owner-decisions-for-the-roadmap.md).

- **One rule.** Every reference follows the latest published version, and a hold is the one way to keep a version. Approving a spec sets a hold on each of its parts; re-approving moves the holds. The hold itself is built in [DG-690](/Roadmap/DG-690-hold-a-part/item.md), which no longer waits for this item or for the trial. A default by kind, as this item first said, was not chosen.
- **The impact list** is built in [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md) and used here.
- **The word** for a publication that left its place becomes "Taken back" everywhere ([DG-688](/Roadmap/DG-688-standing-and-confirm/item.md)).

The trial [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) still decides whether this item is built.

## Milestones

- [ ] Every kind of embed follows the latest published version. Approving a spec sets a hold on each of its parts at the approved version, with the hold of DG-690; such a hold says it was set by the approval. Project pages, cards and lists follow with a marker. References saved before keep their behaviour. Proof: unit and database suites per reference kind
- [ ] An "as approved" switch shows any page with followed parts as it was approved. Proof: walk step
- [ ] When a part under an approved spec changes, the spec stays usable at its approved version and a re-approval card appears under what needs you, naming the part and showing old and new. Proof: database suite, and the same walk step for the card
- [ ] A spec is blocked for agents only when a part is missing, withdrawn or unreadable; the reason names the part unless the reader may not know it exists. Proof: database suite reading the raw response
- [ ] "Used in" also lists whiteboards and tables. The impact list across several levels is built in DG-691 and used here. Proof: database suite
- [ ] MCP answers the approved closure of a document in one call: every part with version, content hash and status; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the holds an approval sets, the switch, the card, the closure. Out: versions of table rows ([DG-588](/Roadmap/completed/DG-588-table-publishing/item.md)); the item page that shows a spec in place ([DG-641](/Roadmap/DG-641-plan-view-item-page/item.md)); the agent brief ([DG-643](/Roadmap/DG-643-agent-brief-actions/item.md)).

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) Two-week trial of the project picture: the owner decides there whether this item is built (owner decision 2026-12-22). It also needs [DG-690](/Roadmap/DG-690-hold-a-part/item.md) for the hold and [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md) for the impact list (owner decisions 2027-01-01).

**Needed by:** [DG-639](/Roadmap/DG-639-template-updates-proposal/item.md) Template updates as one proposal; [DG-641](/Roadmap/DG-641-plan-view-item-page/item.md) Plan view and item page; [DG-643](/Roadmap/DG-643-agent-brief-actions/item.md) Agent brief and agent actions over MCP.

## Screens

Each opens in a browser on its own. The screens settle behaviour, order and words; the code comes from Atlas's own components.

- [04-item](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/04-item.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/04-item-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/04-item-390.png))

## To settle at the start

- Who re-approves a spec when a pinned part changes: its owner, the part's owner or the item's owner.

## MCP

The approved closure of a document, the pin mode when writing a reference, and the impact list.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft C](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Study: reuse, which version counts](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-reuse.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
