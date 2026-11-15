---
type: "Roadmap Item"
title: "History server: revision kind, digest and compare endpoints"
description: "Each revision records its kind, a change digest and the threads resolved while it was head; history and compare endpoints return summaries, structured changes and hunks, and Markdown documents get a block-level structural diff."
tags: ["roadmap", "DG-212"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# History server: revision kind, digest and compare endpoints

## Goal

Every revision records what kind of write made it (edit, autosave, restore, import, MCP) and a small digest of what changed; summaries become editable; the history route pages by cursor and filters; the compare route returns a summary, structured changes, text hunks and visual change marks in one response, plus the comments resolved in each version.

## Why it matters

The history panel and compare review (plan REVIEW-4) need server data that does not exist: today a revision has only a summary string, autosaves read "Edited in Atlas", and compare computes text only. This item also takes over DG-77's open step for structured change labels.

## Problem

`.review/menus/REVIEW-4-history-compare.md` §3 and §4 specify revision `kind`, a `digest` (counts of added, changed and removed parts, and names), editable summaries, cursor paging, filters (All, Published, With comments, Mine), and a compare response `{ summary, structured[], hunks[], visual: { before, after, marks[] } }`. REVIEW-4 proposes a `resolved_thread_ids` column on revisions; this plan derives that list from `comment_threads.resolved_revision_id` instead (written by [DG-203](../DG-203-comments-core/item.md)), so each table has one writer. [DG-77](../DG-77-version-history-compare-restore/item.md)'s remaining step 2, structured change labels for flows, references, labels and settings in `snapshot-assembly.mjs`, moves here (owner decision 2026-10-24). Prototype: history prototype scenes 1 and 2.

## Design

- One migration (next free number after the parallel batch): `revisions.kind` (`edit`, `autosave`, `restore`, `import`, `mcp`; existing rows backfilled as `edit`, or `autosave` when the summary is "Edited in Atlas") and `revisions.digest jsonb`.
- `server/managed/revision-digest.mjs` registers an `afterRevision` hook with DG-203's registry: for diagrams and components, a structural digest from the parsed spec (parts added, changed, removed by kind and name); for documents, a block-level diff (blocks added, changed, removed, and headings touched).
- Callers in [content-services.mjs](../../../../server/managed/content-services.mjs), [authoring-services.mjs](../../../../server/managed/authoring-services.mjs) and [import-services.mjs](../../../../server/managed/import-services.mjs) pass the kind; MCP writes pass `mcp`.
- [history-services.mjs](../../../../server/managed/history-services.mjs) and [routes/history.mjs](../../../../server/managed/routes/history.mjs): `GET .../history?cursor=&filter=all|published|comments|mine&q=` returns entries with kind, digest, publication markers, resolved comment count and orphaned count; `PATCH .../history/{revisionId} { summary }` (the revision's author or an owner); `GET .../compare?from=&to=` returns the combined response. Resolved threads per revision come from `resolved_revision_id`; orphan counts from `orphaned_revision_id`.
- [snapshot-assembly.mjs](../../../../server/managed/snapshot-assembly.mjs): structured labels for flows, references, labels and settings (DG-77 step 2), used by the `structured` part of the compare response.

## Acceptance criteria

Checked by database tests unless stated otherwise.

- A save from the editor stores `kind = edit`, an autosave `autosave`, a restore `restore`, a Markdown import `import`, and an MCP `diagram_write` `mcp`; existing rows are backfilled.
- Adding two nodes and renaming one flow stores a digest `{ added: 2, changed: 1, removed: 0 }` with their names; a document edit that adds a paragraph under "Overview" stores a block digest naming that heading.
- Paging 120 revisions with a cursor returns them in three pages without gaps or repeats; `filter=published` returns only published revisions; `filter=comments` only revisions that resolved threads.
- Editing a summary works for the author and an owner, and is refused for a Reader.
- Compare of two diagram revisions returns structured entries with labels for a changed flow label, a changed reference and a changed setting (DG-77 step 2), text hunks, and visual marks naming the changed element ids.
- Compare lists the threads resolved between the two revisions.
- Existing history route, service and MCP history tests stay green; MCP history tool output is unchanged.

## Milestones

- [x] Migration and backfill for `kind` and `digest`.
- [x] Digest hook for diagrams and documents.
- [x] Kind passed by every caller.
- [x] History paging, filters, search and summary edit.
- [x] Compare response with structured labels (DG-77 step 2), hunks, visual marks, resolved threads.
- [x] Database tests and contract entries.

## Files to touch

New (owned by this item):

- `server/managed/migrations/<next free>-revision-kind-digest.sql`
- `server/managed/revision-digest.mjs`
- `scripts/tests/managed-revision-digest.test.mjs`

Changed:

- [history-services.mjs](../../../../server/managed/history-services.mjs), [routes/history.mjs](../../../../server/managed/routes/history.mjs), [snapshot-assembly.mjs](../../../../server/managed/snapshot-assembly.mjs)
- [content-services.mjs](../../../../server/managed/content-services.mjs), [authoring-services.mjs](../../../../server/managed/authoring-services.mjs), [import-services.mjs](../../../../server/managed/import-services.mjs) (pass the kind)
- [managed-history-routes.test.mjs](../../../../scripts/tests/managed-history-routes.test.mjs), [managed-history-services.test.mjs](../../../../scripts/tests/managed-history-services.test.mjs)

Shared (additive): [managed-api.v1.json](../../../../schema/managed-api.v1.json), [managed-platform-contract.md](../../../../docs/managed-platform-contract.md), [managed-contract.test.mjs](../../../../scripts/tests/managed-contract.test.mjs).

Source areas: `server/managed`, `server/managed/routes`, `scripts/tests`, `schema`, `docs`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md) (revision hook registry and `resolved_revision_id`).

## Parallel work

- [DG-201](../DG-201-markdown-folder-import/item.md): must rebase. It changes [import-services.mjs](../../../../server/managed/import-services.mjs) for folder import and the contract document; pass `kind = import` in its final code.
- Independent of every other item in DG-186 to DG-202: server-only.

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite, including the existing history tests.
- The hosted browser proof (CI job `managed-e2e`) stays green; this item adds no browser steps.

## Out of scope

Any UI ([DG-213](../DG-213-history-release-timeline/item.md), [DG-214](../DG-214-compare-review/item.md)); changing MCP history tool output. Plan-wide exclusions: no realtime sync; no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9). The `mcp` kind is stored for filtering and statistics, not shown as a badge.

## Decisions needed

- Design choice (not an open decision): resolved threads per revision come from `comment_threads.resolved_revision_id`, not a `resolved_thread_ids` column on revisions as REVIEW-4 proposes, so each table keeps one writer.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
