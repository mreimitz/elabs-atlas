---
type: "Roadmap Item"
title: "First library harvest track (P4): open the repo roadmap track from the inventory — flow/architecture subpath, flow/spec core, group auto-fit, CanvasShell export, Legend swatches, layoutFlowElk group options — and re-point the app at the library versions"
description: "First library harvest track (P4): open the repo roadmap track from the inventory — flow/architecture subpath, flow/spec core, group auto-fit, CanvasShell export, Legend swatches, layoutFlowElk group options — and re-point the app at the library versions"
tags: ["roadmap","DG-63","v2","V2","P2"]
timestamp: "2027-01-01T17:10:00Z"
status: "blocked"
priority: "P2"
release: "v2"
milestone: "Later"
track: "v2"
effort: "M (planning) + track"
depends_on: ["DG-27","DG-28","DG-19"]
source: "PRODUCT.md §3/§5; attention points"
deferred_by: "Owner decision 2026-10-02; professional organization internal platform first"
mcp: "n/a: library harvest, no hosted capability"
---


# DG-63 First library harvest track (P4)

On hold (owner decision 2027-01-01): parked in "Later", outside the order of delivery ([implementation plan](/Roadmap/plans/2027-01-01-implementation-plan.md)). Status `blocked` stands for the hold, since a roadmap item has no `proposed` status; it comes back only when the owner lifts the hold. Its dependency on DG-83 was removed the same day: DG-83 exists neither as an open nor as a retired item in this repository.

> **V2 backlog — explicitly postponed by the owner on 2026-10-02.** This work starts after the internal platform release and is not a direct or indirect V1 launch gate. Its historical feature scope remains design input.

## Current scope — 2026-10-02

The library harvest remains a separate deferred workstream. Re-audit the inventory against published 6.0 packages before proposing remaining work; preserve src/compat and patches until replacements are proven.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../plans/current.md).

Read `PRODUCT.md` (releases, policies N1–N12) and the concept named in `source` first.

## Finding

- The original purpose was to enhance the flow package; with 60+ app items the harvest needs a scheduled slot, and moving generic code under the library's tests de-risks the app.

## Change

1. From the inventory (v1 + wave findings): group rows into RM items with evidence, proposed APIs, acceptance ('the app consumes the library version, screenshots unchanged'). 2. Propose waves and an ADR (flow/architecture + FlowSpec v1). 3. On the maintainer's go: create the repo track; then, per landed RM item, replace the app's local implementation with the library import and delete the workaround.

## Acceptance

- The proposal exists with one RM per inventory cluster; after the first RM lands, the app imports it and its `// P4: library gap` comment is gone.

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

This item remains open but is not a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/v2/DG-63-first-library-harvest.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-63
title: "First library harvest track (P4): open the repo roadmap track from the inventory — flow/architecture subpath, flow/spec core, group auto-fit, CanvasShell export, Legend swatches, layoutFlowElk group options — and re-point the app at the library versions"
status: planned
track: v2
priority: P2
effort: M (planning) + track
release: v2
depends_on: [DG-27, DG-28, DG-19]
touches:
  - docs/2026-xx-xx-harvest-track-proposal.md (new — the RM items proposed, per inventory row)
  - (the repo `roadmap/<track>/` files are created only with the maintainer's go — outside this folder)
source: PRODUCT.md §3/§5; attention points #8; policy N10; harvest inventory
milestone: V2
deferred_by: Owner decision 2026-10-02; professional organization internal platform first
```
