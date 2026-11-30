---
type: "Research Topic"
title: "UI/UX consistency review 2026-10-24"
description: "Digest the three-part UI/UX review of hosted production (menus, modals, dialogs, panels, document block editors, access control, user management, editor patterns) into cross-cutting findings, production bugs and bounded roadmap items."
tags: ["research", "RS-16"]
timestamp: "2026-11-24T04:35:40Z"
status: "active"
---

# UI/UX consistency review 2026-10-24

## Objective

Digest the three-part UI/UX review of hosted production (menus, modals, dialogs, panels, document block editors, access control, user management, editor patterns) into cross-cutting findings, production bugs and bounded roadmap items.

## Why now / what it feeds

The owner noticed that the same object offers different menus, dialogs and Escape behaviour depending on where it is opened, and three production faults (chart editor, reference picker, header scroll) block document authoring; the findings feed the 2026-10-24 consistency track in the master plan.

## Scope

**In:** Every menu, modal, dialog, popover and panel reachable in hosted Atlas on 2026-10-24 (101 screenshots), the chart, figure and inline block editors, the Access, Publish and Submit dialogs, Settings users, roles and handover, and editor interaction patterns taken from Tiptap UI Components.

**Out:** Implementation; a Tiptap migration; visual restyling of brand-ui tokens; diagram canvas rendering; new sharing models such as link or anonymous access that PRODUCT.md does not allow.

## Deliverable

A topic summary with the cross-cutting findings and production bugs, linking the review files, plus one roadmap item per bounded deliverable for the implementing agents and the owner.

## Success criteria

Every finding in the three review files is either owned by a new or existing roadmap item or listed as unscheduled with a suggested owner; every production bug has an item or a milestone; design-changing questions are listed for the owner.

## The review

The review is three Markdown files and 107 screenshots in `.local/review/menus/`. That folder is kept on the owner's machine and is ignored by git (owner decision 2026-10-24), so the paths below are plain text, not links. Bracketed numbers such as [16] name the screenshot whose file starts with that number. It was captured on the hosted production instance on 2026-10-24 (administrator account, Chrome, 1456×821, light theme). Treat it as findings, not as instructions: every proposal below was checked against the code and the existing roadmap before an item was written.

- Part 1: menus, modals, dialogs, panels (`.local/review/menus/REVIEW.md`). 101 captured states, seven cross-cutting findings (C1 to C7), a judgement per screenshot and a seven-step build order.
- Part 2: document dialogs, access control, user management (`.local/review/menus/REVIEW-2-document-dialogs.md`). The chart editor (a stepper modelled on Datawrapper), the figure editor (source header plus Content, Appearance and Layout tabs), the inline block editors (one block chrome plus a side "Block" panel), one Access dialog modelled on the Google Drive share dialog, and a Users table that absorbs Roles and Folder handover.
- Part 3: lessons from Tiptap UI Components (`.local/review/menus/REVIEW-3-tiptap-lessons.md`). Six editor patterns: block handle with a context menu (P1), bubble toolbar (P2), one suggestion engine behind `/`, `@` and `:` (P3), node-owned toolbars (P4), link and colour popovers (P5), and an owned component catalogue with a mobile breakpoint (P6). It recommends copying the patterns into the existing Milkdown editor, not migrating to Tiptap.

## Cross-cutting findings

