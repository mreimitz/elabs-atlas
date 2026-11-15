---
type: "Roadmap Item"
title: "Copy table and label fixes"
description: "One copy table holds the shared labels (theme names, Trash versus Delete, the publishing verbs, view-mode names) and every surface reads its labels from it; the known wrong labels are fixed."
tags: ["roadmap", "DG-199"]
timestamp: "2026-10-26T13:00:41Z"
status: "done"
---

# Copy table and label fixes

## Goal

One copy table holds the shared labels (theme names, Trash versus Delete, the publishing verbs, view-mode names) and every surface reads its labels from it; the known wrong labels are fixed.

## Why it matters

Copy drifts across surfaces (finding C7): Bright versus the usual Light, "Delete …?" titles on Move to Trash, three publishing verbs, a Properties entry that opens a dialog saying there is nothing to fill in ([10], [61], [64], [65]).

## Problem

- Theme menu offers System, Bright, Dark [10] ([theme-preference.ts](../../../../src/shell/theme-preference.ts), [appearance-section.tsx](../../../../src/settings/appearance-section.tsx), [theme.ts](../../../../src/themes/app-theme.ts)).
- Move to Trash confirm titled "Delete …?" [61] ([delete-document.tsx](../../../../src/managed/delete-document.tsx)); folders say "Delete folder", catalog entries "Delete entry".
- Publishing: "Submit for approval…", "Publish to Public…", "Publish" (component), "Publish and review replacements" [54], [55], [100], [101].
- Properties on a document with no fields opens a dialog that says so [64], [65] ([document-properties-dialog.tsx](../../../../src/managed/document-properties-dialog.tsx)).
- Import YAML on documents is removed by the menus item, not here.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- The theme menu, Settings and the shortcuts page show the same three theme names.
- Moving a document to Trash shows a dialog titled "Move to Trash?" with a Move to Trash button.
- A document without template fields has no Properties entry.
- Searching the source for the old labels ("Bright", "Delete …?" on restorable items) finds them only in the copy table's history comment or not at all.
- No surface says "Submit for approval"; a non-owner sees Propose changes…, an owner Publish….

## Milestones

- [x] Copy table module with the agreed terms; Node test that the listed surfaces import their labels from it.
- [x] Theme labels per the owner's decision in the theme menu, Settings appearance and the shortcuts page.
- [x] Trash wording: restorable deletions say Move to Trash in title and button; only irreversible deletions say Delete.
- [x] Publishing verbs per the owner's decision: Propose changes…, Publish…, Publish to Public…, Publish component…, Published versions; the same on menus, dialogs and the component toolbar.
- [x] Properties hidden when a document has no template fields.
- [x] Hosted browser proof label checks on the theme menu, the Trash confirm and a document title menu.

## Files to touch

- [theme-preference.ts](../../../../src/shell/theme-preference.ts)
- [appearance-section.tsx](../../../../src/settings/appearance-section.tsx)
- [delete-document.tsx](../../../../src/managed/delete-document.tsx)
- [document-properties-dialog.tsx](../../../../src/managed/document-properties-dialog.tsx)
- [menu-entries.tsx](../../../../src/managed/menu-entries.tsx)

The copy table is a new module in `src/shell/`. A stored theme value (if it is "bright") keeps working; only the label changes unless the owner asks otherwise.

## Dependencies

[DG-187](../DG-187-shared-item-folder-menus/item.md) (menu labels come from the builder).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

Rewriting help text or explanations; translations; renaming the stored theme value.

## Decisions needed

- Decided 2026-10-24 by the owner: The Bright theme is labelled Light everywhere; a stored Bright choice keeps working.
- Decided 2026-10-24 by the owner: The sun icon stays in the top bar; the theme does not move into the user menu.
- Decided 2026-10-24 by the owner: Publishing verbs: Propose changes… (asks for review), Publish… (owner), Publish to Public…, Publish component…, and Published versions for history.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
