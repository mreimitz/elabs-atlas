---
type: "Roadmap Item"
title: "Harvest inventory: every library gap from DG-01…18 with evidence — the input for the P4 track"
description: "Harvest inventory: every library gap from DG-01…18 with evidence — the input for the P4 track"
tags: ["roadmap","DG-19","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "S (1 day)"
depends_on: ["DG-15","DG-16","DG-17","DG-18"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §3, §7 P4; docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md §6"
---


# DG-19 Harvest inventory

## Finding

- Every item from DG-03 onward writes a `docs/findings/DG-NN-*.md` with the library gaps it hit. P4 — moving the generic parts into `@elabs-ai/components-flow/architecture`, `flow/spec`, `icons`, `editor`, `ui` — is a **repo** roadmap track (it changes published packages) and needs one consolidated, evidence-backed input in the house review format, aligned with the flow review's phases 1–3 so the two efforts become one track, not two.

## Change

1. Read all findings docs and the code under `apps/diagram/src`; classify every gap: **(a)** primitive missing in the library (with the proposed API, the app file that works around it, and which review phase it belongs to), **(b)** app-local by design (custom node components, vendored icons), **(c)** dialect/spec changes for v0.1.
2. Write `docs/2026-xx-xx-harvest-inventory.md` in the style of `docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md`: verdict, gap table with file:line evidence, the `flow/architecture` subpath export list, the `flow/spec` core mapping (which app files become which package files), the `defineFlowNodeType` definitions the six node kinds + zone + edge would need, `icons` scheme proposal, `editor` `monaco-yaml` proposal, `CanvasShell` export proposal, `Legend` swatch proposal, `layoutFlowElk` group-options proposal — each with an acceptance test that is "the app consumes the library version and its screenshots are unchanged".
3. Propose the P4 track skeleton (RM numbering to be allocated in the repo `roadmap/`, waves, ADR need — likely one ADR for `flow/architecture` + FlowSpec v1 together) — as a section, not as files outside `apps/diagram`.
4. Update the plan's §3 harvest map and §7 with what actually happened; fill the roadmap README's Outcome.

## Acceptance

- Every gap in every findings doc appears in the inventory table exactly once, with evidence and a proposed home.
- The maintainer reads it and either opens the P4 track or sends it back — this item closes only on his explicit word.

## Test / gate

Docs only; Prettier clean.

## Orchestrator notes

Nothing under `packages/`, `registry/` or the repo `roadmap/` is touched by this item — P4 starts from the maintainer's decision, not from this file.

**Carry-forward (gaps to inventory, besides every findings doc):** wave-1 review M6 (ServiceLogo mono mask / `srcDark` — provider marks vanish in dark), B1 (`FlowEdgeLabel` under child nodes), M3 (fit does not reserve panels), M2 (zone header parts), M7 (`--flow-edge` 2.95:1 in org-light), m2 (floating panel surface not capped to its pane), m4 (no focus restore after keyboard delete). Wave 2 (hardening): CodeEditor aria props miss Monaco's EditContext surface, `ScrollArea` table wrapper defeats `truncate`, `ConfirmDialog` has no focus return without a trigger, flow does not re-export `useNodes`/`useEdges`/`useNodesInitialized`/`FitViewOptions`, `collapseGroup` snapshot restores stale data.

**Accepted 2026-09-27 by the maintainer:** the inventory and the plan's Outcome stand as written; the diagram track DG-01…DG-19 is closed. Opening P4 remains a separate call (inventory §6, open point 1).

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-19-harvest-inventory.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-19
title: "Harvest inventory: every library gap from DG-01…18 with evidence — the input for the P4 track"
status: done
priority: P0
effort: S (1 day)
wave: 3
depends_on: [DG-15, DG-16, DG-17, DG-18]
blocks: []
agent: brand-ui-docs-writer
model: opus
touches:
  - apps/diagram/docs/2026-xx-xx-harvest-inventory.md (new)
  - apps/diagram/docs/2026-09-26-plan.md (§7 outcome line, §3 harvest map updated with findings)
  - apps/diagram/roadmap/README.md (statuses, Outcome section)
source: apps/diagram/docs/2026-09-26-plan.md §3, §7 P4; docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md §6
```
