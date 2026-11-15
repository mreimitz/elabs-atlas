---
type: "Roadmap Item"
title: "Asset views event with user and MCP channels"
description: "Each real opening of an asset is one counted view event split by channel (user or MCP), deduplicated per viewer and channel within 30 minutes, with owner views flagged, replacing the reader-marks visit write; routes for counts and an MCP asset_stats tool."
tags: ["roadmap", "DG-205"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# Asset views event with user and MCP channels

## Goal

Each real opening of an asset is one counted view event, split by channel (`user` or `mcp`), deduplicated per viewer and channel within 30 minutes, with owner views flagged; it replaces the reader-marks visit write; routes return counts per asset and in batches for cards, and an MCP tool `asset_stats` returns the same counts.

## Why it matters

Owners want to know how often and by whom an asset is read (owner request 2026-10-24, plan §14). Today the reader-marks row (DG-143) is overwritten on each visit and keeps no history, and reads through MCP are not counted at all.

## Problem

Plan §14 (`.review/comments/PLAN-comments.md`) defines `asset_views` as one row per opening in the viewer, presentation mode, an embed, a review or an MCP read, with re-opens within 30 minutes extending the duration and owner views on their own draft flagged and excluded from counts. The task brief for this plan adds the channel split: `channel` `user` or `mcp`, the API key id and tool for MCP reads, deduplication per viewer and channel, and routes `/views` and `/stats/views`.

## Design

- One migration (next free number after the parallel batch): `asset_views(id, document_id, publication_id, revision_id, viewer_id, channel, source, api_key_id, tool, own, started_at, last_seen_at, duration_s)`. `source` is `viewer`, `presentation`, `review` or `embed:<documentId>` for the user channel, and null for MCP.
- Write once, feed both: [reader-marks-services.mjs](../../../../server/managed/reader-marks-services.mjs) records the visit through the new view service, which writes or extends the view row and updates `reader_marks` in the same transaction. The client keeps making one call.
- A view counts only when the asset is rendered for the person: no view for prefetch, background tab restore, search results or thumbnails. [reader-marks-view.tsx](../../../../src/managed/reader-marks-view.tsx) sends the visit on first render, with `source=presentation` when presentation mode is on; [embed-entry.ts](../../../../src/document-editor/embed-entry.ts) records an embedded asset once per containing session with `source=embed:<documentId>`.
- MCP channel: after a successful call to `diagram_read`, `document_read`, `document_read_flattened`, `published_read` or `publication_read`, the MCP dispatcher in [protocol.mjs](../../../../server/managed/mcp/protocol.mjs) records a view with `channel=mcp`, the key id and the tool name. One hook, no change to each read tool.
- Routes: `GET /api/v1/documents/{documentId}/views?window=30d` returns total, unique viewers, counts per channel and source, per publication, last viewed, and a readers list (name, last viewed, count) only for owners, co-owners and administrators. `GET /api/v1/stats/views?documentIds=…&window=30d` returns counts for up to 100 assets for cards.
- MCP `asset_stats({ assetId })` returns the same counts as the views route, with the same rule for names.

## Acceptance criteria

Checked by database tests unless stated otherwise.

- Opening an asset twice within 30 minutes stores one user-channel row with a longer duration; opening it 31 minutes later stores a second row.
- A `document_read` through MCP and a user opening by the same person within 30 minutes store two rows, one per channel; the MCP row carries the key id and tool name.
- An embed counts for the embedded asset with `source=embed:<documentId>`.
- The owner's views of their own draft are stored with `own=true` and excluded from every count.
- A Reader calling the views route gets counts and no readers list; an owner gets the list.
- `asset_stats` returns the same numbers as the views route for the same window.
- Reader marks keep working: the "What changed since your last visit" notice from DG-143 still appears after a part changes (existing test stays green).
- Hosted browser proof: opening a document, reloading within a minute, and reading the views route shows one view.

## Milestones

- [x] Migration, view services, the views and stats routes, contract entries.
- [x] Reader-marks visit writes through the view service; rendered-only rule in the client.
- [x] Embed and presentation sources.
- [x] MCP read hook in the dispatcher and the `asset_stats` tool.
- [x] Database tests for deduplication, channels, owner flag and names rule; browser proof step.

## Files to touch

New (owned by this item):

- `server/managed/migrations/<next free>-asset-views.sql`
- `server/managed/view-services.mjs`, `server/managed/routes/views.mjs`, `server/managed/mcp/stats-tools.mjs`
- `scripts/tests/managed-asset-views.test.mjs`

Changed:

- [reader-marks-services.mjs](../../../../server/managed/reader-marks-services.mjs)
- [protocol.mjs](../../../../server/managed/mcp/protocol.mjs) (read hook in the `tools/call` dispatch)
- [reader-marks-view.tsx](../../../../src/managed/reader-marks-view.tsx), [embed-entry.ts](../../../../src/document-editor/embed-entry.ts)

Shared registration files (additive): [mcp/tools.mjs](../../../../server/managed/mcp/tools.mjs) (register `asset_stats` and its cost), [routes/index.mjs](../../../../server/managed/routes/index.mjs), [managed-api.v1.json](../../../../schema/managed-api.v1.json), [managed-platform-contract.md](../../../../docs/managed-platform-contract.md), [managed-contract.test.mjs](../../../../scripts/tests/managed-contract.test.mjs), [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `server/managed`, `server/managed/mcp`, `src/managed`, `src/document-editor`.

## Dependencies

None among the new items; it may run in parallel with [DG-203](../DG-203-comments-core/item.md). [DG-217](../DG-217-collaboration-statistics/item.md) builds rollups and screens on it; the card "eye" counts are in DG-217, not here.

## Parallel work

- [DG-201](../DG-201-markdown-folder-import/item.md): must rebase for the contract document only.
- Independent of every other item in DG-186 to DG-202: no shared files. The card counts that would touch [recent-card.tsx](../../../../src/home/recent-card.tsx) (DG-187) and [explorer-columns.tsx](../../../../src/explorer/explorer-columns.tsx) (DG-200) were moved to DG-217 for that reason.

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite, including the existing reader-marks tests.
- The hosted browser proof (CI job `managed-e2e`) with the step above.

## Out of scope

Rollups, charts, cards and the Activity tab ([DG-217](../DG-217-collaboration-statistics/item.md)). Plan-wide exclusions: no realtime sync; no comments or view counts in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9). The channel split appears as numbers, not as a badge on content.

## Decisions needed

None.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
