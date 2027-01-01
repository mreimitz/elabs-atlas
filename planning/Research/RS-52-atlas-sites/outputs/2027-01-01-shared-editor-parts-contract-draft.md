---
type: "Research Output"
title: "Atlas editors: contract for the shared editor parts, draft 1"
description: "What a coding agent builds the shared editor parts from: the rules every part follows, fourteen words with one meaning each and the strings in the code they change, the motion tokens, each of the 41 parts with its states, keys, motion and checks, the order in which editors take them, and the tests that hold it. A draft in research, not a current contract; nothing is built."
tags: ["research", "output", "RS-52"]
timestamp: "2027-01-01T05:11:37Z"
status: "review"
---

# Atlas editors: contract for the shared editor parts, draft 1

## 1. What this is

The owner decided that all Atlas editors are built from one shared set of parts (D70) and that the set is built first, as its own work (D71). The [mockups](2027-01-01-editor-parts-mockups.md) show the parts. This draft says what each part must do, in a form a test can check, so that the coding agent that builds them has little left to decide.

It is a draft in research. It becomes a contract under `docs/` only with the roadmap items that build the parts (section 8).

The parts themselves are listed twice: in section 7 for reading, and in [`parts.json`](editor-parts/contract/parts.json) for a program. A [checker](editor-parts/contract/check.mjs) holds the two and the mockups together (section 10).

## 2. What reading the rules and the code changed

Four things in the first mockups broke a standing rule (`.claude/rules/ui-controls.md`, owner decision of 22 November 2026). All four were mistakes of the first drawing and are corrected in the sheets and screens:

| Was drawn | The rule | Now |
| --- | --- | --- |
| Outline buttons for Cancel, Decline, Take back, Assign to me | Three kinds of button only: accent, gray plate, bare icon | Gray plates |
| The plus of the add point in a hairline box | The default control is an icon without border or fill | A bare plus on the tick line |
| A choice (New, In progress) as a bordered chip inside a field | One border per thing | A filled chip |
| The stamp with a border | A badge has a fill, not a border | A filled plate with the square dot (D83) |

The asset picker's button read "Place", a word of its own. It reads Add.

Six rulings followed on 1 January 2027 ([decision record](2026-12-31-sites-decision-record.md), sections 20 and 21): D83 the stamp is filled, D84 Cancel, Save and Discard join the vocabulary, D85 "Take back" replaces "Withdraw", D86 things that land may overshoot once, D87 MCP names stay and their descriptions follow the words, D88 Create stays a word.

## 3. Rules every part follows

From the owner's rules and decisions; a part that cannot follow one is reported, not bent.

1. **One accent per surface.** The next step in the bar (Done, Publish); an open dialog is a surface of its own and has one.
2. **Three kinds of button:** accent, gray plate, bare icon. A bare icon has its name and key in the tooltip.
3. **One border per thing.** No bordered control in a bordered container; a stamp and a chip have a fill.
4. **A state is shown once**, in the bar, as a stamp with its word.
5. **Selection is four corners and a name**, never a coloured box.
6. **Adding is a plus at the place**, and it opens the one Add menu.
7. **The command menu holds every action**; the tools above a selected thing repeat at most four of them (D77).
8. **A block is edited in the one dialog; a canvas keeps its docked panel** (D79). **A record has one view, the modal** (D80).
9. **A person is drawn by `PersonFace`** and several by `FaceStack` (DG-664). No part draws a person its own way.
10. **What reaches others says so and can be taken back**: a toast, a record row, a request and the publish check all name the reach and the way back.
11. **Every act a part offers is reachable by keyboard**, and is a named command (D56); where the hosted server offers the act, an assistant reaches it over MCP, as the owner ruled for Sites.
12. **Blocks stand at least 38 px apart** where tools show above a selected block. Found on the screens in context: with less, the tools cover the block before.
13. **The fourteen words of section 4 have one meaning each** and no second word beside them.

## 4. The words

| Word | Means | Never |
| --- | --- | --- |
| Add | Put a part into what you are editing | Insert, Place |
| New | A new asset, as it is named in menus and titles | |
| Create | The button that makes a new asset or a key (D88) | |
| Delete | The thing is gone; Undo brings it back | |
| Remove | Out of this place; the thing stays | |
| Done | Leave editing; everything is saved | Finish |
| Close | Shut a dialog that changed nothing | |
| Undo | Your own last step | |
| Restore | Bring back an earlier version | Revert |
| Take back | Undo what already reached others | Withdraw, Unpublish |
| Publish | Readers see it | Release |
| Cancel | Leave a dialog without doing what it offers | |
| Save | Keep a form that is not kept as you type | |
| Discard | Throw away changes not yet kept | |

Other verbs stay free: Resolve, Allow, Decline, Duplicate, Rename, Hide, Sort, Replace and the like name acts of their own.

### What this changes in the code

2,196 source files were scanned (tests left out) for strings that start with one of these words and look like text on screen: 580 strings. Each then got a ruling from its text and the file it stands in. Nobody has looked at each on the screen; the ones marked "to confirm" need that.