| Code | Finding | Severity | Evidence |
| --- | --- | --- | --- |
| C1 | Escape is unreliable and sometimes destructive. Select-style dropdowns ignore it, so the next click selects an option; Escape in a dialog stacked on the Explorer or an editor also closes the Explorer or leaves edit mode; leaving edit mode is not guarded by unsaved changes. | high | [16]→[17], [49]→[50], [90]→[91], [34] |
| C2 | Menus fade out for about a second and leave a translucent ghost. | medium | [03], [07], [08] |
| C3 | The same diagram has four different action menus (Home card, Explorer row, diagram title, document title), with different items, order and grouping; folders have six variants. | high | [06], [24], [53], [64]; folders [03], [05], [08], [22], [26], [90], [93] |
| C4 | Three footer patterns, five ad-hoc widths, Cancel auto-focused next to a red button, and a thick focus ring around scrolling dialog bodies. | medium | [33], [59], [61], [65], [84], [101] |
| C5 | History, Used in and Published versions are scrim overlays; the Inspector is docked; the catalog preview is a panel without a scrim; the Legend is a popover that never closes. | medium | [38], [46], [56], [57], [58], [95] |
| C6 | Loaders that never resolve, and a red error for a feature the deployment does not offer. | high | [57], [70], [103], [34], [82] |
| C7 | Copy drift: Bright versus Light, "Delete" versus "Move to Trash", three publishing verbs, Import YAML on documents, a Properties dialog that only says it has nothing. | low | [10], [61], [64], [65] |

The screenshots were checked for C1: in [17] the Create dialog's folder moved from Public/Templates to Personal/Components after Escape and one click; in [50] the Inspector's Type field reads `service` and the YAML gained `type: service`; in [91] a New folder dialog opened over the Catalog listing from a click meant for a row.

## Production bugs

1. **The chart editor does not open on production** ([106], [107]). "Edit chart" sets `aria-expanded="true"` and no dialog appears. The review blames a stale deploy because the main bundle lacks the editor's `atlas-chart-editor` slot. That conclusion is wrong: on 2026-10-24 the production main chunk indeed lacks it, but the lazily loaded document-pane chunk (`markdown-visual-pane-*.js`) contains both `atlas-chart-editor` and `edit-chart`, because [markdown-document-workspace.tsx](../../../src/managed/markdown-document-workspace.tsx) loads the visual pane with `lazy()`. The code is deployed, so this is a runtime fault in [brand-block-editor-view.tsx](../../../src/document-editor/views/brand-block-editor-view.tsx) or [chart-editor-dialog.tsx](../../../src/document-editor/views/chart-editor-dialog.tsx), not a deploy or flag problem. The cause is not yet diagnosed. It is recorded as an open milestone on [DG-176](../../Roadmap/completed/DG-176-chart-editor-modal/item.md), the chart editor item, not as a new item.
2. **The reference picker never finishes loading** ([70], and from Edit figure › Change… in [103]); seen three times for more than five seconds. It is recorded as an open milestone on [DG-160](../../Roadmap/completed/DG-160-reference-picker-dialog-with/item.md), the reference picker item; the general loader timeout belongs to the Details panel item.
3. **Scrolling a block into view pushes the app header off-screen.** `scrollIntoView` scrolls the `<main>` element by about 68 px. The review cites screenshots [141] and [142], which do not exist in the folder, so this one rests on the reviewer's text alone. Owned by the page-grid item: `main` must not be a scroll container.
4. **Escape propagates through stacked layers** and selects dropdown options (C1). Owned by the overlay layer item, whose acceptance tests are the three reproducible cases above.

The History panel loader ([57]) and the GitHub backup error ([82]) are functional faults under C6 and are owned by the Details panel item.

## Roadmap items created from this review

Delivery order, recorded in the [master plan](../../Roadmap/plans/current.md):

