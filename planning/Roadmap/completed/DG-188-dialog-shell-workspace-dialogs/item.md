---
type: "Roadmap Item"
title: "Dialog shell and workspace dialog migration"
description: "One dialog shell with sizes sm, md, lg and xl, a footer slot (secondary then primary, destructive as a red primary, Close only for read-only dialogs), first-input focus and no focus ring on scrolling bodies; the Home, folder, item, publishing, Settings and admin dialogs use it."
tags: ["roadmap", "DG-188"]
timestamp: "2026-10-26T13:00:44Z"
status: "done"
---

# Dialog shell and workspace dialog migration

## Goal

One dialog shell with sizes sm, md, lg and xl, a footer slot (secondary then primary, destructive as a red primary, Close only for read-only dialogs), first-input focus and no focus ring on scrolling bodies; the Home, folder, item, publishing, Settings and admin dialogs use it.

## Why it matters

Dialogs today use three footer patterns, five ad-hoc widths and focus Cancel next to a red button; scrolling bodies show a thick focus ring that reads as an error ([59], [65]).

## Problem

Dialog footers, sizes and focus differ by dialog (finding C4).

- Footers: Cancel plus primary ([30], [31], [32], [54], [96]); Cancel plus red primary with Cancel focused ([33], [61], [98]); stacked full-width buttons ([101]); Close only ([59], [65], [84]).
- Widths: 348, 400, 560, 760 and 1,100 px. [dialog-sizes.ts](../../../../src/shell/dialog-sizes.ts) defines only the wide two-pane class.
- A focused scrolling body draws a thick focus ring around the whole content ([59] Access, [65] Properties).
- The Move to Trash confirm is titled "Delete …?" while its button says Move to Trash ([61]); the copy is fixed by the copy-table item, the frame here.

Dialogs in scope (all under `src/home/`, `src/managed/`, `src/managed/admin/`, `src/managed/api-keys/`, `src/shell/`): [create-dialog.tsx](../../../../src/home/create-dialog.tsx), `src/home/start-from.tsx` (removed by DG-113 slice 7b), `starter-lookup.tsx` (removed by DG-200, its list now inside Create), `connect-dialog.tsx` (removed by DG-113 with the local MCP endpoint), [managed-create-dialog.tsx](../../../../src/managed/managed-create-dialog.tsx), [new-folder-dialog.tsx](../../../../src/managed/new-folder-dialog.tsx), [name-dialog.tsx](../../../../src/managed/name-dialog.tsx), [move-dialog.tsx](../../../../src/managed/move-dialog.tsx), [delete-folder.tsx](../../../../src/managed/delete-folder.tsx), [delete-document.tsx](../../../../src/managed/delete-document.tsx), [document-properties-dialog.tsx](../../../../src/managed/document-properties-dialog.tsx), [proposals.tsx](../../../../src/managed/proposals.tsx), [publish-to-public.tsx](../../../../src/managed/publish-to-public.tsx), [publish-folder-dialog.tsx](../../../../src/managed/publish-folder-dialog.tsx), [source-update.tsx](../../../../src/managed/source-update.tsx), [import-review.tsx](../../../../src/managed/import-review.tsx), [proposal-reconcile.tsx](../../../../src/managed/proposal-reconcile.tsx), [invite-dialog.tsx](../../../../src/managed/admin/invite-dialog.tsx), [api-keys-section.tsx](../../../../src/managed/api-keys/api-keys-section.tsx), [settings-dialog.tsx](../../../../src/shell/settings-dialog.tsx).

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- Each migrated dialog declares a size from the scale; the hosted proof measures the open dialog's width and finds it equal to the declared size (or the viewport limit).
- Opening any migrated form dialog puts focus in its first input; opening a destructive confirm puts focus on the dialog, and Cancel shows no focus ring.
- A dialog body that holds focusable controls is never a Tab stop and draws no outline; a scrolling body with nothing focusable inside is a Tab stop with a thin inner ring; focused controls inside still show theirs (owner decision 2026-10-24).
- Read-only dialogs show a single Close; every other dialog shows secondary then primary on the right.
- No migrated file renders its own footer layout outside the shell's slot (checked by a Node test over the migrated list).

## Milestones

- [x] Shell: size scale extending the existing wide-dialog constant, footer slot, destructive variant, focus rules (first input, else the dialog itself, never Cancel), scrolling body per the owner's Tab-stop rule; unit test for the focus rule.
- [x] Migrate the Home and create dialogs and the folder and item dialogs: Create, starter lookup, connect, New folder, Rename, Move, Delete folder, Move to Trash, Properties.
- [x] Migrate the publishing dialogs: Submit for approval, Publish to Public, proposals, source update, import review.
- [x] Migrate Settings, API keys, invite and the admin dialogs; Invite says Cancel, not Close ([84]).
- [x] Hosted browser proof: every migrated dialog opens at its declared size, focuses per the rule and shows no ring on its body; destructive confirms focus the dialog, not Cancel.

## Files to touch

- [dialog-sizes.ts](../../../../src/shell/dialog-sizes.ts)
- [create-dialog.tsx](../../../../src/home/create-dialog.tsx)
- [name-dialog.tsx](../../../../src/managed/name-dialog.tsx)
- [delete-folder.tsx](../../../../src/managed/delete-folder.tsx)
- [proposals.tsx](../../../../src/managed/proposals.tsx)
- [invite-dialog.tsx](../../../../src/managed/admin/invite-dialog.tsx)

The full list is under Problem; source areas: `src/shell`, `src/home`, `src/managed`, `src/managed/admin`, `src/managed/api-keys`. The shell wraps brand-ui's `DialogContent`; it does not fork it.

## Dependencies

[DG-186](../DG-186-overlay-layers-escape-contract/item.md) (dialogs register as layers). The Access dialog ([DG-197](../DG-197-access-dialog-unification/item.md)) and the reference picker are migrated by their own items.

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

Changing what any dialog asks or does; the Access dialog; the Create dialog's layout and starter picker (page-grid item and owner decision); dialogs outside the listed areas ([DG-189](../DG-189-dialog-migration-editors-catalog/item.md)).

## Decisions needed

- Decided 2026-10-24 by the owner: a scrolling body is a Tab stop only when it scrolls and holds nothing focusable, and then shows a thin inner ring (the accessibility review found an invisible Tab stop otherwise).
- Decided 2026-10-24 by the owner: Size scale: sm 400 px (confirms), md 560 px (forms), lg 760 px (rich forms), xl 1,024 px (two-pane, the current wide class).

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
