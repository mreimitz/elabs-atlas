---
type: "Roadmap Item"
title: "Collaboration statistics"
description: "Nightly rollups per user, asset and platform, including views per channel, shown in an Activity tab, Settings Activity and Administration Statistics, with CSV export."
tags: ["roadmap", "DG-217"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# Collaboration statistics

## Goal

Owners, people and administrators see how assets are used: an Activity tab on an asset with views over 30 days as a stacked sparkline and an All / Users / MCP toggle, readers and comment counts; Settings › Activity for a person's own numbers; Administration › Statistics for platform totals; view counts on cards and in the Explorer; and CSV export of each table.

## Why it matters

Plan §14 (`.review/comments/PLAN-comments.md`, owner request 2026-10-24): owners want to see whether their diagrams are read, and administrators want adoption numbers, including how much use comes through MCP clients.

## Problem

Plan §14 specifies daily rollups (per person, per asset, platform), the asset Activity tab, Settings › Activity, Administration › Statistics with CSV export, and an "eye" count on cards. The task brief adds the All / Users / MCP toggle and the stacked sparkline split by channel. Raw view events come from [DG-205](../DG-205-asset-views-channels/item.md); comment counts from [DG-203](../DG-203-comments-core/item.md). Prototype: comments prototype scene 3 (Activity tab).

## Design

- One migration (next free number after the parallel batch): `stats_user_daily`, `stats_asset_daily`, `stats_platform_daily`, each with per-channel view columns (`views_user`, `views_mcp`), unique viewers, comments created and resolved, revisions.
- `server/managed/stats-rollup.mjs` runs nightly and on demand for a missing day. It shares one daily scheduler with [DG-150](../../DG-150-change-notification-email/item.md)'s digest; if neither exists when this item starts, it creates `server/managed/daily-jobs.mjs` and DG-150 reuses it.
- `server/managed/routes/stats.mjs`: `GET /api/v1/documents/{documentId}/activity?window=30d`, `GET /api/v1/me/activity`, `GET /api/v1/admin/statistics` (administrators only), each with `format=csv`.
- Client in `src/stats/`: `activity-tab.tsx` (asset panel tab, stacked sparkline with @elabs-ai/components-charts, toggle All / Users / MCP, readers list for owners), `personal-activity.tsx` (Settings › Activity), `statistics-page.tsx` (Administration › Statistics with tables and CSV export), `view-count.tsx` (eye count used on cards and in the Explorer, batched through DG-205's stats route).

## Acceptance criteria

Checked by database tests unless stated otherwise.

- After user views on three days and MCP reads on one, the rollup fills `stats_asset_daily` with the right per-channel counts; re-running a day is idempotent.
- The Activity tab shows a stacked sparkline; switching to MCP shows only MCP views; an owner sees the readers list and a Reader does not (browser proof).
- Settings › Activity shows the person's own views, comments and revisions; Administration › Statistics shows platform totals and is refused to non-administrators.
- Each table downloads as CSV with the same numbers as the screen.
- Cards on Home and rows in the Explorer show the 30-day view count, fetched in one batched request per screen (browser proof checks the request count).
- Owner views on their own drafts are excluded everywhere.

## Milestones

- [x] Rollup migration and nightly job (shared scheduler with DG-150).
- [x] Activity, personal and admin routes with CSV; contract entries.
- [x] Activity tab with toggle and stacked sparkline.
- [x] Settings › Activity and Administration › Statistics.
- [x] Card and Explorer view counts.
- [x] Database tests and browser proof steps.

## Files to touch

New (owned by this item):

- `server/managed/migrations/<next free>-collaboration-stats.sql`
- `server/managed/stats-rollup.mjs`, `server/managed/routes/stats.mjs` (and `server/managed/daily-jobs.mjs` if DG-150 has not created it)
- `src/stats/activity-tab.tsx`, `src/stats/personal-activity.tsx`, `src/stats/statistics-page.tsx`, `src/stats/view-count.tsx`
- `scripts/tests/managed-stats-rollup.test.mjs`

Changed:

- The asset panel tabs delivered by [DG-190](../DG-190-details-panel-loader-timeouts/item.md) (add Activity).
- [settings-tabs.ts](../../../../src/settings/settings-tabs.ts) (Activity tab) and [admin/users-tab.tsx](../../../../src/managed/admin/users-tab.tsx) (link to Statistics).
- [recent-card.tsx](../../../../src/home/recent-card.tsx), [explorer-columns.tsx](../../../../src/explorer/explorer-columns.tsx) (view count).

Shared (additive): [routes/index.mjs](../../../../server/managed/routes/index.mjs), [managed-api.v1.json](../../../../schema/managed-api.v1.json), [managed-platform-contract.md](../../../../docs/managed-platform-contract.md), [managed-contract.test.mjs](../../../../scripts/tests/managed-contract.test.mjs), [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `server/managed`, `src/stats`, `src/settings`, `src/home`, `src/explorer`, `src/managed`. This is six areas; if the item grows, split the card and Explorer counts into their own item.

## Dependencies

[DG-205](../DG-205-asset-views-channels/item.md) (view events), [DG-203](../DG-203-comments-core/item.md) (comment counts). Coordinate the scheduler with [DG-150](../../DG-150-change-notification-email/item.md).

## Parallel work

- [DG-190](../DG-190-details-panel-loader-timeouts/item.md): blocked-by. The Activity tab goes into its rebuilt panel.
- [DG-198](../DG-198-users-table-invite/item.md): must rebase on [settings-tabs.ts](../../../../src/settings/settings-tabs.ts) and [admin/users-tab.tsx](../../../../src/managed/admin/users-tab.tsx), which it reworks.
- [DG-187](../DG-187-shared-item-folder-menus/item.md): must rebase on [recent-card.tsx](../../../../src/home/recent-card.tsx).
- [DG-200](../DG-200-page-grid-consistency/item.md): must rebase on [explorer-columns.tsx](../../../../src/explorer/explorer-columns.tsx).
- [DG-201](../DG-201-markdown-folder-import/item.md): must rebase for the contract document only.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite.
- The hosted browser proof (CI job `managed-e2e`) with the steps above; affected browser flows for Home, Explorer, Settings and Administration, light and dark.

## Out of scope

Raw event capture ([DG-205](../DG-205-asset-views-channels/item.md)); retention or deletion screens for statistics. Plan-wide exclusions: no realtime sync; no comments or statistics in exports, apart from the CSV downloads named here (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge on content (decision 9): the MCP split appears only as numbers in statistics.

## Decisions needed

None.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
