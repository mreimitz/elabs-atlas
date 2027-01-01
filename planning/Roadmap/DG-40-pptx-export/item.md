---
type: "Roadmap Item"
title: "PPTX export with editable shapes (pptxgenjs): one slide per diagram or story step, both lenses"
description: "PPTX export with editable shapes (pptxgenjs): one slide per diagram or story step, both lenses"
tags: ["roadmap","DG-40","v2","V2","P2"]
timestamp: "2027-01-01T17:10:00Z"
status: "blocked"
priority: "P2"
release: "v2"
milestone: "Later"
track: "v2"
effort: "M (3 days)"
depends_on: ["DG-38"]
source: "planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md, planning/Research/RS-05-style-system/outputs/2026-09-27-style-system-concept.md — S9"
deferred_by: "Owner decision 2026-10-02; professional organization internal platform first"
mcp: "follow-up DG-335"
---


# DG-40 PPTX export with editable shapes (pptxgenjs)

On hold (owner decision 2027-01-01): parked in "Later", outside the order of delivery ([implementation plan](/Roadmap/plans/2027-01-01-implementation-plan.md)). Status `blocked` stands for the hold, since a roadmap item has no `proposed` status; it comes back only when the owner lifts the hold. Its dependency on DG-83 was removed the same day: DG-83 exists neither as an open nor as a retired item in this repository.

> **V2 backlog — explicitly postponed by the owner on 2026-10-02.** This work starts after the internal platform release and is not a direct or indirect V1 launch gate. Its historical feature scope remains design input.

## Current scope — 2026-10-02

Editable PowerPoint export remains deferred. Existing authorized download formats belong to DG-58; do not make new PPTX support a platform dependency.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../plans/current.md).

Read both concept docs (`2026-09-27-visual-lens-concept.md`, `2026-09-27-style-system-concept.md`, decisions S1–S9) and `docs/verified-apis.md` first.

## Finding

- Marketing needs editable shapes, not pictures. pptxgenjs writes native shapes, text and images; the profile's tokens become the slide's colours; the layout engine's coordinates map 1:1 to slide inches at 16:9.

## Change

1. Shape mapping per anatomy (panel, box, sub-box, pill, edge as connector with arrowheads, badge, step circle, title block, legend); fonts from the profile (Inter embedded? — pptx references the font name; note the fallback). 2. One slide per diagram; story → one slide per step with the step's framing and dimming baked as opacity. 3. MCP tool + export menu.

## Acceptance

- A org-marketecture lakehouse exported opens in PowerPoint with every box/pill/edge selectable and editable; text is text; the organization deck reproduction round-trips into the master deck's look (screenshot).

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

This item remains open but is not a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/v2/DG-40-pptx-export.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-40
title: "PPTX export with editable shapes (pptxgenjs): one slide per diagram or story step, both lenses"
status: planned
track: v2
priority: P2
effort: M (3 days)
depends_on: [DG-38]
touches:
  - package.json (`pptxgenjs` — the one allowed new dependency, S9)
  - src/io/export-pptx.ts (new — profile tokens → slide master; zones/boxes/nodes/edges → shapes; icons as images)
  - src/io/export-menu.tsx (PowerPoint… / Story as PowerPoint…)
  - server/mcp/tools/render.mjs (`diagram.export { format: pptx }`)
source: docs/2026-09-27-visual-lens-concept.md, docs/2026-09-27-style-system-concept.md — S9
release: v2
milestone: V2
deferred_by: Owner decision 2026-10-02; professional organization internal platform first
```
