---
type: "Roadmap Item"
title: "Visual layer in the dialect: visual: block (boxes, lanes, pills, hides, flow overrides), zone roles, derivation rules, materialize, catalog capability field"
description: "Visual layer in the dialect: visual: block (boxes, lanes, pills, hides, flow overrides), zone roles, derivation rules, materialize, catalog capability field"
tags: ["roadmap","DG-36","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "L (4 days)"
depends_on: ["DG-26","DG-24"]
source: "apps/diagram/planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md, apps/diagram/planning/Research/RS-05-style-system/outputs/2026-09-27-style-system-concept.md — visual-lens concept §3, §6; style-system concept §2.3, S8"
---


# DG-36 Visual layer in the dialect

Read both concept docs (`2026-09-27-visual-lens-concept.md`, `2026-09-27-style-system-concept.md`, decisions S1–S9) and `docs/verified-apis.md` first.

## Hardened R1 contract — 2026-09-29

Scope: typed partial visual structure, zone roles, capability metadata, pure derivation/resolution and explicit YAML materialization/update. Preserve existing parent/vendor grouping unless authored membership or actual capability metadata supplies a stronger signal. No other anatomy/profile/platform expansion.

Contract: lane.id and box.lane are arbitrary IDs; lane.role is the existing enum. Explicit boxes claim members, remaining nonhidden nodes derive. Omitted collections derive; flow entries override corresponding aggregated pairs and do not remove unrelated flows. controlPlane lists technical members and lifts their containing boxes into the upper band without duplication. sub is a subset of technical members, not nested box IDs. Flow cycles are valid; bound reference traversal and reject duplicate/unknown membership, invalid lane/process IDs and hidden/member contradictions with source positions. Use fixed R1 process vocabulary now, allow context from later style resolver. Both actual visual pane and morph must consume the same resolved lens.

Steps and checks: (1) types/schema/normalize/validate and exact template compatibility; (2) pure resolveVisual and aggregation tests including named lanes, overrides, control plane, hidden/sub/reference IDs; (3) capability field through bundled/server catalog; (4) yaml Document materialize/update that preserves technical content/comments/aliases and is idempotent; (5) root UI/editor integration with explicit edit transaction, diff preview and undo, never writes in view mode; (6) MCP parity/negative write proofs and browser templates; (7) independent review/app gates/merge. Stop on a real syntax conflict with shipped templates or proposed breaking change, not stale broad requirements.

Core worker owns dialect/schema/pure visual/catalog/materializer/tests in diagram/roadmap-visual (5441). Root owns renderer/layout/morph/UI/editor/prompts/shared docs and merges. All other workers' edits must be preserved.

## Finding

- A marketecture picture is the same model at coarser grain: boxes = groups of technical nodes, lanes = zone roles, pills = stage annotations, flows aggregated. The `visual:` layer holds only structure (no colours, no hero — those come from theme + profile). Derivation rules give every technical diagram a first visual lens; `materialize` writes it into the file for hand-tuning.

## Change

1. Dialect: `visual: { controlPlane[], lanes[{id, role, title, of[]}], boxes[{id, lane, title, members[], processes[], sub[], aside}], flows[{from, to, process, label}], hide[] }`; zones gain `role` (sources | vendor-cloud | customer-managed | customer-vpc | targets); validation of member ids (each technical node in at most one box), lane roles, pill vocabulary (from the profile/workspace), cycles.
2. `derive.ts`: rules §3 of the visual-lens concept (lane from owner/kind/provider-vs-hero; boxes by lane × kind × parent, titled by catalog `capability`; named products keep their own box; access/network-only nodes fold into an aside box); `aggregate-flows.ts` (box→box, data solid / others dashed, bidirectional merge, ELT badge rule); pills from catalog tags via the profile's `fromTags`.
3. `materialize.ts`: write the derived layer as `visual:` through the yaml Document (comments preserved); an "Update from derivation" diff when the technical graph changed.
4. Catalog: `capability` on every entry (fill-catalog prompt extended); `author-diagram` prompt teaches the visual layer.
5. Fixtures: the lakehouse, ClickHouse and Analytics Server examples get hand-tuned `visual:` blocks; `#dev/spec-check` shows derived vs materialized.

## Acceptance

- The lakehouse example derives lanes/boxes matching `docs/visual-lens-mock.png` within reason (same 7 boxes, same lanes) with no `visual:` block; materialize writes a block that re-derives to itself (idempotent); validation catches a node in two boxes and an unknown pill.

## Test / gate

Browser recording/screenshots as listed in Acceptance; `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src` (raw colours are allowed only under `profiles/**` and `themes/**`); root `pnpm typecheck && pnpm lint` still exclude the app.

## Orchestrator notes

**Hardening pending:** before this wave starts, verify every API named here in the source, update `docs/verified-apis.md`, expand `## Change` into numbered Steps→Check with file skeletons, and add Stop conditions — as DG-20…22 have.

Opus. Keep `src/spec/visual/**` React-free; the renderer (DG-37) consumes its output.

## R1 completion — 2026-09-29

Authored visual structure, bounded component inheritance, metadata-only flow overrides, preview/apply and isolated undo, editor completions and shared morph geometry are merged to origin/main753a4dd5. Integrated436Node tests, appbuild/typecheck/lint/audit,58Monaco checks,22navigation checks, template light/dark and phonepreview proofs pass. Allindependentreview findingsclosed. SharedDiffEditor cancellation and narrowMonaco0.55.1 service-lifetime dependency patch cover rapidpreviewclosure;583editorunits and2Storybookstoriespass. Evidence:`.evidence/roadmap-visual/`; durablefindings:`docs/findings/DG-36.md`.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-36-visual-layer.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-36
title: "Visual layer in the dialect: visual: block (boxes, lanes, pills, hides, flow overrides), zone roles, derivation rules, materialize, catalog capability field"
status: done
priority: P0
effort: L (4 days)
wave: 3
depends_on: [DG-26, DG-24]
blocks: [DG-37, DG-38]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/spec/dialect/* (`visual:` schema, zone `role`)
  - apps/diagram/src/spec/visual/derive.ts (new — lanes/boxes/flows/pills from the technical graph + catalog)
  - apps/diagram/src/spec/visual/materialize.ts (new — write the derived layer into the YAML)
  - apps/diagram/src/spec/visual/aggregate-flows.ts (new)
  - apps/diagram/catalog/* (`capability` field via the fill-catalog prompt)
  - apps/diagram/mcp/prompts/fill-catalog.md, author-diagram.md (visual layer)
  - apps/diagram/docs/dialect-v1.md (visual section)
source: apps/diagram/docs/2026-09-27-visual-lens-concept.md, apps/diagram/docs/2026-09-27-style-system-concept.md — visual-lens concept §3, §6; style-system concept §2.3, S8
```
