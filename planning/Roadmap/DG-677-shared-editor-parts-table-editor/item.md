---
type: "Roadmap Item"
title: "Shared editor parts in the table editor"
description: "The table editor is the first editor built from the shared parts: one field control per kind of column, the record modal in place of the slide-over, tabs and column headers on the shared menu, and the plus for a column and a row."
tags: ["roadmap", "DG-677"]
timestamp: "2027-01-01T00:33:27Z"
status: "planned"
milestone: "R1-B"
depends_on: ["DG-676"]
mcp: "n/a: display components and on-screen words; no hosted capability is added or changed"
---

# Shared editor parts in the table editor

## Goal

The table editor is the first editor built from the shared parts: one field control per kind of column, the record modal in place of the slide-over, tabs and column headers on the shared menu, and the plus for a column and a row.

## Why it matters

The owner named the table editor as the first user of the shared parts (D71) and decided that a record has one view, the modal (D80). The table is also where a page of a site reads its rows, so the record and its fields must exist once before Sites draws them.

## Milestones

Each part's checks are the contract's; a part is done when they pass.

- [ ] **7.4 Field control** (change; today `src/managed/tables/table-cell-editors.tsx`, `src/managed/tables/table-cell-picker.tsx`, `src/managed/tables/table-cell-link-picker.tsx`). One control per kind of column, used in a cell, a record, a form and a dialog. A person is drawn by PersonFace. A choice is a filled chip without border. A value that may not be changed is hatched and says who can change it. An error says what is wrong and gives an example. Keys: Enter starts editing; Esc gives the old value back. Arrives: --t-base --ease-standard: a choice opens its list from the field; --t-fast --ease-standard: an error line slides in. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **7.3 Record modal** (change; today `src/managed/tables/table-row-panel.tsx`). A row opens the same modal from the table and from a page (D80). It shows where the record is among its neighbours. It can copy a link to the record. The table's own buttons stand in its foot. Keys: Enter on a row opens it; Alt+Up and Alt+Down go to the previous and next record; Esc closes. Arrives: as the edit dialog; --t-fast --ease-standard: the next record cross-fades and the frame stays. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **6.4 Tabs with a menu** (keep; today `src/managed/tables/table-tabs.tsx`, `src/managed/tables/table-strip.tsx`). Only the open tab shows a menu button. Adding is the plus after the last tab. Keys: Left and Right move between tabs; Shift+F10 opens the tab's menu. Arrives: --t-base --ease-standard: the tick slides. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **6.5 Header menu** (keep; today `src/managed/tables/table-column-menu.tsx`). Same order as the command menu: change, arrange, Delete last. Keys: Enter opens; Esc closes. Arrives: --t-base --ease-standard. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **The table takes the ground's parts:** the add point for a column and for a row, selection of a cell as four corners, the stamp in its bar, toasts that name the way back. A row's Duplicate shows no key, because Ctrl+D fills down in the grid. Proof: walk screenshots of the grid and the opened record in both themes
- [ ] **The slide-over is gone.** `src/managed/tables/table-row-panel.tsx` no longer draws a panel from the side; its keys (Alt+Up and Alt+Down for the previous and next row, DG-585) work in the modal. Proof: the table's existing row tests pass against the modal; no test is weakened
- [ ] **Not touched while others work on it.** Before starting, the builder checks the open table items ([DG-590](/Roadmap/DG-590-table-forms-and-polls/item.md), [DG-591](/Roadmap/DG-591-table-downloads/item.md), [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md)) for files they are editing and coordinates

## Mockups

The [mockups of the shared editor parts](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md): Sheets 6 and 7 and the table in context (`13-table.html`). Plain copies are in [editor-parts](/Research/RS-52-atlas-sites/outputs/editor-parts/). Until the parts exist, the mockups are the target.

## Scope

In: the four parts, the move of the table editor to them and to the ground's parts.

Out: forms, downloads and tables in other assets (their own items); the record modal designer and a table's buttons (Sites).

**Size:** M: one to two weeks. A rough estimate, not a commitment.

**Needs:** [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md).

**Needed by:** [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md), whose docked panels use the field control; [DG-648](/Roadmap/DG-648-atlas-sites/item.md), which draws the same record modal on a page.

## MCP

None: display components and on-screen words; no hosted capability is added or changed.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first.

## For the coding agent

- Build from this item and the [contract draft](/Research/RS-52-atlas-sites/outputs/2027-01-01-shared-editor-parts-contract-draft.md); its section 7 has each part's states, keys and motion, and `parts.json` beside it has the same for a program. The [mockups](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md) show behaviour and look, never code to copy. Their colours are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per surface, three kinds of button (accent, gray plate, bare icon), one border per thing, a state shown once. The first mockups broke it in four places and were corrected; do not take an outline button or a bordered badge from an older picture.
- The fourteen words of the contract's section 4 have one meaning each. Say "assistant", never "agent" or "bot", on screen.
- A person is drawn by `PersonFace`, several by `FaceStack` (DG-664). Draw no person another way.
- Motion uses `--t-fast`, `--t-base`, `--t-slow` and `--ease-standard`; `--ease-land` only for what lands. Every part stands still under the system's reduced-motion setting and under `data-motion-pref`.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.

## Linked research

- [RS-52](/Research/RS-52-atlas-sites/topic.md): [contract for the shared editor parts, draft 1](/Research/RS-52-atlas-sites/outputs/2027-01-01-shared-editor-parts-contract-draft.md), [mockups](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md), [inventory of editor parts in the code](/Research/RS-52-atlas-sites/notes/2027-01-01-editor-parts-inventory.md), [decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md), D70 to D72, D77, D79 to D88
- [RS-46](/Research/RS-46-shared-editor-shell/topic.md)
- [RS-47](/Research/RS-47-ui-states-feedback-undo/topic.md)
- [RS-49](/Research/RS-49-navigation-shared-surfaces/topic.md)
- [Delivery plan](/Roadmap/plans/2027-01-01-shared-editor-parts-plan.md)
