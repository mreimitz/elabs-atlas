---
type: "Roadmap Item"
title: "Repository link and plan mirror"
description: "A project can be connected to its code repository, which receives agent instructions, a link file, a starting scaffold and a read-only copy of the plan that travels with the code."
tags: ["roadmap", "DG-644"]
timestamp: "2026-12-22T08:32:44Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-633", "DG-643"]
mcp: "in-item"
---

# Repository link and plan mirror

## Goal

A project can be connected to its code repository, which receives agent instructions, a link file, a starting scaffold and a read-only copy of the plan that travels with the code.

## Why it matters

Agents and tests work at one commit. A plan that lives only in Atlas no longer matches the code at that commit and is gone when Atlas cannot be reached.

## Milestones

- [ ] A project records its repository, and the page shows it with the last report and commit. Proof: database suite
- [ ] Atlas produces an agent instructions block and a link file (server, project, version) for the repository; text outside the block is never touched. Proof: unit test
- [ ] From an approved bootstrap spec Atlas produces a scaffold pack that is the same for the same input. Proof: unit test
- [ ] The plan mirror is written one way through the export writer, names the version it came from, and a run without changes writes nothing. Proof: unit test and database suite
- [ ] The mirror contains only what the connecting person chose to share and may read; it never holds a key or a secret. Proof: database suite
- [ ] One repository is connected, scaffolded and mirrored end to end by an agent over MCP; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP and one recorded session

## Scope

In: the link, the instructions, the scaffold pack, the mirror. Out: Atlas writing to a code host itself with its own credentials; generating application code; changes flowing back from the mirror.

**Size:** M: one to two weeks.

**Needs:** [DG-633](/Roadmap/DG-633-open-export/item.md) Open export of a folder, project or workspace; [DG-643](/Roadmap/DG-643-agent-brief-actions/item.md) Agent brief and agent actions over MCP.

**Needed by:** [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md) Projects launch acceptance.

## To settle at the start

- Whether the mirror carries comments and approvals or only the approved text.

## MCP

Read the instructions block and the scaffold pack, fetch the mirror through the short-lived link of [DG-633](/Roadmap/DG-633-open-export/item.md) (owner, 2026-12-22), and report the connection.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft O](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Study: leaving Atlas freely](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-leaving-atlas.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