| Today | Strings | Change | To confirm | What happens |
| --- | --- | --- | --- | --- |
| Insert | 28 | 28 | | All become Add. One is in a bridged package (`src/compat/flow`), two are suggestions in the source editor |
| New | 110 | 19 | | Route, row, section, slide, view and node are parts put in a place and become Add. 57 name a new asset and stay; 34 are an adjective (new, updated, unread) or a sentence |
| Create | 39 | 2 | | "Create route" becomes Add; "Create and insert" becomes "Create and add". 29 make an asset or a key or name the right to, and stay (D88); 8 stand in a sentence |
| Remove | 87 | | 26 | 23 look like Delete because the thing itself goes (a step, a rule, a choice, a key, a column, a row, a mark, a guide, a detour); 3 in the chart editor could not be placed. 61 take a thing out of a place and stay |
| Finish | 9 | 1 | | "Finish artwork" leaves editing and becomes Done. Eight end a story walk or a setup |
| Withdraw | 7 | 7 | | All become Take back (D85) |
| Close | 51 | 1 | | "Close without saving" becomes Discard |
| Cancel | 81 | | 1 | 80 are the second button of a dialog. "Cancel test" stops something that is running, which is another act |
| Delete | 92 | | | Stay; each needs its Undo |
| Save, Discard, Restore | 69 | | | Stay |
| Release | 5 | | | Stay: all five name Atlas's own software releases |
| Take back | 2 | | | Already there, in tables |

58 strings change and 27 need a look. Every string with its file, line and ruling is in [`words-read.tsv`](editor-parts/contract/words-read.tsv); [`count-words.py`](editor-parts/contract/count-words.py) repeats the count and [`read-words.py`](editor-parts/contract/read-words.py) the rulings.

Not counted: words inside sentences, the Sites prototype, the component library's own strings.

**MCP (D87).** Tool and argument names stay as they are: `withdraw` as an action, the names with `insert` and `create`. The text an assistant reads about them follows the fourteen words. `docs/managed-mcp.md` says "withdraw" 9 times and "insert" 28 times, names included; the item that builds the parts rewords the descriptions and says whether that needs a new contract version.

## 5. Motion

Atlas has the durations already (`src/index.css`, DG-285): `--duration-fast` 120 ms, `--duration-base` 160 ms, `--duration-slow` 200 ms, each behind a gated `--t-fast`, `--t-base`, `--t-slow` that the reduced-motion switch drops to nothing, and `--ease-standard`. The mockups used the same three durations with raw values; the contract uses the tokens.

| Use | Token |
| --- | --- |
| Hover, press, a leaving part | `--t-fast` |
| A mark, a menu, a bubble, a toast arriving | `--t-base` |
| A dialog arriving, a stamp turning, a thing landing | `--t-slow` |
| Easing | `--ease-standard` |
| Easing for what lands (the plus, a dropped block, the landing line) | `--ease-land`, new (D86): one overshoot of about 6 per cent |

Rules: a part leaves faster than it arrives; it arrives from where it belongs; only position, size and opacity move; nothing moves while a thing is dragged; every part stands still under the system's reduced-motion setting and under Atlas's own `data-motion-pref`, through the gated tokens and `prefersReducedMotion` in `src/motion.ts`.

Three things last longer than 200 ms and mean something: the 10 s line on a toast (the time left to undo), the face's ring (480 ms, as DG-664 built it), and a loading block.

`--ease-land` is the one new token, approved as D86 for the three parts that land. `DESIGN.md` says "short, damped motion"; the item that builds the parts adds the exception there in one line.

## 6. Keys, checked against the editors

The keys in section 7 were compared with `docs/keyboard.md` and the editors' own bindings.

| Key | The contract says | Today | Result |
| --- | --- | --- | --- |
| Alt+Up, Alt+Down | Move the selected thing; in an open record, the previous and next record | Moves a block in a document, a stop in a story, a step on the whiteboard; steps the opened row in a table (DG-585) | Agrees |
| Enter | Edit the selected thing | Whiteboard and table cells (also F2); opens an item in the explorer | Agrees; a selected block in a document gains it |
| Shift+F10, Menu | All commands of the selection | Explorer, whiteboard, a table's tabs | Agrees; a selected block in a document gains it. There Alt+F10 already moves the focus to the toolbar, which is another act and stays |
| Slash | Add here | Opens the search everywhere outside a text field; opens the block menu at a caret in a document | **Narrowed:** slash adds only at a text caret. On a plus, Enter or Space |
| Esc | Let go, never leave editing | Backs out one layer everywhere | Agrees |
| Mod+Z, Shift+Mod+Z | Undo, redo | Every editor; tables also Ctrl+Y | Agrees |
| Mod+D | Duplicate | Documents and whiteboard; in a table's grid Ctrl+D fills down | **Differs in tables:** Duplicate has no key there; the menu row shows none |
| Delete | Delete the selection | Delete or Backspace on the whiteboard; Mod+Backspace for a block in a document; Delete in the explorer moves to the trash | **Differs by surface:** a menu row shows the key of its editor |
| Mod+Alt+M | Comment | The same | Agrees |
| Mod+0 | Fit | Whiteboard | Agrees; other canvases gain it |
| F2 | Rename | Explorer, a table's tabs, a scene in a story | Agrees |
| F3, Shift+F3 | Next and previous finding | The find bar | Taken over; the draft's Mod+F was wrong and is gone |

