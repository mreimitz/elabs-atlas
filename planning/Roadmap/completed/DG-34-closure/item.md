---
type: "Roadmap Item"
title: "Closure: Atlas showcases, harvest inventory v2, assumptions confirmed, maintainer acceptance"
description: "Closure: Atlas showcases, harvest inventory v2, assumptions confirmed, maintainer acceptance"
tags: ["roadmap", "DG-34", "unscheduled", "deferred", "P2"]
timestamp: "2026-12-06T19:28:17Z"
status: "done"
depends_on: ["DG-23", "DG-27", "DG-28", "DG-29", "DG-30", "DG-31", "DG-32", "DG-33"]
effort: "M (2 days)"
mcp: "n/a: closure and acceptance, no new capability"
priority: "P2"
release: "unscheduled"
source: "planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §10"
track: "deferred"
---

# DG-34 Closure

## Current scope — 2026-10-02

The R1 engineering tour is delivered. This item covers the broader deferred phase/showcase/harvest closure and real owner acceptance; do not rerun it as an unfinished R1 engineering item.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../../plans/current.md).

Read `docs/2026-09-27-atlas-v2-plan.md` (§10) and `docs/verified-apis.md` first.

## Finding

- The track needs one end-to-end proof: a composite landscape built from real components, a six-step story, a phased migration — all opened from Home, edited with IntelliSense, presented, exported. Plus the library gaps found on the way, consolidated as the v2 input for the repo P4 track.

## Change

1. Components: `analytics-cloud-tenant`, `azure-landing-zone`, `snowflake-account`, `on-prem-datacenter`, `entra-sso`; showcases: `customers/acme/landscape.yaml` (composite), `clickhouse-cloud-stack.yaml` (story), `org-migration-phases.yaml` (phases).
2. Harvest inventory v2 in the v1 format; plan §9 assumptions marked confirmed/changed; README outcome.
3. A 3-minute recorded tour: Home → open → drill-down → edit with completions → story → present → export.

## Acceptance

- The maintainer accepts the tour and the three showcases explicitly.

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

This item remains open but is not a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-34-closure.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-34
title: "Closure: Atlas showcases, harvest inventory v2, assumptions confirmed, maintainer acceptance"
status: planned
track: deferred
priority: P2
effort: M (2 days)
depends_on: [DG-23, DG-27, DG-28, DG-29, DG-30, DG-31, DG-32, DG-33]
touches:
  - workspace/examples/* (rebuilt showcases)
  - workspace/components/* (3–5 real components)
  - docs/2026-xx-xx-harvest-inventory-v2.md (new)
  - docs/2026-09-27-atlas-v2-plan.md (§9 confirmed, outcome)
  - roadmap/README.md (statuses, Outcome)
  - README.md
source: docs/2026-09-27-atlas-v2-plan.md §10
release: unscheduled
```
