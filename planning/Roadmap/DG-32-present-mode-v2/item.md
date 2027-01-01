---
type: "Roadmap Item"
title: "Present mode v2: full-screen, presenter window with speaker notes, story links, per-step PNG/SVG, WebM recording"
description: "Present mode v2: full-screen, presenter window with speaker notes, story links, per-step PNG/SVG, WebM recording"
tags: ["roadmap","DG-32","v2","V2","P2"]
timestamp: "2027-01-01T17:10:00Z"
status: "blocked"
priority: "P2"
release: "v2"
milestone: "Later"
track: "v2"
effort: "M (2–3 days)"
depends_on: ["DG-31"]
source: "planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §3.5, V11, §9.6–9.7"
deferred_by: "Owner decision 2026-10-02; professional organization internal platform first"
mcp: "n/a: presenter UI, no new capability"
---


# DG-32 Present mode v2

On hold (owner decision 2027-01-01): parked in "Later", outside the order of delivery ([implementation plan](/Roadmap/plans/2027-01-01-implementation-plan.md)). Status `blocked` stands for the hold, since a roadmap item has no `proposed` status; it comes back only when the owner lifts the hold. Its dependency on DG-83 was removed the same day: DG-83 exists neither as an open nor as a retired item in this repository.

> **V2 backlog — explicitly postponed by the owner on 2026-10-02.** This work starts after the internal platform release and is not a direct or indirect V1 launch gate. Its historical feature scope remains design input.

## Current scope — 2026-10-02

The basic present/story experience is delivered. Presenter notes/window, richer links, per-step image export, and recording remain open; these do not gate the internal platform.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../plans/current.md).

Read `docs/2026-09-27-atlas-v2-plan.md` (§3.5, V11, §9.6–9.7) and `docs/verified-apis.md` first.

## Finding

- V11 outputs: present mode with speaker notes (presenter window), story link opening at a step (optional autoplay), one PNG/SVG per step framed like the camera, WebM recording of autoplay.

## Change

1. Present: full-screen canvas (`requestFullscreen` on `P`), caption strip, story bar auto-hides after 3 s of no pointer; keyboard as DG-31.
2. Presenter window: `window.open('#presenter')` rendering current step title/notes/next step/timer; sync via `BroadcastChannel('atlas-story')`; works on a second monitor; closing it does nothing to the show.
3. Links: `#d/<path>&present&step=3[&autoplay]` open straight into the show.
4. Export steps: for each step run `camera.frame` at export size, then DG-17's exporter with the story dim/lit states applied → `story-01.png` … zipped (JSZip is not a dependency — write a minimal store-only zip or download files sequentially; decide and note).
5. Record: `canvas.captureStream(30)` of a composited offscreen render? Simpler: `MediaRecorder` on a `captureStream` of the whole canvas pane via `html2canvas`? Neither is clean — use the browser's own `getDisplayMedia` (user picks the tab) and record autoplay; document the trade-off.

## Acceptance

- Recording: present mode + presenter window on a second screen; story link opens at step 3; per-step PNGs match the camera framing; a WebM of the autoplay plays back.

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

This item remains open but is not a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/v2/DG-32-present-mode-v2.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-32
title: "Present mode v2: full-screen, presenter window with speaker notes, story links, per-step PNG/SVG, WebM recording"
status: planned
track: v2
priority: P2
effort: M (2–3 days)
depends_on: [DG-31]
touches:
  - src/interaction/presentation-view.tsx (rewrite on the story store)
  - src/story/presenter-window.tsx (new — window.open + BroadcastChannel)
  - src/story/export-steps.ts (new — per-step export via io/export.ts)
  - src/story/record.ts (new — MediaRecorder on the canvas element)
  - src/io/share-url.ts (`#present&step=n&autoplay`)
  - src/io/export-menu.tsx (Story… submenu)
source: docs/2026-09-27-atlas-v2-plan.md §3.5, V11, §9.6–9.7
release: v2
milestone: V2
deferred_by: Owner decision 2026-10-02; professional organization internal platform first
```
