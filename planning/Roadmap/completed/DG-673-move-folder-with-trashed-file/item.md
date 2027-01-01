---
type: "Roadmap Item"
title: "Move a folder that has a file in the Trash"
description: "A folder can be moved while one of its files is in the Trash, and the trashed file travels along and can be restored there."
tags: ["roadmap", "DG-673"]
timestamp: "2027-01-01T04:06:04Z"
status: "done"
mcp: "in-item"
---

# Move a folder that has a file in the Trash

## Goal

A folder can be moved while one of its files is in the Trash, and the trashed file travels along and can be restored there.

## Why it matters

Today such a move fails with a not-found answer that names no reason, so people cannot reorganise a folder until the Trash is emptied.

## Milestones

- [x] A database case shows today's fault, then passes: a folder with a trashed file moves, and the file restores in the new place
- [x] Someone else's deleted private file neither blocks the move nor is revealed, and the rules for moving into Public still hold
- [x] Preview and move say the same about trashed files, in the browser and through an assistant

## Linked research

No linked research yet.
