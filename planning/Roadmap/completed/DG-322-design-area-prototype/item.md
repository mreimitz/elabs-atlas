---
type: "Roadmap Item"
title: "Design area high-fidelity prototype"
description: "An interactive high-fidelity prototype of the Design area overview, the theme editor, the story design editor (master and layouts) and the design picker, built from the real brand-ui components on fixture data, approved by the owner and the design critic."
tags: ["roadmap", "DG-322"]
timestamp: "2026-11-11T08:48:44Z"
status: "done"
depends_on: []
effort: "M (3 days)"
priority: "P1"
---

# Design area high-fidelity prototype

## Goal

An interactive high-fidelity prototype of the Design area overview, the theme editor, the story design editor (master and layouts) and the design picker, built from the real brand-ui components on fixture data, approved by the owner and the design critic.

## Why it matters

The owner requires a flawless, premium UI; approving the look and flows before any Design UI is built prevents building and rejecting screens, and gives every later UI item one reference to match.

## Milestones

- [x] Prototype of overview, theme editor, story design editor and picker on fixture data
- [x] Every state, light and dark, 390 px phone, keyboard path and motion shown
- [x] Reference screenshot set recorded
- [x] Owner approval and design-critic PASS recorded

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- An interactive prototype of four surfaces, built from the real brand-ui components and existing Atlas components on fixture data: the Design overview, the theme editor (roles grouped Brand, Slides, Documents, Diagrams, Illustrations; inherited or overridden; contrast labels; live preview of slide, page, diagram, illustration; light/dark switch), the story design editor (master zones and layouts on the 1920 × 1080 canvas, duplicate layout, source split) and the design picker in the story chooser and Properties › Design.
- Every state of concept §6 (empty, loading, error, restricted, conflict, read-only), light and dark, a 390 px phone, the keyboard path and the motion spec.
- Served only on the test sign-in of `pnpm dev`, behind a prototype route; no server writes. Its components are written to be kept: later items replace the fixture source, not the screens.
- The approved reference screenshot set recorded in `docs/findings/` (append-only).

**Out:** Server routes, persistence, real resolution, document design editor (follows the same language; its screens are prototyped in DG-328's first step).

## Depends on

None (it may run beside DG-320 and DG-321).

## Files to reuse

`@elabs-ai/components-ui` (`Card`, `Tabs`, `ColorPicker`, `Select`, `Combobox`, `ToggleGroup`, `Slider`, `Dialog`, `Sheet`, `Tooltip`, `Badge`, `Alert`, `Skeleton`, `EmptyState`, `Breadcrumb`, `Kbd`, `ResizablePanelGroup`); `PersonAvatar`; `src/managed/template-preview.tsx`; `src/story-editor/box-layer.tsx`, `layout-picker.tsx`, `geometry-fields.tsx`; the Reviews page and Explorer layouts; the story studio (DG-293) rail and inspector.

## Steps and checks

- [x] The four surfaces are clickable end to end on fixture data, in light and dark and at 390 px.
- [x] A colour edit in the prototype's theme editor repaints the preview in under 100 ms at the 95th percentile, measured in the browser test.
- [x] Named browser test (proposed walk step `designPrototypeWalk`) opens each surface, drives the keyboard path and records the screenshot set.
**Binding UI checks (owner 2026-11-07, concept §6; none is optional):**
- [x] Screenshot set in light, dark and a 390 px phone, empty and filled, for every screen this item touches, matching the approved DG-322 prototype reference (differences listed and accepted by the design critic).
- [x] Design-critic PASS recorded on the exact SHA under review.
- [x] brand-ui reuse audit: `brand-ui audit --strict` clean and a written list showing every control is a brand-ui or existing Atlas component (no hand-rolled replica).
- [x] Accessibility check: the whole flow by keyboard alone with visible focus, Escape cancels, contrast AA for text and 3:1 for controls and focus, colour never the only signal.
- [x] Every state shown and screenshotted: empty, loading, error, restricted, conflict, read-only.
- [x] Motion uses only `--t-fast`, `--t-base`, `--t-slow` with the brand-ui easings, and reduced motion removes it.
- [x] `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

## Effort

M (3 days).

## Owner-gated steps

**Owner approval** of the prototype and its reference screenshots, and a **design-critic PASS**, both recorded in the item before DG-325, DG-326, DG-327, DG-328 or DG-329 starts building. The approval is a live step: if it cannot happen in the session, the item stays active and the waiting step is noted for the owner.
