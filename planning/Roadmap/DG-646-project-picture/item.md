---
type: "Roadmap Item"
title: "Project picture from a planning folder"
description: "A person who keeps plans in a repository opens one read-only page that shows where work is happening, what comes next and which research led to it, drawn from the imported planning folder and refreshed when its files change."
tags: ["roadmap", "DG-646"]
timestamp: "2026-12-22T18:31:00Z"
status: "planned"
milestone: "R2-A"
depends_on: ["DG-634"]
mcp: "in-item"
---

# Project picture from a planning folder

## Goal

A person who keeps plans in a repository opens one read-only page that shows where work is happening, what comes next and which research led to it, drawn from the imported planning folder and refreshed when its files change.

## Why it matters

Whether a project picture helps a developer is an opinion until someone uses it. This is the smallest version that can be tried on a real project, before the larger project items are built.

## Milestones

- [ ] The contract names every field the picture reads from a planning folder, and a small optional parts file that says which part an item belongs to; an item no part claims is shown under Not placed, never hidden or guessed. Proof: unit test on a neutral sample folder
- [ ] The picture is worked out only from documents the reader may open; a count or a connection never reveals one they may not. Proof: database suite with two people of different rights, reading the raw response
- [ ] Map: parts are placed by rule with no stored positions, open into their items, and stay readable without overlaps on the 72 test shapes of the prototype. Proof: unit test on the shapes and one walk step at desktop and phone width
- [ ] Timeline: finished work by date, open work as What is next in dependency order, never with an invented date; choosing an item shows what it waits for and what it frees. Proof: unit test for the order and a circular dependency, and the same walk step
- [ ] Research: each topic shows its documents and the items that name it, and each item leads back to its topic; items that name no research say so. Proof: unit test and the same walk step
- [ ] The page opens with what changed since the reader last looked and what waits for them. Proof: database suite with two visits and a change between them
- [ ] After the first import, changed files reach the picture without choosing the folder again; the page shows the commit and time it was drawn from and says when it is out of date. Proof: database suite, and one recorded refresh of this repository's planning folder
- [ ] A folder without research, dependencies or dates still gives a useful page, and each missing view says what would fill it. Proof: unit test on three thin folders
- [ ] An assistant reads the same picture over MCP under the same rights; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: one read-only page for one imported planning folder, its contract, the refresh and the MCP read. Out: editing anything on the page; templates and the project file ([DG-630](/Roadmap/DG-630-project-contract-v2/item.md)); plan rules and reviews ([DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md)); writing from Atlas to the repository ([DG-644](/Roadmap/DG-644-repository-link-plan-mirror/item.md)), which is the opposite direction to this refresh; the research project and any project screens of the prototype.

**Size:** L: more than two weeks. The refresh can ship after the page if the split helps, but the trial needs both.

**Needs:** [DG-634](/Roadmap/DG-634-import-planning-bundle/item.md) Import a planning bundle.

**Needed by:** [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) Two-week trial of the project picture.

## Screens

The screens settle behaviour, order and words; the code comes from Atlas's own components.

- [Map, timeline and research](/Research/RS-51-projects-with-templates/outputs/prototypes/5-living-map/03-map-timeline-research.html): [map](/Research/RS-51-projects-with-templates/outputs/renders/living-map-01-map-1440.png), [part](/Research/RS-51-projects-with-templates/outputs/renders/living-map-02-map-part-1440.png), [timeline](/Research/RS-51-projects-with-templates/outputs/renders/living-map-04-timeline-everything-1440.png), [what is next](/Research/RS-51-projects-with-templates/outputs/renders/living-map-06-timeline-what-is-next-1440.png), [research topic](/Research/RS-51-projects-with-templates/outputs/renders/living-map-09-research-topic-to-work-1440.png), [timeline on a phone](/Research/RS-51-projects-with-templates/outputs/renders/living-map-timeline-390.png)

## To settle at the start

- How changed files reach the server. The import is a browser route only (owner exclusion, 2026-10-27), so a refresh without a browser needs either a new route or the owner's change to that exclusion.
- Where finish dates come from. The prototype read git history; an import carries only each file's own timestamp and its log.
- What a repository without a planning folder shows, and whether other planning layouts are read at all.

## MCP

One read answers the same picture as the page, under the caller's rights. The import itself stays excluded.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Living map concept](/Research/RS-51-projects-with-templates/notes/2026-12-22-living-map-concept.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
