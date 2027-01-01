---
type: "Roadmap Item"
title: "Folder copy with relinking"
description: "A person can copy a whole folder tree, and references between the copied assets point to the copies while references to anything outside stay as they were."
tags: ["roadmap", "DG-631"]
timestamp: "2026-12-22T21:22:04Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-647"]
mcp: "in-item"
---

# Folder copy with relinking

## Goal

A person can copy a whole folder tree, and references between the copied assets point to the copies while references to anything outside stay as they were.

## Why it matters

Atlas copies single documents only today. A project template is a folder, so projects from templates cannot exist without this copy; it is also useful on its own.

## Milestones

- [ ] Copying a folder creates the whole tree in one job that either finishes or leaves nothing behind, with a stated limit on size. Proof: database suite, including an interrupted job
- [ ] References between copied assets point to the copies; references to assets outside the folder are unchanged. Covered for every asset kind that can hold a reference. Proof: database suite with a tree of every asset kind, references inside and outside
- [ ] The person needs the right to read and copy every source. An asset they may not copy is named before the copy starts, never skipped silently, and a copy never reveals an asset the person cannot open. Proof: database suite reading the raw response
- [ ] Each copy records what it was copied from. Proof: database suite
- [ ] Tables in the folder are named as not copied until their rows can be copied. Proof: unit test and database suite
- [ ] MCP can copy a folder with the same rights and the same list of what stays out; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the server copy, relinking, provenance, rights, MCP. Out: copying table rows (a follow-up once [DG-587](/Roadmap/completed/DG-587-table-workbooks-and-create/item.md) has landed), the Create window ([DG-637](/Roadmap/DG-637-project-templates-research-empty/item.md)).

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) Two-week trial of the project picture: the owner decides there whether this item is built (owner decision 2026-12-22). It needs nothing else.

**Needed by:** [DG-637](/Roadmap/DG-637-project-templates-research-empty/item.md) Project templates: Research and Empty.

## To settle at the start

- The size limit of one copy, set by measurement.

## MCP

A folder copy tool or verb, with a dry run that lists what would be copied and what stays out.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft B](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
