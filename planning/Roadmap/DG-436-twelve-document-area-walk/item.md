---
type: "Roadmap Item"
title: "Twelve document-area walk steps pass on main again"
description: "The twelve document-area hosted browser walk steps that fail reproducibly on main a717fb40 (explorerWalk, documentWalk, documentTemplateWalk, documentChangeAwarenessWalk, imageAssetWalk, projectsPeopleWalk, productPageWalk, documentGalleriesWalk, customerStoryWalk, blockPanelWalk, documentContextMenuWalk, atlasLinksWalk) pass again, each failure traced to either a walk expectation that predates stored heading ids or new menu entries, or a product regression fixed in code."
tags: ["roadmap", "DG-436"]
timestamp: "2026-11-23T03:40:38Z"
status: "active"
mcp: "n/a: walk test and UI regression fixes, no hosted capability"
---

# Twelve document-area walk steps pass on main again

## Goal

The twelve document-area hosted browser walk steps that fail reproducibly on main a717fb40 (explorerWalk, documentWalk, documentTemplateWalk, documentChangeAwarenessWalk, imageAssetWalk, projectsPeopleWalk, productPageWalk, documentGalleriesWalk, customerStoryWalk, blockPanelWalk, documentContextMenuWalk, atlasLinksWalk) pass again, each failure traced to either a walk expectation that predates stored heading ids or new menu entries, or a product regression fixed in code.

## Why it matters

The supervisor's full walk proof is red; DG-165 (block panel) cannot retire while blockPanelWalk fails, and layout failures (gallery wider than the text column, the explorer list scrolling sideways at 1024 px) may be real regressions.

## Milestones

- [x] each of the twelve steps has a recorded cause: outdated expectation or product regression
- [x] product regressions fixed in code with fail-without-fix proof; outdated expectations follow the shipped behaviour without weakening
- [ ] each step passes with pnpm gate --walk -- --only <step>, run one at a time; pnpm gate green on the final head

## Linked research

No linked research yet.