A key for moving between a canvas and its docked panel was in the first draft. No editor has one, so the contract names none.

Not checked: the chart editor, slides and the story studio beyond what `docs/keyboard.md` lists; whether a key is free in every browser.

## 7. The parts

41 parts: 20 exist and are kept, 18 exist and change, 3 are new. "Built in" is the roadmap item of section 8 that builds the part.

| Part | Status | Built in | Today |
| --- | --- | --- | --- |
| 3.1 The bar | change | DG-676 | `shell/asset-bar.tsx`, `managed/editing/save-status.tsx` |
| 3.2 View switch | keep | DG-680 | `shell/asset-bar.tsx`, `chart/chart-view-switch.tsx` |
| 3.3 Problems | keep | DG-678 | `shell/edit-problems.tsx` |
| 3.4 Undo, redo, tooltip | keep | DG-676 | `shell/with-tooltip.tsx`, `shell/keymap.ts` |
| 4.1 Add point | new | DG-676 | `managed/tables/table-add-column.tsx`, `story-studio/studio-chooser.tsx` |
| 4.2 Add menu | change | DG-676 | `document-editor/slash-menu.tsx`, `managed/block-insert-dialog.tsx` and more |
| 4.3 Reference menu | keep | DG-678 | `document-editor/mention-menu.tsx`, `managed/authoring/source-mention-menu.tsx` and more |
| 4.4 Catalog | change | DG-679 | `document-editor/toolbar/insert-previews.tsx`, `managed/reference-picker/catalog-chooser.tsx` and more |
| 4.5 Tool tray | keep | DG-680 | `whiteboard/` |
| 5.1 Handle | change | DG-678 | `document-editor/block-handle.tsx` |
| 5.2 Landing line | change | DG-678 | `document-editor/block-handle.tsx`, `story-editor/snap-lines.tsx` |
| 5.3 Selected | change | DG-676 | `document-editor/`, `whiteboard/` and more |
| 5.4 Size, snap and rulers | keep | DG-680 | `story-editor/snap-lines.tsx`, `story-editor/box-layer.tsx` and more |
| 5.5 Position and size | keep | DG-680 | `story-editor/geometry-fields.tsx` |
| 5.6 Zoom | keep | DG-680 | `whiteboard/zoom-control.tsx` |
| 5.7 Keys | new | DG-676 | `shell/keymap.ts`, `document-editor/engine/keymap.ts` |
| 6.1 Four tools and all commands | change | DG-676 | `document-editor/block-handle.tsx`, `chart/chart-editor-toolbar.tsx` and more |
| 6.2 Bubble on a selection | keep | DG-678 | `document-editor/toolbar/floating-toolbar.tsx` |
| 6.3 Right-click | keep | DG-676 | `interaction/context-menu.tsx`, `interaction/context-menu-entries.tsx` |
| 6.4 Tabs with a menu | keep | DG-677 | `managed/tables/table-tabs.tsx`, `managed/tables/table-strip.tsx` |
| 6.5 Header menu | keep | DG-677 | `managed/tables/table-column-menu.tsx` |
| 7.1 Edit dialog | change | DG-678 | `document-editor/block-editor-shell.tsx`, `shell/dialog-shell.tsx` and more |
| 7.2 Docked panel | keep | DG-680 | `panes/panel-chrome.ts`, `chart/` and more |
| 7.3 Record modal | change | DG-677 | `managed/tables/table-row-panel.tsx` |
| 7.4 Field control | change | DG-677 | `managed/tables/table-cell-editors.tsx`, `managed/tables/table-cell-picker.tsx` and more |
| 8.1 Stamp | change | DG-676 | `shell/asset-bar.tsx` |
| 8.2 Block states | change | DG-678 | `document-editor/`, `managed/` |
| 8.3 Source line | new | DG-679 | nothing |
| 8.4 Toast with the way back | change | DG-676 | `managed/move-design-toast.ts`, `managed/trash-design-toast.ts` |
| 8.5 Saved, and the budget | change | DG-679 | `managed/editing/save-status.tsx` |
| 9.1 The face | keep | DG-676 | `managed/person-face.tsx`, `managed/person-face-stack.tsx` and more |
| 9.2 Comment mark and card | keep | DG-681 | `comments/marks/comment-chip.tsx`, `comments/marks/comment-mark.tsx` |
| 9.3 Record of changes | change | DG-679 | `managed/history-panel.tsx` |
| 9.4 Request card | change | DG-681 | `managed/proposals.tsx`, `reviews/proposal-entry.tsx` and more |
| 9.5 Publish check | change | DG-679 | `managed/publish-folder-dialog.tsx`, `managed/publish-to-public.tsx` and more |
| 10.1 Asset picker | change | DG-681 | `managed/reference-picker/reference-picker-dialog.tsx`, `catalog/image-picker.tsx` and more |
| 10.2 Find and replace | keep | DG-681 | `shell/find-marks/find-bar.tsx` |
| 10.3 Strip and outline | keep | DG-680 | `story-editor/filmstrip.tsx`, `managed/document-web/web-outline-rail.tsx` and more |
| 10.4 Walk-through | keep | DG-679 | `chart/chart-walkthrough.tsx` |
| 10.5 Drop from outside | keep | DG-678 | `document-editor/`, `whiteboard/` |
| 10.6 Crop | keep | DG-680 | `whiteboard/board-crop-picture.tsx`, `whiteboard/picture-crop.ts` and more |

