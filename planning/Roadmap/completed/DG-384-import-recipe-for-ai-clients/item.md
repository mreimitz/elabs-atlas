---
type: "Roadmap Item"
title: "Import recipe for AI clients"
description: "An AI client that follows Atlas's served guidance turns a PDF or an Office file into a well-structured Atlas document: a converter chosen by file type, the heading tree repaired, pictures attached, the source named."
tags: ["roadmap", "DG-384"]
timestamp: "2026-11-24T04:35:28Z"
status: "done"
mcp: "in-item"
---

# Import recipe for AI clients

## Goal

An AI client that follows Atlas's served guidance turns a PDF or an Office file into a well-structured Atlas document: a converter chosen by file type, the heading tree repaired, pictures attached, the source named.

## Why it matters

The review of 2026-11-20 asks for PDF import and notes it is doable through Claude today. Guidance makes that path repeatable now, before any server work: MarkItDown keeps the structure of Office files but returns a PDF without heading levels, so the recipe has to say which converter fits which file and what to repair afterwards. RS-34 item 1, step 1.

## Milestones

- [x] The document drafting guide gains an "import a file" recipe: MarkItDown for Word, PowerPoint, Excel and HTML; a layout-aware converter for PDF; rebuild the heading tree from the source's contents; tables as Markdown tables; a front matter line naming the source file
- [x] The recipe's picture step uses the picture upload of DG-313 once that is live, and says to leave pictures out with a note until then
- [x] The focused authoring skill for documents carries the same recipe
- [x] Evaluation: a 20-page text PDF and a Word file imported by a client that reads only the guide; the document's heading tree matches the source's contents at the top two levels and document_validate reports no diagnostic

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), section 3.1, step 1.
- Files: `server/managed/mcp/document-guide.mjs`, the document authoring skill under `mcp/skills/`, `docs/managed-mcp.md`.
- Order: any time. Pictures follow [DG-313](../../DG-313-mcp-picture-upload/item.md).
- Not in this item: any conversion on the server ([DG-388](../../DG-388-file-import-convert-service/item.md)).
