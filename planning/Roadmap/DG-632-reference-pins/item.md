---
type: "Roadmap Item"
title: "Pins on every reference"
description: "Every reference between assets says whether it keeps the approved version or follows the latest, readers can switch to \"as approved\", and a changed part raises a re-approval card instead of silently changing or blocking an approved spec."
tags: ["roadmap", "DG-632"]
timestamp: "2026-12-23T01:55:52Z"
status: "planned"
depends_on: ["DG-647"]
mcp: "in-item"
---

# Pins on every reference

## Goal

Every reference between assets says whether it keeps the approved version or follows the latest, readers can switch to "as approved", and a changed part raises a re-approval card instead of silently changing or blocking an approved spec.

## Why it matters

Reuse is one of Atlas's two core value props, and today the word pinned means five different things. People and agents need one rule they can predict: an agent always gets the approved version.

## Milestones

- [ ] Every kind of embed carries pin or follow, with a default by kind: parts of a spec keep the approved version; project pages, cards and lists follow the latest with a marker. References saved before keep their behaviour. Proof: unit and database suites per reference kind
- [ ] An "as approved" switch shows any page with followed parts as it was approved. Proof: walk step
- [ ] When a part under an approved spec changes, the spec stays usable at its approved version and a re-approval card appears under what needs you, naming the part and showing old and new. Proof: database suite, and the same walk step for the card
- [ ] A spec is blocked for agents only when a part is missing, withdrawn or unreadable; the reason names the part unless the reader may not know it exists. Proof: database suite reading the raw response
- [ ] "Used in" also lists whiteboards and tables, and an impact list answers everything affected by a change across several levels, limited to what the reader may open. Proof: database suite
- [ ] MCP answers the approved closure of a document in one call: every part with version, content hash and status; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the mode on each reference, the switch, the card, impact, the closure. Out: versions of table rows ([DG-588](/Roadmap/completed/DG-588-table-publishing/item.md)); the item page that shows a spec in place ([DG-641](/Roadmap/DG-641-plan-view-item-page/item.md)); the agent brief ([DG-643](/Roadmap/DG-643-agent-brief-actions/item.md)).

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) Two-week trial of the project picture: the owner decides there whether this item is built (owner decision 2026-12-22). It needs nothing else.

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
