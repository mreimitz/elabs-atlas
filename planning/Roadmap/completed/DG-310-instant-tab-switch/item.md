---
type: "Roadmap Item"
title: "Instant tab switch for hosted documents"
description: "Switching between open tabs of hosted documents keeps the sidebar, tab strip and top bar in place, shows the document at once from memory without a loading panel or server re-read, refreshes it quietly in the background, and restores each tab's zoom, pan, scroll and selection as it was left."
tags: ["roadmap", "DG-310"]
timestamp: "2026-11-02T04:59:29Z"
status: "done"
---

# Instant tab switch for hosted documents

## Goal

Switching between open tabs of hosted documents keeps the sidebar, tab strip and top bar in place, shows the document at once from memory without a loading panel or server re-read, refreshes it quietly in the background, and restores each tab's zoom, pan, scroll and selection as it was left.

## Why it matters

Owner report 2026-11-01: every tab switch reloads the whole document, which is very annoying with several assets open. Each hosted document page is keyed by its id and wraps the whole shell, so a switch remounts the shell, re-reads document, revision and snapshot from the server and lays the diagram out again. Owner chose the instant-switch scope; per-tab undo history and full keep-alive are out of scope.

## Milestones

- [x] Shell stays mounted: the document shell sits outside the keyed managed document page, so sidebar, Explorer, tab strip and top bar keep their DOM nodes across a switch; present and canvas-only views keep their own layout.
- [x] Remembered documents: the last opened document of every open tab is held in memory (dropped when its tab closes, on trash and on sign-out); returning to a tab starts ready from it with no loading panel and no revision or snapshot read (the follower's one background document check is allowed and still shows a newer head); unsaved-edit rules are unchanged; a publication is handed over only across entering or leaving Present.
- [x] View state per tab: canvas zoom and pan (per lens and drill-down), lens and place in the address, and the selected element are saved when a tab is left and restored when the tab is selected again. Markdown reading place is already kept per document by DG-284 (`src/managed/reading-anchor.ts`).
- [x] Proof: unit tests with fail-without-fix proof, and a hosted walk step that switches between two tabs and checks no re-read, no loading panel, kept shell nodes and restored zoom.

## Linked research

No linked research yet.