Keys follow section 6.

**Sheet 3 The frame** ([copy](editor-parts/03-frame.html))

### 3.1 The bar

Status: **change**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: table. Today: `src/shell/asset-bar.tsx`, `src/managed/editing/save-status.tsx`.
States: editing, saving, not valid, offline, someone else edits, changed since publication, reading.
Takes: location, state, save status, views, tools, next step.
Arrives: --t-base --ease-standard: the stamp's word turns. Leaves: --t-slow --ease-standard: the accent button leaves when nothing is left to do.
Words: Done, Publish.

- [ ] Every asset view draws its bar through AssetBar (the existing test stays)
- [ ] The bar holds exactly one stamp
- [ ] The bar holds at most one accent control, and none while reading
- [ ] The saving line shows only after 400 ms
- [ ] A person who edits is drawn by PersonFace with the state editing

### 3.2 View switch

Status: **keep**. Built in [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md). First used by: document. Today: `src/shell/asset-bar.tsx`, `src/chart/chart-view-switch.tsx`.
States: one view open.
Keys: Left and Right move between views.
Arrives: --t-base --ease-standard: the tick slides to the open view. Leaves: none.

- [ ] The open view carries the tick and no filled pill
- [ ] Document, chart and diagram use the same component

### 3.3 Problems

Status: **keep**. Built in [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md). First used by: document. Today: `src/shell/edit-problems.tsx`.
States: none, some, list open.
Keys: Enter on a problem jumps to its place.
Arrives: --t-base --ease-standard: the list opens from the button. Leaves: --t-fast --ease-standard.
Words: Done.

- [ ] Problems never disable Done
- [ ] Each problem names its place and jumps there

### 3.4 Undo, redo, tooltip

Status: **keep**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: table. Today: `src/shell/with-tooltip.tsx`, `src/shell/keymap.ts`.
States: nothing to undo, can undo, can redo.
Keys: Mod+Z undoes; Shift+Mod+Z redoes.
Arrives: --t-fast --ease-standard after 400 ms. Leaves: at once.
Words: Undo.

- [ ] The tooltip names what will be undone and the key
- [ ] One string serves the control's name and its tooltip

**Sheet 4 Add** ([copy](editor-parts/04-add.html))

### 4.1 Add point

Status: **new**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: table. Today: `src/managed/tables/table-add-column.tsx`, `src/story-studio/studio-chooser.tsx`.
States: far, near, on it, by keyboard, menu open.
Takes: place, what may be added there.
Keys: Tab reaches every add point; Enter or Space opens the Add menu; Slash opens it at a text caret; outside a text field slash stays the search.
Arrives: --t-base --ease-standard after the pointer rests 150 ms: the line draws from its centre; --t-slow --ease-land: the plus lands. Leaves: --t-fast --ease-standard.
Words: Add.

- [ ] Nothing is drawn until the pointer rests 150 ms near the place
- [ ] The plus is a bare icon without border
- [ ] It opens the Add menu at that place
- [ ] It exists between two blocks, two sections, two columns, after the last column and under the last row
- [ ] Where tools show above a selected block, blocks stand at least 38 px apart

### 4.2 Add menu

Status: **change**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: document. Today: `src/document-editor/slash-menu.tsx`, `src/managed/block-insert-dialog.tsx`, `src/story-editor/insert-menu.tsx`, `src/story-studio/studio-chooser.tsx`, `src/document-editor/document-tools.tsx`.
States: closed, open, filtered, nothing matches.
Keys: Up and Down move; Enter adds; Esc closes and returns focus; Typing filters.
Arrives: --t-base --ease-standard from the caret or the plus; rows 14 ms apart. Leaves: --t-fast --ease-standard.
Words: Add.

- [ ] The plus, the bar and a typed slash open the same list
- [ ] Its title is Add
- [ ] The first row is active when it opens
- [ ] Esc returns focus to where it was

### 4.3 Reference menu

Status: **keep**. Built in [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md). First used by: document. Today: `src/document-editor/mention-menu.tsx`, `src/managed/authoring/source-mention-menu.tsx`, `src/managed/reference-picker/use-mentions.ts`.
States: closed, open, filtered.
Keys: Enter adds the asset; Tab mentions only.
Arrives: --t-base --ease-standard. Leaves: --t-fast --ease-standard.
Words: Add.

- [ ] A person's row draws PersonFace
- [ ] An asset's row shows its kind and version
- [ ] A mentioned person is told

### 4.4 Catalog

Status: **change**. Built in [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). First used by: page. Today: `src/document-editor/toolbar/insert-previews.tsx`, `src/managed/reference-picker/catalog-chooser.tsx`, `src/story-studio/studio-chooser.tsx`.
States: all, scoped, searched.
Keys: Arrow keys move between tiles; Enter adds.
Arrives: --t-slow --ease-standard: the dialog rises. Leaves: --t-fast --ease-standard.
Words: Add.

- [ ] Every kind has a drawing of itself in the theme's colours
- [ ] Choosing adds with defaults and opens no second dialog

### 4.5 Tool tray

