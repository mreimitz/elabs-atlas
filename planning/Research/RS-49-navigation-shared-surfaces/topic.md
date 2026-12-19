---
type: "Research Topic"
title: "Navigation and shared surfaces: routed pages, one action model, pickers, inspectors and comments"
description: "Decide how folders, Settings and administration become routed pages, and design the shared surfaces that every asset kind reuses: one asset-action model for all menus, one picker shell, one inspector frame, one comment card, one page header and one side-panel layout."
tags: ["research", "RS-49"]
timestamp: "2026-12-19T11:07:46Z"
status: "active"
---

# Navigation and shared surfaces: routed pages, one action model, pickers, inspectors and comments

## Objective

Decide how folders, Settings and administration become routed pages, and design the shared surfaces that every asset kind reuses: one asset-action model for all menus, one picker shell, one inspector frame, one comment card, one page header and one side-panel layout.

## Why now / what it feeds

The live UI audit of 2026-12-19 (docs/findings/2026-12-19-ui-audit-live.md, root cause R7 and the shared-component section; findings such as U-30, U-42, U-71, U-73, U-74, U-88, U-91, U-94, U-103, U-119, U-120, U-127) found folders, Settings and the admin console in modals without addresses, menus with 15 to 17 ungrouped items that differ per surface, about 14 pickers, 11 inspectors and 7 comment surfaces each built by hand, chained modals for single jobs, and API keys away from the MCP connection. House rules that bind every proposal: menu and toolbar actions are icons with their label in a tooltip (text buttons only for the one primary next step, in lime); every user card, byline, owner line, comment or people list shows the person's avatar; one lime primary per surface; no status shown twice; build from brand-ui components and theme tokens; generic names only; everything a user can do stays doable over MCP.

## Scope

**In:** Routes and deep links for folders, Settings sections, admin, reviews and trash, and a not-found route; splitting Reviews and Trash; the AssetActions model feeding card, More, sidebar and context menus (grouping, destructive last, shortcuts, icon plus tooltip in toolbars); an AssetPicker shell on brand-ui Command and FilterChip with insert-with-defaults instead of chained dialogs; an Inspector frame with sections, fields and help popovers; a CommentCard and thread with avatar, platform shortcut labels and immediate resolve; PageHeader on brand-ui PageShell and Breadcrumb; side panels whose tabs never wrap; where API keys and notifications live in Settings.

**Out:** Implementation; new features in these surfaces; search ranking (RS-38); home page content (RS-39); story and document reader concepts (RS-32, RS-33) except where they consume these shared parts; permission model changes.

## Deliverable

An information-architecture map with every route, one spec per shared surface with the files it replaces, wireframes for the routed folder, Settings and admin pages, and draft roadmap items in a migration order.

## Success criteria

Every R7 finding and every shared-component candidate 6 to 14 has a home; each hand-built picker, inspector and comment surface is assigned to a shared part; every menu entry in Atlas appears once in the action model; the owner can approve the route map and the menu grouping.
