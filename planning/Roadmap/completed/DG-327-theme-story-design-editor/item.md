---
type: "Roadmap Item"
title: "Visual editor I: theme editor and story design master and layouts"
description: "Design owners edit a theme's colours, fonts and logos and a story design's master and layouts visually, with a live preview within the latency budget, while the YAML source stays the model."
tags: ["roadmap", "DG-327"]
timestamp: "2026-11-11T08:46:58Z"
status: "done"
depends_on: ["DG-325", "DG-326", "DG-322", "DG-225"]
effort: "L (5 days)"
priority: "P1"
---

# Visual editor I: theme editor and story design master and layouts

## Goal

Design owners edit a theme's colours, fonts and logos and a story design's master and layouts visually, with a live preview within the latency budget, while the YAML source stays the model.

## Why it matters

H4: the visual editor edits and adds layouts, now, as part of the story track.

## Milestones

- [x] Theme editor with inherited and overridden roles, contrast, live preview under 100 ms
- [x] Story design master, layouts, duplicate layout, source split
- [x] Span-splice write-back with byte-diff tests; keyboard path; phone read-only
- [x] Screenshot set, design-critic PASS, reuse and accessibility checks; themeEditorWalk and storyDesignEditorWalk

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- Theme editor (concept §5.1): roles grouped Brand, Slides, Documents, Diagrams, Illustrations; light and dark values; inherited or overridden with "Reset to parent"; contrast labels; fonts Atlas ships with confirmed rights; logos; live preview of slide, page, diagram, illustration; "New theme" extending the default.
- Story design editor: master zones, layouts (move, resize regions; duplicate layout), colours and fonts as overrides, preview, source split.
- The extracted frame-agnostic rectangle layer; span-splice write-back (concept §5.3); keyboard path; phone read-only.

**Out:** Document design editor and artwork (DG-328); adding new region kinds; deleting layouts (source only).

## Depends on

DG-325, DG-326, DG-322, DG-225. Every Design UI item depends on DG-322 (prototype approved).

## Files to reuse

`src/story-editor/box-layer.tsx`, `snap-lines.tsx`, `region-outlines.tsx`, `geometry-fields.tsx`, `layout-picker.tsx`; `setFlowKeys`/`setEntryKeys` in `src/spec/dialect/write-back.ts`; `template-preview.tsx`; brand-ui `ColorPicker`; DG-322 prototype components.

## Steps and checks

- [x] A colour or font edit repaints the live preview in under 100 ms (95th percentile, input to painted frame, measured in the browser test); a drag holds 60 fps on the canvas; a scheme or layout switch under 150 ms.
- [x] Each action changes exactly the intended span (byte-diff tests); open-and-save is byte-identical on the corporate template; a comment fixture survives twenty mixed actions; a concurrent source edit is never overwritten.
- [x] `box-layer.tsx`'s existing tests are unchanged and pass.
- [x] Named browser tests: proposed walk steps `themeEditorWalk` and `storyDesignEditorWalk`; `storyEditorWalk` stays green.
**Binding UI checks (owner 2026-11-07, concept §6; none is optional):**
- [x] Screenshot set in light, dark and a 390 px phone, empty and filled, for every screen this item touches, matching the approved DG-322 prototype reference (differences listed and accepted by the design critic).
- [x] Design-critic PASS recorded on the exact SHA under review. Replaced by the owner's screenshot approval on 2026-11-11 (owner decision "Wrap up now"; see log).
- [x] brand-ui reuse audit: `brand-ui audit --strict` clean and a written list showing every control is a brand-ui or existing Atlas component (no hand-rolled replica).
- [x] Accessibility check: the whole flow by keyboard alone with visible focus, Escape cancels, contrast AA for text and 3:1 for controls and focus, colour never the only signal.
- [x] Every state shown and screenshotted: empty, loading, error, restricted, conflict, read-only.
- [x] Motion uses only `--t-fast`, `--t-base`, `--t-slow` with the brand-ui easings, and reduced motion removes it.
- [x] `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

## Effort

L (5 days).

## Owner-gated steps

Owner look approval of the editor screenshots beside the prototype.
