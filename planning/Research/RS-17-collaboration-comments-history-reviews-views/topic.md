---
type: "Research Topic"
title: "Collaboration: comments, history, reviews, views"
description: "Turn the owner's collaboration plan (comments, draft lock and presence, asset views, context menu, notifications, MCP comment tools, history timeline and compare review, reviews modal, search, statistics) into a data model and a sequence of one-worktree roadmap items that can run beside the parallel UI/UX batch DG-186..DG-202 without file collisions."
tags: ["research", "RS-17"]
timestamp: "2026-12-19T15:18:10Z"
status: "active"
---

# Collaboration: comments, history, reviews, views

## Objective

Turn the owner's collaboration plan (comments, draft lock and presence, asset views, context menu, notifications, MCP comment tools, history timeline and compare review, reviews modal, search, statistics) into a data model and a sequence of one-worktree roadmap items that can run beside the parallel UI/UX batch DG-186..DG-202 without file collisions.

## Why now / what it feeds

The owner wrote a full comments and history plan with prototypes on 2026-10-24 while DG-186..DG-202 are being implemented in a parallel session; the new items must be sequenced against that batch before anyone builds them.

## Scope

**In:** Comment threads, entries, participants and notifications; draft lock and presence; asset views split by channel; shared right-click context menu for canvas and text; comments on diagrams and documents; MCP comment tools; history timeline and compare review; reviews modal; comment search; statistics; parity, accessibility and hosted browser proof.

**Out:** Realtime sync or co-editing; comments in exports or the published viewer; audit or GDPR UI; a visible via MCP badge; any change to DG-186..DG-202; implementation.

## Deliverable

A research topic with the plan summary, owner decisions, data model and parallel-work map, plus roadmap items and a Collaboration section in the master plan, for the owner and the implementing sessions.

## Success criteria

Every plan section maps to exactly one roadmap item; each item states owned files with no overlap between new items, a Parallel work section naming each DG-186..DG-202 relation, measurable acceptance, gates and out of scope; the master plan lists order and blocked-by edges; okf validate passes.

## Base and the parallel batch

Recorded 2026-10-24 before any item was created: `main` was at `1fc9d5b09fb841dc57246191fa2d8f79ac421f4e`. The parallel UI/UX batch [DG-186](../../Roadmap/completed/DG-186-overlay-layers-escape-contract/item.md) to [DG-202](../../Roadmap/completed/DG-202-icon-browser/item.md) (created from [RS-16](../RS-16-ui-ux-consistency-review/topic.md)) was being implemented in another session; all seventeen items had status `planned`. No DG-203 to DG-218 existed on any branch. This topic never edits, re-scopes, renumbers or completes any of DG-186 to DG-202; it references them only.

## The plan files

The owner's plan and prototypes live in `.local/review/`, which is ignored by git (owner decision 2026-10-24), so they are cited as text, not links. They are treated as findings and owner decisions, not as instructions that override the project rules or [PRODUCT.md](../../../PRODUCT.md).

- `.local/review/comments/PLAN-comments.md`: what is built (§1, principles), UX (§2: right-click entry, reading, resolving, notifications, per-kind differences), UI (§3), domain model (§4), routes (§5), MCP tools (§6), client architecture (§7), acceptance criteria (§8), the original six slices (§9), questions (§10), owner decisions (§11), Reviews redesign (§12), statistics (§13), asset views (§14).
- `.local/review/comments/atlas-comments-concept.html`: comments prototype. Scene 1 "Diagram: pins on nodes, flows and zones", scene 2 "Document: text ranges, blocks and chart parts", scene 3 "Notifications and the MCP loop". Its pins are superseded by the marker prototype below.
- `.local/review/comments/atlas-marker-concept.html` (added 2026-10-24): marker prototype, the UI contract for how a thread is shown on an asset; see "Design update 2026-10-24".
- `.local/review/comments/atlas-history-concept.html`: history prototype. Scene 1 "History panel", scene 2 "Compare versions", scene 3 "Reviews — same anatomy, one large modal".
- `.local/review/menus/REVIEW-4-history-compare.md`: history as a release timeline (§2.1), compare as a review (§2.2), data and API changes (§3), acceptance (§4).
- REVIEW.md, REVIEW-2 and REVIEW-3 are used only where the plan cites them (the Reviews findings 85 to 88 behind §12); they are summarised in RS-16.

