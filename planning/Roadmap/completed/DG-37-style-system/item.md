---
type: "Roadmap Item"
title: "Style system: profile schema + loader + cascade, four box anatomies, lens renderers, profile linter, atlas-clean / atlas-visual / org-marketecture"
description: "Style system: profile schema + loader + cascade, four box anatomies, lens renderers, profile linter, atlas-clean / atlas-visual / org-marketecture"
tags: ["roadmap","DG-37","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "L (5 days)"
depends_on: ["DG-36","DG-20","DG-21"]
source: "apps/diagram/planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md, apps/diagram/planning/Research/RS-05-style-system/outputs/2026-09-27-style-system-concept.md — style-system concept §2, §4, §5; S4, S5"
---


# DG-37 Style system

Read both concept docs (`2026-09-27-visual-lens-concept.md`, `2026-09-27-style-system-concept.md`, decisions S1–S9) and `docs/verified-apis.md` first.

## R1 execution contract — 2026-09-29

This contract supersedes the broad historical checklist below, per CURRENT and success-plan §3.3. Exactly two bundled profiles (`src/style/profiles/atlas-clean.yaml`, `org-marketecture.yaml`), capability-list anatomy, theme → workspace → diagram selections, no folder override/editor/API/custom profile discovery. organization theme binds hero `org` and fixed visual ground; other themes bind no hero and preserve existing semantic owner paint. Technical defaults remain unchanged. Fidelity is approximate, not vendor-certified.

Steps → checks: pure bounded loader/schema/cascade/config races → Node tests; typed diagram choices → positioned compiler and actual MCP refusal tests; shared renderer/morph snapshot → four-theme forward/backward/reversal and theme-change checks; read-only workspace config changes → one existing SSE connection, last-good invalid updates, deletion defaults and zero browser writes; fixed paint/chrome/export → desktop/phone review plus three-showcase SVG/PNG proof. Cancel an obsolete transition before applying changed theme paint. Merge only after review must-fixes and app/repository gates close.

## R1 closure — 2026-09-29

Merged/pushed `ac5033de`. Profile core and renderer independently reviewed; all four findings closed. 448 Node checks, actual MCP6, four-theme config/read-only browser tests, normal forward/reverse/mid-flight reversal, theme-change cancellation, nine SVG/PNG exports across three showcases, app typecheck/build/audit, 98 repo rules and17 generated-artifact checks pass. Lint0errors/11existingwarnings. Evidence `../.evidence/roadmap-styles/` and independent reports under `../.evidence/roadmap-2026-09-28/reviews/style-*.md`. Historical broader checklist below remains deferred where CURRENT cuts it; no exact vendor-fidelity or new performance-budget claim is made. DG43 still owns published artifact integration.

## Finding

- Vendor conventions are tokens over an invariant model (research §1). One schema for both lenses; renderers paint by ROLE from the active profile, never by node; raw hexes are legitimate only inside profile files. The cascade is theme → workspace → folder → diagram (S1); `hero` is never in the cascade.

## Change

1. Schema + types from the concept §2.2 (ground, typography, roles, zones, boxes, pills, flows, icons, layout, forbid, fidelity, extends); loader with `extends` merge; `resolve-style.ts` returning the effective profile per lens with provenance; `lint-profile.ts` reporting `forbid` violations and missing tokens as diagram issues.
2. Built-ins: `atlas-clean` (technical; DG-20's look expressed as tokens, `followTheme: true`), `atlas-visual` (neutral marketecture, light, owner-coloured when no hero — S3), `org-marketecture` (the deck, `fidelity: verified`, plus the four opt-in toggles off by default — S7).
3. Anatomies + renderers: `capability-list` (the organization/SAP), `icon-tile` (AWS/Azure), `typed-shape` (Salesforce), `product-card` (GCP); zone panels with role accents; pills; flow strokes/dashes/markers/badges/step circles; mono vs brand icon mode; hero logo placement.
4. Technical lens reads its profile (so `aws-reference` later only adds a file).
5. Workspace: `atlas.config.yaml` + folder `.atlas.yaml`; `/api/styles/*`.

## Acceptance

- Lakehouse renders in the visual lens with `org-marketecture` matching the mock's structure and the deck's rules (screenshot beside slide 9); switching the workspace visual profile to `atlas-visual` re-renders every open diagram; the linter flags a diagram-level colour override under org-marketecture; no raw colour outside `profiles/**` (audit + grep).

## Test / gate

Browser recording/screenshots as listed in Acceptance; `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src` (raw colours are allowed only under `profiles/**` and `themes/**`); root `pnpm typecheck && pnpm lint` still exclude the app.

## Orchestrator notes

**Hardening pending:** before this wave starts, verify every API named here in the source, update `docs/verified-apis.md`, expand `## Change` into numbered Steps→Check with file skeletons, and add Stop conditions — as DG-20…22 have.

Opus. Build atlas-clean first (technical lens must not regress vs DG-20 screenshots), then the visual renderer against the organization profile.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-37-style-system.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-37
title: "Style system: profile schema + loader + cascade, four box anatomies, lens renderers, profile linter, atlas-clean / atlas-visual / org-marketecture"
status: done
priority: P0
effort: L (5 days)
wave: 3
depends_on: [DG-36, DG-20, DG-21]
blocks: [DG-38, DG-39, DG-41, DG-42]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/profiles/*.yaml (new, built-in: atlas-clean, atlas-visual, org-marketecture)
  - apps/diagram/schema/style-profile.v1.schema.json (new, generated)
  - apps/diagram/src/style/profile-types.ts, load-profiles.ts, resolve-style.ts (cascade), lint-profile.ts (new)
  - apps/diagram/src/style/anatomies/{capability-list,icon-tile,typed-shape,product-card}.tsx (new)
  - apps/diagram/src/visual/* (new — visual-lens node/zone/edge/pill/badge renderers reading the profile)
  - apps/diagram/src/nodes/*, src/edges/*, src/chrome/* (technical lens reads atlas-clean tokens from the profile instead of literals)
  - apps/diagram/workspace/atlas.config.yaml (new), `.atlas.yaml` support in the workspace service
  - apps/diagram/server/workspace-plugin.mjs (`/api/styles/*` read/write)
source: apps/diagram/docs/2026-09-27-visual-lens-concept.md, apps/diagram/docs/2026-09-27-style-system-concept.md — style-system concept §2, §4, §5; S4, S5
```
