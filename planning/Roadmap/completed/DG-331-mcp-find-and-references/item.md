---
type: "Roadmap Item"
title: "MCP finding and reference resolution"
description: "An LLM client finds any document, section, catalog entry, image, project or product it may read by title, heading or body words in one call that returns ranked, kind-filtered results from the first page, and every unresolved-reference refusal names the literal reference and the call that finds it."
tags: ["roadmap", "DG-331"]
timestamp: "2026-11-12T09:57:32Z"
status: "done"
depends_on: ["DG-334"]
effort: "M (4 days)"
mcp: "in-item"
priority: "P1"
---

# MCP finding and reference resolution

## Goal

An LLM client finds any document, section, catalog entry, image, project or product it may read by title, heading or body words in one call that returns ranked, kind-filtered results from the first page, and every unresolved-reference refusal names the literal reference and the call that finds it.

## Why it matters

RS-29 traced the user report that references are not found to three causes: Markdown documents are title-only in the search index because the index text parses every document as YAML (src/spec/search-fields.ts); reference_search applies the want filter after fetching a page, so a page can be empty with a cursor; and the catalog phase runs only after every document phase is exhausted, unranked. In production reference_search was called 95 times against 784 document_read calls in 14 days.

## Milestones

- [x] Index: Markdown body, headings and heading ids are indexed as their own fields with a Markdown normaliser; backfill under the existing advisory lock; words shorter than three characters documented. Check: a DB test writes a Markdown document with a heading and finds it by a body word and by a heading word; fail-without-fix proof.
- [x] Query: the kind filter moves into the SQL candidate query; no page returns empty items with a cursor while matches exist; the catalog phase contributes to page one; results are ranked (exact title or name, then label or alias, then heading, then body); the result carries indexed:false when the full-scan fallback ran. Check: a test per rule; a statement cap for reference_search in scripts/integration/managed-mcp-call-cost.test.mjs.
- [x] find tool: a facade find(kind, query, folder) on the DG-334 shape, weight 1, backed by the trigram index, returning folder path, title, kind, id and the ready reference or directive; the server instructions replace start with workspace_tree by start with find; MCP search gains the title-only pass the web UI already has. Check: DB test asserts statement count under 60; browser proof unchanged.
- [x] Errors: missing and invalid reference refusals carry the literal ref, the directive index and the sentence use find with kind=...; unknown id and unreadable target are distinguished where policy permits; catalog refs are checked at save instead of failing at render. Check: fail-without-fix tests for each refusal.
- [x] Evidence after release: moved to DG-123 (pilot acceptance) on 2026-11-12, because no release carries `find` yet. The run log records find p50 under 1 s and zero empty-page-with-cursor answers over 14 days of telemetry.

## Linked research

- [RS-29](/Research/RS-29-hosted-mcp-review/topic.md)
