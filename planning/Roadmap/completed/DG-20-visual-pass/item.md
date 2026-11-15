---
type: "Roadmap Item"
title: "Visual pass to the Atlas bar (zones, nodes, edges, title block, states, motion)"
description: "Visual pass to the Atlas bar (zones, nodes, edges, title block, states, motion)"
tags: ["roadmap","DG-20","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (3 days)"
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §8, V15"
---


# DG-20 Visual pass

Read `docs/2026-09-27-atlas-v2-plan.md` §8 and V15, `docs/verified-apis.md`, `.claude/rules/conventions.md` (decoration dial, elevation, typography roles, surface separation) and `docs/review/2026-09-18-agentic-dataviz-patterns-review.md` (the house's "quiet engineering" language). Then open the three v1 examples in the browser and write down, before changing anything, what looks plain.

## Finding

- The maintainer's verdict on v1: "correct but plain". The bar (V15): cloud reference-architecture structure · flat depth accents (elevation rungs, soft provider tints, hairline rulers with fades toward the middle) · editorial infographic typography (title block, numbered callouts, chips) · live-ops feel (prepared here: glow/dim states that DG-30/31/33 animate).
- Everything later builds on these nodes/zones/edges, so the look is set now and reviewed by the maintainer before features start.

## Steps

1. **Audit** (½ day): screenshots of `lakehouse-aws`, `analytics-server-enterprise-onprem`, `clickhouse-cloud-stack` at 1920×1080, light + dark + `org-light`; annotate ≥ 12 concrete defects (crowding, weak hierarchy, edge chips fighting labels, zone headers, legend weight). Save as `docs/findings/DG-20-visual-pass.md` §1.
   **Check:** file exists with numbered defects and crops.
2. **Zones:** frames become thin `border-border` with a **corner label block** (provider mark + title + owner tag, on a `bg-card` chip overlapping the top-left corner), owner expressed by frame style + a faint tint on `bg-surface-muted` for customer, hatch (tokens decoration) for SaaS, dotted/dashed for hosted/partner; nested depth = one elevation rung lighter per level (`bg-background` → `bg-surface-muted` → `bg-card`); optional hairline **rulers** on the top edge (tick marks fading toward the middle, `--decoration` ≥ 4 only). Trust boundary = dashed `border-strong` with a shield chip.
   **Check:** greyscale screenshot still separates the four owners; `pnpm brand-ui audit --strict apps/diagram/src` clean.
3. **Nodes:** `icon` variant → 48 px mark on a `bg-card` rounded tile with `shadow-xs`, label `text-caption font-medium` below, subtitle `text-meta`; hover raises to `shadow-sm`; selected = ring only (no fill change); `card` variant → eyebrow `text-eyebrow` provider/kind, `text-body` title, `text-caption` subtitle, badge row `Badge size="sm" variant="outline"`; both get `data-dimmed` (opacity 0.35, transition) and `data-glow` (a `shadow-ring-*` halo using `--ring`) states for stories.
   **Check:** `#nodes` gallery screenshot light/dark; keyboard focus ring visible on both variants.
4. **Edges:** stroke rungs per kind (`network` thinnest, `data` default, `access` strong); label chips as one compact editorial pill (`bg-card`, `shadow-xs`, `text-caption`), protocol as `text-code` inside the pill, schedule as `text-meta` below; step marker = numbered circle `Badge` with `tabular-nums`; markers 8 px; edges get `data-dimmed`/`data-lit`.
   **Check:** `#edges` gallery; no chip overlaps its own path on the three examples.
5. **Title block:** `Heading` display rung, description `Text` (measure), a `text-meta` source line ("Atlas · <folder> · <date>"), placed top-left with a hairline rule beneath; **legend** lighter (`text-meta`, 16 px swatches, collapsed by default when > 8 entries).
6. **States:** empty canvas → `EmptyState` (ui) with "Write YAML or drop a catalog item"; loading → `Skeleton` outline of three zones; error → `StatePanel kind="error"`.
7. **Motion:** `src/motion.ts` exports `MOTION = { fast: 150, base: 250, camera: 600, ease: "cubic-bezier(.2,.8,.2,1)" }` read once from tokens if the tokens package exposes motion vars (grep `--motion` in `packages/tokens/src/themes.css`; else the literals live here, once) and gates on `data-motion-pref="reduced"`. Every transition (dim, glow, hover raise, zone collapse) uses it.
8. **Composite mock:** `fixtures/composite-mock.ts` renders one collapsed composite node (icon tile with a stacked-cards edge, title, "12 nodes" count, two labelled ports) in the lakehouse example, so the maintainer reviews the future look now.
9. **Maintainer review:** publish the before/after screenshots (three examples + the composite mock, light/dark) and stop. The item closes only on his explicit acceptance; iterate on his notes.

## Acceptance

- Findings doc §1 audit + §2 before/after per example; audit clean; greyscale check; keyboard checks; the maintainer's written acceptance.

## Test / gate

Steps 2–4 screenshots, `typecheck:local`, `lint:local`, audit.

## Stop conditions

A needed token (motion, texture) does not exist → record in findings, use the nearest existing rung, never a literal colour · the decoration hatch utility is missing → skip hatch, keep frame style.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-20-visual-pass.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-20
title: "Visual pass to the Atlas bar (zones, nodes, edges, title block, states, motion)"
status: done
priority: P0
effort: M (3 days)
wave: 0
depends_on: []
blocks: [DG-22]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/nodes/zone-variants.ts
  - apps/diagram/src/nodes/zone-node.tsx
  - apps/diagram/src/nodes/arch-node-variants.ts
  - apps/diagram/src/nodes/service-node.tsx (and the sibling node files)
  - apps/diagram/src/edges/edge-style.ts
  - apps/diagram/src/edges/edge-label-cluster.tsx
  - apps/diagram/src/edges/edge-label-size.ts (added by the orchestrator 2026-09-27 — label probe must follow the pill geometry)
  - apps/diagram/src/edges/data-flow-edge.tsx (added 2026-09-27 — stroke rungs per kind, `data-lit`)
  - apps/diagram/src/layout/zone-header-width.ts (added 2026-09-27 — header probe must follow the corner label chip)
  - apps/diagram/src/chrome/title-block.tsx
  - apps/diagram/src/chrome/diagram-legend.tsx
  - apps/diagram/src/panes/canvas-pane.tsx (empty + loading states)
  - apps/diagram/src/motion.ts (new — durations/easings read from tokens)
  - apps/diagram/src/fixtures/composite-mock.ts (new — a mocked composite node for the review)
  - apps/diagram/docs/findings/DG-20-visual-pass.md (new)
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §8, V15
```