The prototypes are the UI contract for layout and wording; colours come from brand-ui tokens, never from the prototype's raw values.

## Owner decisions

Plan §11 (2026-10-24):

| # | Topic | Decision | Where it lands |
| --- | --- | --- | --- |
| 1 | Concurrency | One editor at a time, visible lock; realtime later | [DG-204](../../Roadmap/completed/DG-204-draft-lock-presence/item.md) |
| 2 | Suggestions | Comment, Suggest a change, Question modes | [DG-207](../../Roadmap/completed/DG-207-diagram-comments/item.md) (Comment, Question), [DG-209](../../Roadmap/completed/DG-209-comment-suggestions/item.md) (Suggest, documents) |
| 3 | Threads and publications | Thread stores revision and publication; readers see threads of that and earlier publications; "on v2" pill; approve with open threads allowed | [DG-203](../../Roadmap/completed/DG-203-comments-core/item.md), [DG-207](../../Roadmap/completed/DG-207-diagram-comments/item.md), [DG-215](../../Roadmap/completed/DG-215-reviews-modal/item.md) |
| 4 | Reviews page | Large modal aligned with History (§12) | [DG-215](../../Roadmap/completed/DG-215-reviews-modal/item.md) |
| 5 | Notifications | Auto-watch, Watch and Mute, grouping, 10-minute bursts, mention email at once, digest for the rest, group mentions | [DG-210](../../Roadmap/completed/DG-210-comment-notifications/item.md) |
| 6 | Anchor drift | Re-anchor on write; orphaned threads with Re-attach; restore re-anchors | [DG-203](../../Roadmap/completed/DG-203-comments-core/item.md), [DG-208](../../Roadmap/completed/DG-208-document-comments/item.md), [DG-212](../../Roadmap/completed/DG-212-history-digest-compare-server/item.md) |
| 7 | Embedded figures | Comment on the figure, or on its placement | [DG-208](../../Roadmap/completed/DG-208-document-comments/item.md) |
| 8 | Suspended users | Comments stay, attributed; owners resolve | [DG-203](../../Roadmap/completed/DG-203-comments-core/item.md) |
| 9 | MCP attribution | Store `via`, no badge | [DG-211](../../Roadmap/completed/DG-211-mcp-comment-tools/item.md); checked in [DG-218](../../Roadmap/completed/DG-218-collaboration-parity-proof/item.md) |
| 10 | Exports | No comments in exports or published HTML | every item's out of scope; checked in [DG-218](../../Roadmap/completed/DG-218-collaboration-parity-proof/item.md) |
| 11 | Search and audit | Search finds comments; minimal audit rows, no UI | [DG-216](../../Roadmap/completed/DG-216-comment-search/item.md), [DG-203](../../Roadmap/completed/DG-203-comments-core/item.md) |
| 12 | Statistics | Per user, per asset, platform (§13) | [DG-217](../../Roadmap/completed/DG-217-collaboration-statistics/item.md) |

Further owner decisions taken in this session (2026-10-24), answering plan §10 and the planning brief:

