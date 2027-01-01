---
type: "Roadmap Item"
title: "Project contract, version two"
description: "The project file records which template and version a project came from, the answers given at creation, optional plan rules, a repository link and the template's own names for the stages, and every existing project keeps working unchanged."
tags: ["roadmap", "DG-630"]
timestamp: "2026-12-22T18:31:00Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-647"]
mcp: "in-item"
---

# Project contract, version two

## Goal

The project file records which template and version a project came from, the answers given at creation, optional plan rules, a repository link and the template's own names for the stages, and every existing project keeps working unchanged.

## Why it matters

Every later project item reads or writes these fields. Settling them once, with a migration, keeps the page, the templates, the plan and the agent work from each inventing their own.

## Milestones

- [ ] The contract in `docs/managed-platform-contract.md` and the API schema defines the new optional fields: template reference and version, answers, plan rules, repository link, stage labels. Unknown or malformed values are refused in words. Proof: unit test (contract and project text)
- [ ] Stage values stay as shipped; only their labels vary. Lists, the board and filters keep working on the stored value while people see the template's names. Proof: unit test for labels, database suite for list and board filters
- [ ] New projects get a "Project files" folder that holds About, Releases and later the rules and the agent brief; existing projects keep their files where they are. Proof: database suite
- [ ] Existing projects, the Atlas sample project included, open, save and publish with no visible change after the migration. Proof: database suite on a database made before the migration
- [ ] MCP `project_get` answers the new fields and `project_set` writes them under the same rights as the browser; row in `docs/managed-mcp.md`, contract version raised. Proof: unit test (MCP projects) and database suite

## Scope

In: fields, validation, migration, MCP. Out: what the fields do on screen ([DG-636](/Roadmap/DG-636-project-page-home/item.md)), copying a template ([DG-637](/Roadmap/DG-637-project-templates-research-empty/item.md)), enforcing plan rules ([DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md)), connecting a repository ([DG-644](/Roadmap/DG-644-repository-link-plan-mirror/item.md)).

**Size:** M: one to two weeks.

**Needs:** [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) Two-week trial of the project picture: the owner decides there whether this item is built (owner decision 2026-12-22). It needs nothing else.

**Needed by:** [DG-636](/Roadmap/DG-636-project-page-home/item.md) One project page: Home and margin; [DG-637](/Roadmap/DG-637-project-templates-research-empty/item.md) Project templates: Research and Empty.

## MCP

`project_get` and `project_set` carry the new fields.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft A](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Study: projects without rules](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-without-rules.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
