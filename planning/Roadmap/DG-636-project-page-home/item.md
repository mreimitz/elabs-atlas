---
type: "Roadmap Item"
title: "One project page: Home and margin"
description: "A project opens as one page without tabs: Home answers what waits on you, where the project stands and what happened lately, and the margin holds the facts."
tags: ["roadmap", "DG-636"]
timestamp: "2026-12-22T18:31:00Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-630"]
mcp: "in-item"
---

# One project page: Home and margin

## Goal

A project opens as one page without tabs: Home answers what waits on you, where the project stands and what happened lately, and the margin holds the facts.

## Why it matters

The project page answers the wrong question today and repeats the sidebar as tabs. The owner chose this design on 2026-12-21.

## Milestones

- [ ] The page has a compact header, Home and a margin, and no tab row; specs, research and other content are ordinary folders. A project with only Home shows no view row. Proof: walk step
- [ ] Views come with parts: Home always; another view appears only when the project holds the part that feeds it. Proof: unit test
- [ ] "Waiting on you" lists one action per row from Atlas reviews, requests, mentions and decisions on this project's content, only what this person can act on. Proof: database suite with two people, and the walk step
- [ ] "Where it stands" shows the owner's short note with author and date, or the text a part writes; "Lately" lists changes the reader may see. Proof: database suite and unit test
- [ ] The margin shows stage and next gate, people, repository, template version and the project's folders, each only when it exists. Proof: unit test
- [ ] Someone new to the project sees "Start here" and "How this project works" first. Proof: walk step
- [ ] The page works at 390 px and with the keyboard, and stays within the statement budget of the project page. Proof: walk step at phone width, database suite for the budget
- [ ] MCP answers what waits on the caller in one project and its latest changes; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the page, Home, the margin, the newcomer state. Out: Plan ([DG-641](/Roadmap/DG-641-plan-view-item-page/item.md)), Review ([DG-642](/Roadmap/DG-642-project-review-view/item.md)), Findings ([DG-637](/Roadmap/DG-637-project-templates-research-empty/item.md)), the sidebar group ([DG-638](/Roadmap/DG-638-your-projects-sidebar/item.md)), agent marks beyond what [DG-635](/Roadmap/DG-635-agent-identity-keys/item.md) delivers.

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-630](/Roadmap/DG-630-project-contract-v2/item.md) Project contract, version two.

**Needed by:** [DG-638](/Roadmap/DG-638-your-projects-sidebar/item.md) Your projects in the sidebar; [DG-641](/Roadmap/DG-641-plan-view-item-page/item.md) Plan view and item page; [DG-642](/Roadmap/DG-642-project-review-view/item.md) Review view.

## Screens

The screens below are reviewed again after the trial ([DG-647](/Roadmap/DG-647-project-picture-trial/item.md)), against the [living map concept](/Research/RS-51-projects-with-templates/notes/2026-12-22-living-map-concept.md).

Each opens in a browser on its own. The screens settle behaviour, order and words; the code comes from Atlas's own components.

- [02-project-home](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/02-project-home.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/02-project-home-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/02-project-home-390.png))
- [09-project-home-newcomer](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/09-project-home-newcomer.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/09-project-home-newcomer-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/09-project-home-newcomer-390.png))
- [10-research-home](/Research/RS-51-projects-with-templates/outputs/prototypes/4-without-rules/10-research-home.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/10-research-home-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/10-research-home-390.png))
- [12-engagement-home](/Research/RS-51-projects-with-templates/outputs/prototypes/4-without-rules/12-engagement-home.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/12-engagement-home-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/12-engagement-home-390.png))

## MCP

What waits on the caller, where the project stands and the latest changes, per project.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft G](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Redesign rationale](/Research/RS-51-projects-with-templates/notes/2026-12-21-redesign-rationale.md)
- [Study: projects without rules](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-without-rules.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