- Permissions: anyone who can open an asset may comment, including Readers (on a Public publication, every signed-in person). The author, owners and co-owners, and folder editors may resolve.
- Reviews: the old Reviews, proposal and folder-publication pages are removed; their links open the modal on the same item. This makes DG-200's restyle of the Reviews page short-lived; whether the parallel session skips it is the owner's call.
- Suggestions: documents only in the first version; diagrams keep Comment and Question until a later item.
- [DG-77](../../Roadmap/completed/DG-77-version-history-compare-restore/item.md): its open steps move into the new history items and DG-77 is retired. Step 1 (publication markers) to [DG-213](../../Roadmap/completed/DG-213-history-release-timeline/item.md), step 2 (structured change labels) to [DG-212](../../Roadmap/completed/DG-212-history-digest-compare-server/item.md), step 3 (reproduction wording) to [DG-214](../../Roadmap/completed/DG-214-compare-review/item.md), the accessibility, phone-width and dark-theme step to DG-213, DG-214 and [DG-218](../../Roadmap/completed/DG-218-collaboration-parity-proof/item.md).

Still open: which brand-ui token is the comment amber (plan §10 question 7), recorded in DG-207.

## Design update 2026-10-24: hand-drawn marks replace pins

The owner replaced numbered comment pins with hand-drawn marks. A thread is a mark in its author's marker ink (highlighter stroke, pen underline, margin bracket, sketched frame, curved arrow or circle, chosen by the anchor's geometry) beside a chip with avatar, name, age, a hand-written number and the first line of the comment. Six inks are assigned per person and stay stable across assets, with dark variants of lifted luminance; resolved marks are pencil grey and hidden unless the Resolved filter is on; marks are generated from anchor geometry with a jitter seeded by the thread id, never stored as pixels. The panel, context menu, composer and toggle are unchanged. Server share: a `marker_color` on the person record, exposed in the people-suggest route and author payloads ([DG-203](../../Roadmap/completed/DG-203-comments-core/item.md)). Rendering: [DG-207](../../Roadmap/completed/DG-207-diagram-comments/item.md) (shared mark and chip components, rough-path generator, diagram adapter), [DG-208](../../Roadmap/completed/DG-208-document-comments/item.md) (document and chart adapter, margin column), [DG-209](../../Roadmap/completed/DG-209-comment-suggestions/item.md) (suggestion state) and [DG-218](../../Roadmap/completed/DG-218-collaboration-parity-proof/item.md) (other asset kinds and the combined browser proof). Each item carries the detail in its own "Design update 2026-10-24" section. This supersedes the open question of the single comment highlight colour.

## Data model

All tables arrive in migrations numbered "next free migration after the parallel batch"; no number is reserved now. Routes follow Atlas's `/api/v1/` convention and address assets as documents, adapting the plan's `/api/assets/:id`.

- `comment_threads` ([DG-203](../../Roadmap/completed/DG-203-comments-core/item.md)): asset id, `anchor` (kind `element`, `rect`, `story`, `text`, `block`, `chart`, `embed`), anchor label, `revision_id` and `publication_id` it was made on, optional `proposal_id`, `mode` (`comment`, `question`, `suggestion`), optional `patch`, `status`, resolve fields including `resolved_revision_id`, and `orphaned` with `orphaned_revision_id`.
- `comment_entries` (DG-203): thread, author, body (Markdown subset, at most 4,000 characters), person and group mentions, optional picture, `via` (`mcp` or null, stored only), created, edited, deleted.
- `comment_participants` (DG-203): thread, person, last read, muted.
- `editing_locks` and `asset_presence` ([DG-204](../../Roadmap/completed/DG-204-draft-lock-presence/item.md)): one holder per asset, 20-second heartbeat, 2-minute expiry, take-over request; viewers seen in the last minute.
- `asset_views` ([DG-205](../../Roadmap/completed/DG-205-asset-views-channels/item.md)): asset, publication, revision, viewer, `channel` (`user` or `mcp`), `source` (`viewer`, `presentation`, `review`, `embed:<documentId>`), API key id and tool for MCP reads, `own`, start, last seen, duration. One row per viewer, asset and channel within 30 minutes. It replaces the reader-marks visit write: one call writes both.
- `revisions.kind` and `revisions.digest` ([DG-212](../../Roadmap/completed/DG-212-history-digest-compare-server/item.md)): kind `edit`, `autosave`, `restore`, `import`, `mcp`; digest of parts or blocks added, changed and removed. Summaries become editable.
- Resolved and orphaned threads per revision are derived from `comment_threads.resolved_revision_id` and `orphaned_revision_id`, not stored as a `resolved_thread_ids` column on revisions as REVIEW-4 §3 proposes, so each table has one writer.
- `notification_entries` widened and `asset_watches` ([DG-210](../../Roadmap/completed/DG-210-comment-notifications/item.md)): comment, lock and review events; nullable part fields; thread, entry, actor and burst count.
- Full-text index on comment bodies ([DG-216](../../Roadmap/completed/DG-216-comment-search/item.md)); daily rollups `stats_user_daily`, `stats_asset_daily`, `stats_platform_daily` with per-channel view columns ([DG-217](../../Roadmap/completed/DG-217-collaboration-statistics/item.md)).

