---
type: "Roadmap Item"
title: "Plan view and item page"
description: "The Plan view shows releases, items by goal and the state of every milestone, and each item opens as its own page with its milestones first and its approved spec in place."
tags: ["roadmap", "DG-641"]
timestamp: "2026-12-22T18:31:00Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-636", "DG-640", "DG-632"]
mcp: "in-item"
---

# Plan view and item page

## Goal

The Plan view shows releases, items by goal and the state of every milestone, and each item opens as its own page with its milestones first and its approved spec in place.

## Why it matters

A plan kept only as tables reads as codes and fractions. People need to see what is coming, what is held up and why.

## Milestones

- [ ] Plan shows the releases across the top and the items grouped by goal, release or person, each with state, milestone strip and who builds it; an item held by a decision or another item says so. Proof: walk step
- [ ] The numbers on Plan, Home and the item page come from the same rows and always agree. Proof: database suite
- [ ] The item page shows milestones with their evidence first, then the approved version of the spec, with goal, release, people, dependencies and decisions beside it. Proof: walk step
- [ ] "Close item" is disabled with the reason until the rules allow it. Proof: walk step; the refusal itself is proven in the plan rules
- [ ] "Add item" and "Add milestone" work from the views; every other structural edit opens the table. Proof: walk step
- [ ] Both pages work at 390 px and with the keyboard. Proof: walk step at phone width
- [ ] MCP answers the plan as the view shows it (goals, items, states, what holds an item); row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the two pages over the plan's tables. Out: cost and forecast panels; accepting evidence ([DG-642](/Roadmap/DG-642-project-review-view/item.md)); a dated timeline beyond the release row, until the owner asks for it.

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-636](/Roadmap/DG-636-project-page-home/item.md) One project page: Home and margin; [DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md) Plan rules and the Software delivery template; [DG-632](/Roadmap/DG-632-reference-pins/item.md) Pins on every reference.

**Needed by:** [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md) Projects launch acceptance.

## Screens

The screens below are reviewed again after the trial ([DG-647](/Roadmap/DG-647-project-picture-trial/item.md)), against the [living map concept](/Research/RS-51-projects-with-templates/notes/2026-12-22-living-map-concept.md).

Each opens in a browser on its own. The screens settle behaviour, order and words; the code comes from Atlas's own components.

- [03-plan](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/03-plan.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/03-plan-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/03-plan-390.png))
- [04-item](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/04-item.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/04-item-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/04-item-390.png))

## To settle at the start

- Screen 03 has a List and Timeline switch; the draft names only the release row. Confirm the timeline is a later step.

## MCP

The plan with goals, items, states and what holds each item.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft L](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Redesign rationale](/Research/RS-51-projects-with-templates/notes/2026-12-21-redesign-rationale.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
