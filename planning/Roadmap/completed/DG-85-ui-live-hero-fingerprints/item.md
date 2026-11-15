---
type: "Roadmap Item"
title: "Live home hero and fingerprint covers"
description: "The Home hero renders the featured diagram as a real read-only canvas with idle flow particles, and workspace cards show vector fingerprint covers composed from each diagram's zones, nodes and flows instead of screenshots."
tags: ["roadmap", "DG-85", "ui", "P1"]
timestamp: "2026-10-10T11:42:44Z"
status: "done"
depends_on: ["DG-84", "DG-30"]
effort: "S (1 day)"
priority: "P1"
source: "docs/findings/2026-10-03-ui-concept-drafting-table.md"
track: "experience"
---

# Live home hero and fingerprint covers

## Goal

The Home hero renders the featured diagram as a real read-only canvas with idle flow particles, and workspace cards show vector fingerprint covers composed from each diagram's zones, nodes and flows instead of screenshots.

## Why it matters

The featured thumbnail is a downscaled screenshot that is unreadable at card size and not theme-aware; a live canvas and structural covers are the second slice of the drafting-table UI concept in the finding (in the source repository).

## Boundary

- `src/home/home-hero.tsx` (new): welcome copy beside a stage card that draws the featured diagram with `CompiledPreview` (own React Flow provider, no editor stores, no writes) and DG-30 particles; the stage is one link to the diagram; the first Home visit of a session reveals with `RevealGroup`.
- `src/home/use-compiled-document.ts` (new): the read → preload → compile path lifted from the library drawer's `DocumentPreview`, shared by both.
- `src/interaction/component-preview.tsx`: `className` and `particles` props on `CompiledPreview`; `ParticleLayer` mounts inside its `CanvasShell`.
- `src/workspace/search-index.ts`: `shape` on `IndexEntry` (zones with depth and marks, top-level nodes, flow count, caps) from the tolerant parse; an index version so cached entries rebuild.
- `src/home/fingerprint-layout.ts` (pure) and `src/home/fingerprint-cover.tsx` (new): the cover; `src/home/browser-cover.tsx` draws it for workspace items and no longer shows `.thumb.png` (autosave keeps writing thumbnails; other consumers untouched).
- Out of scope: canvas open animation, lens control, present mode, shell (later slices); fingerprints in tabs and the command palette.

## Acceptance

- The hero canvas reports `data-ready="true"` within 1.5 s for `examples/lakehouse-aws.yaml`; no `POST /api/workspace/thumb` while on Home; the particle canvas is present with motion allowed and absent under `data-motion-pref="reduced"`; the stage title opens the diagram.
- Workspace cards show fingerprints (plates, marks, flow ticks) in both themes at 1440 and 1024; a document without a readable shape keeps the previous box strip.
- Node tests cover shape extraction (zones by depth, nodes, all flow forms, caps, malformed input) and the layout's determinism; `pnpm check`, `pnpm format:check`, `pnpm planning:check`, `pnpm lint:claude` green.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work (branch `claude/practical-galileo-9knw8q`, with DG-84).
- [x] Verify the acceptance criteria (evidence appended to the finding). Retire with `/complete-roadmap` after merge.

## Linked research

No linked research; the design input is the finding above.
