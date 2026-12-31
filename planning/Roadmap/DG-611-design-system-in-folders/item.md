---
type: "Roadmap Item"
title: "Design system as an asset kind in folders; the nearest design system"
description: "A design system lives in any folder like other assets and a folder names a design system for everything below it: an asset uses its own choice, else the nearest folder's design system, else the workspace default; folder design systems can be based on an official one and follow its updates, and their owners publish versions without review."
tags: ["roadmap", "DG-611"]
timestamp: "2026-12-31T12:15:00Z"
status: "planned"
depends_on: ["DG-603"]
mcp: "in-item"
---

# Design system as an asset kind in folders; the nearest design system

## Goal

A design system lives in any folder like other assets and a folder names a design system for everything below it: an asset uses its own choice, else the nearest folder's design system, else the workspace default; folder design systems can be based on an official one and follow its updates, and their owners publish versions without review.

## Why it matters

Owner 2026-12-19 (13:15, 13:16 and decisions after): customer folders with their own design system, the offer to that customer still on Corporate by its own choice; the design system becomes a first-class asset kind. Concept: RS-50 output 2026-12-19-design-system-asset-and-scope.md.

## Milestones

- [ ] Contract: design-package documents in any folder (cards, share, move, copy, trash, history, comments), folder setting naming any readable design system, front matter design: follow, version rules for folder design systems (owner publishes, no review), based-on following the official system
- [x] Resolution step 'nearest folder' between own choice and workspace default in src/spec/theme-resolution.mjs and server/managed/design-resolution.mjs; package chain entry names the supplying folder; as-approved records unchanged
- [x] Readers of an asset can read the resolved values of its design system; official system impact reports count assets drawn through systems based on it
- [ ] UI per RS-50 prototypes: folder banner and design badges, header badge, Properties › Design (follow folder, official, another), New design system in a folder with 'Use it for this folder' and counts, Design home sections Official and In folders
- [x] Move, copy and trash behaviour with counts, toast and Undo; Health item when a chosen design system is trashed
- [ ] MCP: design create with folderId, folder design system get and set, asset design follow or choose, resolution source in reads; docs/managed-mcp.md rows and contract bump
- [ ] The owner confirms that folder editors may create folder design systems: moved to DG-456

## Linked research

- [RS-50](/Research/RS-50-design-system-first-class/topic.md)
