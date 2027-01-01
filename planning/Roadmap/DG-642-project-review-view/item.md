---
type: "Roadmap Item"
title: "Review view"
description: "One focused queue shows everything in a project that waits for a person's acceptance, decision or approval, with the evidence, the criterion and where the evidence came from."
tags: ["roadmap", "DG-642"]
timestamp: "2026-12-22T18:31:00Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-636", "DG-640"]
mcp: "in-item"
---

# Review view

## Goal

One focused queue shows everything in a project that waits for a person's acceptance, decision or approval, with the evidence, the criterion and where the evidence came from.

## Why it matters

Building with agents moves the work to reviewing. Accepting must be quick, and it must rest on evidence whose origin is visible.

## Milestones

- [ ] The queue lists evidence to accept, decisions to make and specs to approve for this person; next and previous work with J and K. Proof: walk step
- [ ] Evidence opens beside its milestone's criterion, with comments pinned to spots on the picture. Proof: walk step
- [ ] Accept records the person and the time; "Ask for a change" needs a comment and returns the milestone to being built. Proof: database suite and the walk step
- [ ] Each piece of evidence says where it came from: who or which agent attached it, the test run, the commit and the matching mockup, and says so when one is missing. Proof: database suite
- [ ] Evidence changed after it was opened cannot be accepted unseen. Proof: database suite with two sessions
- [ ] MCP reads the queue and carries the same accept and ask-for-a-change actions under the same rights; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the queue, accepting, asking for a change, origin. Out: the queue for Research findings, which waits for its own drawing; attaching evidence as an agent ([DG-643](/Roadmap/DG-643-agent-brief-actions/item.md)).

**Size:** M: one to two weeks.

**Needs:** [DG-636](/Roadmap/DG-636-project-page-home/item.md) One project page: Home and margin; [DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md) Plan rules and the Software delivery template.

**Needed by:** [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md) Projects launch acceptance.

## Screens

The screens below are reviewed again after the trial ([DG-647](/Roadmap/DG-647-project-picture-trial/item.md)), against the [living map concept](/Research/RS-51-projects-with-templates/notes/2026-12-22-living-map-concept.md).

Each opens in a browser on its own. The screens settle behaviour, order and words; the code comes from Atlas's own components.

- [05-review-evidence](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/05-review-evidence.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/05-review-evidence-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/05-review-evidence-390.png))

## To settle at the start

- Whether a key marked as an agent may accept at all. Recommended: never; [DG-643](/Roadmap/DG-643-agent-brief-actions/item.md) proves the refusal.

## MCP

Read the queue; accept or ask for a change as the person.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft M](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Redesign rationale](/Research/RS-51-projects-with-templates/notes/2026-12-21-redesign-rationale.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
