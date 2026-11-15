---
type: "Roadmap Item"
title: "Draft lock and presence"
description: "One editor at a time per asset: a visible draft lock with heartbeat and expiry, an X is editing banner and presence avatars, Ask to take over, and MCP writes refused with 409 naming the holder."
tags: ["roadmap", "DG-204"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# Draft lock and presence

## Goal

One editor at a time per asset: a visible draft lock with a 20-second heartbeat and 2-minute expiry, an "X is editing" banner and presence avatars in the tab bar, Ask to take over, take-over after expiry, and every write by another person refused with 409 naming the holder, including MCP writes.

## Why it matters

Owner decision 2026-10-24 (plan §11 row 1): one editor at a time with a visible lock; realtime sync comes later. Today two people can edit the same draft and the second save fails on its precondition without warning.

## Problem

The plan (`.review/comments/PLAN-comments.md` §11 row 1) specifies `editing_locks` per asset with holder, a 20-second heartbeat and a 2-minute expiry; others see a banner and presence avatars, keep full view mode including comments, can ask to take over (an inbox entry), and can take over a stale lock; MCP writes respect the lock with a 409 that names the holder. Prototype: comments prototype scene 1 (tab bar avatars and banner).

## Design

- One migration (next free number after the parallel batch): `editing_locks(document_id pk, holder_id, acquired_at, heartbeat_at, expires_at, takeover_requested_by, takeover_requested_at)` and `asset_presence(document_id, subject_id, seen_at)`.
- Routes: `GET /api/v1/documents/{documentId}/lock` (holder, expiry, viewers seen in the last minute), `POST .../lock` (acquire or heartbeat), `DELETE .../lock` (release), `POST .../lock/takeover-request`, `POST .../lock/takeover` (allowed only after expiry, or when the holder accepts the request).
- The holder's heartbeat response carries a pending take-over request, so the holder sees "Daniel asks to take over" in the banner at once, with Hand over and Keep editing. The inbox entry for the request is added by [DG-210](../DG-210-comment-notifications/item.md); this item does not touch the inbox.
- Write path: a `beforeRevision` hook registered in [DG-203](../DG-203-comments-core/item.md)'s revision hook registry refuses a revision by anyone other than a live holder with a new store error `locked`, mapped to HTTP 409 with the holder's display name and to an MCP tool error with the same text. A write when nobody holds the lock is allowed, so MCP-only authoring keeps working.
- Client: entering edit mode acquires the lock; leaving edit mode, closing the tab (`pagehide`) or expiry releases it. When someone else holds it, Edit shows the banner with Ask to take over instead of entering edit mode. Viewers poll the lock route every 20 seconds while the asset is open, which also records presence.

## Acceptance criteria

Checked in the hosted browser proof with two test sign-ins unless stated otherwise.

- User A enters edit mode on a diagram; user B sees "A is editing" and A's avatar in the tab bar within 20 seconds; B can still read, switch lenses and open comments.
- B chooses Ask to take over; A's banner shows the request within 20 seconds; A chooses Hand over; B enters edit mode and A drops to view mode with A's unsaved text kept as a draft.
- A closes the tab without leaving edit mode; after 2 minutes B can take over without asking.
- A database test: a revision written by B, or by B's API key through MCP, while A holds a live lock fails with 409 `locked` naming A; the same write by A's key succeeds.
- A database test: a lock whose heartbeat stopped 2 minutes ago is treated as free.

## Milestones

- [x] Migration, lock services, routes, contract entries; database tests including expiry and MCP refusal.
- [x] `beforeRevision` hook and the `locked` error mapping for HTTP and MCP.
- [x] Client lock lifecycle on entering and leaving edit mode; banner with Ask to take over and Hand over.
- [x] Presence avatars in the tab bar.
- [x] Browser proof steps for the two-user scenario.

## Files to touch

New (owned by this item):

- `server/managed/migrations/<next free>-editing-locks.sql`
- `server/managed/lock-services.mjs`, `server/managed/routes/locks.mjs`
- `src/presence/lock-client.ts`, `src/presence/presence-store.ts`, `src/presence/editing-banner.tsx`, `src/presence/presence-avatars.tsx`
- `scripts/tests/managed-locks.test.mjs`

Changed:

- [store-errors.mjs](../../../../server/managed/store-errors.mjs) and [mcp/errors.mjs](../../../../server/managed/mcp/errors.mjs): the `locked` error.
- [mode-store.ts](../../../../src/shell/mode-store.ts): acquire on entering edit mode, release on leaving.
- [doc-tabs.tsx](../../../../src/shell/doc-tabs.tsx): presence avatars.

Shared registration files (additive): [routes/index.mjs](../../../../server/managed/routes/index.mjs), [managed-api.v1.json](../../../../schema/managed-api.v1.json), [managed-platform-contract.md](../../../../docs/managed-platform-contract.md), [managed-contract.test.mjs](../../../../scripts/tests/managed-contract.test.mjs), [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `server/managed`, `server/managed/mcp`, `src/presence`, `src/shell`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md) (revision hook registry).

## Parallel work

- [DG-186](../DG-186-overlay-layers-escape-contract/item.md): blocked-by. It owns [mode-store.ts](../../../../src/shell/mode-store.ts) and the guarded leave-edit flow (Escape with unsaved changes asks first, Leave keeps a draft); the lock release must hook into that flow.
- [DG-201](../DG-201-markdown-folder-import/item.md): must rebase for the contract document only.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite for the new tests.
- The hosted browser proof (CI job `managed-e2e`) with the two-user steps above, light and dark themes.

## Out of scope

Realtime co-editing or cursors; locking catalog entries; an administrator "break lock" screen. Plan-wide exclusions: no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

None; the plan fixes the timings (20-second heartbeat, 2-minute expiry).

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
