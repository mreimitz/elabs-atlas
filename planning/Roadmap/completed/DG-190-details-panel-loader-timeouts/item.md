---
type: "Roadmap Item"
title: "Details panel, loader timeouts and admin tab states"
description: "One docked Details panel (tabs Details, Versions, Published, Used in, Access) replaces the History, Used in and Published versions overlays and the catalog entry preview; every loader in it and in the admin tabs turns into \"Could not load\" with Retry after 8 seconds; admin tabs the deployment cannot serve are hidden or show a neutral empty state."
tags: ["roadmap", "DG-190"]
timestamp: "2026-10-26T15:55:36Z"
status: "done"
---

# Details panel, loader timeouts and admin tab states

## Goal

One docked Details panel (tabs Details, Versions, Published, Used in, Access) replaces the History, Used in and Published versions overlays and the catalog entry preview; every loader in it and in the admin tabs turns into "Could not load" with Retry after 8 seconds; admin tabs the deployment cannot serve are hidden or show a neutral empty state.

## Why it matters

Three scrim overlays each hold one sentence ([56], [58]); History opens a panel in the editor but the Explorer from Home ([34] versus [57]); loaders spin forever ([57], [34]) and GitHub backup shows a red error for a feature this deployment does not offer ([82]).

## Problem

Panel types are used interchangeably (finding C5) and loaders never resolve (finding C6, severity high).

- History [57], Published versions [56] and Used in [58] are right-hand overlays with a dark scrim; History from a Home card opens the Explorer instead ([34]). Code: [history-panel.tsx](../../../../src/managed/history-panel.tsx), [proposals.tsx](../../../../src/managed/proposals.tsx), [used-in-panel.tsx](../../../../src/managed/used-in-panel.tsx), [used-in-card.tsx](../../../../src/managed/used-in-card.tsx).
- The Inspector [46], [48] is a docked panel ([inspector-pane.tsx](../../../../src/panes/inspector-pane.tsx)); the Explorer details [25] (then `explorer-details.tsx`, now [explorer-panel.tsx](../../../../src/explorer/explorer-panel.tsx)) and the catalog entry preview [95] ([entry-view.tsx](../../../../src/catalog/entry-view.tsx)) are a third and fourth style.
- History stays on "Loading versions…" for more than 8 seconds, twice; Explorer details likewise [34].
- GitHub backup renders a red paragraph and Retry for a feature the server does not offer [82] ([operations-tabs.tsx](../../../../src/settings/operations-tabs.tsx), [guards.ts](../../../../src/managed/admin/guards.ts)).

[DG-77](../DG-77-version-history-compare-restore/item.md) owns version history compare and restore; this item changes where history is shown, not how compare and restore work.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- History, Published versions and Used in, chosen from the diagram title menu, the Explorer row and the Home card, all open the Details panel on the matching tab; no scrim appears.
- With the history request held open by the test, the Versions tab shows "Could not load" and Retry at 8 seconds (±1 s); Retry issues a new request.
- On a deployment without GitHub backup configured, Settings shows no GitHub backup tab.
- Selecting a catalog entry opens the same panel with Create component as the primary action and Copy reference, Open docs and Delete entry in its `…` menu.
- The panel keeps the canvas or document visible and scrollable while open.
- Selecting an item in the Explorer opens the same Details panel, not the old details card.

## Milestones

- [x] Shared loader with an 8 second timeout and a Retry action, used by the panel tabs and the admin tabs; Node test with a fake clock.
- [x] Details panel with the Inspector's chrome, docked right, tabs Details, Versions, Published, Used in, Access; History, Published versions and Used in from any menu open the matching tab.
- [x] Diagnose and fix the History loader that never resolves on production ([57]); record the cause in the log.
- [x] Catalog entry preview renders inside the same panel ([95]); its actions follow the item-actions groups.
- [x] The Explorer's details column is replaced by the same Details panel.
- [x] Admin tabs: a tab whose feature is not configured on this deployment is hidden; no red error text anywhere in Settings.
- [x] Hosted browser proof steps for each tab, a forced timeout, Retry, and the admin tab state.

## Files to touch

- [history-panel.tsx](../../../../src/managed/history-panel.tsx)
- [used-in-panel.tsx](../../../../src/managed/used-in-panel.tsx)
- [proposals.tsx](../../../../src/managed/proposals.tsx)
- [explorer-panel.tsx](../../../../src/explorer/explorer-panel.tsx)
- [entry-view.tsx](../../../../src/catalog/entry-view.tsx)
- [operations-tabs.tsx](../../../../src/settings/operations-tabs.tsx)

Source areas: `src/managed`, `src/explorer`, `src/catalog`, `src/settings`, `src/panes` (chrome reuse).

## Dependencies

[DG-186](../DG-186-overlay-layers-escape-contract/item.md) (the panel is a layer); [DG-187](../DG-187-shared-item-folder-menus/item.md) (menus open the tabs). References [DG-77](../DG-77-version-history-compare-restore/item.md) and [DG-153](../DG-153-sidebar-sash-and-explorer/item.md) (Explorer detail card).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

Version compare and restore logic; the Explorer layout around the panel; implementing GitHub backup; the Legend popover.

## Decisions needed

- Decided 2026-10-24 by the owner: Admin tabs the deployment cannot serve are hidden.
- Decided 2026-10-24 by the owner: The Explorer's details column becomes the same Details panel.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
