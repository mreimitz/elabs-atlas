---
type: "Roadmap Item"
title: "Comment and collaboration notifications"
description: "Inbox entries for new threads, replies, mentions, resolve and reopen, lock take-over requests and review decisions, grouped per asset and thread with burst collapsing, Watch, Unwatch and Mute, and mention emails plus the daily digest."
tags: ["roadmap", "DG-210"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# Comment and collaboration notifications

## Goal

People hear about comments, mentions, take-over requests and reviews in the inbox: new comment on an asset I own or watch, reply in a thread I am in, mention (including the Administrators and Owners groups), resolved and reopened, Ask to take over, review requested and decided. Bursts collapse, entries deep-link to the thread, Watch and Mute per asset, and mentions also go out by email at once while the rest join the daily digest.

## Why it matters

Comments without notifications go unread. Plan §2.5, §11 row 5 and §8 criterion 3 (`.review/comments/PLAN-comments.md`) require the owner's bell to show a new reply within 20 seconds, the inbox row to deep-link to the thread, and mentions to be emailed at once.

## Problem

The inbox today (DG-143) records only part changes: `notification_entries` has an event CHECK limited to part events, and `part_document_id` and `publication_id` are required. The plan adds comment events, group mentions (§11 row 5), muting, watching and a 10-minute burst collapse. Email delivery belongs to [DG-150](../../DG-150-change-notification-email/item.md), which owns per-person settings, the daily digest, and after-commit delivery with a recipient cap. Prototype: comments prototype scene 3, "Notifications and the MCP loop".

## Design

- One migration (next free number after the parallel batch): widen the `notification_entries` event CHECK with `comment-new`, `comment-reply`, `comment-mention`, `comment-resolved`, `comment-reopened`, `lock-takeover-request`, `review-requested`, `review-decided`; make `part_document_id` and `publication_id` nullable; add `thread_id`, `comment_id`, `actor_id`, `burst_count`, `updated_at`. New table `asset_watches(document_id, subject_id, state)` with `watch` or `mute`.
- Fan-out in [notification-services.mjs](../../../../server/managed/notification-services.mjs) after commit, with a recipient cap (as DG-150 requires): owners and co-owners of the asset unless muted, watchers, thread participants unless muted, and mentioned people; group mentions expand to current members at fan-out time; the actor never notifies themselves. A second event of the same kind on the same thread within 10 minutes updates the existing entry (`burst_count`, `updated_at`) instead of adding one.
- Review events from [review-services.mjs](../../../../server/managed/review-services.mjs) and the take-over request from [DG-204](../DG-204-draft-lock-presence/item.md)'s lock service.
- Routes: inbox list and read routes in [routes/inbox.mjs](../../../../server/managed/routes/inbox.mjs) return the new rows; `PUT /api/v1/documents/{documentId}/watch { state }`.
- Client: [inbox.ts](../../../../src/managed/inbox.ts) and [inbox-button.tsx](../../../../src/managed/inbox-button.tsx) render the new rows ("Lena mentioned you on Checkout flow", "3 new comments"), group by asset, and deep-link to the thread through [DG-207](../DG-207-diagram-comments/item.md)'s deep link. Watch and Unwatch in the item menu ([menu-entries.tsx](../../../../src/managed/menu-entries.tsx)). Notification switches per event kind in Settings › Personal ([personal-tab.tsx](../../../../src/settings/personal-tab.tsx)).
- Email: mentions are sent immediately; every other comment event goes into DG-150's daily digest. Both use DG-150's settings and delivery path; nothing is sent while DG-150 is unfinished (the in-app inbox ships regardless).

## Acceptance criteria

Checked by database tests unless stated otherwise.

- A second user replies with a mention of the owner; the owner's bell shows +1 within 20 seconds and the row opens the thread (browser proof, plan §8 criterion 3).
- A mention of the owner creates a `comment-mention` entry and, with DG-150 merged and email on, one immediate email; without DG-150 no email is attempted.
- A mention of Administrators notifies every current administrator once, and nobody else.
- Five replies within 10 minutes produce one entry with `burst_count` 5; a sixth after 11 minutes produces a new entry.
- A muted participant gets nothing for that thread; muting an asset stops all its comment entries; watching an asset the person does not own brings them in.
- The actor never receives their own event.
- Fan-out above the recipient cap is truncated and logged, never unbounded.
- Ask to take over creates a `lock-takeover-request` entry for the holder; opening it goes to the asset.
- Existing part-change inbox tests stay green.

## Milestones

- [x] Migration: widened events, nullable part fields, new columns, `asset_watches`.
- [x] After-commit fan-out with recipients, groups, mute, watch, self-exclusion, cap and burst collapse.
- [x] Review and take-over events.
- [x] Inbox rows, grouping and deep links; Watch and Unwatch; personal switches.
- [ ] Email hand-off to DG-150 (immediate mentions, digest for the rest).
- [x] Database tests and browser proof steps.

## Files to touch

New (owned by this item):

- `server/managed/migrations/<next free>-comment-notifications.sql`
- `scripts/tests/managed-comment-notifications.test.mjs`

Changed:

- [notification-services.mjs](../../../../server/managed/notification-services.mjs), [routes/inbox.mjs](../../../../server/managed/routes/inbox.mjs), [review-services.mjs](../../../../server/managed/review-services.mjs)
- [inbox.ts](../../../../src/managed/inbox.ts), [inbox-button.tsx](../../../../src/managed/inbox-button.tsx), [menu-entries.tsx](../../../../src/managed/menu-entries.tsx)
- [personal-tab.tsx](../../../../src/settings/personal-tab.tsx)

Shared (additive): [managed-api.v1.json](../../../../schema/managed-api.v1.json), [managed-platform-contract.md](../../../../docs/managed-platform-contract.md), [managed-contract.test.mjs](../../../../scripts/tests/managed-contract.test.mjs), [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `server/managed`, `server/managed/routes`, `src/managed`, `src/settings`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md); [DG-207](../DG-207-diagram-comments/item.md) for deep links; [DG-204](../DG-204-draft-lock-presence/item.md) for the take-over event (that step waits if DG-204 has not merged). Emails need [DG-150](../../DG-150-change-notification-email/item.md) (planned, not part of this plan's numbering); this item does not build email delivery.

## Parallel work

- [DG-187](../DG-187-shared-item-folder-menus/item.md): blocked-by for [menu-entries.tsx](../../../../src/managed/menu-entries.tsx), which it rebuilds as the shared item menu. [DG-199](../DG-199-copy-table/item.md) also adds Copy there: must rebase.
- [DG-194](../DG-194-bubble-and-node-toolbars/item.md): must rebase if it changes [personal-tab.tsx](../../../../src/settings/personal-tab.tsx); check its final diff first.
- [DG-197](../DG-197-access-dialog-unification/item.md): must rebase if it changes [review-services.mjs](../../../../server/managed/review-services.mjs); check its final diff first.
- [DG-201](../DG-201-markdown-folder-import/item.md): must rebase for the contract document only.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite, including the existing inbox tests.
- The hosted browser proof (CI job `managed-e2e`) with the inbox steps, light and dark.

## Out of scope

Email delivery, settings storage and the digest job ([DG-150](../../DG-150-change-notification-email/item.md)); push notifications; Microsoft Teams. Plan-wide exclusions: no realtime sync (inbox polling as today); no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

- Decided 2026-10-24 by the owner, in [DG-203](../DG-203-comments-core/item.md): a mention is accepted for any known, active person without an access check, so this item checks every recipient's access to the asset at delivery, including access through groups, and drops anyone who cannot open it (fail closed: a recipient whose access cannot be confirmed gets nothing). Added acceptance: mentioning a person who cannot open the asset stores the mention and delivers no inbox entry or email to them.

- Assumption: plan §5 fans out in the same transaction; this item follows DG-150's after-commit rule with a recipient cap instead, because DG-143's security review found in-transaction fan-out unbounded.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
