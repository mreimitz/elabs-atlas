---
type: "Roadmap Item"
title: "Catalog panel with drag-to-canvas and ⌘K command palette insert"
description: "Catalog panel with drag-to-canvas and ⌘K command palette insert"
tags: ["roadmap","DG-29","v2","V2","P2"]
timestamp: "2027-01-01T17:10:00Z"
status: "blocked"
priority: "P2"
release: "v2"
milestone: "Later"
track: "v2"
effort: "M (2 days)"
depends_on: ["DG-24","DG-26"]
source: "planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md V10, §3.4"
deferred_by: "Owner decision 2026-10-02; professional organization internal platform first"
mcp: "n/a: catalog panel UI over existing catalog reads"
---


# DG-29 Catalog panel with drag-to-canvas and ⌘K command palette insert

On hold (owner decision 2027-01-01): parked in "Later", outside the order of delivery ([implementation plan](/Roadmap/plans/2027-01-01-implementation-plan.md)). Status `blocked` stands for the hold, since a roadmap item has no `proposed` status; it comes back only when the owner lifts the hold. Its dependency on DG-83 was removed the same day: DG-83 exists neither as an open nor as a retired item in this repository.

> **V2 backlog — explicitly postponed by the owner on 2026-10-02.** This work starts after the internal platform release and is not a direct or indirect V1 launch gate. Its historical feature scope remains design input.

## Current scope — 2026-10-02

Catalog drag-to-canvas and command-palette insertion remain deferred. Read-only catalog pages already exist; do not recreate them.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../plans/current.md).

Read `docs/2026-09-27-atlas-v2-plan.md` (V10, §3.4) and `docs/verified-apis.md` first.

## Finding

- V10: a catalog panel (search, vendor tabs, parts, components) with drag onto the canvas that writes the node into the zone under the pointer; ⌘K palette (ui `Command`, cmdk) inserting at the YAML cursor or into the selected zone; switching documents and navigation also live in the palette (DG-22 seeded it).

## Change

1. Panel: `Sheet`-like inline panel left of the editor in edit mode (toggle `C`), search box, vendor chips, sections Parts / Icons / Components; items draggable (`draggable` + `dataTransfer` JSON).
2. Drop: `onDrop` on the canvas → `screenToFlowPosition` → deepest zone under the point (`getIntersectingNodes` on a 1×1 rect) → `edit-text.ts` appends a node to that zone's `children:` (manual layout: with `position`); id = slug + counter; focus the new node.
3. Palette: groups Insert (parts/icons/components), Documents, Go to, Actions (Present, Export…); Insert writes at the Monaco cursor when the editor has focus, else into the selected zone or top level.

## Acceptance

- Recording: drag `org/data-gateway` into the VPC zone → YAML gains the node under the right `children:` and the canvas shows it there; ⌘K → 'lambda' → inserted; keyboard-only insert path works.

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

This item remains open but is not a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/v2/DG-29-catalog-panel-palette.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-29
title: "Catalog panel with drag-to-canvas and ⌘K command palette insert"
status: planned
track: v2
priority: P2
effort: M (2 days)
depends_on: [DG-24, DG-26]
touches:
  - src/catalog/catalog-panel.tsx (new — left panel in edit mode)
  - src/catalog/drag-insert.ts (new — drop → YAML write)
  - src/shell/command-palette.tsx (new — ui Command)
  - src/shell/mode-store.ts (panel visibility)
  - src/panes/canvas-pane.tsx (drop target)
source: docs/2026-09-27-atlas-v2-plan.md V10, §3.4
release: v2
milestone: V2
deferred_by: Owner decision 2026-10-02; professional organization internal platform first
```
