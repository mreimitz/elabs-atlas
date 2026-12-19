---
type: "Research Topic"
title: "UI states and feedback: one kit for errors, empty, loading, toasts and undo"
description: "Define one state and feedback kit for Atlas: error, empty and loading states, skeletons, an app-level outage banner, action toasts with Undo, and the rule for when to confirm and when to offer Undo, built on brand-ui StatePanel, ErrorState, EmptyState, LoadingState, Skeleton and toast."
tags: ["research", "RS-47"]
timestamp: "2026-12-19T11:07:20Z"
status: "active"
---

# UI states and feedback: one kit for errors, empty, loading, toasts and undo

## Objective

Define one state and feedback kit for Atlas: error, empty and loading states, skeletons, an app-level outage banner, action toasts with Undo, and the rule for when to confirm and when to offer Undo, built on brand-ui StatePanel, ErrorState, EmptyState, LoadingState, Skeleton and toast.

## Why now / what it feeds

The live UI audit of 2026-12-19 (docs/findings/2026-12-19-ui-audit-live.md, root causes R5, R6 and R9; findings such as U-01, U-25, U-55, U-78, U-120, U-125) found five error designs, duplicated loading lines, disabled controls without a reason, raw template placeholders in views, Trash asking to confirm while reply deletion has no Undo, and an outage that only a page reload repaired. A code read found 27 of 44 error views and about 30 empty texts built by hand while brand-ui ErrorState and LoadingState are used nowhere. House rules that bind every proposal: menu and toolbar actions are icons with their label in a tooltip (text buttons only for the one primary next step, in lime); every user card, byline, owner line, comment or people list shows the person's avatar; one lime primary per surface; no status shown twice; build from brand-ui components and theme tokens; generic names only; everything a user can do stays doable over MCP.

## Scope

**In:** Error, empty, loading and skeleton patterns with copy rules and one verb; outage detection, automatic retry of 503s and one app banner; the confirm-or-Undo policy and a useUndoableAction contract (8-second toast, paused on hover, Undo); pending states on buttons; disabled controls with a reason tooltip; placeholder rendering as ghost chips everywhere; zero and error counts; which local components (LoadFailure, OpenFailurePanel, SlotFailure, StudioFailed, DesignError, PartError, studio-toast, 13 skeletons) each pattern replaces.

**Out:** Implementation; root-causing the 2026-12-19 production 503s (a separate operations item); server retry logic beyond what the client needs; editor-specific save state, which RS-46 covers.

## Deliverable

A pattern paper with one annotated example per state, the confirm-or-Undo decision table per destructive action, a component contract with fixtures, a replacement map naming every file it touches, and draft roadmap items.

## Success criteria

Every R5, R6 and R9 finding maps to a pattern; each destructive action in Atlas is classified as Undo or confirm; the replacement map covers all hand-built error, empty and loading views found in src/; the owner approves the kit from one board.
