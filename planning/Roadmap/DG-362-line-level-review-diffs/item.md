---
type: "Roadmap Item"
title: "Line-level review diffs"
description: "The review screen shows a proposal's changed lines only, so a one-line design or document change reads as one line, not a whole-file replacement."
tags: ["roadmap", "DG-362"]
timestamp: "2026-11-20T10:06:00Z"
status: "planned"
mcp: "n/a: changes how an existing review diff is computed; no new hosted capability"
---

# Line-level review diffs

## Goal

The review screen shows a proposal's changed lines only, so a one-line design or document change reads as one line, not a whole-file replacement.

## Why it matters

Moving cover art changes one line of a draft, but the review diff shows every old line removed and every new line added (+32 / −31), because the server's exactDiff in server/managed/snapshot-assembly.mjs writes one hunk replacing the whole file. Every reviewer of every design or document change sees this, which hides what actually changed and slows approval. Found in DG-328 deliverable C; it predates that item and lies outside its files.

## Milestones

- [ ] The proposal review diff for a one-line change shows one changed line, with unchanged lines as context.
- [ ] MCP and the browser read the same line-level diff; a walk check proves a one-line design change reviews as one line.

## Linked research

No linked research yet.