Status: **keep**. Built in [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md). First used by: whiteboard. Today: `src/whiteboard/`.
States: a tool in hand.
Keys: One letter picks each tool.
Arrives: --t-base --ease-standard: the tick slides between tools. Leaves: none.

- [ ] The tool in hand carries the tick
- [ ] A tool's letter is in its tooltip, not beside it

**Sheet 5 Move and select** ([copy](editor-parts/05-move.html))

### 5.1 Handle

Status: **change**. Built in [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md). First used by: document. Today: `src/document-editor/block-handle.tsx`.
States: hidden, on the block, on the grip, carried.
Keys: Alt+Up and Alt+Down move the block; Tab reaches the grip from the text.
Arrives: --t-base --ease-standard. Leaves: --t-fast --ease-standard.

- [ ] The grip only moves
- [ ] Its former menu is the command menu of part 6.1
- [ ] It shows on hover and by keyboard

### 5.2 Landing line

Status: **change**. Built in [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md). First used by: document. Today: `src/document-editor/block-handle.tsx`, `src/story-editor/snap-lines.tsx`.
States: not dragging, dragging, landed.
Keys: Alt+Up and Alt+Down show the same line.
Arrives: --t-base --ease-land: the line jumps between places; --t-slow --ease-standard: the drop settles. Leaves: --t-fast --ease-standard.

- [ ] Exactly one line shows where the thing will land
- [ ] Words beside it say where
- [ ] A hatched place stays where the thing was

### 5.3 Selected

Status: **change**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: table. Today: `src/document-editor/`, `src/whiteboard/`, `src/chart/`, `src/managed/tables/`.
States: not selected, one, several, by keyboard, not yours to change.
Keys: Arrow keys move the selection; Esc lets go and never leaves editing.
Arrives: --t-base --ease-standard: corners travel 8 px inward; the name follows by 40 ms. Leaves: --t-fast --ease-standard.

- [ ] Selection is four corners and the thing's name, never a coloured box or fill
- [ ] Several things each get corners and one count
- [ ] Keyboard focus adds the focus ring
- [ ] A thing edited elsewhere is hatched and says where

### 5.4 Size, snap and rulers

Status: **keep**. Built in [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md). First used by: slides. Today: `src/story-editor/snap-lines.tsx`, `src/story-editor/box-layer.tsx`, `src/spec/whiteboard-snap.d.mts`.
States: resting, resizing, snapped.
Keys: Arrow keys nudge by one step.
Arrives: at once. Leaves: --t-fast --ease-standard: a snap line leaves.

- [ ] Nothing eases while a thing is dragged
- [ ] A snap says what met

### 5.5 Position and size

Status: **keep**. Built in [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md). First used by: slides. Today: `src/story-editor/geometry-fields.tsx`.
States: resting, in use.
Keys: Arrow keys step by one, with Shift by ten.
Arrives: none. Leaves: none.

- [ ] Four fields: letter, number, unit

### 5.6 Zoom

Status: **keep**. Built in [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md). First used by: whiteboard. Today: `src/whiteboard/zoom-control.tsx`.
States: a zoom level.
Keys: Mod+0 fits.
Arrives: --t-slow --ease-standard: the view glides to fit. Leaves: none.

- [ ] Fit, minus, the number, plus, at the bottom right of every canvas
- [ ] Mod+0 fits on every canvas, as on the whiteboard today

### 5.7 Keys

Status: **new**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: table. Today: `src/shell/keymap.ts`, `src/document-editor/engine/keymap.ts`.
Keys: Alt+Up and Alt+Down move; Enter edits the selected thing; Shift+F10 opens all commands; Slash adds at a text caret; Esc lets go.
Arrives: none. Leaves: none.

- [ ] The five keys do the same in a document, on a page, a slide, a board and a table
- [ ] No editor binds one of them to something else
- [ ] Slash outside a text field stays the search, as docs/keyboard.md says

**Sheet 6 Act** ([copy](editor-parts/06-act.html))

### 6.1 Four tools and all commands

Status: **change**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: document. Today: `src/document-editor/block-handle.tsx`, `src/chart/chart-editor-toolbar.tsx`, `src/document-editor/toolbar/floating-toolbar.tsx`.
States: hidden, tools shown, menu open.
Keys: Shift+F10 or the Menu key opens all commands; Esc closes.
Arrives: --t-base --ease-standard: the tools follow the corners by 40 ms; the menu opens from its button. Leaves: --t-fast --ease-standard.
Words: Delete.

- [ ] At most four tools, then one button for all commands
- [ ] The menu holds every action, the four tools included (D77)
- [ ] Order: change, arrange, then Delete last
- [ ] Every row shows its key

### 6.2 Bubble on a selection

Status: **keep**. Built in [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md). First used by: document. Today: `src/document-editor/toolbar/floating-toolbar.tsx`.
States: hidden, shown.
Keys: Esc closes.
Arrives: --t-base --ease-standard from the selection. Leaves: --t-fast --ease-standard.

- [ ] Text and a picture get the same bar
- [ ] It ends with all commands

### 6.3 Right-click

Status: **keep**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: diagram. Today: `src/interaction/context-menu.tsx`, `src/interaction/context-menu-entries.tsx`.
States: closed, open.
Keys: Shift+F10 opens it at the selection.
Arrives: --t-base --ease-standard from the pointer. Leaves: --t-fast --ease-standard.
Words: Delete.

