---
type: "Research Note"
title: "Atlas editors: inventory of the editor parts in the code"
description: "An inventory on 1 January 2027 of the parts Atlas's in-app editors are made of, read from the code and not from proposals: 584 component files in sixteen areas scanned for thirty kinds of part, and the headers of seventy read. Lists what is already shared and enforced, every small part by what a person does with it (add, move, act on the selection, change settings, select and resize, find, switch view, see the state) for each editor, and where the same act looks or reads differently. Corrects the shared editor parts plan, which had been mapped to three proposals only."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T23:03:44Z"
status: "review"
---

# Atlas editors: inventory of the editor parts in the code

The owner asked on 1 January 2027 whether all components had been found, small ones included, and named the plus for adding a component in documents. They had not. The [shared editor parts](../outputs/2026-12-31-shared-editor-parts.md) mapped the Sites prototype to the proposals of RS-46, RS-47 and RS-49 and never opened the editors themselves. This note does.

## 1. How it was read

- 886 component files (`.tsx` without tests) are in `src/`. 584 of them, in sixteen areas that hold the editors and what they share, were scanned by a script for thirty kinds of part (by file name and by what the file uses). The header comments of seventy files were read.
- Not read: the 302 files outside those areas (Home, the story player, Settings, the explorer and others), parts drawn only by a style sheet, and the running app. A pattern scan finds a part by its name or its library component; a part built in an unusual way can be missed.
- **Not found:** a plus on a line between two blocks of a document. The document editor adds through the Insert menu of its bar, `/` and `@`; a line is drawn between blocks while one is dragged. A plus between things exists on the story's route map ("+" between columns) and after the last column of a table. If the plus in documents is on a branch or a screen not in this checkout, it is missing here.

## 2. Already shared, and held by a test or a rule

