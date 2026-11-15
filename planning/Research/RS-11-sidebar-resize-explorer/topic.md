---
type: "Research Topic"
title: "Resizable sidebar and file explorer"
description: "Design how the hosted Atlas sidebar becomes resizable (drag wider or narrower, auto-collapse to the icon rail when dragged to the left edge) and how, past one third of the window width, it turns into a full-screen explorer: the library tree on the left, a Finder-like grid or list of folders and documents in the middle, and a detail panel on the right. The explorer is the main place where every person manages files, folders, access, sharing, creation and moves."
tags: ["research", "RS-11"]
timestamp: "2026-10-17T04:56:56Z"
status: "active"
---

# Resizable sidebar and file explorer

## Objective

Design how the hosted Atlas sidebar becomes resizable (drag wider or narrower, auto-collapse to the icon rail when dragged to the left edge) and how, past one third of the window width, it turns into a full-screen explorer: the library tree on the left, a Finder-like grid or list of folders and documents in the middle, and a detail panel on the right. The explorer is the main place where every person manages files, folders, access, sharing, creation and moves.

## Why now / what it feeds

Hosted Atlas has no folder-contents view at all: clicking a folder only expands the sidebar tree, the sidebar has a fixed width, and folder and document actions are reachable only through small per-row menus. The owner asked on 2026-10-17 for the resizable sidebar and the explorer as an important change; this topic holds the approved design that two roadmap items will build from.

## Scope

**In:** Sidebar sash with persisted width and auto-collapse; explorer mode with tree, grid/list browser, detail panel, right-click context menus, drag-to-move, keyboard operation, sort and group options, last-changed times in listings, phone layout; entry points (sash past one third, Explorer button, shortcut, folder clicks on Home and in the sidebar); reuse of existing hosted dialogs and actions.

**Out:** Custom manual ordering of files (owner decision 2026-10-17: sort and group only); the retiring local file mode; new permission or sharing semantics (the explorer exposes existing actions only); catalog-as-documents (DG-129) data model changes; the document editor and canvas.

## Deliverable

A design concept in outputs/ that a builder can plan from, with the owner's decisions, the author's stated assumptions, acceptance criteria and the two-step delivery split; two roadmap items created from it.

## Success criteria

The design document passes a builder check (a fresh reader finds no planning question that only the owner can answer); the owner approves it; the two roadmap items derived from it are built and proved in the hosted browser walk.
