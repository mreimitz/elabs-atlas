---
type: "Roadmap Item"
title: "Lens switch: Technical | Visual control, profile chip (view-only swap, Apply to…), lane layout (ELK partitions + control-plane band), the smooth animated lens transition (S10), box hover/⌥-click, export/present honour the lens"
description: "Lens switch: Technical / Visual control, profile chip (view-only swap, Apply to…), lane layout (ELK partitions + control-plane band), the smooth animated lens transition (S10), box hover/⌥-click, export/present honour the lens"
tags: ["roadmap","DG-38","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "L (4 days)"
depends_on: ["DG-37","DG-27","DG-31"]
source: "apps/diagram/planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md, apps/diagram/planning/Research/RS-05-style-system/outputs/2026-09-27-style-system-concept.md — visual-lens concept §5; style-system concept §3 (5), S5"
---


# DG-38 Lens switch

Read both concept docs (`2026-09-27-visual-lens-concept.md`, `2026-09-27-style-system-concept.md`, decisions S1–S9) and `docs/verified-apis.md` first.

## R1 execution contract — 2026-09-29

Existing lens switching, reversible shared-camera morph, no-write guards, orientation gesture and active-lens export are already delivered. This continuation integrates DG-36 authored geometry and DG-37 theme/profile paint into those paths. Deterministic lane geometry and the top control-plane band are shared by live and ghost views; profile changes invalidate captured morph paint. Stories explicitly offer playback in the technical view. Profile chips, folder writes, per-step lens/export, native Fullscreen and inspector profile editors remain outside R1. Evidence must cover normal/reduced motion, interruption/reversal, read-only/tab state, both shell themes, phones and active-profile exports.

## R1 closure — 2026-09-29

Merged/pushed `ac5033de`. Profile core and renderer independently reviewed; all four findings closed. 448 Node checks, actual MCP6, four-theme config/read-only browser tests, normal forward/reverse/mid-flight reversal, theme-change cancellation, nine SVG/PNG exports across three showcases, app typecheck/build/audit, 98 repo rules and17 generated-artifact checks pass. Lint0errors/11existingwarnings. Evidence `../.evidence/roadmap-styles/` and independent reports under `../.evidence/roadmap-2026-09-28/reviews/style-*.md`. Historical broader checklist below remains deferred where CURRENT cuts it; no exact vendor-fidelity or new performance-budget claim is made. DG43 still owns published artifact integration.

## Finding

- The switch must keep the reader oriented: morph, not swap. Lane layout is a rigid partition layout (sources | … | targets, control plane on top) — ELK `partitioning` gives fixed lane order; positions must stay identical across variants (deck rule 7).

## Change

1. Top bar: `Technical | Visual` (key `L`), URL `&lens=`; profile chip with the lens's profiles; swap is view-only (`viewProfileOverride`), with Apply to diagram / folder / workspace writing through the workspace service (S5).
2. `lane-layout.ts`: ELK layered with `elk.partitioning.activate` and a partition per lane in profile order; control plane as a top band; grid snapping; boxes sized by content; identical placement for the same visual layer regardless of catalog names.
3. **Transition — the maintainer's explicit requirement (S10): a smooth animated transition, never a swap.** Implement the choreography in the style-system concept §7 exactly: four phases (settle → gather → wire → dress) over 700 ms, one continuous camera move, target layout computed before the tween starts, identity kept for elements present in both lenses, transforms/opacity only, a single scrubbable tween `t` so a mid-flight reverse is continuous, reduced motion → 200 ms cross-fade. Drill-down, ⌥-click and story lens changes reuse the same tween.
4. Box hover shows members in the details card; ⌥-click switches to technical and frames the members; story steps may set `lens:`.
5. Export/present: the active lens and the profile's ground; per-step story export honours per-step lens.

## Acceptance

- **Transition proof:** recording at 1440×900 on the lakehouse and the largest the organization reproduction — no pop at the end, ≥ 95 % of frames ≤ 16 ms (Performance panel export attached), mid-flight reverse continuous, reduced motion honoured.
- Recording: switch both ways on the lakehouse; the organization profile's lane order and control plane band hold; ⌥-click a box → technical framed on its members; view-only swap to atlas-visual leaves the file untouched (git status); Apply to folder writes `.atlas.yaml`.

## Test / gate

Browser recording/screenshots as listed in Acceptance; `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src` (raw colours are allowed only under `profiles/**` and `themes/**`); root `pnpm typecheck && pnpm lint` still exclude the app.

## Orchestrator notes

**Hardening pending:** before this wave starts, verify every API named here in the source, update `docs/verified-apis.md`, expand `## Change` into numbered Steps→Check with file skeletons, and add Stop conditions — as DG-20…22 have.

Opus. Verify ELK partitioning options in elkjs 0.12 before designing the layout.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-38-lens-switch.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-38
title: "Lens switch: Technical | Visual control, profile chip (view-only swap, Apply to…), lane layout (ELK partitions + control-plane band), the smooth animated lens transition (S10), box hover/⌥-click, export/present honour the lens"
status: done
priority: P0
effort: L (4 days)
wave: 3
depends_on: [DG-37, DG-27, DG-31]
blocks: [DG-39, DG-40]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/shell/top-bar.tsx (lens switch, profile chip)
  - apps/diagram/src/shell/mode-store.ts (lens, viewProfileOverride)
  - apps/diagram/src/layout/lane-layout.ts (new — ELK partitions, control plane band, grid)
  - apps/diagram/src/interaction/lens-transition.ts (new — members fly into boxes; reverse)
  - apps/diagram/src/interaction/details-card.tsx (box contents, ⌥-click)
  - apps/diagram/src/story/* (`lens:` per step)
  - apps/diagram/src/io/export.ts, export-menu.tsx (active lens; profile ground)
  - apps/diagram/src/panes/inspector-pane.tsx (Diagram section: lens-on-open, profiles with provenance, hero read-only)
source: apps/diagram/docs/2026-09-27-visual-lens-concept.md, apps/diagram/docs/2026-09-27-style-system-concept.md — visual-lens concept §5; style-system concept §3 (5), S5
```