| Part | Where | Since |
| --- | --- | --- |
| The one bar of every asset view (location, state, views, actions) | `shell/asset-bar.tsx`; a test fails when a view draws its own | DG-454 |
| The dialog shell: four sizes, one header and footer | `shell/dialog-shell.tsx` | DG-188 |
| The dialog for a block that is edited in a dialog (figure, chart) | `document-editor/block-editor-shell.tsx` | DG-195 |
| The docked panel with tabs (the library's inspector panel) | `panes/panel-chrome.ts`, `document-editor/block-panel-dock.tsx`; used by the Block panel and the story panel | DG-193, DG-225 |
| The reference picker: search, tree, preview | `managed/reference-picker/` | DG-160 |
| The right-click menu's look | `interaction/context-menu.tsx`, as the item and folder menus | DG-187, DG-206 |
| One string for a control's name and its tooltip | `shell/with-tooltip.tsx` | |
| Save status in words, the conflict banner | `managed/editing/save-status.tsx` | |
| Problems on the Done button | `shell/edit-problems.tsx` | |
| The zoom box (fit, minus, per cent, plus) | `whiteboard/zoom-control.tsx`, the diagrams' look | DG-534 |
| The story's one insertion model for every entry point | `story-studio/studio-chooser.tsx` | DG-293 |

The plan of 31 December called the asset bar "used by some editors". That was wrong: it is enforced.

## 3. The small parts, by what a person does

### 3.1 Add something

| Editor | How |
| --- | --- |
| Document | The Insert menu in the bar, with a gallery of previews; `/` at a word start opens the same choices; `@` opens references; a picture by paste or drop; Insert, Block… opens a dialog |
| Slides | The Insert menu (text, picture, each element of the design, diagram, box) into the selected region; a slide from the filmstrip's menu |
| Story | One chooser, opened from the outline's Insert, a card's "Add after", the empty map, the bar, and "+" between two columns of the route map |
| Whiteboard | The tool row (sticky, text, shape, connector, pen); a drop with a dashed outline of what would land; "Paste here" |
| Table | A plus after the last column's header; "New view" as an icon after the tabs; "Condition" in the filter |
| Chart | "Add a card", "Add a step", "Add a table column" as buttons in the inspector |
| Diagram | In the source; the right-click menu edits and deletes. Not read further |
| Sites prototype | A plus between sections, a plus in a section, a catalog in a dialog |

### 3.2 Move something

| Editor | How |
| --- | --- |
| Document | A grip beside the block; the pointer drags it and a line shows the boundary it will land on; Alt and arrow keys; Move up and Move down in the block's menu |
| Slides | Drag a box with snap lines (one per axis, 8 pixels); four number fields for x, y, width and height; a grip or "Move earlier" and "Move later" in the build list |
| Story | Drag a card on the map; Alt and arrow keys in the outline |
| Whiteboard | Drag, with rulers and snap guides |
| Table | Move in the column's menu; drag in the grid and on the board |
| Sites prototype | A grip, Alt and arrow keys, the command menu |

### 3.3 Act on the selected thing

| Editor | Where the actions are |
| --- | --- |
| Document | A "…" menu on the block's handle: Edit, Turn into, Duplicate, Move up, Move down, Copy anchor link, Delete. A bubble over selected text. Reached by Tab from the text |
| Slides | A bubble over an embed, and the same controls in the panel |
| Diagram | The right-click menu: Edit…, Delete…, Edit diagram…, Mark an area… |
| Whiteboard | A bar at the selection |
| Table | The menu of a column's header; the menu of a tab, also by right-click, Shift+F10 and the Menu key |
| Chart | A toolbar beside the selected part of the chart |
| Story | A card's menu and the outline's |
| Sites prototype | A toolbar above the block and the command menu |

### 3.4 Change its settings

| Editor | Where | Kind |
| --- | --- | --- |
| Document, a block | The Block panel, docked at the right, up to three tabs | docked panel |
| Document, a figure or a chart | The block editor's dialog | dialog |
| Document source, an embed | The embed inspector beside the source | docked panel |
| Slides | The story panel, docked at the right, three tabs | docked panel |
| Chart | The inspector, which follows the selection | docked panel |
| Whiteboard | The properties of the selection | not read closely |
| Table, a row | The opened row slides over the grid from the side | slide-over |
| Table, a column | A card from the column's header | card |
| Diagram, an element | The element's Edit modal | dialog |
| Sites prototype, a block | A dialog; no side panel (D13) | dialog |
| Sites prototype, a record | A modal (D45) | dialog |

### 3.5 Select, resize, find, switch, zoom

| Part | Where it exists |
| --- | --- |
| A handle on the boundary between two columns | Document |
| Snap lines; rulers | Slides; whiteboard |
| A rectangle dragged over an area | Diagram ("Mark an area…") |
| Editing on the drawing itself | Chart (a layer over the chart), slides (text in place) |
| Crop of a picture | Document, whiteboard |
| Find and replace under the bar | Document; the source editor's own find; "Find" in the table's tools |
| Views in the centre of the bar | Document (segmented), chart (words), diagram (lenses); a table's views are tabs |
| Filmstrip, outline, tree | Slides; story; whiteboard |
| Walk-through controls | Whiteboard, chart |
| Markers for an empty line and a page break | Document |

### 3.6 See the state

| Part | Where |
| --- | --- |
| Saving and Saved in words | The managed editor; again, separately, in the table's footer |
| Problems | On the Done button of the bar; a checks button (chart); a validation tab (slides) |
| Undo and Redo | The bar (document); "bare icons left of Done" (chart); one stack for a story; a table's own |
| A toast | Six files of the table editor; four files in all the other areas scanned |
| Error, loading and skeleton from the library | The design editors, the table, reviews; hardly used in the document, slide and chart editors |

## 4. Where the same thing looks or reads differently

1. **Settings are changed in four ways**: a docked panel (document block, slides, chart, whiteboard, embed), a dialog (diagram element, figure, chart block), a slide-over (table row), a card (table column). The same kind of block, a hero or a pricing table, would be edited in a docked panel in a document and in a dialog on a page. D78 ("one dialog in every editor, no side panel anywhere") was decided without this list: it means rebuilding five shipped surfaces.
2. **A record has two faces**: the table editor opens a row as a slide-over from the side; a page opens it as a modal (D45) whose layout is designed on the canvas (D47).
3. **Adding has five shapes**: a menu in the bar, a typed trigger, a plus at the place, a tool, a button in a panel.
4. **The menu of the selected thing is in four places**: a handle beside it, the right-click, a header, a toolbar.
5. **Words.** Counted on controls: "Insert" in documents, slides and the story (4 each); "Add" in the story (23), the table (17), the chart (12) and the whiteboard (12); "New" in the design editors (41). "Delete" and "Remove" both: chart 3 and 9, whiteboard 2 and 6, story 12 and 7, document 5 and 4. "Done", "Close" and "Finish" all occur. Going back is "Undo", "Restore" (history, 9), "Take back" (tables) and "Withdraw".
6. **Saved** is said in two places with two implementations.

## 5. What this adds to the shared set

Beside the seven parts of the plan, the shared set needs these, each of which exists once or more today:

| Part | Take it from |
| --- | --- |
| Insert point: a plus at the place a thing will go | Table (after the last column), story map (between columns), Sites (between sections) |
| Insert menu with typed trigger | Document (`/`, `@`, the Insert gallery), slides, the story's chooser |
| Handle with grip and menu, and the line that shows where a thing lands | Document |
| Bubble over a selection | Document, slides |
| Selection frame, resize handle, snap lines, rulers | Slides, whiteboard, document columns |
| Zoom box | Whiteboard and diagram |
| Filmstrip and outline | Slides, story, whiteboard |
| Tabs that carry a menu | Table |
| Find and replace under the bar | Document |
| Number fields for position and size | Slides |
| Crop, paste, upload, drop outline | Document, whiteboard |
| Walk-through controls | Whiteboard, chart |

One vocabulary is needed before any of them is drawn: one word each for adding, removing, leaving, going back.

## 6. What the owner decided

On 1 January 2027, for findings 1 and 2 of section 4: a block is edited in the one shared dialog in documents and on pages, and editors that draw on a canvas keep their docked panel (D79); a record has one view, the modal, also in the table editor (D80). The vocabulary is open.

# Citations

- The scan: 584 files in `src/document-editor`, `src/managed/authoring`, `src/editor`, `src/interaction`, `src/nodes`, `src/edges`, `src/panes`, `src/story-studio`, `src/story-editor`, `src/whiteboard`, `src/whiteboard-study`, `src/chart`, `src/managed/charts`, `src/managed/tables`, `src/managed/figures`, `src/design`, `src/shell`, `src/comments`, `src/history`, `src/reviews`, `src/managed/reference-picker` and the files directly in `src/managed`.
- Headers read, among them: `document-editor/block-handle.tsx`, `slash-menu.tsx`, `block-panel.tsx`, `block-editor-shell.tsx`, `engine/pointer-move.ts`; `story-editor/insert-menu.tsx`, `story-panel.tsx`, `snap-lines.tsx`; `story-studio/studio-chooser.tsx`; `managed/story-page-edit.tsx`; `whiteboard/editor/tool-row.tsx`, `whiteboard/zoom-control.tsx`; `managed/tables/table-add-column.tsx`, `table-row-panel.tsx`, `table-strip.tsx`; `chart/chart-editor-inspector.tsx`, `chart-editor-toolbar.tsx`; `interaction/element-edit-modal.tsx`, `context-menu.tsx`; `shell/asset-bar.tsx`, `dialog-shell.tsx`.
- [Shared editor parts](../outputs/2026-12-31-shared-editor-parts.md); [decision record](../outputs/2026-12-31-sites-decision-record.md), D13, D45, D47, D70, D78; [RS-46](/Research/RS-46-shared-editor-shell/topic.md), [RS-47](/Research/RS-47-ui-states-feedback-undo/topic.md), [RS-49](/Research/RS-49-navigation-shared-surfaces/topic.md).
