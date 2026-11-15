---
type: "Roadmap Item"
title: "Asset-kind spine and the Document kind"
description: "Replace the hard-coded diagram/component/catalog-entry lists with one asset-kind registry (server, contract, client), add the `doc` kind, and give documents the full governed lifecycle: create from the dialog's new Document step, a document page with Markdown source and live preview, autosave revisions, history and compare, private copies, proposals and publications."
tags: ["roadmap", "DG-136", "v2", "V2", "documents"]
timestamp: "2026-10-15T07:17:27Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 1 of 13"
depends_on: ["DG-83"]
milestone: "V2"
release: "v2"
---

# Asset-kind spine and the Document kind

## Goal

Replace the hard-coded diagram/component/catalog-entry lists with one asset-kind registry (server, contract, client), add the `doc` kind, and give documents the full governed lifecycle: create from the dialog's new Document step, a document page with Markdown source and live preview, autosave revisions, history and compare, private copies, proposals and publications.

## Why it matters

Two non-diagram assets are coming (documents now, slide decks next) and the kind lists are repeated in migrations, inspectors, policy, contract and MCP; every later document item needs a stored, governed document first (RS-10 §1, §12).

## Order and dependencies

Delivery order 1 of 13 in the document track (RS-10 §15); presales solution-design slice (D5). First item of the track; depends on DG-83 as the completed platform baseline, like every V2 backlog item, so the whole track is gated on it.

## Notes

Kind name: `doc` in the store and contract, "Document" in the UI (D4); the document's own kind (solution design …) lives in front matter like a diagram's YAML `kind:`. The registry must leave existing diagram, component and catalog-entry behaviour byte-for-byte unchanged and carry the later `image` and `deck` kinds.

## Owner decisions (2026-10-14)

- Documents live next to diagrams: in the Personal and Public Diagrams folders, in Public Templates and Examples, and anywhere in Shared folders. Components and Catalog folders refuse them. No new Documents folder.
- Until the document MCP tools (DG-144), external AI clients may list and read a document's Markdown; creating, writing or composing a document through MCP is refused with a clear message.

## Assumptions (follow existing contracts, not asked)

- Invalid front matter is treated like invalid YAML today: it may be saved only as a private draft with diagnostics; shared saves and publication refuse it.
- A document revision holds at most 2,000,000 bytes, the same limit as diagram YAML. Compare is an exact text diff; there is no structural Markdown comparison.
- A new document starts as a level-1 heading with its name. Kinds, front-matter fields and templates arrive with DG-140; references and embeds with DG-137 and DG-138.
- Full-text search matches a document's title only until a later item indexes Markdown. The retiring local mode (DG-113) offers no Document step.

## Steps and checks

1. Server asset-kind registry for the three existing kinds; content inspection, size limits, export paths and backup paths read it. Check: every existing unit and database test passes unchanged.
2. Shared seam, solo: migration widening the three kind checks to `doc`, contract enums and a `doc` create branch, contract document, client kind guard. Check: migration and contract tests green; a fresh database reports the new schema version.
3. Server `doc` kind: Markdown inspection (UTF-8, control characters, front matter is a mapping), no dependencies, placement rules above, exact text compare that never runs YAML parsing on Markdown. Check: a database integration test creates, autosaves, compares a long document, copies, proposes, approves into Public Diagrams, and is refused in Components and Catalog and above the size limit; a test proves the registry, migration and contract kind lists agree.
4. Client registry, document icon and labels in the sidebar, home, search results, trash and recent lists. Check: unit tests; diagrams look unchanged.
5. MCP read-only documents per the owner decision. Check: MCP tests read a document and see create, write and compose refused.
6. Document page: Markdown source on the left, live preview on the right through Atlas's safe renderer, autosave revisions, read-only view for readers. Check: unit tests for the editing codec; YAML diagrams still compile and autosave as before.
7. Create dialog Document step, history preview and Markdown compare. Check: unit tests.
8. Hosted browser proof: a document walk creates a document through the Document step, sees its icon, types and autosaves, sees the preview, compares two revisions, makes a private copy, proposes and approves into Public, and reads the publication. Check: the walk passes with no page errors.

## Milestones

- [x] Asset-kind registry replaces the scattered kind lists without behaviour change for existing kinds
- [x] `doc` kind stored as exact Markdown revisions with validation and size limits
- [x] Create dialog Document step, sidebar icon and document page with source editor and preview
- [x] History, compare, copy, proposal and publication work for documents in the hosted browser proof

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
