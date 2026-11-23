---
type: "Roadmap Item"
title: "Document block assets: folder, deep links and MCP"
description: "Every built-in block a document holds beyond plain Markdown (a chart, a pricing table, a feature comparison, a referenced and modified diagram view, and the blocks DG-162 adds) is a document-scoped asset stored in the document's own Blocks folder beside its Media folder (DG-157), referenced from the body by one directive (::block{ref=\"blk/<uuid>\"}), opened standalone through a deep link (the page URL of the asset) and read and written through MCP tools, so a person or an LLM session works on one block without loading the whole document."
tags: ["roadmap", "DG-165", "v2", "V2", "documents", "editor"]
timestamp: "2026-11-23T10:01:34Z"
status: "active"
milestone: "V2"
release: "v2"
depends_on: ["DG-158", "DG-153", "DG-157"]
mcp: "in-item"
---

# Document block assets: folder, deep links and MCP

## Goal

Every built-in block a document holds beyond plain Markdown (a chart, a pricing table, a feature comparison, a referenced and modified diagram view, and the blocks DG-162 adds) is a document-scoped asset stored in the document's own Blocks folder beside its Media folder (DG-157), referenced from the body by one directive (::block{ref="blk/<uuid>"}), opened standalone through a deep link (the page URL of the asset) and read and written through MCP tools, so a person or an LLM session works on one block without loading the whole document.

## Why it matters

Owner decision 2026-10-17 (RS-12 D6): blocks must be editable on their own, by humans through a deep link and by MCP without the full document context; the document's folder substructure for media already exists in concept (DG-157) and the blocks join it.

## Order and dependencies

Delivery order 3 of 8 in the visual editor track (RS-12 concept §5). Depends on DG-158, DG-153 and DG-157: the Blocks folder is the sibling of DG-157's Media folder and takes its folder model, its permission rule and its sidebar row, so it is built after DG-157 lands (2026-10-17: DG-157 is active in another session; building a second per-document folder model beside it would fork the storage design).

## Design notes (2026-10-17)

- **Storage (two options compared in RS-12 §3.8).** (a) `document_blocks(document_id, id, kind, title, definition_yaml, created_revision_id, updated_at)` with its own revision log `document_block_revisions`, or (b) a block as a stored document of a new kind `block` whose folder is the owning document's Blocks folder (DG-157's model). Choose (b) once DG-157 fixes the folder model: a block then gets revisions, history, restore, private copies and publication for free, its permissions follow its folder (the document's), the MCP read/write tools are the document tools with a kind check, and Promote is a move to a library folder. (a) only if DG-157 keeps media outside the documents table.
- **Body reference.** `::block{ref="blk/<uuid>"}` (grammar: a leaf, `ref` required, `blk/` form added to `documentReferenceOf`, pinned like an image under the DG-137 rules with pin kind `block`). The preview draws the block from its current revision (live) or the pinned one (as approved).
- **Deep link.** `#m/doc/<blockId>` opens the block alone as any document does (the page chooses the block editor by kind), with a Back to document link from its folder. `document_block_list` lists a document's Blocks folder; `document_block_get` and `document_block_put` are the document read and save tools with the kind's YAML schema check (`block-kinds.mjs`, one schema per kind: chart, datatable, comparison, pricing, hero, diagram-view).

## Milestones

- [x] Model and contract: block asset kinds (chart, datatable, comparison, pricing, diagram-view, hero) with a YAML definition each, stored and versioned with the document's revisions, permissions following the document (readers see, writers edit), Promote to a reusable asset later; two storage designs compared; the API in schema/managed-api.v1.json; the deep link form documented in docs/managed-platform-contract.md
- [x] Server: routes to list a document's Blocks folder, create, read, update, rename and delete a block, with database tests including a reader refused every write and a block deleted while an older revision still shows it
- [x] Standalone page: the deep link opens the block alone with its own editor form and live drawing, Save and Back to document; the document's preview, viewer and PDF draw the current block
- [x] MCP: document_block_list, document_block_get and document_block_put acting as the person, validated against the block kind's schema, documented in docs/managed-mcp.md
- [x] Sidebar and explorer (on top of DG-153): a document row expands to Media and Blocks; selecting a block opens it standalone
- [ ] Gates: pnpm check, the database tests, MCP contract tests, hosted browser walk steps for opening a block by deep link, editing it and seeing the document update, in both themes and on the phone
  - 2026-11-23: database tests done. The supervisor's `pnpm gate --db all` on main `2d282f25` was green (exit 0, 2,708 s). The whole walk and `pnpm check` are still to run; the supervisor runs them once the story and deck fixes land.
  - 2026-11-23: `pnpm check` done. The supervisor's `pnpm gate --full` on main `985bb31f` was green (827 s; `pnpm check` 593 s). The whole walk is still due; the supervisor runs it.

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)
