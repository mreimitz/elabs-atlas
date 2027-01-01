---
type: "Roadmap Item"
title: "Import a planning bundle"
description: "A folder of Markdown planning files, this repository's own included, can be imported with its links, pictures and logs intact."
tags: ["roadmap", "DG-634"]
timestamp: "2026-12-22T18:31:00Z"
status: "planned"
milestone: "R2-A"
mcp: "excluded: Markdown folder import runs in the browser only (owner 2026-10-27)"
---

# Import a planning bundle

## Goal

A folder of Markdown planning files, this repository's own included, can be imported with its links, pictures and logs intact.

## Why it matters

Teams that plan in a repository can only try Atlas projects if they can bring their plan along. Our own planning folder is the first and hardest case.

## Milestones

- [ ] Links that start at the folder root resolve like relative links. Proof: unit test
- [ ] Pictures in the folder become image assets, and the documents that show them keep showing them. Proof: unit test and database suite
- [ ] `log.md` files are imported as documents instead of being skipped; generated `index.md` files are still skipped and named. Proof: unit test
- [ ] The limit of 1,000 Markdown files per import is lifted to a measured limit that fits this repository's planning folder. Proof: database suite with the measured size and time recorded in the log
- [ ] This repository's planning folder, frozen at one commit, imports with a dry run first; a list names every file and link that did not come across and why. Proof: one recorded import on a local hosted server

## Scope

In: the Markdown folder import. Out: turning items and milestones into table rows ([DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md) and [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md)); clickable prototypes and scripts, which are listed as not imported; the comparison with an export, which [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md) runs once [DG-633](/Roadmap/DG-633-open-export/item.md) has landed.

**Size:** M: one to two weeks.

**Needs:** nothing; it can start now.

**Needed by:** [DG-646](/Roadmap/DG-646-project-picture/item.md) Project picture from a planning folder; [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md) Projects launch acceptance.

## To settle at the start

- Whether clickable HTML prototypes ever become Atlas content or stay links to the repository.

## MCP

None. The import stays a browser route by the owner's exclusion of the `markdown-folder-import` family (2026-10-27).

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft E](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Study: leaving Atlas freely](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-leaving-atlas.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
