---
type: "Roadmap Item"
title: "File import in the app through a convert service"
description: "A person imports a PDF or an Office file in Atlas and gets a Personal draft with the source's heading tree, tables and pictures, converted by an optional private service inside the deployment."
tags: ["roadmap", "DG-388"]
timestamp: "2026-11-24T13:00:38Z"
status: "active"
mcp: "in-item"
---

# File import in the app through a convert service

## Goal

A person imports a PDF or an Office file in Atlas and gets a Personal draft with the source's heading tree, tables and pictures, converted by an optional private service inside the deployment.

## Why it matters

The review of 2026-11-20 asks for PDF import. People without an AI client need it in the app, and the engine decides the quality: on published benchmarks MarkItDown keeps no PDF heading levels while layout-aware converters keep most, at very different sizes and speeds. The engine is therefore chosen by a bake-off on Atlas's own kinds of documents, behind a protocol Atlas owns. RS-34 item 1, steps 2 to 5.

## Milestones

- [x] Bake-off: MarkItDown, OpenDataLoader and Docling over ten PDFs (a vendor whitepaper, a solution design with tables, a slide deck saved as PDF, a scanned page among them), heading tree, tables and reading order scored by hand; the owner decides the default engine from the result (Docling, owner decision 2026-11-24)
- [x] The convert protocol is a contract with fixtures: a file in; Markdown, pictures and a report out; a private service on the render service's pattern (no public ingress, bearer token, both variables or neither); without it every import feature answers convert-unavailable as not retryable and web readiness never depends on it
- [x] After any engine: heading ids as every save assigns them, pictures as the document's media, page furniture removed, a front matter line naming the source file, its hash, the engine and its version, and an import report (pages, tables, figures, pages the engine was unsure about); the source file is kept next to the draft (D2 of RS-34, owner decision 2026-11-24)
- [x] In the app: "Import a file" in the New asset dialog and a file dropped on a folder make a Personal draft; the report is shown once on it; without the service the entry is shown as unavailable with one sentence
- [x] MCP: an import by bytes or by address following the upload pattern of DG-313, documented in docs/managed-mcp.md with a contract bump
- [x] Deployment: the image in the release task, an infrastructure module, a section in docs/deploy-to-azure.md
- [x] Proof: a 20-page text PDF becomes a draft whose heading tree matches the PDF's contents at the top two levels with every table present or named in the report; no request leaves the deployment during the import
- [x] One "Import file…" replaces "Import YAML…" everywhere (owner decision 2026-11-24): the picker takes YAML, PDF, Word, PowerPoint and Excel files, and each picked or dropped file goes by its type: YAML through the YAML import, PDF and Office files to a private draft through the convert service, any other type refused with a plain notice; MCP: no new tool (file_import already covers the convert path); the Create dialog's "Start from: A file" takes YAML too, by the same rule (owner, via the supervisor, 2026-11-24)

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), section 3.1, steps 2 to 5, with the published converter numbers.
- Files: a new service directory beside `services/render/`; `server/managed/config.mjs` (variables on the render service's pattern); the New asset dialog; `infra/azure/`; `docs/deploy-to-azure.md`; `docs/managed-mcp.md`.
- Open decisions: the default engine (after the bake-off) and D2 (keep the source file or discard it). The engines' licences are listed in the paper as facts; the choice is the owner's.
- Order: last of the RS-34 items. The bake-off (first milestone) needs no code in Atlas and can run at any time; [DG-384](../completed/DG-384-import-recipe-for-ai-clients/item.md) covers AI clients until this item lands.
- Not in this item: importing a slide deck as a story.
