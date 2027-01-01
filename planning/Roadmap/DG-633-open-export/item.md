---
type: "Roadmap Item"
title: "Open export of a folder, project or workspace"
description: "A person can take everything they can read out of Atlas, for a folder, a project or the whole workspace, in open formats that open in other tools with Atlas switched off and can be brought back."
tags: ["roadmap", "DG-633"]
timestamp: "2026-12-22T18:31:00Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-647"]
mcp: "in-item"
---

# Open export of a folder, project or workspace

## Goal

A person can take everything they can read out of Atlas, for a folder, a project or the whole workspace, in open formats that open in other tools with Atlas switched off and can be brought back.

## Why it matters

Leaving Atlas freely is part of the promise that assets are not locked in. Today only an operator with database access can take out more than one asset at a time, and links inside an export mean nothing outside Atlas.

## Milestones

- [ ] One writer produces a plain folder: sources as stored, Markdown with open-format front matter, an SVG or PNG beside each diagram and whiteboard, pictures as files, comments and approvals as data, and a manifest with ids and hashes. Proof: unit test on a neutral sample
- [ ] Links between exported assets are file paths that resolve inside the export; links to what stayed out are named. Proof: unit test that resolves every link
- [ ] Export of a folder, a project or the workspace contains everything the person can read, publications included, and nothing else; what stays out is listed with the reason. Proof: database suite with two people of different rights
- [ ] The export runs as a job, is recorded before the file is handed over, and the file is reachable only by the person who asked and only for a limited time. Proof: database suite
- [ ] Round trip on a neutral sample with every feature: import, export, compare with every difference named in a loss list, import again, and the second export is byte-identical to the first. Proof: database suite
- [ ] The Export choice on folders, projects and the workspace shows what will leave before it starts. Proof: walk step
- [ ] MCP answers the export plan (what would leave, what stays out and why), starts an export as the person and returns a short-lived download link that only that person's access can use; the file itself never travels in an MCP answer; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP, including an expired link, a revoked key and another person's link

## Scope

In: the writer, the job, the window, the round-trip test. Out: table rows and CSV, which join through [DG-591](/Roadmap/DG-591-table-downloads/item.md); the continuous repository mirror, which reuses this writer ([DG-644](/Roadmap/DG-644-repository-link-plan-mirror/item.md)).

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) Two-week trial of the project picture: the owner decides there whether this item is built (owner decision 2026-12-22). It needs nothing else.

**Needed by:** [DG-644](/Roadmap/DG-644-repository-link-plan-mirror/item.md) Repository link and plan mirror.

## To settle at the start

- Whether permissions leave as a readable "who could see what" file or not at all.
- Whether the front matter follows OKF v0.3 while that format has no tagged release.

## MCP

The export plan, starting an export, and a short-lived download link (owner, 2026-12-22). This relaxes the exclusion of the `exports` family (2026-11-12) for the open export only; the older exports and [DG-591](/Roadmap/DG-591-table-downloads/item.md) stay as they are. The contract row changes when this item is built.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft D](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Study: leaving Atlas freely](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-leaving-atlas.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
