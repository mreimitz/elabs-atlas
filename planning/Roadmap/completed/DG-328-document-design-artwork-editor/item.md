---
type: "Roadmap Item"
title: "Visual editor II: document design settings and artwork"
description: "Design owners change a document design's family, colours, fonts, logo and art positions, and add, replace or retire artwork, all into a draft that reaches documents only after approval."
tags: ["roadmap", "DG-328"]
timestamp: "2026-11-20T10:07:38Z"
status: "done"
depends_on: ["DG-323", "DG-327", "DG-322"]
effort: "M (3 days)"
mcp: "follow-up DG-335"
priority: "P1"
---

# Visual editor II: document design settings and artwork

## Goal

Design owners change a document design's family, colours, fonts, logo and art positions, and add, replace or retire artwork, all into a draft that reaches documents only after approval.

## Why it matters

H8 and H2: document designs get their settings now under review, and DG-178's open milestone is delivered under review instead of live.

## Milestones

- [x] Document design settings and art positions in the Pages view
- [x] Artwork add, replace and retire into the theme draft
- [x] DG-178 retired with its note
- [x] Screenshot set, design-critic PASS, reuse and accessibility checks; documentDesignEditorWalk

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- First step: the document design editor's screens added to the DG-322 prototype and approved by the design critic before building.
- Document design editor (H8): family chooser (fixed list), colours and fonts as overrides, logo, cover art and page art positions in the Pages view, into a draft.
- Artwork add, replace and retire into a theme draft; the design edit layer retargeted to the draft.
- DG-178 retired through `/complete-roadmap` with the note that H2 replaced its live-edit decision.

**Out:** A new document family; running header and footer editing; page layout editing.

## Depends on

DG-323, DG-327, DG-322. Every Design UI item depends on DG-322 (prototype approved).

## Files to reuse

`src/managed/design-edit-layer.tsx`, `src/managed/document-export/designs/page-art.ts`, `src/catalog/design-shelf.tsx` (deleted 2026-11-19 with the Catalog artwork shelf; recover it with `git show 753e514:src/catalog/design-shelf.tsx`), the DG-327 rectangle layer.

## Steps and checks

- [ ] Moving cover art changes one line of the draft and reaches documents only after approval (browser test).
- [ ] A piece retired in an approved theme version flags the documents naming it.
- [ ] A colour edit repaints the sample page in under 100 ms (measured).
- [ ] Named browser test: proposed walk step `documentDesignEditorWalk`; `whitepaperWalk` stays green.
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

Design-critic approval of the document editor prototype screens before building; owner look approval of the result.

Moved here from DG-323 (owner decision 2026-11-19): the owner confirms the corporate theme 1.0.0 values and the DG-323 before/after parity shots, shown with this item's screenshots.
