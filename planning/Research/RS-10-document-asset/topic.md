---
type: "Research Topic"
title: "Document asset: Markdown documents that reference Atlas assets"
description: "Define a new governed Atlas asset, the Document: Markdown with front matter that references other Atlas assets (diagrams, story steps, elements, catalog entries, other documents and their sections, images) and builds itself from them, always showing each part's latest publication, so presales, PMs and LLM sessions can write solution designs, reference architectures, product descriptions and research on top of the diagrams Atlas already governs."
tags: ["research", "RS-10"]
timestamp: "2026-10-14T18:19:58Z"
status: "done"
---

# Document asset: Markdown documents that reference Atlas assets

## Objective

Define a new governed Atlas asset, the Document: Markdown with front matter that references other Atlas assets (diagrams, story steps, elements, catalog entries, other documents and their sections, images) and builds itself from them, always showing each part's latest publication, so presales, PMs and LLM sessions can write solution designs, reference architectures, product descriptions and research on top of the diagrams Atlas already governs.

## Why now / what it feeds

The owner wants two non-diagram asset types (documents now, slide decks next) that reuse Atlas references; nothing in the store, MCP or planning covers long-form narrative today (only root documentation: Markdown on a diagram), and the first slice, presales solution designs, is wanted as a parallel authoring track beside Internal V1.

## Scope

**In:** Document format and reference language; resolution and freshness (follow latest publication, as-approved record); embeds for diagrams, story steps and whole stories, elements, catalog entries, diagram documentation, documents and sections, images; stable ids; access placeholders, withdrawn parts, overrides and internal-only marks; editor on @elabs-ai/components-editor; kinds, front matter and templates; branded PDF and flattened Markdown export with an export record; used-in, notifications and reader change marks; MCP; OKF research bundles; the shared asset-kind spine the slide deck will reuse; delivery as DG items.

**Out:** The slide-deck asset itself (only its seams); guest links for customers (later); Word and HTML export; two-way sync with Git OKF bundles; real-time collaborative editing and comments; server-side rendering with headless browsers; implementing the upstream elabs editor changes (requested, not built here).

## Deliverable

The concept output in this topic, the owner-interview decision record, and the allocated DG items in delivery order with the presales solution design as the first usable slice.

* [2026-10-14-document-asset-concept.md](outputs/2026-10-14-document-asset-concept.md)
* [2026-10-14-owner-interview.md](notes/2026-10-14-owner-interview.md)

## Success criteria

Every owner decision of 2026-10-14 is recorded and reflected in the concept; each claim about current code cites a repository file; open questions are explicit; DG items are allocated in order with dependencies; pnpm planning:check passes. Met on 2026-10-14: concept and interview filed, DG-136…DG-148 allocated in the V2 backlog in delivery order.