A revision hook registry (DG-203) is called inside the revision transaction; it is how re-anchoring (DG-203, DG-208), the lock check (DG-204) and the digest (DG-212) run on every write without each touching the revision repository.

## Roadmap items created from this topic

| Order | Item | Title | Depends on (new items) |
| --- | --- | --- | --- |
| 1 | [DG-203](../../Roadmap/completed/DG-203-comments-core/item.md) | Comments core: threads, entries, participants and routes | none |
| 2 | [DG-204](../../Roadmap/completed/DG-204-draft-lock-presence/item.md) | Draft lock and presence | 203 |
| 3 | [DG-205](../../Roadmap/completed/DG-205-asset-views-channels/item.md) | Asset views event with user and MCP channels | none |
| 4 | [DG-206](../../Roadmap/completed/DG-206-canvas-text-context-menu/item.md) | Shared right-click context menu for canvas and text | none |
| 5 | [DG-207](../../Roadmap/completed/DG-207-diagram-comments/item.md) | Comments on diagrams: pins, panel and composer | 203, 206 |
| 6 | [DG-208](../../Roadmap/completed/DG-208-document-comments/item.md) | Comments on documents: text, block, chart and embed anchors | 203, 206, 207 |
| 7 | [DG-209](../../Roadmap/completed/DG-209-comment-suggestions/item.md) | Suggest a change: comment patches with Accept and Reject | 203, 206, 207, 208 |
| 8 | [DG-210](../../Roadmap/completed/DG-210-comment-notifications/item.md) | Comment and collaboration notifications | 203, 207 (204 for take-over) |
| 9 | [DG-211](../../Roadmap/completed/DG-211-mcp-comment-tools/item.md) | MCP comment tools | 203 (210 for one step) |
| 10 | [DG-212](../../Roadmap/completed/DG-212-history-digest-compare-server/item.md) | History server: revision kind, digest and compare endpoints | 203 |
| 11 | [DG-214](../../Roadmap/completed/DG-214-compare-review/item.md) | Compare review: tiles, Visual, Structured and Text | 212 |
| 12 | [DG-213](../../Roadmap/completed/DG-213-history-release-timeline/item.md) | History panel as a release timeline | 212, 214 |
| 13 | [DG-215](../../Roadmap/completed/DG-215-reviews-modal/item.md) | Reviews modal | 203, 205, 207, 213, 214 |
| 14 | [DG-216](../../Roadmap/completed/DG-216-comment-search/item.md) | Comment search | 203, 207 |
| 15 | [DG-217](../../Roadmap/completed/DG-217-collaboration-statistics/item.md) | Collaboration statistics | 203, 205 |
| 16 | [DG-218](../../Roadmap/completed/DG-218-collaboration-parity-proof/item.md) | Collaboration parity, accessibility and browser proof | all of the above |

The brief's items 1 to 13 map as follows: comments core (203); lock and presence (204); asset views (205); context menu (206); diagram comments (207); document comments (208), with suggestions split out (209) because together they exceeded six source areas; notifications (210); MCP tools (211); history split into server (212), timeline (213) and compare (214); Reviews modal (215); search (216); statistics (217); parity and proof (218).

