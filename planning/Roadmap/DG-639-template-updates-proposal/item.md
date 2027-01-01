---
type: "Roadmap Item"
title: "Template updates as one proposal"
description: "When a template gets a new version, projects made from it are offered the changes part by part in one proposal, and nothing people wrote is overwritten."
tags: ["roadmap", "DG-639"]
timestamp: "2026-12-22T08:21:25Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-632", "DG-637"]
mcp: "in-item"
---

# Template updates as one proposal

## Goal

When a template gets a new version, projects made from it are offered the changes part by part in one proposal, and nothing people wrote is overwritten.

## Why it matters

Without a lasting link, every project drifts from its template the day it is created. With forced updates, people lose their work.

## Milestones

- [ ] A project on an older version shows "Version N available" to people who may change it. Proof: database suite
- [ ] The offer lists each changed part with old and new; the owner takes or skips each one, and the result is one proposal. Proof: walk step
- [ ] Only structure updates (parts, questions, rules, stage names); content people wrote never changes, and a part they changed themselves is kept unless they choose the new one. Proof: database suite with an untouched, a changed and a deleted part
- [ ] Before a template version is approved, its author sees which projects would be offered it. Proof: database suite, limited to projects the author may see
- [ ] MCP reads the offer and submits the chosen parts; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: detecting, offering and applying template changes. Out: merging text inside a document.

**Size:** M: one to two weeks.

**Needs:** [DG-632](/Roadmap/DG-632-reference-pins/item.md) Pins on every reference; [DG-637](/Roadmap/DG-637-project-templates-research-empty/item.md) Project templates: Research and Empty.

**Needed by:** [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md) Projects launch acceptance.

## MCP

Read the offered update, submit the chosen parts as one proposal.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft J](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Study: reuse, which version counts](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-reuse.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
