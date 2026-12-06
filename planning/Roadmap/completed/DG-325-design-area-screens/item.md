---
type: "Roadmap Item"
title: "Design area: navigation, overview and read screens"
description: "The Design area is in the main navigation and everyone signed in can read its overview, themes, artwork, story designs and document designs, matching the approved prototype."
tags: ["roadmap", "DG-325"]
timestamp: "2026-12-06T19:29:00Z"
status: "done"
depends_on: ["DG-320", "DG-321", "DG-322"]
effort: "M (3 days)"
mcp: "n/a: read screens over existing design routes"
priority: "P1"
---

# Design area: navigation, overview and read screens

## Goal

The Design area is in the main navigation and everyone signed in can read its overview, themes, artwork, story designs and document designs, matching the approved prototype.

## Why it matters

H1: one place to see and curate the company look; read screens come before editing.

## Milestones

- [x] Navigation entry, route and Explorer root
- [x] Overview and the four read screens with every state
- [x] Set as default; the old Catalog artwork address opens Design › Artwork (owner decision 2026-11-19 removed the Catalog shelf)
- [x] Screenshot set matches the prototype; design-critic PASS; reuse and accessibility checks; designAreaWalk

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- Design is one root in the ordinary navigation tree, with its sections and published entries nested there. It is not a document tab and has no fixed entry beside Reviews/Trash, secondary navigation panel or separate breadcrumb row. The existing global breadcrumb row shows Design, section and entry (owner correction 2026-11-13). The managed route remains `view: "design"`.
- Overview and the read screens Themes, Artwork, Story designs and Document designs (concept §2.2), with every state; "Set as default" for administrators, with "New draft" moved to DG-326; the former Catalog artwork address opens Artwork (owner decision 2026-11-19 removed the Catalog's Document artwork shelf and folder, replacing "Open in Design").
- Phone: full reading at 390 px.

**Out:** Editing (DG-327, DG-328), review (DG-326).

## Depends on

DG-320, DG-321, DG-322. Every Design UI item depends on DG-322 (prototype approved).

## Files to reuse

`src/managed/areas.ts`, `navigation.tsx`, `nav-labels.ts`, `src/routes/use-hash.ts`, `template-preview.tsx`, the DG-322 prototype components.

## Steps and checks

- [ ] A reader opens every section and preview and sees no edit control; an administrator sees "Set as default". (The section owner's "New draft" check moved to DG-326, which adds the create control.)
- [ ] Opening a section's first view takes under 1 s on the seeded tenant (measured in the browser test).
- [ ] Named browser test: proposed walk step `designAreaWalk` (reader, section owner, administrator, phone).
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

Owner look approval of the screenshot set, shown beside the prototype.

## Log

- 2026-11-19: Owner decision: document artwork shows only in Design › Artwork. The Catalog's Document artwork shelf, its sidebar folder and the Explorer's Document artwork folder are removed; the old address `#home&collection=catalog&vendor=design` opens `#m/design/artwork`. The document Insert menu and the server and MCP catalog (`vendor: "design"`) are unchanged. `src/catalog/design-shelf.tsx` is deleted (its frozen administrator controls are recoverable from git for DG-328). Walk checks retargeted: `whitepaperWalk` reads the pieces on Design › Artwork, `designChangesWalk` asserts no Catalog shelf or folder and the redirect, `designAreaWalk` follows the old address.
