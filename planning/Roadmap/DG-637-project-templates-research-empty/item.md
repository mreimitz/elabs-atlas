---
type: "Roadmap Item"
title: "Project templates: Research and Empty"
description: "People create a project from Research, Empty or a template made in their workspace, answer its questions, see what Atlas will create, and can shape and propose templates of their own."
tags: ["roadmap", "DG-637"]
timestamp: "2026-12-22T08:21:25Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-630", "DG-631"]
mcp: "in-item"
---

# Project templates: Research and Empty

## Goal

People create a project from Research, Empty or a template made in their workspace, answer its questions, see what Atlas will create, and can shape and propose templates of their own.

## Why it matters

Templates are what make a project more than a folder. Research and Empty need no plan rules, so people get real projects months before the software plan exists.

## Milestones

- [ ] Project templates live in one Templates folder; a template is an ordinary folder with a small manifest (parts, questions, optional rules, stage names) and its versions are its publications. Proof: unit test for the manifest, database suite
- [ ] Create has two steps: choose a starting point with a preview, then name it and answer the template's questions beside the tree of what Atlas will create. Proof: walk step
- [ ] The project is a copy of the template's folder with the answers filled in, and records template, version and answers. Proof: database suite
- [ ] Research is built in: sources, notes, a question with sub-questions and findings, an answer that embeds approved findings, and the Findings view. Proof: walk step
- [ ] Empty is built in: one page that offers a first asset, a part from another template or an existing asset. Proof: walk step
- [ ] A person shapes a template from Empty in My templates, sees which views its parts bring, tries it once and proposes it; after approval it shows under "Made in this workspace". Proof: walk step for shaping, database suite for propose and approve
- [ ] MCP lists templates, creates a project from one with answers and a dry run, and proposes a template; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: Research, Empty, Create, own templates. Out: Software delivery ([DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md)); offering later template versions to existing projects ([DG-639](/Roadmap/DG-639-template-updates-proposal/item.md)). Customer engagement and Demo are examples people make from Empty, not built in.

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-630](/Roadmap/DG-630-project-contract-v2/item.md) Project contract, version two; [DG-631](/Roadmap/DG-631-folder-copy-relinking/item.md) Folder copy with relinking.

**Needed by:** [DG-639](/Roadmap/DG-639-template-updates-proposal/item.md) Template updates as one proposal; [DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md) Plan rules and the Software delivery template.

## Screens

Each opens in a browser on its own. The screens settle behaviour, order and words; the code comes from Atlas's own components.

- [06-create-start-from](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/06-create-start-from.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/06-create-start-from-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/06-create-start-from-390.png))
- [07-create-details](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/07-create-details.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/07-create-details-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/07-create-details-390.png))
- [08-template-from-empty](/Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/08-template-from-empty.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/08-template-from-empty-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/08-template-from-empty-390.png))
- [11-research-findings](/Research/RS-51-projects-with-templates/outputs/prototypes/4-without-rules/11-research-findings.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/11-research-findings-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/11-research-findings-390.png))
- [13-empty-project-new](/Research/RS-51-projects-with-templates/outputs/prototypes/4-without-rules/13-empty-project-new.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/13-empty-project-new-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/13-empty-project-new-390.png))
- [14-template-views](/Research/RS-51-projects-with-templates/outputs/prototypes/4-without-rules/14-template-views.html) ([1440 px](/Research/RS-51-projects-with-templates/outputs/renders/14-template-views-1440.png), [390 px](/Research/RS-51-projects-with-templates/outputs/renders/14-template-views-390.png))

## To settle at the start

- Where the question tree is stored. This item has no table dependency, so findings are documents unless the table editor is ready; screen 11's "Open the findings table" waits with it.

## MCP

List templates, create a project from a template (answers, dry run), propose a template.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft H](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Study: projects without rules](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-without-rules.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
