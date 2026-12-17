---
type: "Roadmap Item"
title: "Design and theme picker, defaults, Properties › Design"
description: "Authors pick a story or document design when creating and switch later in Properties › Design, standalone diagrams and illustrations pick a theme, and content without a name uses the tenant default and says so."
tags: ["roadmap", "DG-329"]
timestamp: "2026-12-06T19:29:03Z"
status: "done"
depends_on: ["DG-321", "DG-325", "DG-322", "DG-228"]
effort: "M (3 days)"
mcp: "n/a: picker UI over existing design routes"
priority: "P1"
---

# Design and theme picker, defaults, Properties › Design

## Goal

Authors pick a story or document design when creating and switch later in Properties › Design, standalone diagrams and illustrations pick a theme, and content without a name uses the tenant default and says so.

## Why it matters

H3: many designs, an admin-set default, and author choice at creation and later.

## Milestones

- [x] Design choice in the story chooser and document create dialog writes front matter
- [x] Properties › Design for stories and documents; Theme for standalone diagrams
- [x] Default diagnostic; starters stop taking the first template
- [x] Screenshot set, design-critic PASS, reuse and accessibility checks; designPickerWalk

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- The Design choice in the story chooser and the document create dialog, preselected to the tenant default, with thumbnails; it writes `template:` or `design:` into the front matter.
- Properties › Template renamed Properties › Design (follow or pinned, what changed, Pin, Switch, Compare, Open design) for stories and documents; a Theme choice for standalone diagrams and illustrations.
- The "Uses the default design" diagnostic; `story-starters.ts` stops taking the first readable template.

**Out:** Theme pins for authors (never offered); designs for diagrams beyond the theme choice.

## Depends on

DG-321, DG-325, DG-322, DG-228. Every Design UI item depends on DG-322 (prototype approved).

## Files to reuse

`src/managed/story-template-panel.tsx`, `src/managed/story-starters.ts`, the create dialogs, DG-228's compare, DG-322 prototype components.

## Steps and checks

- [ ] Creating from each starter writes the chosen design's name into the front matter; switching changes one front-matter line in one undo step (browser test).
- [ ] A story without `template:` renders with the default and shows the diagnostic; a document without `design:` likewise.
- [ ] Properties shows one line with the package version once ("Corporate 2027 · story design Bright · version 1.4 · following latest") and no separate design or theme pin control (reworded for the theme package, owner 2026-12-06).
- [ ] Named browser test: proposed walk step `designPickerWalk`; `createTemplateWalk` and DG-228's starter walk step stay green.
**Binding UI checks (owner 2026-11-07, concept §6; none is optional):**
- [ ] Screenshot set in light, dark and a 390 px phone, empty and filled, for every screen this item touches, matching the approved DG-322 prototype reference (differences listed and accepted by the design critic).
- [ ] Design-critic PASS recorded on the exact SHA under review.
- [ ] brand-ui reuse audit: `brand-ui audit --strict` clean and a written list showing every control is a brand-ui or existing Atlas component (no hand-rolled replica).
- [ ] Accessibility check: the whole flow by keyboard alone with visible focus, Escape cancels, contrast AA for text and 3:1 for controls and focus, colour never the only signal.
- [ ] Every state shown and screenshotted: empty, loading, error, restricted, conflict, read-only.
- [ ] Motion uses only `--t-fast`, `--t-base`, `--t-slow` with the brand-ui easings, and reduced motion removes it.
- [ ] `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

## Effort

M (3 days).

## Owner-gated steps

Owner look approval of the picker and Properties screenshots.
