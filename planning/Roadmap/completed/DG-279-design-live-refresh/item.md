---
type: "Roadmap Item"
title: "Open pages follow design changes"
description: "When an administrator changes the catalog Design (a piece's picture replaced or restored, a piece added or retired, a page design's placements moved), pages that are already open show the change, and its undo, within a few seconds, without a reload and with no new UI."
tags: ["roadmap", "DG-279"]
timestamp: "2026-10-29T13:24:45Z"
status: "done"
---

# Open pages follow design changes

## Goal

When an administrator changes the catalog Design (a piece's picture replaced or restored, a piece added or retired, a page design's placements moved), pages that are already open show the change, and its undo, within a few seconds, without a reload and with no new UI.

## Why it matters

Owner decision 2026-10-29 (Update open pages): a reader who already has a document or the Document artwork folder open kept the old design until a reload, so the change the administrator just made looked as if it had not applied.

## Milestones

- [x] The design state answers a strong ETag and 304 while unchanged, so an open page asking every few seconds costs no body.
- [x] An open hosted page that draws the design asks again every 4 seconds while visible and on focus, installs only a changed state, and stops after its first 401 (the session ended); local mode is untouched and the PDF still waits for the design once.
- [x] Unit tests (client refresh, route ETag/304) fail without the fix; designChangesWalk proves a reader's open Pages view follows a change and its undo without reload, light and dark.

## Linked research

No linked research yet.
