---
type: "Roadmap Item"
title: "Search modal: locked and identity reference pickers"
description: "The reference pickers DG-485 left on the picker's own search, the ones locked to a folder and the identity pickers, find through the server's reference search too, so the picker's old search path (searchPicks) can be removed."
tags: ["roadmap", "DG-524"]
timestamp: "2026-12-02T12:00:00Z"
status: "active"
depends_on: ["DG-485"]
release: "unscheduled"
mcp: "n/a: browser pickers; the identity picker uses the existing reference search, and no lock argument was added (supervisor 2026-12-02), so no API or MCP contract change"
---

# Search modal: locked and identity reference pickers

## Goal

The reference pickers DG-485 left on the picker's own search, the ones locked to a folder and the identity pickers, find through the server's reference search too, so the picker's old search path (searchPicks) can be removed.

## Why it matters

DG-485 moved every other reference picker and both @ mention menus to the reference search, but stopped on two of its stop conditions: a locked picker's DG-257 folder lock (no document of a product folder below its own) cannot be sent to the server's folder filter, so it could only be filtered in the browser (stop condition 2); and an identity picker's choice cannot be expressed by the search modal's rows (stop condition 1). Until both are settled the picker keeps a second, weaker search.

## Milestones

- [x] Design question settled with the supervisor: how the server answers a picker locked to a folder (a lock argument in contract 3 or another filter) and how a search row expresses an identity choice, or which of them keeps its own search by recorded decision
- [ ] Locked pickers search through the reference objective, with the lock enforced by the server, a test and fail-without-fix proof (not built: closed by the recorded deviation of 2026-12-02 in the log, decision Q2)
- [x] Identity pickers search through the reference objective, with a test and fail-without-fix proof
- [x] searchPicks and its now unused helpers are removed, with their tests moved or removed

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Boundaries

- The catalog entry and icon pickers are [DG-516](../DG-516-search-catalog-icon-pickers/item.md), not this item.
- The `@` mention menus moved in DG-485; they are not reopened here.
- No change to the directive grammar or to the reference rules a save applies.

## Stop conditions

1. An identity choice cannot be expressed by a search row, and no recorded decision keeps the identity picker's own search (DG-485 stop condition 1).
2. The folder lock can only be applied in the browser, which would empty or shorten the server's pages (DG-485 stop condition 2).
