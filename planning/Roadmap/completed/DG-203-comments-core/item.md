---
type: "Roadmap Item"
title: "Comments core: threads, entries, participants and routes"
description: "Server-side comment threads with anchors, entries, participants and read marks, with list, create, read, reply, resolve, reopen, re-attach, mine and people-suggest routes, enforced by folder policy."
tags: ["roadmap", "DG-203"]
timestamp: "2026-10-27T16:35:21Z"
status: "done"
---

# Comments core: threads, entries, participants and routes

## Goal

Server-side comment threads with anchors, entries, participants and read marks, with list, create, read, reply, resolve, reopen, re-attach, mine and people-suggest routes, enforced by folder policy, plus the revision hook point that later items use to re-anchor threads and record digests on every write.

## Why it matters

Every later collaboration item (diagram and document comments, suggestions, notifications, MCP tools, search, statistics, the Reviews modal) needs one stored, permission-checked comment model first. Atlas has no comment storage today.

## Problem

The owner's collaboration plan (`.review/comments/PLAN-comments.md`, kept on the owner's machine and ignored by git, so cited as text) defines comments on every asset and asset part (§1), a domain model (§4), routes (§5) and permission rules (§1 principle 5, §2.4), amended by the owner decisions of 2026-10-24 (§11): threads remember the publication they were made on (row 3), re-anchoring runs on write, not on read (row 6), suspended users' threads stay visible (row 8), `via` is stored but never shown (row 9), and audit rows stay minimal with no UI (row 11). None of this exists yet. Prototype: comments prototype scenes 1 and 2 (thread data behind every pin and card).

## Design

Data model (one new migration: the next free migration number after the parallel batch DG-186 to DG-202 merges; do not reserve one now):

- `comment_threads`: `id`, `document_id` (the asset id, stable across revisions and publications), `anchor jsonb` (`kind` one of `element`, `rect`, `story`, `text`, `block`, `chart`, `embed`, `entry`), `anchor_label`, `revision_id` (made on), `publication_id` (the publication the author was reading, null on drafts; decision 3), `proposal_id` (null unless the thread was made while reviewing a proposal; used by the Reviews modal), `mode` (`comment`, `question`, `suggestion`), `patch jsonb` (null unless mode is `suggestion`; filled by the suggestions item), `status` (`open`, `resolved`), `created_by`, `created_at`, `resolved_by`, `resolved_at`, `resolved_note`, `resolved_revision_id` (the head revision when it was resolved; the history server item derives "comments resolved in this version" from it), `orphaned`, `orphaned_revision_id`.
- `comment_entries`: `id`, `thread_id`, `author_id`, `body` (Markdown subset), `mentions uuid[]`, `mention_groups text[]` (`administrators`, `owners`; decision 5), `picture_id` (byte store), `via` (`mcp` or null; stored only), `created_at`, `edited_at`, `deleted_at`.
- `comment_participants`: `thread_id`, `subject_id`, `last_read_at`, `muted`.