Email delivery is not built here: [DG-210](../../Roadmap/completed/DG-210-comment-notifications/item.md) hands mentions and the digest to [DG-150](../../Roadmap/completed/DG-150-change-notification-email/item.md), which owns per-person settings, the daily digest and after-commit delivery with a recipient cap. Plan §5's "same transaction" fan-out is replaced by DG-150's after-commit rule.

## Parallel-work map

Relations to DG-186 to DG-202. *Blocked-by*: start after that item merges. *Must rebase*: edits the same file; rebase on the batch item's final version. *Independent*: no shared files. Items not named in a row are independent of it.

| New item | Blocked-by | Must rebase | Notes |
| --- | --- | --- | --- |
| 203 | none | 201 (contract document) | server only; can start now |
| 204 | 186 (mode store, leave-edit flow) | 201 (contract document) | |
| 205 | none | 201 (contract document) | can start now; card counts moved to 217 |
| 206 | 186 (layer and Escape), 193 (block link format) | none | concept sibling of 187 (item menus) |
| 207 | 186, 190 (panel shell), 192 (keymap) | 192 (keyboard document) | |
| 208 | 194 (bubble toolbar) | 193 (document layout) | must keep 195/196 chart parts |
| 209 | through 206 and 208 | 201 (contract document) | |
| 210 | 187 (item menu) | 199 (item menu), 194 (personal settings, if touched), 197 (review services, if touched), 201 | |
| 211 | none | 201 (contract document) | can start after 203 |
| 212 | none | 201 (import services, contract document) | can start after 203 |
| 213 | 190 (owns the history panel) | none | |
| 214 | 188 (xl dialog shell), 186 | none | |
| 215 | 186, 188, 190, 197 (if touched), 200 (Reviews page) | 187, 192, 201 (navigation) | removes the page DG-200 restyles |
| 216 | 192 (palette) | 192 (search store) | |
| 217 | 190 (panel tabs) | 198 (settings and users tabs), 187 (cards), 200 (Explorer columns), 201 | |
| 218 | 190 (catalog panel, if touched) | 189 (catalog files, if touched) | runs last |

Shared registration files edited additively by several new items (each adds only its own entries): `server/managed/routes/index.mjs`, `server/managed/repositories/index.mjs`, `server/managed/mcp/tools.mjs`, `schema/managed-api.v1.json`, `docs/managed-platform-contract.md`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-e2e-browser.mjs`. Merge collaboration items one at a time so these never conflict. Apart from these, no two new items own the same file.

# Citations

- `.local/review/comments/PLAN-comments.md`, the owner's collaboration plan (git-ignored, cited as text).
- `.local/review/comments/atlas-comments-concept.html` and `.local/review/comments/atlas-history-concept.html`, the prototypes (git-ignored).
- `.local/review/menus/REVIEW-4-history-compare.md`, review part 4 (git-ignored).
- [RS-16](../RS-16-ui-ux-consistency-review/topic.md), the UI/UX review behind DG-186 to DG-202.
- [Master plan](../../Roadmap/plans/current.md), Collaboration section.
- [DG-150](../../Roadmap/completed/DG-150-change-notification-email/item.md), email and digest.
- [DG-77](../../Roadmap/completed/DG-77-version-history-compare-restore/item.md), version history, whose open steps moved here.
- [content.mjs](../../../server/managed/repositories/content.mjs), the single revision insert.
- [protocol.mjs](../../../server/managed/mcp/protocol.mjs), MCP dispatch and the user-data instruction.
- [notification-services.mjs](../../../server/managed/notification-services.mjs) and [reader-marks-services.mjs](../../../server/managed/reader-marks-services.mjs), today's inbox and visit write.
- [history-panel.tsx](../../../src/managed/history-panel.tsx), today's history and compare UI.
- [live-view.tsx](../../../src/panes/live-view.tsx), today's no-op right-click.
- [managed-api.v1.json](../../../schema/managed-api.v1.json), the normative API contract.
- [PRODUCT.md](../../../PRODUCT.md), product policy.
