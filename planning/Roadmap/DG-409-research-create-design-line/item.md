---
type: "Roadmap Item"
title: "Research bundle walk: Create writes no design line"
description: "Find why a research document made through Create is stored without the design line DG-329 expects between kind and type, fix the product or the walk's expectation with evidence, and make researchBundleWalk pass in full."
tags: ["roadmap", "DG-409"]
timestamp: "2026-11-22T06:12:49Z"
status: "planned"
mcp: "n/a: fixes an existing Create path or a walk check, no new capability"
---

# Research bundle walk: Create writes no design line

## Goal

Find why a research document made through Create is stored without the design line DG-329 expects between kind and type, fix the product or the walk's expectation with evidence, and make researchBundleWalk pass in full.

## Why it matters

The hosted walk step researchBundleWalk fails one check, 'the saved outline is a research document (kind: research, type: Research Topic)', which expects /^---\nkind: research\ndesign: [\w.-]+\ntype: Research Topic\n/ (comment: 'DG-329: Create names the design between the two'). The stored head begins '---\nkind: research\ntype: Research Topic\ntitle: ...', with no design line in its first 80 characters. Observed on main c9ceda76 (2026-11-22, 42 s run) and again on the DG-362 and DG-317 branches, so it predates that batch. In src/home/create-dialog.tsx the document path adds a design (setDesignName) only when a document design is listed or preselected (docDesignNames, documentPreselection); whether the walk's server lists none, the research start is excluded, or the line is written elsewhere is not traced. DG-329 (design picker and defaults) is still active and its log does not mention this step.

## Milestones

- [ ] Cause found and recorded: product fault (Create omits the design for a research start) or walk expectation out of date, with the evidence.
- [ ] The fix lands with a test that fails without it; researchBundleWalk passes every check.

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)
