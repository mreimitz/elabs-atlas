---
type: "Roadmap Item"
title: "Untangle core-to-UI imports so a change reaches fewer unit tests"
description: "Remove the eight imports by which core modules (undo history, layout bridge, catalog and style services, dialect compiler registry) depend on shell, pane, workspace and edge UI modules, so the 157-file import cycle breaks and pnpm gate selects far fewer unit tests per change."
tags: ["roadmap", "DG-219"]
timestamp: "2026-10-28T17:46:23Z"
status: "done"
---

# Untangle core-to-UI imports so a change reaches fewer unit tests

## Goal

Remove the eight imports by which core modules (undo history, layout bridge, catalog and style services, dialect compiler registry) depend on shell, pane, workspace and edge UI modules, so the 157-file import cycle breaks and pnpm gate selects far fewer unit tests per change.

## Why it matters

Measured 2026-10-24 with the gate's own dependency graph over three weeks of real changes: a typical change selects 179 of 440 unit tests and 59% of changes reach more than 60% of them, so the fast gate is close to a full run for most code edits. Cutting these eight imports, simulated on the same history, lowers the average to 124 tests and the share of changes reaching more than 60% to 19%. It also restores the rule that src/spec stays React free.

## Milestones

- [x] Cut the eight core-to-UI imports: src/state/history.ts to panes/focus-canvas, shell/diagram-shell (WORKSPACE_ID) and shell/mode-store; src/layout/layout-bridge.ts to panes/focus-canvas and shell/diagram-shell; src/catalog/catalog-service.ts and src/style/config-service.ts to workspace/live-reload; src/spec/compile/registry.ts to edges/edge-types. Move shared constants and helpers to small dependency-free modules or inject them; no behaviour change.
- [x] Add a unit test that fails when a module under src/spec, src/state, src/layout, src/catalog or src/style imports src/shell, src/panes, src/workspace, src/edges or src/managed, and that fails if the largest static import cycle grows past an agreed bound.
- [x] Re-measure with the gate's graph over the same change history and record the result: average selected unit tests per change at or below 130 of the current suite, and changes reaching more than 60% of tests at or below 25%.
- [x] Prove no regression once on the final commit: pnpm gate --full green, and the hosted browser walk green (undo history and canvas focus are on its path).

## Owner decisions (2026-10-27)

- Milestone 2 is a ratchet, not a clean sweep. The eight imports above are cut. The other core-to-UI imports that existed after the cuts (29, read from the gate's graph) are listed exactly in the test; a new import fails it, and so does a listed import that disappears without being removed from the list.
- The cycle bound is exactly the size of the largest import cycle measured after the cuts, with no margin, and it may only shrink: 36 files. The 61 reported before was a simulation of the cuts on the earlier tree, not a measurement.
- Milestone 4's hosted browser walk is covered by the final walk on merged main; this item does not run it on its branch.

## Measurements

The 2026-10-24 figures under "Why it matters" stand as measured then. They were taken before the gate selection fix of 2026-10-25 (commit 1d5666ac: a path mentioned in prose is no longer an import edge), which by itself lowered selection on the same history, and on a smaller suite (440 unit tests then, 570 now). Re-measured 2026-10-27 with the gate's graph over main's changes from 2026-10-03 to 2026-10-24 (2,147 changes, 570 unit tests):

| | Average tests selected per change | Changes reaching more than 60% | Largest import cycle |
| --- | --- | --- | --- |
| Before the cuts (main at 4e636929) | 144.1 (25.3%) | 9.1% | 171 files |
| After the cuts | 122.0 (21.4%) | 8.5% | 36 files |

Both milestone 3 targets hold: at most 130 tests per change, at most 25% of changes past 60%. Over the most recent changes (2026-10-24 to 2026-10-28, 388 changes) the average after the cuts is 94.3 and the share past 60% is 6.2%. No core folder remains in the largest cycle; its 36 files are UI modules (managed 16, edges 11, visual 5, interaction 2, panes 1, chrome 1).

## Linked research

No linked research yet.