- [ ] Its entries come from the same list as the command menu
- [ ] It is headed by what was clicked

### 6.4 Tabs with a menu

Status: **keep**. Built in [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md). First used by: table. Today: `src/managed/tables/table-tabs.tsx`, `src/managed/tables/table-strip.tsx`.
States: a tab open, menu open.
Keys: Left and Right move between tabs; Shift+F10 opens the tab's menu.
Arrives: --t-base --ease-standard: the tick slides. Leaves: --t-fast --ease-standard.
Words: Add, Delete.

- [ ] Only the open tab shows a menu button
- [ ] Adding is the plus after the last tab

### 6.5 Header menu

Status: **keep**. Built in [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md). First used by: table. Today: `src/managed/tables/table-column-menu.tsx`.
States: closed, open.
Keys: Enter opens; Esc closes.
Arrives: --t-base --ease-standard. Leaves: --t-fast --ease-standard.
Words: Delete.

- [ ] Same order as the command menu: change, arrange, Delete last

**Sheet 7 Settings** ([copy](editor-parts/07-settings.html))

### 7.1 Edit dialog

Status: **change**. Built in [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md). First used by: document. Today: `src/document-editor/block-editor-shell.tsx`, `src/shell/dialog-shell.tsx`, `src/document-editor/block-panel-dock.tsx`.
States: closed, open, a field not valid.
Keys: Enter on a selected block opens it; Esc closes; Tab stays inside.
Arrives: --t-fast --ease-standard: the scrim; --t-slow --ease-standard: the sheet rises 10 px, then its rule draws. Leaves: --t-fast --ease-standard.
Words: Done.

- [ ] A block is edited in this one dialog in documents and on pages (D79)
- [ ] Every change is kept as typed and Undo undoes it
- [ ] Done closes and is the dialog's one accent
- [ ] The block is drawn beside the fields and follows every key
- [ ] Closing returns focus to the block

### 7.2 Docked panel

Status: **keep**. Built in [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md). First used by: chart. Today: `src/panes/panel-chrome.ts`, `src/chart/`, `src/story-studio/`.
States: nothing selected, following the selection.
Arrives: --t-fast --ease-standard: its content cross-fades. Leaves: none.

- [ ] Chart, slides and whiteboard keep a docked panel (D79)
- [ ] It uses the same field controls as the dialog

### 7.3 Record modal

Status: **change**. Built in [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md). First used by: table. Today: `src/managed/tables/table-row-panel.tsx`.
States: closed, open, first record, last record.
Keys: Enter on a row opens it; Alt+Up and Alt+Down go to the previous and next record; Esc closes.
Arrives: as the edit dialog; --t-fast --ease-standard: the next record cross-fades and the frame stays. Leaves: --t-fast --ease-standard.
Words: Close.

- [ ] A row opens the same modal from the table and from a page (D80)
- [ ] It shows where the record is among its neighbours
- [ ] It can copy a link to the record
- [ ] The table's own buttons stand in its foot

### 7.4 Field control

Status: **change**. Built in [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md). First used by: table. Today: `src/managed/tables/table-cell-editors.tsx`, `src/managed/tables/table-cell-picker.tsx`, `src/managed/tables/table-cell-link-picker.tsx`.
States: at rest, in use, not valid, not yours to change.
Keys: Enter starts editing; Esc gives the old value back.
Arrives: --t-base --ease-standard: a choice opens its list from the field; --t-fast --ease-standard: an error line slides in. Leaves: --t-fast --ease-standard.

- [ ] One control per kind of column, used in a cell, a record, a form and a dialog
- [ ] A person is drawn by PersonFace
- [ ] A choice is a filled chip without border
- [ ] A value that may not be changed is hatched and says who can change it
- [ ] An error says what is wrong and gives an example

**Sheet 8 State** ([copy](editor-parts/08-state.html))

### 8.1 Stamp

Status: **change**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: table. Today: `src/shell/asset-bar.tsx`.
States: Draft, Published, Changes not published, Waits for approval, Waits for the owner, Held at N, On the web, Taken back.
Arrives: --t-slow --ease-standard: the new word rolls up while the old one rolls out. Leaves: with the arriving word.
Words: Publish, Take back.

- [ ] A state is a square dot and mono capitals on a filled plate without border (D83)
- [ ] An asset's state shows once on a screen, in the bar
- [ ] The word is always there: colour never carries a state alone
- [ ] The eight states use exactly these words

### 8.2 Block states

Status: **change**. Built in [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md). First used by: document. Today: `src/document-editor/`, `src/managed/`.
States: fine, loading, empty, source is gone, waits for the owner, hidden from you.
Arrives: --t-fast --ease-standard: the content fades in over the loading bars. Leaves: none.
Words: Restore, Add.

- [ ] Every kind of block draws the six states the same way
- [ ] A block that cannot show its content keeps its place and height
- [ ] A problem is one line and offers one way out

### 8.3 Source line

Status: **new**. Built in [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). First used by: page. Today: nothing draws it.
States: live, a fixed publication, held, a newer publication exists.
Arrives: --t-slow --ease-standard: the line draws from the left when the block is first shown. Leaves: none.