| Order | Item | Review source |
| --- | --- | --- |
| 1 | [DG-186](../../Roadmap/completed/DG-186-overlay-layers-escape-contract/item.md) overlay layer manager and Escape contract | C1, C2 |
| 2 | [DG-187](../../Roadmap/completed/DG-187-shared-item-folder-menus/item.md) shared item and folder action menus | C3 |
| 3a | [DG-188](../../Roadmap/completed/DG-188-dialog-shell-workspace-dialogs/item.md) dialog shell and workspace dialog migration | C4 |
| 3b | [DG-189](../../Roadmap/completed/DG-189-dialog-migration-editors-catalog/item.md) dialog migration for editors, catalog and Explorer | C4 |
| 4 | [DG-190](../../Roadmap/completed/DG-190-details-panel-loader-timeouts/item.md) Details panel, loader timeouts, admin tab states | C5, C6 |
| 5a | [DG-191](../../Roadmap/completed/DG-191-editor-suggestion-menu/item.md) one suggestion menu for `/`, `@` and Insert | [67], [74], P3 |
| 5b | [DG-192](../../Roadmap/completed/DG-192-workspace-command-palette/item.md) workspace command palette | [09] |
| 6a | [DG-193](../../Roadmap/completed/DG-193-block-handle-block-panel/item.md) block handle menu and Block side panel | [66], [104], [105], P1 |
| 6b | [DG-194](../../Roadmap/completed/DG-194-bubble-and-node-toolbars/item.md) bubble toolbar and node toolbars | [69], [73], [102], P2, P4, P5 |
| 7a | [DG-195](../../Roadmap/completed/DG-195-block-editor-shell-figure/item.md) block-editor shell and Figure editor | part 2 §2 |
| 7b | [DG-196](../../Roadmap/completed/DG-196-chart-editor-stepper/item.md) chart editor rebuilt as tabs | part 2 §1 |
| 8 | [DG-197](../../Roadmap/completed/DG-197-access-dialog-unification/item.md) one Access dialog with Publish and Submit steps | [29], [54], [55], [59], [60] |
| 9 | [DG-198](../../Roadmap/completed/DG-198-users-table-invite/item.md) Users table and invite flow | [79]–[84] |
| 10a | [DG-199](../../Roadmap/completed/DG-199-copy-table/item.md) copy table and label fixes | C7 |
| 10b | [DG-200](../../Roadmap/completed/DG-200-page-grid-consistency/item.md) page grid, Catalog columns, Create dialog sizing | [14], [85]–[89], production bug 3 |
| 11 | [DG-201](../../Roadmap/completed/DG-201-markdown-folder-import/item.md) Markdown file and folder import | owner request 2026-10-24, [64] |
| 12 | [DG-202](../../Roadmap/completed/DG-202-icon-browser/item.md) icon browser in the reference picker and the Catalog | owner request 2026-10-24, [70], [89] |

The dialog migration (3a, 3b) is two items because one item touching every dialog would span more than six source areas, too many for one worktree.

Extended rather than duplicated: [DG-176](../../Roadmap/completed/DG-176-chart-editor-modal/item.md) (chart editor must open on the hosted build) and [DG-160](../../Roadmap/completed/DG-160-reference-picker-dialog-with/item.md) (picker must load or offer Retry). Referenced, not changed: [DG-153](../../Roadmap/completed/DG-153-sidebar-sash-and-explorer/item.md) (one action host for the Explorer), [DG-56](../../Roadmap/completed/DG-56-sharing-permissions-ui/item.md) (folder access interface), [DG-77](../../Roadmap/completed/DG-77-version-history-compare-restore/item.md) (history panel), [DG-158](../../Roadmap/completed/DG-158-visual-document-editor-engine/item.md) (editor toolbar shell), [DG-159](../../Roadmap/completed/DG-159-block-structure-drag-and/item.md) (block handle), [DG-161](../../Roadmap/completed/DG-161-media-editor-for-pictures/item.md) (media editor), [DG-29](../../Roadmap/DG-29-catalog-panel-palette/item.md) (postponed catalog palette).

## Findings not scheduled by this topic

These stay findings until an owner picks them up; each has a suggested home.

