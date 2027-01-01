---
type: "Roadmap Item"
title: "Shared editor parts: the ground"
description: "The words, the motion token, the tests of the rules and the eleven parts every Atlas editor needs first exist once: the bar with one stamp, the stamp, the toast with the way back, selection as four corners, the add point, the one Add menu, four tools with all commands, the right-click from the same list, and five keys."
tags: ["roadmap", "DG-676"]
timestamp: "2027-01-01T00:30:30Z"
status: "planned"
milestone: "R1-B"
depends_on: []
mcp: "n/a: display components and on-screen words; MCP descriptions are reworded and no name or capability changes (D87)"
---

# Shared editor parts: the ground

## Goal

The words, the motion token, the tests of the rules and the eleven parts every Atlas editor needs first exist once: the bar with one stamp, the stamp, the toast with the way back, selection as four corners, the add point, the one Add menu, four tools with all commands, the right-click from the same list, and five keys.

## Why it matters

The owner decided that all Atlas editors are built from one shared set of parts, built first as its own work (D70, D71). Today settings are changed in four ways, adding has five shapes and the same act has several words. Every later item of this track takes its parts from here.

## Milestones

Each part's checks are the contract's; a part is done when they pass.

- [ ] **The words.** A test fails on a word of the contract's "Never" column at the start of an on-screen string under `src/`, with an allow list by file and line for what stays: the eight "Finish" that end a story walk or a setup, the string in the bridged package `src/compat/flow`, and Atlas's own "Release". Proof: the test fails on a planted "Insert" and passes on the tree
- [ ] **The 58 strings that change** are changed as `words-read.tsv` rules: 28 "Insert" and 19 "New" and 1 "Create" to Add, 7 "Withdraw" to Take back, and one each of "Finish" to Done, "Close without saving" to Discard and "Create and insert" to "Create and add". The 27 strings marked "to confirm" are looked at in the running app; the item's log records each as changed or kept. Proof: the words test; `read-words.py` run again reports no "becomes"
- [ ] **MCP descriptions (D87).** The text of tool and argument descriptions uses the fourteen words; no tool, argument or action name changes. `docs/managed-mcp.md` follows, and the log says whether a description change needs a new contract version. Proof: a test compares the set of names before and after
- [ ] **The token `--ease-land`** stands in `src/index.css` beside the durations (D86), with one overshoot of about 6 per cent, and `DESIGN.md` names the exception in one line. Only the plus of the add point, the landing line and a dropped block use it. Proof: a test that no other rule references it
- [ ] **Tests of the rules**, one file per rule: one accent per surface, no outline button in a shared part, selection without a fill, every act of a part reachable by keyboard, every part still under reduced motion
- [ ] **The keys.** `docs/keyboard.md` gains one section for the five shared keys and names where they differ today: slash adds only at a text caret, Duplicate has no key in a table, Delete's key differs by surface
- [ ] **3.1 The bar** (change; today `src/shell/asset-bar.tsx`, `src/managed/editing/save-status.tsx`). Every asset view draws its bar through AssetBar (the existing test stays). The bar holds exactly one stamp. The bar holds at most one accent control, and none while reading. The saving line shows only after 400 ms. A person who edits is drawn by PersonFace with the state editing. Arrives: --t-base --ease-standard: the stamp's word turns. Leaves: --t-slow --ease-standard: the accent button leaves when nothing is left to do. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **3.4 Undo, redo, tooltip** (keep; today `src/shell/with-tooltip.tsx`, `src/shell/keymap.ts`). The tooltip names what will be undone and the key. One string serves the control's name and its tooltip. Keys: Mod+Z undoes; Shift+Mod+Z redoes. Arrives: --t-fast --ease-standard after 400 ms. Leaves: at once. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **4.1 Add point** (new; today `src/managed/tables/table-add-column.tsx`, `src/story-studio/studio-chooser.tsx`). Nothing is drawn until the pointer rests 150 ms near the place. The plus is a bare icon without border. It opens the Add menu at that place. It exists between two blocks, two sections, two columns, after the last column and under the last row. Where tools show above a selected block, blocks stand at least 38 px apart. Keys: Tab reaches every add point; Enter or Space opens the Add menu; Slash opens it at a text caret; outside a text field slash stays the search. Arrives: --t-base --ease-standard after the pointer rests 150 ms: the line draws from its centre; --t-slow --ease-land: the plus lands. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **4.2 Add menu** (change; today `src/document-editor/slash-menu.tsx`, `src/managed/block-insert-dialog.tsx`, `src/story-editor/insert-menu.tsx`, `src/story-studio/studio-chooser.tsx`, `src/document-editor/document-tools.tsx`). The plus, the bar and a typed slash open the same list. Its title is Add. The first row is active when it opens. Esc returns focus to where it was. Keys: Up and Down move; Enter adds; Esc closes and returns focus; Typing filters. Arrives: --t-base --ease-standard from the caret or the plus; rows 14 ms apart. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **5.3 Selected** (change; today `src/document-editor/`, `src/whiteboard/`, `src/chart/`, `src/managed/tables/`). Selection is four corners and the thing's name, never a coloured box or fill. Several things each get corners and one count. Keyboard focus adds the focus ring. A thing edited elsewhere is hatched and says where. Keys: Arrow keys move the selection; Esc lets go and never leaves editing. Arrives: --t-base --ease-standard: corners travel 8 px inward; the name follows by 40 ms. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **5.7 Keys** (new; today `src/shell/keymap.ts`, `src/document-editor/engine/keymap.ts`). The five keys do the same in a document, on a page, a slide, a board and a table. No editor binds one of them to something else. Slash outside a text field stays the search, as docs/keyboard.md says. Keys: Alt+Up and Alt+Down move; Enter edits the selected thing; Shift+F10 opens all commands; Slash adds at a text caret; Esc lets go. Arrives: none. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **6.1 Four tools and all commands** (change; today `src/document-editor/block-handle.tsx`, `src/chart/chart-editor-toolbar.tsx`, `src/document-editor/toolbar/floating-toolbar.tsx`). At most four tools, then one button for all commands. The menu holds every action, the four tools included (D77). Order: change, arrange, then Delete last. Every row shows its key. Keys: Shift+F10 or the Menu key opens all commands; Esc closes. Arrives: --t-base --ease-standard: the tools follow the corners by 40 ms; the menu opens from its button. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **6.3 Right-click** (keep; today `src/interaction/context-menu.tsx`, `src/interaction/context-menu-entries.tsx`). Its entries come from the same list as the command menu. It is headed by what was clicked. Keys: Shift+F10 opens it at the selection. Arrives: --t-base --ease-standard from the pointer. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **8.1 Stamp** (change; today `src/shell/asset-bar.tsx`). A state is a square dot and mono capitals on a filled plate without border (D83). An asset's state shows once on a screen, in the bar. The word is always there: colour never carries a state alone. The eight states use exactly these words. Arrives: --t-slow --ease-standard: the new word rolls up while the old one rolls out. Leaves: with the arriving word. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **8.4 Toast with the way back** (change; today `src/managed/move-design-toast.ts`, `src/managed/trash-design-toast.ts`). It says what happened, to what, and who was reached. The way back is named Undo for an own edit and Take back for what others saw. It stays 10 s and waits while the pointer or focus is on it. Its line shows the time left. Keys: Mod+Z does what Undo on the toast does. Arrives: --t-base --ease-standard: rises 8 px. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **9.1 The face** (keep; today `src/managed/person-face.tsx`, `src/managed/person-face-stack.tsx`, `src/managed/person-face-parts.ts`). No shared part draws a person in another way. The person-surfaces test covers every shared part that shows a person. Arrives: as DG-664: the ring draws once in 480 ms. Leaves: at once. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **Where the parts live.** In Atlas, under `src/shell/`, beside the bar and the dialog shell that are already shared; none of them is added to the component library in this item. The log records anything the library could not do
- [ ] `.claude/rules/ui-controls.md` gains the lines that follow from the owner's decisions: selection is four corners and a name, adding is a plus at the place, the command menu holds every action (D77). `pnpm lint:claude` passes

## Mockups

The [mockups of the shared editor parts](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md): Sheets 1 to 6, 8 and 9 and all three screens in context. Plain copies are in [editor-parts](/Research/RS-52-atlas-sites/outputs/editor-parts/). Until the parts exist, the mockups are the target.

## Scope

In: the words and their test, the token, the rule tests, the eleven parts of the contract's first step, the keys section.

Out: moving any editor's own surfaces ([DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md) to [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md)); renaming anything in MCP; a dark-theme redesign, which the parts get from the tokens.

**Size:** L: two to three weeks. A rough estimate, not a commitment.

**Needs:** nothing. It can start now.

**Needed by:** [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md), [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md), [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md), [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md), [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md), and through them [DG-648](/Roadmap/DG-648-atlas-sites/item.md).

## MCP

None: display components and on-screen words; MCP descriptions are reworded and no name or capability changes (D87).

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