Routes (Atlas routes live under `/api/v1/` and address assets as documents; the plan's `/api/assets/:id` paths are adapted accordingly):

- `GET /api/v1/documents/{documentId}/comments?status=open|resolved|all&anchor=&proposal=` lists threads with first entry and counts.
- `POST /api/v1/documents/{documentId}/comments` creates a thread `{ anchor, anchorLabel, mode, body, mentions, mentionGroups, pictureId?, proposalId? }`.
- `GET /api/v1/comments/{threadId}` returns the thread and its entries.
- `POST /api/v1/comments/{threadId}/entries` replies.
- `PATCH /api/v1/comments/{threadId}` resolves or reopens `{ status, note? }`, or re-attaches `{ anchor, anchorLabel }`.
- `POST /api/v1/comments/{threadId}/read` and `POST /api/v1/comments/{threadId}/mute` set the caller's read mark and mute state.
- `PATCH /api/v1/comment-entries/{entryId}` edits (author within 15 minutes); `DELETE /api/v1/comment-entries/{entryId}` (author, or owner and co-owner).
- `GET /api/v1/comments/mine?status=open` lists threads on assets the caller owns or co-owns or takes part in.
- `GET /api/v1/documents/{documentId}/people?q=` returns mention candidates: people with access to the asset, plus the groups Administrators and Owners.

Policy (owner decision 2026-10-24 in this session, confirming plan §10 questions 1 and 2):

- Anyone who can read the asset can read its comments and comment, including Readers. On a Public publication, this means every signed-in person.
- Resolve and reopen: the thread author, the asset's owners and co-owners, and people who can edit the folder. A Reader cannot resolve another person's thread.
- Visibility by publication (decision 3): readers of a publication see threads made on that publication and on earlier ones; threads made on a draft (`publication_id` null) are visible only to people with draft access.
- A suspended user's threads stay visible and attributed; owners can resolve them (decision 8). Folder handover does not touch threads.
- Every check goes through [policy.mjs](../../../../server/managed/policy.mjs); an asset the caller cannot open gives the same refusal as reading the document, so existence never leaks.

Limits: body at most 4,000 characters, Markdown subset (bold, italic, code, links, mentions), control characters stripped; one picture at most 2 MB through the existing [byte-store.mjs](../../../../server/managed/byte-store.mjs); every mention must name a known, active person (owner decision 2026-10-24, below); access is checked at delivery by [DG-210](../DG-210-comment-notifications/item.md). Audit-light rows for create, resolve and delete go into the existing `audit` table; there is no audit UI.

Revision hooks: a new `server/managed/revision-hooks.mjs` registry with `beforeRevision` and `afterRevision` hooks, called inside the revision transaction in [content.mjs](../../../../server/managed/repositories/content.mjs) (two call sites, nothing else changes there). This item registers the element re-anchoring hook: after each revision of a diagram or component, threads whose `element:<id>` anchor no longer exists become `orphaned` with `orphaned_revision_id`; `rect` and `story` anchors are kept. Restore writes a revision, so restoring re-runs anchoring automatically (decision 6). The document anchor strategies (text, block, chart) are added by [DG-208](../DG-208-document-comments/item.md); the lock check by [DG-204](../DG-204-draft-lock-presence/item.md); the digest by [DG-212](../DG-212-history-digest-compare-server/item.md).

Assets in the trash keep their threads; restoring the asset brings them back; hard delete removes them with the asset.

## Design update 2026-10-24: hand-drawn marks replace pins

The owner replaced numbered comment pins with hand-drawn marks on 2026-10-24. The UI contract is the marker prototype `.review/comments/atlas-marker-concept.html` (kept on the owner's machine and ignored by git, so cited as text; a light-theme board). This item renders nothing; its server-side share is below.

- Author marker colour: `marker_color` (0 to 5, nullable) on the person record, assigned the first time a person creates a thread or an entry, as the next value in a rotation in order of first comment, and never changed once set.
- The people-suggest route returns `markerColor` for each candidate, and thread and entry payloads return the author's `markerColor`, so chips and mentions use it.
- `element` anchors and the orphan re-anchoring hook cover every addressable element id, flows and flow labels included, not only nodes.
- Added acceptance: a first comment assigns a colour, the next person gets the next colour, a later comment does not change it, and the people route returns it.

## Acceptance criteria

Checked by new database tests unless stated otherwise.

- A Reader of the folder creates a thread on a diagram node and replies; a person without read access gets the document-read refusal on every comment route.
- A Reader cannot resolve another person's thread (403); the author, an owner and a folder editor can; reopen follows the same rule.
- A body of 4,001 characters is refused with 400; a 2.1 MB picture is refused; a mention of an unknown or suspended person is refused, and a mention of a known person without access is accepted (access is checked at delivery).
- The author can edit an entry for 15 minutes and is refused afterwards; an owner can delete any entry.
- Saving a diagram revision that removes node `a` marks the thread on `a` orphaned in the same transaction, with `orphaned_revision_id` set; re-attaching it to node `b` clears the flag.
- A thread made on a draft is invisible to a reader of the publication; a thread made on publication v1 is visible to readers of v2.
- A suspended author's thread stays readable and an owner can resolve it.
- Commenting never changes a revision: the content hash of every fixture is unchanged after the test run.
- Entries created through the HTTP routes store `via` as null.
- The Reader cases above are plan §8 criterion 5 (permissions); the unchanged-fixture case is criterion 7.
- `GET /comments/mine` returns only threads on assets the caller owns, co-owns or takes part in.
- The contract tests cover every new route in `schema/managed-api.v1.json`.

## Milestones

- [x] Migration for threads, entries and participants (next free number after the parallel batch).
- [x] Repository, services and comment policy with the rules above; negative security tests.
- [x] Routes, contract schema and contract document entries.
- [x] Revision hook registry wired into the revision write; element re-anchoring hook.
- [x] Limits, audit-light rows, picture upload through the byte store.

## Files to touch

New (owned by this item):

- `server/managed/migrations/<next free>-comments.sql`
- `server/managed/comment-services.mjs`, `server/managed/comment-policy.mjs`, `server/managed/comment-anchors.mjs` (anchor engine plus element, rect and story strategies, and a registry for more strategies), `server/managed/revision-hooks.mjs`
- `server/managed/repositories/comments.mjs`, `server/managed/routes/comments.mjs`
- `scripts/tests/managed-comments-services.test.mjs`, `scripts/tests/managed-comments-routes.test.mjs`

Changed:

- [content.mjs](../../../../server/managed/repositories/content.mjs): two hook calls only.

Shared registration files, edited additively by several collaboration items (each adds only its own entries; merge collaboration items one at a time): [routes/index.mjs](../../../../server/managed/routes/index.mjs), [repositories/index.mjs](../../../../server/managed/repositories/index.mjs), [managed-api.v1.json](../../../../schema/managed-api.v1.json), [managed-platform-contract.md](../../../../docs/managed-platform-contract.md), [managed-contract.test.mjs](../../../../scripts/tests/managed-contract.test.mjs).

Source areas: `server/managed`, `server/managed/repositories`, `server/managed/routes`, `schema`, `docs`.

## Dependencies

None among the new items. Every other collaboration item depends on this one.

## Parallel work

Base: main at `1fc9d5b09fb841dc57246191fa2d8f79ac421f4e`, with DG-186 to DG-202 all `planned` on 2026-10-24.

- [DG-201](../DG-201-markdown-folder-import/item.md): must rebase for [managed-platform-contract.md](../../../../docs/managed-platform-contract.md) only (both add sections); no shared code.
- Independent of every other item in DG-186 to DG-202: this item is server-only and uses new files, apart from two hook calls in the revision repository, which no item in the batch touches.

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The database test suite for the new tests (Docker PostgreSQL).
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) stays green; this item adds no browser steps.

## Out of scope

Any UI; notifications ([DG-210](../DG-210-comment-notifications/item.md)); text, block and chart anchors ([DG-208](../DG-208-document-comments/item.md)); suggestion patches ([DG-209](../DG-209-comment-suggestions/item.md)). Plan-wide exclusions: no realtime sync or co-editing (polling only); no comments in exports or in the published interactive HTML (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

- Decided 2026-10-24 by the owner: mentions are allowed for any known, active person, and access is checked on delivery. The server stores only the caller's own group memberships, so a mention-time access check would refuse everyone whose access comes through a group. The people-suggest route lists people with confirmed stored access first, then, for a query of two characters or more, other known people marked as unconfirmed, at most 20 in all. [DG-210](../DG-210-comment-notifications/item.md) drops every recipient who cannot open the asset at delivery.
- Decided 2026-10-24 by the owner: comments are part of the content backup and restore (threads, entries, participants, pictures and the per-person marker colour), because they are authored by people and cannot be recreated.

- Decided 2026-10-24 by the owner: Readers may comment; the author, owners and co-owners, and folder editors may resolve.
- Assumption: plan §5 says notifications fan out in the same transaction; this plan follows [DG-150](../../DG-150-change-notification-email/item.md) instead (entries written after commit, with a recipient cap), because DG-143's security review found in-transaction fan-out unbounded. No notification work happens in this item.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
