---
type: "Roadmap Item"
title: "Live-ops layer: status dots/ghosting, phase slider, metrics in the card, story glow; legend entries"
description: "Live-ops layer: status dots/ghosting, phase slider, metrics in the card, story glow; legend entries"
tags: ["roadmap","DG-33","v2","V2","P2"]
timestamp: "2027-01-01T17:10:00Z"
status: "blocked"
priority: "P2"
release: "v2"
milestone: "Later"
track: "v2"
effort: "M (2 days)"
depends_on: ["DG-26","DG-25","DG-20"]
source: "planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md V13"
deferred_by: "Owner decision 2026-10-02; professional organization internal platform first"
mcp: "n/a: canvas overlay, no new capability"
---


# DG-33 Live-ops layer

On hold (owner decision 2027-01-01): parked in "Later", outside the order of delivery ([implementation plan](/Roadmap/plans/2027-01-01-implementation-plan.md)). Status `blocked` stands for the hold, since a roadmap item has no `proposed` status; it comes back only when the owner lifts the hold. Its dependency on DG-83 was removed the same day: DG-83 exists neither as an open nor as a retired item in this repository.

> **V2 backlog — explicitly postponed by the owner on 2026-10-02.** This work starts after the internal platform release and is not a direct or indirect V1 launch gate. Its historical feature scope remains design input.

## Current scope — 2026-10-02

Phases, live-ops metrics/status presentation, and associated legend behavior remain deferred. No live data integration or telemetry collection is implied.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../plans/current.md).

Read `docs/2026-09-27-atlas-v2-plan.md` (V13) and `docs/verified-apis.md` first.

## Finding

- V13: `status: ok|degraded|down|planned` → dot (tone colour + glyph, second channel) and `planned` ghosted/dashed; `phase: now|next|later` with a slider that dims/reveals; `metrics` in the details card (feeding DG-30 density); glow during stories (DG-20 states).

## Change

1. Status: `StatusBadge`/`FlowToneIndicator` mapping (ok → success, degraded → warning, down → destructive, planned → neutral + dashed + 60 % opacity); zones show status in the corner label.
2. Phase slider: a `ToggleGroup`/`Slider` (now | next | later) in the top bar when any phase exists; elements with a later phase than selected render ghosted; legend explains.
3. Legend: rows for used statuses and phases (non-colour channel: glyph + word).

## Acceptance

- Screenshots: a migration example with now/next/later at each slider position; statuses distinguishable in greyscale; details card shows metrics; audit clean.

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

This item remains open but is not a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/v2/DG-33-live-ops-layer.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-33
title: "Live-ops layer: status dots/ghosting, phase slider, metrics in the card, story glow; legend entries"
status: planned
track: v2
priority: P2
effort: M (2 days)
depends_on: [DG-26, DG-25, DG-20]
touches:
  - src/nodes/*.tsx (status dot, planned ghosting)
  - src/nodes/zone-node.tsx (status, phase)
  - src/edges/data-flow-edge.tsx (phase)
  - src/interaction/phase-slider.tsx (new — top bar, view mode)
  - src/chrome/build-legend.ts, diagram-legend.tsx (status + phase rows)
  - src/interaction/details-card.tsx (metrics row)
source: docs/2026-09-27-atlas-v2-plan.md V13
release: v2
milestone: V2
deferred_by: Owner decision 2026-10-02; professional organization internal platform first
```