- [ ] Every block that shows a table, a diagram or a shared block carries it
- [ ] It names the source, its view or publication, and live or held
- [ ] It stands in the same place under every such block

### 8.4 Toast with the way back

Status: **change**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: table. Today: `src/managed/move-design-toast.ts`, `src/managed/trash-design-toast.ts`.
States: shown, pointer or focus on it, gone.
Keys: Mod+Z does what Undo on the toast does.
Arrives: --t-base --ease-standard: rises 8 px. Leaves: --t-fast --ease-standard.
Words: Undo, Take back, Delete, Publish.

- [ ] It says what happened, to what, and who was reached
- [ ] The way back is named Undo for an own edit and Take back for what others saw
- [ ] It stays 10 s and waits while the pointer or focus is on it
- [ ] Its line shows the time left

### 8.5 Saved, and the budget

Status: **change**. Built in [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). First used by: page. Today: `src/managed/editing/save-status.tsx`.
States: saved, saving, not saved, near the limit.
Arrives: --t-fast --ease-standard: the fill follows typing. Leaves: none.
Words: Save.

- [ ] Saving is said once, in the bar, in words
- [ ] A page's size in the definition language is a dimension with its limit
- [ ] Near the limit it says what to move out

**Sheet 9 People** ([copy](editor-parts/09-people.html))

### 9.1 The face

Status: **keep**. Built in [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). First used by: table. Today: `src/managed/person-face.tsx`, `src/managed/person-face-stack.tsx`, `src/managed/person-face-parts.ts`.
States: the states of DG-664.
Arrives: as DG-664: the ring draws once in 480 ms. Leaves: at once.

- [ ] No shared part draws a person in another way
- [ ] The person-surfaces test covers every shared part that shows a person

### 9.2 Comment mark and card

Status: **keep**. Built in [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md). First used by: page. Today: `src/comments/marks/comment-chip.tsx`, `src/comments/marks/comment-mark.tsx`.
States: open, resolved, several close together, thread open.
Keys: Enter or Space opens the thread.
Arrives: --t-base --ease-standard: the card opens from the chip. Leaves: --t-fast --ease-standard.

- [ ] The mark is the one Atlas has; nothing is redrawn
- [ ] It can stand on a page's block and on a record's field

### 9.3 Record of changes

Status: **change**. Built in [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). First used by: page. Today: `src/managed/history-panel.tsx`.
States: a change, a change that can be taken back, the current one.
Keys: Enter on a row opens what changed.
Arrives: --t-slow --ease-standard: a new row slides in. Leaves: none.
Words: Take back, Restore, Publish.

- [ ] A row says who, what, how far it reached and the way back
- [ ] Who is drawn by PersonFace, an assistant as an assistant
- [ ] The same row serves a document's history and a site's changes

### 9.4 Request card

Status: **change**. Built in [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md). First used by: table. Today: `src/managed/proposals.tsx`, `src/reviews/proposal-entry.tsx`, `src/managed/inbox.ts`.
States: waits for you, allowed, declined, taken back.
Keys: Enter allows only when the accent button has focus.
Arrives: --t-base --ease-standard. Leaves: --t-slow --ease-standard: the card folds to one line.
Words: Take back.

- [ ] It says who asks, what exactly, who gains, and that it can be taken back
- [ ] It looks the same in the inbox and at the place it concerns
- [ ] The one who asked can take the request back

### 9.5 Publish check

Status: **change**. Built in [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). First used by: page. Today: `src/managed/publish-folder-dialog.tsx`, `src/managed/publish-to-public.tsx`, `src/managed/publish-steps.tsx`, `src/managed/tables/publish-table.tsx`.
States: ready, with a warning, blocked by a broken reference.
Keys: Esc cancels.
Arrives: --t-slow --ease-standard: the dialog rises; lines appear 60 ms apart. Leaves: --t-fast --ease-standard.
Words: Publish, Cancel, Take back.

- [ ] It says what changed, who sees it, what is not ready, and the way back
- [ ] A warning never blocks; only a broken reference does
- [ ] Its buttons read Cancel and Publish

**Sheet 10 Find and get around** ([copy](editor-parts/10-find.html))

### 10.1 Asset picker

Status: **change**. Built in [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md). First used by: document. Today: `src/managed/reference-picker/reference-picker-dialog.tsx`, `src/catalog/image-picker.tsx`, `src/managed/tables/table-cell-link-picker.tsx`.
States: searching, a row chosen, nothing found.
Keys: Up and Down move; Enter adds.
Arrives: --t-fast --ease-standard: the preview cross-fades. Leaves: --t-fast --ease-standard.
Words: Add, Cancel.

- [ ] Picking anything from Atlas is one dialog
- [ ] A result shows where it lives and its version
- [ ] The chosen one is drawn before it is added
- [ ] Its button reads Add

### 10.2 Find and replace

Status: **keep**. Built in [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md). First used by: document. Today: `src/shell/find-marks/find-bar.tsx`.
States: closed, finding, replacing.
Keys: F3 goes to the next finding, Shift+F3 to the previous; Esc clears the marks.
Arrives: --t-base --ease-standard: drops 6 px. Leaves: --t-fast --ease-standard.