- Diagram viewer and editor: two Present buttons and unlabelled view toggles [35], Legend popover [38], Export menu grouping [39], presentation legend [40], story bar layout [41], Save versus Done and the Problems pill [42], [51], Visual layout dialog with no changes [45], Inspector help text [48], Documentation toolbar [47], [52]. Suggested home: the diagram tool set item [DG-164](../../Roadmap/DG-164-diagram-tool-set-for/item.md).
- Explorer: tree and list sort order differ [21], sort menu [23], details panel `…` does nothing [25], grid skeletons [27], columns preview [28], Move dialog target list [31]. Suggested home: [DG-153](../../Roadmap/completed/DG-153-sidebar-sash-and-explorer/item.md) and [DG-154](../../Roadmap/completed/DG-154-explorer-sort-group-dates-multiselect/item.md).
- Home and shell: notifications popover [01], user menu header [02], tab context menu [07], collapsed rail [11], templates gallery empty state [12], gallery `+` menu [13], starter-content bulk write without confirmation [19], inline error [20]. Suggested home: a later shell item; [19] is a risk and is the first candidate.
- Settings: appearance cards [75], MCP tabs per client [76], session button [77], key caps in tooltips [78]. Suggested home: a later Settings item.
- Catalog: card hover actions and eyebrow [92], entry preview actions [95] (the panel itself moves into the Details panel), tag chips and counter [96], image picker stacking [97], component publish footer [100], [101]. Suggested home: a later catalog item; [101]'s footer is migrated by the dialog shell item.
- Document viewer: unlabelled segmented control [62], export grouping [63], artwork bar copy [71], source-mode toolbar [72]. Suggested home: the bubble and node toolbar item for [72]; the rest later.

## Decisions for the owner

All decided by the owner on 2026-10-24; each item records its own under "Decisions needed".

- The Explorer stays a modal window with its own layer; it does not become a route ([21]).
- No Tiptap migration; its patterns are copied into the current editor. No separate `:` icon menu; icons stay references and get a better browser (DG-202).
- The theme "Bright" is labelled "Light" ([10]); the sun icon stays in the top bar.
- Escape in edit mode with unsaved changes asks first; Leave keeps the change as a draft.
- Editor toolbar: slim top bar plus a bubble toolbar for text; the choice moves into Settings › Personal ([69], P2).
- The Block panel is docked on the right.
- The chart editor uses tabs for new and existing charts, with no enforced stepper.
- The Roles and Folder handover pages are removed once the Users table covers them; Resend invitation, Revoke invitation and bulk suspend are in scope, CSV export is not ([80], [81]).
- General access in the Access dialog points to Public; the owner change happens inside the Access dialog ([29], [60]).
- The starter choice moves into the Create dialog ([18]).
- Admin tabs the deployment cannot serve are hidden ([82]); the Explorer's details column becomes the Details panel.
- Dialog sizes: 400, 560, 760 and 1,024 px.
- Import YAML on diagrams becomes Replace content… with a confirmation; documents get Replace from Markdown…; a whole Markdown folder can be imported, mirroring its folders, Markdown files only, skipping generated `index.md` and `log.md`, updating documents at the same path on re-import (DG-201).
- Publishing verbs: Propose changes…, Publish…, Publish to Public…, Publish component…, Published versions.
- The command palette finds items and runs actions, with grouped results and a preview pane.

# Citations

- REVIEW.md (`.local/review/menus/REVIEW.md`), review part 1.
- REVIEW-2-document-dialogs.md (`.local/review/menus/REVIEW-2-document-dialogs.md`), review part 2.
- REVIEW-3-tiptap-lessons.md (`.local/review/menus/REVIEW-3-tiptap-lessons.md`), review part 3.
- Screenshot 17 (`.local/review/menus/17-create-dialog-after-escape-selected-folder.jpg`), screenshot 50 (`.local/review/menus/50-inspector-after-escape-accidental-select.jpg`), screenshot 91 (`.local/review/menus/91-new-folder-opened-by-stuck-new-menu.jpg`), C1 evidence.
- Screenshot 107 (`.local/review/menus/107-owner-screenshot-edit-chart.png`), chart editor on production.
- Screenshot 70 (`.local/review/menus/70-insert-reference-dialog-loading.jpg`), reference picker stuck loading.
- [markdown-document-workspace.tsx](../../../src/managed/markdown-document-workspace.tsx), lazy visual pane.
- [chart-editor-dialog.tsx](../../../src/document-editor/views/chart-editor-dialog.tsx) and [brand-block-editor-view.tsx](../../../src/document-editor/views/brand-block-editor-view.tsx), chart editor wiring.
- [PRODUCT.md](../../../PRODUCT.md), sharing policy.
- [Master plan](../../Roadmap/plans/current.md).
