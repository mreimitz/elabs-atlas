---
type: "Roadmap Item"
title: "Comment search"
description: "Workspace search and the command palette find comment text, with result type Comment opening the thread, limited to threads the person may read."
tags: ["roadmap", "DG-216"]
timestamp: "2026-10-26T17:01:29Z"
status: "done"
---

# Comment search

## Goal

Workspace search finds comments: typing a word in the search or command palette also returns comment entries the person may read, shown as "Comment by <name> on <asset>" and opening the thread.

## Why it matters

Plan §6 (`.review/comments/PLAN-comments.md`): people remember a discussion, not where it happened. Without search, resolved threads are lost.

## Problem

Full-text search covers asset content today ([read-services.mjs](../../../../server/managed/read-services.mjs), [full-text-search.ts](../../../../src/managed/full-text-search.ts)). Comments need their own index and the same permission filtering as comments themselves (publication visibility, decision 3). Prototype: comments prototype scene 3 (search result row).

## Design

- One migration (next free number after the parallel batch): a GIN full-text index on `comment_entries.body`.
- `server/managed/comment-search.mjs` queries entries, joins threads and assets, and filters by [DG-203](../DG-203-comments-core/item.md)'s comment policy (read access and publication visibility). Deleted entries are excluded.
- [read-services.mjs](../../../../server/managed/read-services.mjs) unions comment hits into the existing search response as result type `comment` with thread id, anchor label, author and a snippet.
- [full-text-search.ts](../../../../src/managed/full-text-search.ts) and the palette result rendering show the comment row; Enter opens the asset with the thread (DG-207 deep link).

## Acceptance criteria

Checked by database tests unless stated otherwise.

- A comment "prod endpoint" is found by searching "endpoint" for a person who can read the asset, and not found by a person who cannot.
- A comment made on a draft is not found by a reader of the publication only.
- Deleted entries are never found.
- Searching in the palette shows "Comment by <name> on <asset>" and Enter opens the thread (browser proof).
- Search response time on the test data set stays within 10% of the time before this item (measured in the database test).
  - Owner decision 2026-10-26: +~9 ms / ~40% accepted on first pages with words; 250 ms cap; pool cost 2 of 10. Measured in the database test at load average 15.4 (median of 20): documents only 21.9 ms (p95 24.9 ms), with comments 31.1 ms (p95 35.3 ms). Idle numbers were not measured (gap: the machine stayed loaded).

## Milestones

- [x] Index migration and comment search service with permission filtering.
- [x] Union into the search response; contract entry.
- [x] Palette row and opening the thread.
- [x] Database tests and browser proof step.

## Files to touch

New (owned by this item):

- `server/managed/migrations/<next free>-comment-search.sql`
- `server/managed/comment-search.mjs`
- `scripts/tests/managed-comment-search.test.mjs`

Changed:

- [read-services.mjs](../../../../server/managed/read-services.mjs), [full-text-search.ts](../../../../src/managed/full-text-search.ts)
- The palette result renderer that [DG-192](../DG-192-workspace-command-palette/item.md) delivers (file named in DG-192's final diff).

Shared (additive): [managed-api.v1.json](../../../../schema/managed-api.v1.json), [managed-contract.test.mjs](../../../../scripts/tests/managed-contract.test.mjs), [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `server/managed`, `src/managed`, `src/shell`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md), [DG-207](../DG-207-diagram-comments/item.md) (deep link).

## Parallel work

- [DG-192](../DG-192-workspace-command-palette/item.md): blocked-by. It rebuilds the palette and its search results; must rebase on [search-store.ts](../../../../src/shell/search-store.ts) and the result rendering.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite.
- The hosted browser proof (CI job `managed-e2e`) with the search step, light and dark.

## Out of scope

Search inside the MCP search tools; ranking changes for asset results. Plan-wide exclusions: no realtime sync; no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

None.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