- [ ] One bar at the top right of the content in every editor
- [ ] The current match differs from the others by more than colour

### 10.3 Strip and outline

Status: **keep**. Built in [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md). First used by: document. Today: `src/story-editor/filmstrip.tsx`, `src/managed/document-web/web-outline-rail.tsx`, `src/story-studio/studio-outline.tsx`.
States: a part current.
Keys: Up and Down move between parts.
Arrives: --t-base --ease-standard: the tick slides. Leaves: none.
Words: Add.

- [ ] The current part carries corners or the tick
- [ ] Adding between two parts is the add point of 4.1

### 10.4 Walk-through

Status: **keep**. Built in [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). First used by: page. Today: `src/chart/chart-walkthrough.tsx`.
States: a step, skipped for good.
Keys: Esc skips.
Arrives: --t-slow --ease-standard: the note travels along its tick line. Leaves: --t-fast --ease-standard.

- [ ] It points at the real part and never dims the screen
- [ ] Skip ends it for good

### 10.5 Drop from outside

Status: **keep**. Built in [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md). First used by: document. Today: `src/document-editor/`, `src/whiteboard/`.
States: nothing held, a file held over it.
Arrives: at once. Leaves: --t-fast --ease-standard.
Words: Add.

- [ ] A file shows the same landing place as a moved block
- [ ] Words say what will happen

### 10.6 Crop

Status: **keep**. Built in [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md). First used by: document. Today: `src/whiteboard/board-crop-picture.tsx`, `src/whiteboard/picture-crop.ts`, `src/document-editor/views/image-view.tsx`.
States: free, a fixed ratio.
Keys: Enter applies; Esc gives the old crop back.
Arrives: --t-slow --ease-standard: the frame eases to a chosen ratio. Leaves: none.
Words: Done, Cancel.

- [ ] What is cut away is hatched, not darkened
- [ ] The size stands under the frame


## 8. The order

Six roadmap items, allocated on 1 January 2027 ([delivery plan](/Roadmap/plans/2027-01-01-shared-editor-parts-plan.md)). A part is built in exactly one of them; the editors then take it.

| Item | Builds | Needs |
| --- | --- | --- |
| [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md) The ground | The words and their test, the 58 strings, `--ease-land`, the tests of the rules, and eleven parts: bar, undo and tooltip, add point, Add menu, selection, keys, tools and commands, right-click, stamp, toast, the face's test | none |
| [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md) The table editor | Field control, record modal (D80), tabs with a menu, header menu | DG-676 |
| [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md) Documents | Handle, landing line, bubble, edit dialog in place of the Block panel (D79), block states, reference menu, problems, drop | DG-676 |
| [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) Parts for pages | Catalog, source line, budget, record row, publish check, walk-through | DG-676 |
| [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md) Canvases | View switch, tool tray, size and snap, position fields, zoom, docked panel, strip and outline, crop | DG-676, DG-677 |
| [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md) Where people meet | Request card, asset picker, find and replace, the comment mark | DG-676, DG-679 |

Atlas Sites ([DG-648](/Roadmap/DG-648-atlas-sites/item.md)) needs DG-676 to DG-679.

## 9. Tests that hold it

- The existing `scripts/tests/asset-bar.test.mjs` stays; it gains: one stamp and at most one accent control in a bar.
- The existing `scripts/tests/person-surfaces-avatars.test.mjs` gains the shared parts that show a person.
- New, one file per rule: the words (section 4), one accent per surface, no outline button in a shared part, selection without a fill, every part's acts reachable by keyboard.
- Each part's checks in section 7 become its unit tests; a part is done when they pass and its walk step shows it in both themes.

## 10. How this draft is held together

`node planning/Research/RS-52-atlas-sites/outputs/editor-parts/contract/check.mjs`, from the repository's root, checks: 41 parts with unique numbers; each part is on the sheet it names; every file under "Today" exists in this checkout; every motion value is one of the five tokens; every word a part uses is one of the fourteen; no part and no sheet uses a word of the "Never" column (sheet 1 names them on purpose); this document lists every part; every part has at least one check; every part is built in a roadmap item that exists.

## 11. What is open

- **27 strings to confirm on the screen:** 23 "Remove" that look like Delete, 3 "Remove" in the chart editor, and "Cancel test".
- **Keys:** Duplicate in a table, and the editors section 6 did not reach.
- **MCP descriptions:** reworded by the item that builds the parts (D87).
- **Dark theme** of the marks, and the parts on a touch screen, are not drawn.

# Citations

- [Mockups of the shared editor parts](2027-01-01-editor-parts-mockups.md); [shared editor parts plan](2026-12-31-shared-editor-parts.md); [inventory of editor parts in the code](../notes/2027-01-01-editor-parts-inventory.md); [decision record](2026-12-31-sites-decision-record.md), D56, D70 to D72, D77, D79 to D88.
- In the repository: `.claude/rules/ui-controls.md`, `DESIGN.md`, `src/index.css` (the durations, DG-285), `src/motion.ts`, `docs/keyboard.md`, `docs/managed-mcp.md`, `src/shell/asset-bar.tsx`, `scripts/tests/asset-bar.test.mjs`, `scripts/tests/person-surfaces-avatars.test.mjs`.
- [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md), one face for every person.
