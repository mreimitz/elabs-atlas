---
type: "Roadmap Item"
title: "Users table and invite flow"
description: "Settings › Users becomes a table (Name, Role, Status, Directory, Last sign-in, Sessions, Keys, actions) with search and Status, Role and Directory filters, row actions including Change role and Hand over folders, and a bulk bar; Invite accepts several people with a role and previews the invitation; Roles and Folder handover fold into the table."
tags: ["roadmap", "DG-198"]
timestamp: "2026-10-26T13:00:45Z"
status: "done"
---

# Users table and invite flow

## Goal

Settings › Users becomes a table (Name, Role, Status, Directory, Last sign-in, Sessions, Keys, actions) with search and Status, Role and Directory filters, row actions including Change role and Hand over folders, and a bulk bar; Invite accepts several people with a role and previews the invitation; Roles and Folder handover fold into the table.

## Why it matters

Users are 90 px cards with prose lines, status shown only by badge colour, a menu not anchored to its button, an Invite dialog with no primary action, and two separate pages (Roles, Folder handover) for what are row actions ([79]–[84]).

## Problem

- Users [79]: cards with "Directory: not checked yet" and "Never signed in · 0 active sessions · 0 active API keys" prose; badge colour is the only status cue. Code: [users-tab.tsx](../../../../src/managed/admin/users-tab.tsx), [common.tsx](../../../../src/managed/admin/common.tsx).
- Roles [80]: explanation rows, admin list and a grant form with a disabled green button. Code: [roles-tab.tsx](../../../../src/managed/admin/roles-tab.tsx).
- Folder handover [81]: two paragraphs and an empty sentence. Code: [handover-tab.tsx](../../../../src/managed/admin/handover-tab.tsx).
- Row menu opens 30 px below its button [83]; Invite [84] has only a search field and Close. Code: [invite-dialog.tsx](../../../../src/managed/admin/invite-dialog.tsx).
- Server: [admin-services.mjs](../../../../server/managed/admin-services.mjs); invitations table from migration [020-invitations.sql](../../../../server/managed/migrations/020-invitations.sql).

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- The Users tab renders a table with the listed columns; sorting by Last sign-in orders the rows.
- Filtering Status = Invited shows only invited people; the count updates.
- Each row's `…` menu opens anchored to its button (top edge within 4 px of the button's bottom edge).
- Change role on a row makes the person an administrator after confirmation; the Role column updates without reload.
- Inviting two people adds two Invited rows immediately.
- Hand over folders on a suspended person moves their folders to the chosen colleague, as the handover page does today.
- Every action is enforced by the server; a non-administrator gets 404 `not-found` for each admin route, as every administration route and the contract already do; 403 stays reserved for `csrf-invalid`, `consent-required` and `directory-sign-in-required` (server test).
- Settings has no Roles or Folder handover tab.
- Revoke invitation on an Invited row removes the row and the invitation link stops working; Resend sends a new email (server test with the mail transport faked).
- Selecting three active people and choosing Suspend suspends all three after one confirmation.

## Milestones

- [x] Users table with sorting, search and filters; status as subtle pills with a text label.
- [x] Row actions anchored to the button: View folders owned, Change role, Suspend, Sign out and revoke keys, Hand over folders; disabled with a reason when the directory manages the person.
- [x] Invite: several people as chips, role, preview of the invitation text, primary Send; invited people appear in the table at once.
- [x] Roles folded into the Role column and Change role; Folder handover as a filter (suspended with owned folders) plus the row action; the Roles and Folder handover tabs are removed.
- [x] Server routes and row actions for Resend invitation and Revoke invitation, and a bulk bar with Suspend and Sign out; each route checks administrator rights and is in the API contract.
- [x] Hosted browser proof steps: filter by Invited, change a role, invite two people, hand over a suspended person's folders.

## Files to touch

- [users-tab.tsx](../../../../src/managed/admin/users-tab.tsx)
- [roles-tab.tsx](../../../../src/managed/admin/roles-tab.tsx)
- [handover-tab.tsx](../../../../src/managed/admin/handover-tab.tsx)
- [invite-dialog.tsx](../../../../src/managed/admin/invite-dialog.tsx)
- [settings-tabs.ts](../../../../src/settings/settings-tabs.ts)
- [admin-services.mjs](../../../../server/managed/admin-services.mjs)

Resend and revoke invitation, bulk suspend and CSV export need server routes that may not exist; check `server/managed/admin-services.mjs` first and add only what the owner keeps in scope, with permission checks and contract text.

## Dependencies

[DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md) (invite dialog on the shell); [DG-187](../DG-187-shared-item-folder-menus/item.md) not required.

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.
- Server tests with the PostgreSQL suite for any new admin route, including a non-administrator 403.

## Out of scope

New roles beyond Employee and Administrator; directory synchronisation changes; email template redesign. CSV export (owner decision).

## Decisions needed

- Decided 2026-10-24 by the owner: The Roles and Folder handover pages are removed once the Users table covers them.
- Decided 2026-10-24 by the owner: In scope now: Resend invitation, Revoke invitation and bulk suspend (new server routes with permission checks). CSV export is out.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
