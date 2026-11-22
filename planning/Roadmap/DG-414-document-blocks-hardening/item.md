---
type: "Roadmap Item"
title: "Document blocks hardening"
description: "Close the non-blocking gaps reviewers found while DG-165 landed: the block page's leave guard on browser Back, its form's small display faults, the MCP error hints and tool text, and the untested block service cases."
tags: ["roadmap", "DG-414"]
timestamp: "2026-11-22T11:47:26Z"
status: "planned"
mcp: "in-item"
---

# Document blocks hardening

## Goal

Close the non-blocking gaps reviewers found while DG-165 landed: the block page's leave guard on browser Back, its form's small display faults, the MCP error hints and tool text, and the untested block service cases.

## Why it matters

DG-165 shipped with these recorded but open; each is small, and together they decide whether a writer can lose unsaved block edits, whether an LLM client gets a clear refusal, and whether the block storage paths are covered by tests.

## Milestones

- [ ] Leave guard: the browser's own Back and non-link moves without the Navigation API keep unsaved block edits or ask first; the guard's pass-through cases (modifier keys, other origin, download, target) have unit tests; the walk checks leaving by a sidebar row
- [ ] Form: a diagram-view refusal no longer marks the Title field and clears once a diagram is chosen; a reader's read-only inputs and selects look the same; the unused DocumentBlocksList is removed or wired
- [ ] MCP: error hints for block-title-taken, blocks-full and block-in-use; the editLive text no longer contradicts itself; a Public refusal test and a composition wiring test; the facade note in docs/managed-mcp.md
- [ ] Services: freeTitle counts characters, not UTF-16 units; adopt uses the document's maxBlocks and writes an audit row; DB tests for reseal, appendSwitched, capacity, revive, conflict, the commit-time 412 of the hero picture recheck, a restore and a deleted block's carried pin
- [ ] Gates: pnpm gate, the DB suites the change reaches, and the walk steps documentBlocksWalk and documentBlocksExplorerWalk

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)
