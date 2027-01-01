---
type: "Roadmap Item"
title: "Your projects in the sidebar"
description: "The sidebar shows the projects a person works on in one group at the top, each with a count of what waits on them."
tags: ["roadmap", "DG-638"]
timestamp: "2026-12-22T08:21:25Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-636"]
mcp: "in-item"
---

# Your projects in the sidebar

## Goal

The sidebar shows the projects a person works on in one group at the top, each with a count of what waits on them.

## Why it matters

People should reach their project and see that something waits without opening a list first.

## Milestones

- [ ] A "Your projects" group lists projects the person owns or contributes to, with a count from the same source as Home's "Waiting on you"; no count when nothing waits. Proof: database suite for the counts, walk step
- [ ] The projects list shows "You work on" first, then all projects by stage, with template, owner and last release. Proof: walk step
- [ ] Counts update without a reload and add no statement per project to the page load. Proof: database suite for the statement budget
- [ ] MCP `project_list` answers the waiting count for the caller's projects; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the group, the counts, the list. Out: any other change to the sidebar tree. A project shows twice, in the group and at its place in the tree; the owner accepted that with the design.

**Size:** S: a few days.

**Needs:** [DG-636](/Roadmap/DG-636-project-page-home/item.md) One project page: Home and margin.

**Needed by:** [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md) Projects launch acceptance.

## Screens

Each opens in a browser on its own. The screens settle behaviour, order and words; the code comes from Atlas's own components.

- [01-projects-listing](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/01-projects-listing.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/01-projects-listing-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/01-projects-listing-390.png))
- [02-project-home](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/02-project-home.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/02-project-home-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/02-project-home-390.png))

## MCP

`project_list` answers the waiting count.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft I](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Redesign rationale](/Research/RS-51-projects-with-templates/notes/2026-12-21-redesign-rationale.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
