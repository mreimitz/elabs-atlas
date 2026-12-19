---
type: "Roadmap Item"
title: "Drafts, review and impact report for themes and designs"
description: "Themes, story designs and document designs go through draft, proposal, review and publication, with an impact report per kind, self-approval after the report, and named design owners per section."
tags: ["roadmap", "DG-326"]
timestamp: "2026-12-19T09:57:10Z"
status: "done"
depends_on: ["DG-321", "DG-325", "DG-322", "DG-228"]
effort: "M (3 days)"
mcp: "follow-up DG-335"
priority: "P1"
---

# Drafts, review and impact report for themes and designs

## Goal

Themes, story designs and document designs go through draft, proposal, review and publication, with an impact report per kind, self-approval after the report, and named design owners per section.

## Why it matters

H2, H6 and H7: every design change is reviewed and versioned, and nobody approves blind.

## Milestones

- [x] New package draft from latest or an earlier version; submit the package; named owners per section edit the members in their section (reworded for the theme package, owner 2026-12-06)
- [x] One impact report per package, by member kind, light and dark samples, contrast drops (reworded for the theme package, owner 2026-12-06)
- [x] Approve enabled only after the report; self-approval allowed
- [x] Screenshot set, design-critic findings fixed (two rounds; a third waived by the lead once the walk passed, 2026-12-19), reuse and accessibility checks; designReviewWalk

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- New draft from latest or an earlier version; submit; proposals from non-owners reviewed by the section's owners (H7).
- Impact report per kind (concept §4.2): theme proposals count followers per kind and show up to three samples per kind in light and dark, and list every contrast pair that drops below threshold; document design proposals draw five documents under both versions.
- Approve enabled only after the report has loaded and been opened; self-approval allowed (H6); major migration reports and inbox wording per kind.

**Out:** Visual editing.

## Depends on

DG-321, DG-325, DG-322, DG-228. Every Design UI item depends on DG-322 (prototype approved).

## Files to reuse

`server/managed/template-review-services.mjs`, `src/managed/template-proposal-review.tsx`, `src/managed/reviews-view.tsx`, `templateMigrationReport`, migration 079's tables.

## Steps and checks

- [ ] A package minor proposal lists every following story, document, diagram and illustration count, with samples; approving it changes the live view of a following story and document, not their as-approved views (DB and browser tests) (reworded for the theme package, owner 2026-12-06).
- [ ] A section owner sees "New draft" only for the package members of that section; the administrator sees it everywhere, for the package and every member (moved from DG-325) (reworded for the theme package, owner 2026-12-06).
- [ ] Approve is disabled until the impact tab has loaded; a design owner can approve their own proposal afterwards; a reader cannot approve (browser test).
- [ ] A package major leaves following content on the old major and lists it (reworded for the theme package, owner 2026-12-06).
- [ ] Named browser test: proposed walk step `designReviewWalk`; `reviewWalk` stays green.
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

Owner look approval of the impact tab screenshots.
