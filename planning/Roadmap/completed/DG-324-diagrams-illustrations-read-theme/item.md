---
type: "Roadmap Item"
title: "Diagrams and illustrations read their theme"
description: "Diagram style profiles and illustrations take every brand colour from their theme: embedded ones from the host story or document, standalone ones from their own theme or the tenant default, on screen, in print and in the published viewer."
tags: ["roadmap", "DG-324"]
timestamp: "2026-12-18T17:06:13Z"
status: "done"
depends_on: ["DG-321", "DG-323"]
effort: "M (3 days)"
mcp: "n/a: rendering reads the theme, no new capability"
priority: "P1"
---

# Diagrams and illustrations read their theme

## Goal

Diagram style profiles and illustrations take every brand colour from their theme: embedded ones from the host story or document, standalone ones from their own theme or the tenant default, on screen, in print and in the published viewer.

## Why it matters

H9 and H10: diagrams and illustrations are derived from the theme now, not later, so one approved theme change reaches every picture.

## Milestones

- [x] Marketecture profile and illustration tokens read theme roles; no colour literals left
- [x] Host-theme rule for embedded diagrams and illustrations; theme front matter for standalone
- [x] Published viewer and PDF embed the resolved values
- [x] Parity screenshots light and dark pixel-identical

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- `pack/<org>/style/org-marketecture.yaml` replaces every hex with `var(--atlas-brand-diagram-…)`; `followTheme: false` keeps its meaning.
- `src/illustration/inline/tokens.ts` and `print-tokens.ts` read the resolved theme's `illustration` roles; `src/illustration/kit/tokens.mjs` keeps geometry only; `profiles-v1.mjs` brand values read the theme.
- Host-theme rule: an embedded diagram or illustration takes its story's or document's theme; a standalone one its own `theme:` or the tenant default; the published viewer and the PDF embed resolved values.
- The no-literal scan extended to `src/style/profiles/` and `src/illustration/inline/`.

**Out:** The theme picker UI for diagrams (DG-329); new diagram roles beyond today's values.

## Depends on

DG-321, DG-323.

## Files to reuse

`src/style/resolve-style.ts`, `src/style/profile-paint.ts`, `src/style/profiles/atlas-clean.yaml` (already `var()` based), the DG-321 emitter.

## Steps and checks

- [ ] A marketecture diagram and a kit illustration are pixel-identical before and after in light and dark, on the canvas, in a document's Pages view, in the PDF and in the published viewer.
- [ ] A fixture theme `event` overriding `brand.accent` recolours an embedded diagram's hero and an illustration's accent in a story using `event`, and not the same diagram standing alone on the default (browser test).
- [ ] Walk steps `illustrationAuthoringWalk`, `illustrationKindWalk`, `documentFiguresWalk` and `visualRoundTripWalk` pass; proposed new step `themedDiagramWalk` covers the host-theme rule.
- [ ] `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

## Effort

M (3 days).

## Owner-gated steps

The owner confirms the before/after screenshot pairs.
