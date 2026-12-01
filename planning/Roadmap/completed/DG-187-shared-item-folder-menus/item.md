---
type: "Roadmap Item"
title: "Shared item and folder action menus"
description: "Every surface that offers actions on a diagram, document or component (Home card, Explorer row and tile, tree row, breadcrumb title menu) builds its menu from one item-actions builder, and every folder menu (sidebar right-click and `…`, Explorer tree, Explorer New, Catalog `+`) from one folder-actions builder, with fixed groups and order; context only hides entries."
tags: ["roadmap", "DG-187"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# Shared item and folder action menus

## Goal

Every surface that offers actions on a diagram, document or component (Home card, Explorer row and tile, tree row, breadcrumb title menu) builds its menu from one item-actions builder, and every folder menu (sidebar right-click and `…`, Explorer tree, Explorer New, Catalog `+`) from one folder-actions builder, with fixed groups and order; context only hides entries.

## Why it matters

The same diagram shows four different menus ([06], [24], [53], [64]) and folders six; this is the inconsistency the owner reported first.

## Problem

Four different item-action menus for the same object and six folder variants (finding C3, severity high).

| Surface | Today | Screenshot |
| --- | --- | --- |
| Home recent card `…` | 9 items, no Make a copy, no Copy link | [06] |
| Explorer row `…` | 9 items, has Make a copy, no Publish to Public | [24] |
| Diagram title | 11 items, Import YAML first with no confirmation, no Rename | [53] |
| Document title | 11 items, Import YAML on a document | [64] |

Folders: sidebar context menu [03], [05]; Personal root `…` [08] (no right-click [04]); Explorer tree [26]; Explorer New [22], [90]; Catalog `+` [93].

The code already has a shared resolver ([item-context-menu.tsx](../../../../src/explorer/item-context-menu.tsx), `useItemMenuResolver`) and entry lists ([menu-entries.tsx](../../../../src/managed/menu-entries.tsx)), and [DG-153](../DG-153-sidebar-sash-and-explorer/item.md) plans one action host for the Explorer with a surface argument. The title menus ([document-chrome.tsx](../../../../src/managed/document-chrome.tsx), [document-controls.tsx](../../../../src/io/document-controls.tsx)) and the Home card (`src/home/recent-card.tsx` (removed by DG-113 slice 7b)) do not go through it.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- For one diagram, the Home card, the Explorer row and the diagram title menu list their shared actions in the same relative order with the same icons; entries absent on a surface are absent, never moved (checked by comparing menu item labels in the hosted proof).
- Copy link appears on all four item surfaces; Make a copy and Rename appear on all four where the person may edit.
- A document's title menu offers Replace from Markdown… and no Import YAML entry.
- Choosing Replace content on a diagram asks for confirmation before anything is written.
- Right-click and `…` on the Personal root open the same menu; a Catalog folder's menu offers no New diagram.
- A Node test fails if a surface reorders entries or adds an entry the builder does not define.

## Milestones

- [x] Item-actions builder in the existing menu entries module: groups Open, Edit, Share, Place, Destructive in fixed order, one icon per action; a Node test asserts the order and that each surface only hides entries.
- [x] Home recent card, Explorer row and tile, and both breadcrumb title menus (diagram and document) render from it; Rename and Make a copy reachable from the title menu; Copy link everywhere.
- [x] Folder-actions builder: folder's own actions first, then a New submenu, then Access, then Delete; sidebar right-click and `…` open the same menu on every row including the Personal root ([04]); Catalog folders offer catalog actions, not New diagram ([90], [93]).
- [x] Import YAML on a diagram becomes Replace content…, placed after Export, with a confirmation; documents' Replace from Markdown… stays hidden until [DG-201](../DG-201-markdown-folder-import/item.md) (owner decision 2026-10-24), and documents no longer offer Import YAML.
- [x] Hosted browser proof steps comparing the menus on the four item surfaces and on two folder surfaces.

## Files to touch

- [menu-entries.tsx](../../../../src/managed/menu-entries.tsx)
- [item-context-menu.tsx](../../../../src/explorer/item-context-menu.tsx)
- [item-actions-menu.tsx](../../../../src/explorer/item-actions-menu.tsx)
- [document-chrome.tsx](../../../../src/managed/document-chrome.tsx)
- [document-controls.tsx](../../../../src/io/document-controls.tsx)
- `src/home/recent-card.tsx` (removed by DG-113 slice 7b)
- [navigation.tsx](../../../../src/managed/navigation.tsx)
- `src/managed/folder-tile-menu.tsx` (removed by DG-489 with Home's folder tiles)
- [folder-actions.ts](../../../../src/managed/folder-actions.ts)
- [explorer-new-items.tsx](../../../../src/explorer/explorer-new-items.tsx)

Menu actions keep opening the dialogs through the existing action host ([action-host.tsx](../../../../src/managed/action-host.tsx)); this item changes which entries appear and in what order, not what each action does.

## Dependencies

[DG-186](../DG-186-overlay-layers-escape-contract/item.md) (menus close and unmount per the Escape contract). Coordinates with [DG-153](../DG-153-sidebar-sash-and-explorer/item.md): if DG-153's action-host milestone is still open, land it first or take it over here and record that in both logs. The document Replace from Markdown entry needs [DG-201](../DG-201-markdown-folder-import/item.md)'s single-file import; until it lands the entry is hidden.

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

New actions that do not exist today (tab context menu [07], Open in new tab where tabs cannot do it); the dialogs the entries open (dialog items); the Explorer's own layout.

## Decisions needed

- Decided 2026-10-24 by the owner: Import YAML on diagrams becomes "Replace content…", placed after Export and before Move to Trash, and asks before replacing.
- Decided 2026-10-24 by the owner: Documents get "Replace from Markdown…" (with the same confirmation) instead of Import YAML; its parsing comes from [DG-201](../DG-201-markdown-folder-import/item.md), this item adds the menu entry.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
