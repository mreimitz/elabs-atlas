---
type: "Roadmap Item"
title: "Search modal: catalog and icon pickers search through the modal"
description: "The catalog entry picker and the icon picker find what they offer through the search modal, so the reference picker keeps no search of its own, as contract 4 section 1 of RS-38 (one surface) asks."
tags: ["roadmap", "DG-516"]
timestamp: "2026-12-02T13:36:56Z"
status: "done"
depends_on: ["DG-485"]
mcp: "n/a: browser surface; any server read it needs is named in contract 3 with its own MCP disposition"
release: "unscheduled"
---

# Search modal: catalog and icon pickers search through the modal

## Goal

The catalog entry picker and the icon picker find what they offer through the search modal, so the reference picker keeps no search of its own, as contract 4 section 1 of RS-38 (one surface) asks.

## Why it matters

DG-485 moves the body-insert callers to the modal's insert mode, but the server's reference objective answers no catalog entries and no icons, so these two pickers keep their own search for now (supervisor decision 2026-12-01, recorded as a DG-485 deviation).

## Milestones

- [x] The server answers catalog entries and icons to a reference search, or the contract names the read the modal uses for them
- [x] The catalog entry and icon choosers (a new product from an entry, a product's icon, an element's icon, a catalog-only identity) open the search modal and the reference picker's search for them is removed; the insert pickers keep their own Catalog and Icons views, by recorded decision (log, Q3)

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

1. **Read first.** Contract 4 sections 1 and 7 of RS-38; the catalog and icon branches of `src/managed/reference-picker/reference-picker-dialog.tsx` (`picker-icons.tsx`, the catalog entry search) as DG-485 leaves them.
2. **Server read.** Name in contract 3 how a reference search answers catalog entries and icons, or which existing read the modal uses for them; a server change gets its own MCP disposition there.
3. **Callers.** The catalog and icon pickers open the modal in insert mode; the picker's own search field and result list go, with the code nothing calls after that.
4. **End checks.** `pnpm gate`; a walk step that inserts a catalog entry and an icon through the modal.

## Boundaries

- The directive grammar does not change.
