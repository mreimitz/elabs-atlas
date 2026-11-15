---
type: "Roadmap Item"
title: "Flow particles: canvas overlay, cadence/sprite/density from schedule/kind/volume, reduced motion, export-excluded"
description: "Flow particles: canvas overlay, cadence/sprite/density from schedule/kind/volume, reduced motion, export-excluded"
tags: ["roadmap","DG-30","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (3 days)"
depends_on: ["DG-26","DG-20"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §7, V12"
---


# DG-30 Flow particles

Read `docs/2026-09-27-atlas-v2-plan.md` (§7, V12) and `docs/verified-apis.md` first.

## Hardened R1 contract — 2026-09-29

Scope: schedule cadence and five kind sprites, bounded default density, real routed direction (including reverse/bidirectional), zoom-aware screen speed, offscreen culling, live reduced-motion/hidden-document/lens cancellation and export exclusion. No volume/metrics grammar, story-dimming polish or visual-lens particles; pure live pictures stay inert. Unknown/missing schedules use a modest steady profile. Existing animated dashes remain independent. Default particles flow in the technical lens; provide accessible Pause/Resume without source changes.

Verified seams: existing SVG paths carry actual route geometry; cache64 samples by identity and d, never resample merely for zoom. HTML canvas is a sibling of edge SVG below nodes/labels, not a child of SVG. Export already strips data-diagram-export=exclude. Reuse mounted technical and drill canvases. Respect both OS preference and root data-motion-pref, including live changes.

Steps and checks: (1) pure profiles/path math plus directions tests; (2) bounded single-RAF engine and viewport culling; (3) minimal mounted layer/control integration; (4) browser profiles/zoom/reroute/fold/composite/lens/document/motion/visibility tests, unchanged source/history; (5) identical PNG pixels and excluded SVG while running/paused; (6)60-edge warmed performance p50/p95/max and cadence, p95<=4ms draw target; (7) independent light/dark phone/desktop review, app gates, merge/push. Stop if actual paths cannot be identified reliably or budgets require unapproved dependency; report measured evidence before choosing workaround.

Worker owns new particles files and minimal mounting/control seams in diagram/roadmap-particles (5440). Root owns shared docs and merge. DG31 is already complete; obsolete reverse dependency below does not apply.

## Finding

- V12: always on; paused for OS reduced motion; never in exports; cadence from `schedule` (real-time continuous · hourly pulse ~2 s · nightly batch one large blob ~6 s · on-demand only while hovered), sprite from `kind` (data dots · request arrows · access user glyph · control ticks · network faint dashes), density from `volume` and `metrics.throughput`; zoom-scaled speed; off-screen edges skipped; dims with stories.
- One `<canvas>` under `.react-flow__edges` in the viewport transform is cheaper than SVG animations per edge; edge path `d` strings are already in the DOM (`path.react-flow__edge-path`), sample them with `getPointAtLength` once per geometry change.

## Change

1. `path-sampler.ts`: for each edge id read its `<path>` and cache 64 points + total length; invalidate on node move/zoom (`useStore` viewport + `onNodesChange`).
2. `profiles.ts`: pure functions returning `{ spawnEveryMs, burst, size, speed, sprite, opacity }` from edge data; hover/`on-demand` handled by the interaction store.
3. `engine.ts`: rAF loop at ≤ 60 fps, particles per edge as `t ∈ [0,1]`, draw sprites with `canvas` 2D using token colours resolved via `getComputedStyle` (re-resolved on theme change); culls edges whose bbox is outside the viewport; pauses when the tab is hidden or `prefers-reduced-motion` matches or a story dims the edge (opacity from `data-dimmed`).
4. Export: the layer is not in the cloned DOM (it is a canvas outside the flow SVG) — verify PNG/SVG stay identical to v1.

## Acceptance

- Recording of the lakehouse example: hourly pulses, a real-time stream, a nightly blob, an access user glyph; particles scale with zoom; reduced-motion → none; exports unchanged (pixel diff on one PNG).

## Test / gate

Browser recording/screenshots as listed in Acceptance; `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src`; root `pnpm typecheck && pnpm lint` still exclude the app.

## Orchestrator notes

**Hardening pending:** before this wave starts, the orchestrator verifies every API named here in the source, updates `docs/verified-apis.md`, expands `## Change` into numbered Steps→Check with file skeletons, and adds Stop conditions — as DG-20…22 have. Do not hand this item to a sonnet/haiku agent before that.

Opus. Measure: ≤ 4 ms/frame at 60 edges on the maintainer's machine; report the number.

## R1 completion — 2026-09-29

Merged and pushed to origin/main as `4f0139ad`. Bounded technical/drill particles, fixed cadence and paired bidirectionality, pause/reduced-motion, export exclusion. Full app406Node and local gates, independent review, repo98checks/470fixtures and generated17step pushgate passed. Real60flow/720particle stress:54.9fps, CPU p95 0.80ms. Evidence:`apps/diagram/.evidence/roadmap-particles/`; durable report:`docs/findings/DG-30.md`.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-30-flow-particles.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-30
title: "Flow particles: canvas overlay, cadence/sprite/density from schedule/kind/volume, reduced motion, export-excluded"
status: done
priority: P0
effort: M (3 days)
wave: 3
depends_on: [DG-26, DG-20]
blocks: [DG-31]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/particles/particle-layer.tsx (new — <canvas> synced to the React Flow viewport)
  - apps/diagram/src/particles/profiles.ts (new — schedule → cadence, kind → sprite, volume/metrics → density)
  - apps/diagram/src/particles/path-sampler.ts (new — edge path → points, cached per edge geometry)
  - apps/diagram/src/particles/engine.ts (new — rAF loop, visibility culling)
  - apps/diagram/src/panes/canvas-pane.tsx (mount)
  - apps/diagram/src/io/export.ts (exclude the layer)
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §7, V12
```
