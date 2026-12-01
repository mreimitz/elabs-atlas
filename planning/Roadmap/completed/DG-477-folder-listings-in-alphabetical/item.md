---
type: "Roadmap Item"
title: "Folder listings in alphabetical order"
description: "A folder's documents list alphabetically by title across every page, in the explorer, the side bar tree, the reference picker and MCP, with stable keyset paging on title then id."
tags: ["roadmap", "DG-477"]
timestamp: "2026-12-01T08:50:30Z"
status: "done"
mcp: "in-item"
---

# Folder listings in alphabetical order

## Goal

A folder's documents list alphabetically by title across every page, in the explorer, the side bar tree, the reference picker and MCP, with stable keyset paging on title then id.

## Why it matters

Listings page 50 at a time ordered by random document id, so a document someone just made in a busy folder can hide behind More documents and nobody can predict where a name appears. Owner decision 2026-11-30: alphabetical by title. The 2026-11-30 whole-walk proof failed the reference picker step for this reason.

## Milestones

- [x] Hosted listing query pages on (title, id) with a keyset cursor; DB integration test shows a folder of more than 50 documents lists A to Z across pages with no duplicates or gaps
  - Evidence 2026-11-30: migration 108 (`public.atlas_title` collation, two partial indexes); `scripts/integration/managed-folder-title-order.test.mjs` pages 130 shared and 24 private mixed-case documents made out of order (limits 1, 7, 50) and 60 published ones (limits 1, 9) A to Z with no duplicate and no gap, and refuses an old cursor with 400 `invalid-cursor`: 2/2 on 6460157f plus this change; 0/2 with the fix reverted ("Kiwi" listed before "Doc 12").
- [x] Explorer, side bar tree and reference picker follow the server order; a walk check covers a busy folder
  - Partial 2026-11-30: the walk's `referencePickerWalk` pages a five-document folder one per page A to Z and checks the picker tree shows that order (27 checks green with `referencePickerLoadingWalk`); no walk check covers a folder of more than one 50-document page yet.
  - Evidence 2026-12-01: 00d7f9ab (Home uses the shared natural order; unit test in `scripts/tests/home-browser.test.mjs` fails without the fix) and `referencePickerWalk` with a folder of 52 diagrams (the tree lists the first 50 A to Z, "Load more diagrams" adds the last two after them, none twice): `pnpm gate --walk -- --only referencePickerWalk` green in 58 s on 5e07178c.
- [x] MCP workspace_tree and listing tools return the same order; docs/managed-mcp.md row states the order; contract version bump
  - Evidence 2026-11-30: `document_list` and `library_list` with folderId page through the same title-ordered reads; `workspace_tree` already sorts each folder's documents naturally by title; docs/managed-mcp.md states the order; MCP contract 4.16.0, API contract 1.28.0; `pnpm mcp:reference --check` green.

## Linked research

No linked research yet.
