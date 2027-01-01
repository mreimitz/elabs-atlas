---
type: "Roadmap Item"
title: "Plan rules and the Software delivery template"
description: "A project can carry a plan (goals, items, milestones, decisions and evidence in one workbook) whose rules the server enforces on every write, and Software delivery is a built-in template that starts with one."
tags: ["roadmap", "DG-640"]
timestamp: "2026-12-23T01:55:52Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-637", "DG-586", "DG-587", "DG-589"]
mcp: "in-item"
---

# Plan rules and the Software delivery template

## Goal

A project can carry a plan (goals, items, milestones, decisions and evidence in one workbook) whose rules the server enforces on every write, and Software delivery is a built-in template that starts with one.

## Why it matters

A plan is only worth trusting when nothing counts as done without evidence and nothing open disappears. Rules that only the page checks are skipped by the first edit through another way in.

## Milestones

- [ ] The plan is an ordinary workbook with linked tables for goals, items, milestones, decisions and evidence; the rules are the optional plan rules of the project file. Proof: unit test for the rules, database suite
- [ ] Milestones are open, building, built, accepted, moved or dropped. Built needs evidence, moved needs the item that took it over, dropped needs a decision. Proof: database suite for every state change
- [ ] An item closes only when every milestone is accepted, handed over or given up under these rules; the refusal names what is left. Proof: database suite
- [ ] Acceptance tiers: the project says who accepts, and which evidence the lead may accept alone. Proof: database suite with owner, lead and contributor
- [ ] The same rule refuses the same write through the browser, MCP and import alike, also for a hand edit in the table. Proof: database suite running every guard through all three
- [ ] Software delivery is built in with specs, research, mockups, decisions, the plan and its questions, and Create offers it. Proof: walk step
- [ ] MCP reads and writes the plan through the table tools, and refusals name the rule; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the workbook, the rules, the guards, the template. Out: the Plan view and item page ([DG-641](/Roadmap/DG-641-plan-view-item-page/item.md)), the Review view ([DG-642](/Roadmap/DG-642-project-review-view/item.md)), the agent brief ([DG-643](/Roadmap/DG-643-agent-brief-actions/item.md)). Decisions that a spec refers to stay documents until [DG-588](/Roadmap/completed/DG-588-table-publishing/item.md) gives table rows versions.

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-637](/Roadmap/DG-637-project-templates-research-empty/item.md) Project templates: Research and Empty; [DG-586](/Roadmap/completed/DG-586-table-links-and-colour/item.md) Links, lookups, rollups and colour rules; [DG-587](/Roadmap/completed/DG-587-table-workbooks-and-create/item.md) Workbooks, templates and the Create window; [DG-589](/Roadmap/completed/DG-589-table-live-changes/item.md) Live changes and presence in tables.

**Needed by:** [DG-641](/Roadmap/DG-641-plan-view-item-page/item.md) Plan view and item page; [DG-642](/Roadmap/DG-642-project-review-view/item.md) Review view; [DG-643](/Roadmap/DG-643-agent-brief-actions/item.md) Agent brief and agent actions over MCP.

## To settle at the start

- Whether items get human numbers such as DG-12 as a project feature or a plain text column.

## MCP

The plan through the table tools, with refusals that name the rule.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft K](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Study: leaving Atlas freely](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-leaving-atlas.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
