---
type: "Roadmap Item"
title: "Overlay layer manager and Escape contract"
description: "Escape closes exactly the topmost open layer (dropdown, menu, popover, dialog, Explorer, inspector, edit mode, presenting) and nothing beneath it; dropdowns close on Escape and return focus to their trigger; leaving edit mode with unsaved changes asks first; menus disappear within 120 ms."
tags: ["roadmap", "DG-186"]
timestamp: "2026-10-25T23:08:02Z"
status: "done"
---

# Overlay layer manager and Escape contract

## Goal

Escape closes exactly the topmost open layer (dropdown, menu, popover, dialog, Explorer, inspector, edit mode, presenting) and nothing beneath it; dropdowns close on Escape and return focus to their trigger; leaving edit mode with unsaved changes asks first; menus disappear within 120 ms.

## Why it matters

The review found three reproducible cases where Escape followed by one click silently changed data (a folder choice, a node type, a stray New folder dialog). Every later consistency item stacks dialogs and panels on this contract.

## Problem

Escape is unreliable and sometimes destructive (review finding C1, severity high).

- Create dialog folder picker: Escape leaves the list open; the next click moved the target folder from Public/Templates to Personal/Components ([16]→[17]). Code: [folder-picker.tsx](../../../../src/home/folder-picker.tsx), [create-dialog.tsx](../../../../src/home/create-dialog.tsx).
- Inspector Type dropdown: Escape leaves it open; the next click wrote `type: service` into the YAML ([49]→[50]). Code: [inspector-pane.tsx](../../../../src/panes/inspector-pane.tsx).
- Explorer New menu in the Catalog: stayed open after Escape; a click meant for a row opened New folder ([90]→[91]). Code: [explorer-new-items.tsx](../../../../src/explorer/explorer-new-items.tsx), [explorer-toolbar.tsx](../../../../src/explorer/explorer-toolbar.tsx).
- Escape in a dialog opened from the Explorer also closes the Explorer; Escape in a dialog opened from an editor also leaves edit mode. Code: [keymap.ts](../../../../src/shell/keymap.ts) (the global Escape branch), [explorer-modal.ts](../../../../src/explorer/explorer-modal.ts), [explorer-keys.ts](../../../../src/explorer/explorer-keys.ts).
- Escape leaves edit mode with no guard even when there are unsaved changes ([42]). Code: [mode-store.ts](../../../../src/shell/mode-store.ts), [save-pending.ts](../../../../src/shell/save-pending.ts).
- Menus fade for about a second and leave a ghost in the next frame ([03], [07], [08]; finding C2).

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- Create dialog: open the folder picker, press Escape: the list is gone, focus is on the picker trigger, a click where the list was changes nothing; the dialog is still open and the folder is unchanged.
- Diagram editor: open the Inspector Type dropdown, press Escape: the list closes, the YAML text is byte-identical to before.
- Explorer in the Catalog: open New, press Escape, click a row: no New folder dialog opens; the row is selected.
- Explorer open, Access dialog open on a folder, press Escape once: the Access dialog closes, the Explorer stays open; a second Escape closes the Explorer.
- Document editor in edit mode with a dialog open, press Escape once: the dialog closes and edit mode stays.
- Edit mode with an unsaved change, press Escape: a Keep editing / Leave question appears; Leave returns to view mode and the next Edit shows the change again; without changes Escape leaves edit mode directly.
- After a menu is dismissed with Escape, a screenshot taken 150 ms later shows no trace of it.

## Milestones

- [x] Diagnose why each of the three select-style dropdowns ignores Escape (Create folder picker, Inspector Type, Explorer New menu) and record the cause per control in this item's log.
- [x] One overlay stack in the shell: each layer registers on open, Escape pops only the top layer and stops propagation; the Explorer, dialogs, menus, popovers and the inspector register.
- [x] Edit mode: Escape with unsaved changes asks Keep editing or Leave; Leave keeps the change as a draft and restores it on the next Edit; with no changes Escape leaves as today.
- [x] Menu exit animation at most 120 ms and unmounted when it ends; no fade after a keyboard dismiss.
- [x] Hosted browser proof steps for the three data-loss cases and the stacked-Escape cases; the documented back-out chain in the keyboard contract matches the build.

## Files to touch

- [keymap.ts](../../../../src/shell/keymap.ts)
- [focus.ts](../../../../src/shell/focus.ts)
- [mode-store.ts](../../../../src/shell/mode-store.ts)
- [save-pending.ts](../../../../src/shell/save-pending.ts)
- [folder-picker.tsx](../../../../src/home/folder-picker.tsx)
- [inspector-pane.tsx](../../../../src/panes/inspector-pane.tsx)
- [explorer-new-items.tsx](../../../../src/explorer/explorer-new-items.tsx)
- [explorer-keys.ts](../../../../src/explorer/explorer-keys.ts)
- [explorer-modal.ts](../../../../src/explorer/explorer-modal.ts)
- [keyboard.md](../../../../docs/keyboard.md)

A new layer-stack module belongs in `src/shell/` beside the keymap. If the dropdown fault is inside a brand-ui component, the fix there is reported upstream and bridged in `src/compat/` until released.

## Dependencies

None; first in the track. Every other item in the track depends on it.

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

Restyling dropdowns; replacing brand-ui primitives; the canvas's own keyboard handling beyond Escape; the Legend popover's behaviour (unscheduled, see the research topic).

## Decisions needed

- Decided 2026-10-24 by the owner: Escape in edit mode with unsaved changes asks first (Keep editing / Leave); Leave keeps the change as a draft that is restored on the next Edit.
- Decided 2026-10-24 by the owner: Escape asks only when saving failed, conflicted or cannot happen; a pending or in-flight save is waited for and then leaves quietly, like Done; with nothing changed Escape leaves at once.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
