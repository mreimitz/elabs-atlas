# Atlas keyboard map

Atlas has one keyboard listener for the whole shell. It lives in `src/shell/keymap.ts`. The
Settings modal shows the same list, read from `SHORTCUTS` in that file. When a shortcut
changes, update the code, and this page will then need updating to match.

`Mod` means ⌘ on macOS and Ctrl on Windows and Linux.

| Keys                  | Second binding                                                                                                                                      | What it does                                                                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E`                   |                                                                                                                                                     | Edit / Done: slide the editor in or out                                                                                                                                                       |
| `P`                   |                                                                                                                                                     | Present the diagram                                                                                                                                                                           |
| `L`                   |                                                                                                                                                     | Switch between the technical and visual lens (Full and Compact on a sequence diagram)                                                                                                         |
| `Mod` `K`             |                                                                                                                                                     | Search Atlas: find diagrams, documents, stories and comments by title and content, jump back in, run an action                                                                                |
| `Mod` `W`             | `Alt` `W`                                                                                                                                           | Close the diagram tab                                                                                                                                                                         |
| `Mod` `Shift` `]`     | `Alt` `Shift` `]`                                                                                                                                   | Next tab                                                                                                                                                                                      |
| `Mod` `Shift` `[`     | `Alt` `Shift` `[`                                                                                                                                   | Previous tab                                                                                                                                                                                  |
| `←`                   | Back: the previous build of this scene first, then the place seen before this one; after coming up out of a detour, the previous scene of the route |
| `Esc`                 |                                                                                                                                                     | Back out one layer: close the open menu or dialog, then clear a search's marks, then the inspector, then leave edit mode (asks first when a change could not be saved), then leave presenting |
| `Mod` `B`             |                                                                                                                                                     | Show or hide the sidebar                                                                                                                                                                      |
| `Mod` `Shift` `E`     |                                                                                                                                                     | Open or close the file explorer (hosted Atlas)                                                                                                                                                |
| `/`                   |                                                                                                                                                     | Open the command palette (in the file explorer: focus its search)                                                                                                                             |
| `Alt` `←` `→`         |                                                                                                                                                     | Move the focused sequence participant, or marketecture tile or region, one place (edit mode; `↑` `↓` in a column region)                                                                      |
| `Alt` `Shift` `←` `→` |                                                                                                                                                     | Shrink or grow the focused marketecture tile or region against its neighbour (edit mode; `↑` `↓` in a column region)                                                                          |
| `Alt` `←` `→`         |                                                                                                                                                     | Slide the focused process step 16 px across its lane (edit mode; `↑` `↓` in a left-to-right process)                                                                                          |
| `Esc`                 |                                                                                                                                                     | While dragging a process step: put it back, nothing is written                                                                                                                                |
| `Alt` `←` `→`         |                                                                                                                                                     | Move the focused tree card one place among its siblings (edit mode; `↑` `↓` in a left-to-right tree, any arrow in a radial one)                                                               |
| `C`                   |                                                                                                                                                     | Comment mode on a hosted diagram: the next click, or `Enter` on a focused element, opens a comment there (`Esc` leaves it)                                                                    |
| `Shift` `C`           |                                                                                                                                                     | Comment on the focused or selected element of a hosted diagram                                                                                                                                |
| `Mod` `Alt` `M`       |                                                                                                                                                     | Comment on the selected text of a hosted document, in Edit and View mode                                                                                                                      |
| `Mod` `Z`             |                                                                                                                                                     | Undo (edit mode)                                                                                                                                                                              |
| `Mod` `Shift` `Z`     |                                                                                                                                                     | Redo (edit mode)                                                                                                                                                                              |

## Search Atlas

`Mod` `K` or `/` opens the search anywhere outside a text field; typing in the sidebar's search
field or Home's opens it too, with the typed text. With an empty question it lists Recent and
Actions; `>` lists the actions only; any other text asks the server and lists ranked results
under kind tabs with counts, with the selected result previewed beside the list. `Mod` `K` inside
the open search selects the question.

| Keys            | What it does                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------- |
| `↑` `↓`         | Move the selection through the rows, wrapping at the ends                                         |
| `Alt` `↑` `↓`   | Step through the matching parts of the selected result (the preview's Contents)                   |
| `Enter`         | Open the selected result where its match is (the document for a title match) and close the search |
| `Shift` `Enter` | Open the selected result in a tab of its own and keep the search open to choose the next          |
| `Mod` `Enter`   | Open the selected diagram, document or component in edit mode                                     |
| `Esc`           | Clear the question first; with it empty, close the search; what was beneath it stays as it was    |

After a result opens where its match is, the asset shows the question's words marked and a
find bar at the top right of its pane: "n of m", previous, next and clear. An Open tab result
gets the same marks the first time its tab is shown.

| Keys         | What it does                                                                       |
| ------------ | ---------------------------------------------------------------------------------- |
| `F3`         | The next finding                                                                   |
| `Shift` `F3` | The previous finding                                                               |
| `Esc`        | Clear the marks (after any layer opened over them, below); the first edit does too |

## Escape backs out one layer

`Esc` closes exactly one layer, the topmost, and nothing beneath it. From the top:

1. An open menu, dropdown list, popover or dialog (a confirmation, Access, New folder, the
   explorer itself). It closes wherever focus is, focus goes back to the control that opened it,
   and nothing beneath it reacts to the same key: a dialog open over a document in edit mode
   closes and edit mode stays; a dialog open over the explorer closes and the explorer stays.
   In the explorer, the Details panel beside a selected item comes first: `Esc` closes it
   (it comes back with the next item selected or the next time the explorer opens) and focus
   returns to the selected row; the next `Esc` clears the selection, the next closes the
   explorer.
   The chart editor, with a change not yet applied, asks first (as Cancel and its close button
   do): Keep editing, or `Esc` on the question, returns to the field that had focus with the
   change kept; Discard changes closes it. A chart just inserted and never applied is removed
   again.
2. A document's picture editing, when it is on: `Esc` ends it, and the inspector and edit mode
   stay.
3. A search's marks (the find bar): `Esc` clears them, as the find bar's clear does. A layer
   opened after the landing (a panel, picture editing) closes first. On a story, the reader's
   open map and the story board's selected scene come first, and only with no marks left does
   `Esc` go back to the story page. (A story shows no search marks yet, so on a story this applies once it does.)
4. The inspector, when it is open.
5. Edit mode. `Esc` leaves it as Done does: nothing changed, it leaves at once; a save still on
   its way is sent now and `Esc` leaves quietly once it is stored. Only a change that could not
   be saved (the save failed, a conflict holds it, or the text cannot be saved) asks first: Keep
   editing stays; Leave returns to view mode and keeps the change as the draft, so the next Edit
   shows it again. Nothing is discarded.
   On a whiteboard's canvas or Outline, `Esc` puts down the gesture, the tool and then the
   selection, and never leaves edit mode; Done does.
6. Presenting (the presentation view owns its own `Esc`).

A story that is playing, a drilled-into view and a document's picture editing also wait for any
open menu, list, popover or dialog to close first; while one is open, picture editing ignores
every key (Delete and the arrows too). A story's arrow keys and `Mod` `Shift` `]` / `[` (next or
previous tab) wait only for a dialog, menu or list, not for a node's details card resting under
the pointer. A menu, list or popover that closes
takes no clicks while it leaves, fades for at most 120 ms, and does not fade at all after a
keyboard dismissal or with reduced motion: a click where the list was reaches what is beneath.
The code is `src/shell/layer-stack.ts`.

## The sidebar and the file explorer

Hosted Atlas has a file explorer: a large modal over the app. The top row stays above it (the
sidebar's header and the tab strip); below that it covers everything, the sidebar included, with
the dimmed app showing around it. Its tree sits where the sidebar was, at the sidebar's width.
`Mod` `Shift` `E` opens and closes it, as does the Explorer button in the sidebar's header. Like
the other shortcuts it does nothing inside a text field, a menu or a dialog (the explorer itself
excepted). Its close button (×), a click on the dimmed margin, choosing a tab, going to another
page (a link, Back) or opening a document closes it, and the sidebar shows at the tree's width.

`Esc` closes the explorer, unless something inside it takes the key first: an open menu or
dialog closes, a text field (a rename, the search) keeps it, and in the browser the first `Esc`
clears the selection and the next closes the explorer. Focus moves into the explorer when it
opens and stays there: `Tab` and `Shift` `Tab` cycle through it, and the sidebar's header and the
tab strip above stay for the pointer only. Closing hands focus back to the Explorer button (or,
after a tab or a link, to the tab on screen). Dialogs opened from the explorer (rename, move,
delete, access, new) open above it and hand focus back into it.

**The sash.** The edge between the sidebar and the page is a separator you can reach with
`Tab`. `←` and `→` move it 16 px (the sidebar stays between 240 px and half the window, at least
360 px), `Home` collapses the sidebar to its icon rail, and `End` makes it its widest. Dragged
with a pointer, the edge follows it: below 240 px the icon rail shows, and letting go keeps
what is shown. The sash only resizes; it never opens the explorer. Every page load starts the
sidebar at 280 px.

The explorer's tree column has its own resize handle, and the divider between the browser and
the details is a separator too: the arrow keys move both.

**The browser.** Tiles and rows are one `role="grid"` with one tab stop (the selected item,
else the one focused last, else the first). Inside it:

| Keys                  | What it does                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------- |
| `←` `→` `↑` `↓`       | Move between items. In the grid they move in two dimensions; in the list `↑` `↓` move by row. |
| `Home` `End`          | The first or last item                                                                        |
| `Enter`               | Open the item: a folder becomes the current folder, a document opens in its tab               |
| `F2`                  | Rename the item (a dialog asks first)                                                         |
| `Delete`              | Move the item to the trash (a dialog asks first)                                              |
| `Backspace`           | Go to the parent folder (out of a catalog vendor, back to the Catalog folder)                 |
| `Esc`                 | Clear the selection                                                                           |
| `Shift` `F10`, `Menu` | Open the item's menu (or the background menu when no item is focused); a right-click does too |

After a delete, focus moves to the next item (else the previous one); after Rename or Cancel it
returns to the item.

**Tab order.** The explorer's tab order is its page order: the header's close button (×), the
tree (search and the library tree) and its sash, then the toolbar (the
path, New, the view and panel switches), then the browser, then the details panel (with its
divider before it); after the details `Tab` goes back to the close button. On a phone the order is the
close button, the toolbar (Folders, New, Details, the path), then the browser; the tree and the
details open in sheets, which take focus while open and hand it back to the button that opened
them.

On a phone the explorer is a single column and always shows the list. Long-pressing an item
opens its menu, as a right-click does elsewhere.

## Zone and group frames

Zone and group backgrounds are passive in view mode, canvas-only previews, presenting and
the lens: clicking their background or label does not select them, and keyboard navigation
skips their frames. Their explicit expand/collapse buttons remain available outside
canvas-only previews. Nodes and connections inside a zone keep their normal interactions.

In Edit mode an architecture zone is active by its header band only: clicking the header
selects the zone (and its YAML), dragging the header moves it with its children, `Tab`
reaches it, and while it is selected its corner and edge handles resize it. The zone's body
stays passive, so the nodes inside remain the click targets. A drag writes the zone's
`position:`; a resize writes its `size:` (both under `layout: manual`; under `layout: auto`
the first gesture asks to switch). Zones of an expanded diagram reference stay passive in
every mode: their geometry is not authored in the open text.

## Hosted Atlas

A hosted (managed) diagram opens in the same document page, top bar and tabs as a workspace
file, so every shortcut above works on it: `E` for Edit and Done, `L` for the lens, `P` to
present, and so on. A diagram the person may not edit (a catalog entry, or editing paused)
stays in view mode: `E` does nothing and the bar says why.

While a hosted diagram the person may edit is shown, `Mod` `S` saves it at once instead of
waiting for the autosave pause. It works inside the YAML editor too, and in the browser it
replaces the "Save page" dialog. This key is bound by the hosted document page
(`src/managed/document-view.tsx`), not by the shell keymap, so the Settings list does not show it.

Comments on a hosted diagram (DG-207) open from the canvas's right-click menu (`Shift` `F10`
or the context-menu key on a focused element): Add comment, Comment on this step while a story
step plays, and Attach comment here while an orphaned comment waits to be re-attached. In the
comment field, `@` opens the list of people and groups to mention: the arrow keys move, `Enter`
or `Tab` picks, `Esc` closes the list only. `Ctrl` `Enter` (`⌘` `Enter` on a Mac) posts; `Esc`
in an empty new-comment field drops it. The Comments panel is an app layer like the Details
panel: `Esc` closes it when nothing is open above it. These keys are bound by the comment
components (`src/comments/`), not by the shell keymap. Two keys are the shell's: `C` turns
comment mode on and off (the next click on a node, flow or zone, or `Enter` on a focused one,
opens a comment there; `Esc` leaves the mode and closes nothing else), and `Shift` `C` opens a
comment on the focused or selected element. So the keyboard path is `C`, `Tab` to an element,
`Enter`; or `Tab` to it and `Shift` `C`.

Comments on a hosted document (DG-208) use `Mod` `Alt` `M` (`⌘` `⌥` `M` on a Mac, `Ctrl` `Alt`
`M` elsewhere) on a text selection: it opens the comment field on the selected passage, in Edit
and View mode alike, for anyone who may comment. Documents have no comment mode and no `Shift`
`C`: in the editor `Shift` `C` types a capital C. The key is bound by the document's editor and
reading view (`src/document-editor/engine/comment-marks.ts`), not by the shell keymap, and is
read from the physical key, since `⌥` changes the typed character on a Mac. Checked for clashes
on 2026-10-27: the visual editor (Milkdown binds `Mod` `Alt` `0` to `8`, `C` and `X`, not `M`),
the YAML editor (Monaco's tab-focus key is `Ctrl` `M`, or `Ctrl` `Shift` `M` on a Mac) and this
keymap have none. Outside Atlas: macOS names `⌘` `⌥` `M` "Minimize all" in an app's Window
menu, and Firefox uses it for Responsive Design Mode; the hosted browser proof covers Chromium
only. On Windows layouts where `AltGr` (`Ctrl` `Alt`) `M` types a character (German `µ`), that
character cannot be typed over a selection, since the comment field opens instead.

## Visual document editor

In a document's visual editor, `Alt` `F10` moves the focus from the text to its toolbar: to the
bubble when one shows over the selection (or over the column grid or table the caret is in),
else to the top bar. The arrow keys move along the toolbar, `Enter` or `Space` runs a tool, and
`Esc` gives the text the focus back with the selection as it was. Bold keeps its own key, `Mod`
`B`, which writes what the bubble's B writes. `Mod` `K` in the text opens the link popover on
the selected words or the link under the caret, as the Link tool does (the shell's palette never
takes a key typed into text). `Alt` `F10`, `Mod` `K` and `Esc` are bound by the editor
(`src/document-editor/visual-editor.tsx`), not by the shell keymap.

## Whiteboard editor

While a whiteboard is edited (DG-534), its canvas binds these keys whenever it has focus.
They are listed in `SHORTCUTS` (`src/shell/keymap.ts`) with a `whiteboard-` ID. The editor canvas handles them while it has focus. An Outline entry handles `Shift` `Enter` while that entry has focus. A key the canvas
uses never reaches the shell; `E`, `P`, `L` and `/` keep their shell meaning, and `Esc` with
nothing to cancel, no tool on and nothing selected backs out to the shell's next layer. While an
object's text is being typed, every key is the text's: no tool letter acts, and `Esc` (or `Mod`
`Enter`) leaves the text with the object still selected, as one undo step. `Mod` `Z` and `Mod`
`Shift` `Z` undo and redo on the board (the rows at the top).

A creation tool makes one object and hands back the Select tool. A click places the object at
its default size, centred on the pointer; a drag draws its box. A double-click on empty canvas
adds a sticky note with the caret in it.

Without a pointer, `Enter` places the tool's object. A sticky note, a text and a shape go to the
middle of the visible canvas at their default size, 16 units further right and down for as long
as another object has that corner. A frame goes around the selection, else to the middle, and
takes in what the same box drawn with the pointer would. A connector runs from the first selected
object to the second; with one object selected it starts there and runs right to a free point;
otherwise it is a free line in the middle. `F2` types the selected object's text whatever the
tool. To pick objects in an order of your own, open the Outline panel: `Enter` on an entry selects
that object and goes to the canvas, `Shift` `Enter` adds it to the selection or takes it out and
stays on the entry. An entry of a locked object only shows its lock.

Drawing with the Pen and erasing with the Eraser (DG-535) need a pointer. Without one, a stroke is
an object like any other: `Tab` selects it, the arrow keys move it, `Delete` removes it, and "Line
style…" in its menu (`Shift` `F10`) sets its brush, width and color and turns it into a line or a
shape with "Smart assist". With Smart assist on in the ink bar, resting at the end of a stroke shows
the line or shape it would become; letting go takes it, and one undo gives the stroke back.

"Add Atlas asset" is in the tool row and in the board's menu (`Shift` `F10` with nothing
selected); what is chosen goes to the middle of the visible canvas. While one story is selected,
`Tab` goes to its "Choose scene…" button first and from there to the next object; `Shift` `Tab`
and `Esc` go back to the story. An object that `Tab` selects outside the view is brought into it.

`G` opens the Layout menu (DG-538): a frame, or a grid, a bento grid, a card or a card grid, placed
like any other object. While a layout is selected, `Enter` goes into its first cell, the arrow keys
go from cell to cell and `Esc` goes back to the layout. In a cell, `Tab` selects its content and
`Delete` removes that content, never the cell. `Enter` in an empty cell opens what can be added
there, and `N`, `T` or `R` followed by `Enter`, or `Mod` `V`, put the new object into it. An arrow
key moves the content inside its cell; once its middle is outside, it has left the cell. `Delete`
on the layout itself asks whether its content stays on the board.

The board's menu (DG-536) also has "Paste", "Paste as stickies", a sticky note, a text, the shapes, a
frame and "Image", whose submenu has "From file…". The arrow keys move in it, `→` opens a submenu and
`←` closes it, `Enter` chooses and `Esc` goes back to the canvas. What is chosen goes to where the menu
was opened with the pointer, else to the middle of the visible canvas.

`Mod` `V` places an image or text from the clipboard at the last pointer position on the canvas, else
in the middle. Text becomes one text object with its tabs and line breaks, and so do the cells of a
spreadsheet; an image wins over any other text beside it. `Mod` `Shift` `V` makes sticky notes of the
text, one for each line or table cell: they show pale where they will be, `Enter` places them and
`Esc` cancels, and `Tab` goes to the "Cancel" and "Place" buttons. In an open text a paste stays with
the text. While an image could not be added and nothing is selected, `Tab` goes to its "Try again" and
"Remove" buttons first and from there to the first object; `Esc`, and `Shift` `Tab` on the first
button, go back to the canvas.

`Mod` `C`, or "Copy" in an object's menu (DG-542), copies the selection to paste on this board or
another one. `Mod` `V` on a board then places the copies as one undo step, at the pointer or in the
middle, with new IDs; connectors between copied objects stay connected. A reference the person
pasting cannot open, and a picture that could not be copied, stay out; a note over the board says
how many things were not copied, and "Details" says what. On a board that is only viewed, the paste
is refused in words and nothing is written.

| Keys                          | Second binding | What it does                                                                                                                                  |
| ----------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `V`                           |                | The Select tool                                                                                                                               |
| `H`                           |                | The Hand tool, to pan                                                                                                                         |
| `N`                           |                | The Sticky tool (a click places a note, a drag draws it)                                                                                      |
| `T`                           |                | The Text tool                                                                                                                                 |
| `R`                           |                | The Shape tool, with the shape picked last                                                                                                    |
| `C`                           |                | The Connector tool (drawn from or to a shape, it binds to it)                                                                                 |
| `F`                           |                | The Frame tool (drawn around objects, it takes them in)                                                                                       |
| `G`                           |                | Open the Layout menu (frame, grid, bento grid, cards)                                                                                         |
| `D`                           |                | The Pen tool (it stays on after a stroke)                                                                                                     |
| `X`                           |                | The Eraser tool (it takes whole strokes)                                                                                                      |
| `Shift` `D`                   |                | With the Pen tool on, the next brush                                                                                                          |
| `1` `2` `3` `4`               |                | With the Pen tool on, a width of 1, 3, 6 or 12                                                                                                |
| `Space`                       |                | Hold for the Hand while another tool is on                                                                                                    |
| `Enter`                       |                | With a creation tool on, place its object (a frame around the selection, a connector between the two selected objects)                        |
| `Enter`                       | `F2`           | With the Select tool, type the selected object's text, open the selected Atlas asset or go into the selected layout (a double-click does too) |
| `←` `→` `↑` `↓`               |                | With a cell of a layout selected, go to the next cell                                                                                         |
| `←` `→` `↑` `↓`               |                | Move the selection 8 units (with Shift, 1)                                                                                                    |
| `Mod` `←` `→` `↑` `↓`         |                | Resize the selection from its bottom-right corner by 8 units (with Shift, 1)                                                                  |
| `Alt`                         |                | Hold to turn off snapping during a move, resize or drawing drag                                                                               |
| `Alt` `Shift` `←` `→` `↑` `↓` |                | Add a connected shape in the arrow's direction                                                                                                |
| `Alt` `Shift` `T`             |                | Open the Tidy selection preview                                                                                                               |
| `Mod` `A`                     |                | Select everything that is not locked                                                                                                          |
| `Tab`                         | `Shift` `Tab`  | Select the next or the previous object                                                                                                        |
| `Shift` `Enter`               |                | On an Outline entry, add the object to the selection or take it out (Shift+click does too)                                                    |
| `Esc`                         |                | Cancel a drag, then go back to the Select tool, then clear the selection                                                                      |
| `Mod` `D`                     |                | Duplicate the selection, 16 units to the side                                                                                                 |
| `Mod` `C`                     |                | Copy the selection, to paste on this board or another                                                                                         |
| `Mod` `V`                     |                | Place an image or text from the clipboard at the pointer, else in the middle                                                                  |
| `Mod` `Shift` `V`             |                | Preview the clipboard's text as sticky notes (Enter places them, Esc cancels)                                                                 |
| `Delete`                      | `Backspace`    | Delete the selection                                                                                                                          |
| `Mod` `G`                     |                | Group the selection                                                                                                                           |
| `Mod` `Shift` `G`             |                | Ungroup the selected groups                                                                                                                   |
| `]`                           |                | Bring the selection forward                                                                                                                   |
| `[`                           |                | Send the selection backward                                                                                                                   |
| `Mod` `]`                     |                | Bring the selection to the front                                                                                                              |
| `Mod` `[`                     |                | Send the selection to the back                                                                                                                |
| `Mod` `0`                     |                | Zoom to fit the board                                                                                                                         |
| `Mod` `1`                     |                | Zoom to 100 %                                                                                                                                 |
| `Mod` `+`                     |                | Zoom in                                                                                                                                       |
| `Mod` `-`                     |                | Zoom out                                                                                                                                      |
| `Shift` `F10`                 | `Menu`         | Open the menu of the selection, else of the board                                                                                             |

## Stories

A story (DG-289) has its own keys, read by the story player rather than the shell keymap. The
keys come from `STORY_KEYS` and `operationForKey` in `src/story-player/navigation.ts`; the
player decides who owns the focus (`src/story-player/chrome/story-keys.ts`). Each control on
the story's control strip names its key in its tooltip (no key chips, `.claude/rules/ui-controls.md`),
and every key has a control, so nothing needs the keyboard. Present and Explore use the same keys.

| Keys         | What it does                                                                                                                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `→`, `Space` | Continue (Next on the pad): the next build, the next scene, or at the end of a detour back to the scene it hangs from; the pad's tooltip says which                                                                                                                                                                       |
| `←`          | Back: the previous build of this scene first, then the place seen before this one                                                                                                                                                                                                                                         |
| `↓`          | Explore (Down on the pad): enter this scene's first detour; inside a detour with one of its own, go deeper; otherwise go on to the next detour (an unavailable detour opens, its title withheld)                                                                                                                          |
| `↑`          | Return (Up on the pad): from a detour to the scene's previous detour, or from the first one back to the scene, as it was                                                                                                                                                                                                  |
| `J`          | Jump: follow this scene's link to another scene (the first one, when it has several); it leaves the route and does not come back                                                                                                                                                                                          |
| `M`          | Map: open or close the story map                                                                                                                                                                                                                                                                                          |
| `Home`       | Story overview                                                                                                                                                                                                                                                                                                            |
| `Esc`        | Leave a frame (a demo or other external page) and give the focus back to the strip, or close the map. Then clear a search's marks (the find bar; a story shows none yet). Otherwise, in the reader, back to the story page (the bar's back arrow); an open menu, popover or dialog, a field or a focused diagram keeps it |

A story runs in two directions (DG-412). Left and right run along the route, builds first.
Down and up go into the detours of the current scene and back out. The pad under the scene
shows the same moves: Back, Up over Down, Next, and a link icon before them when the scene has
a link. A direction that does not exist here is dimmed, and its tooltip says so. Down sits on a
gray plate when a detour is waiting, and its tooltip names the detour.

- **The arrow keys always move the story**, also while a diagram, an illustration or a
  document scene has the focus. In the reader so do `M` (the story's flow), `S` (presenter
  view) and `E` (edit this scene). Every other key stays with that scene. Story keys stop
  completely while a text field, media controls (a video) or an external frame owns the focus:
  those keep their own keys. A focused strip button keeps `Space` and `Enter` for itself.
- **In a document scene** with the focus inside the excerpt, the arrow keys move the story too;
  the mouse wheel, touch and `Page Up`/`Page Down` still scroll the excerpt.
- **An external frame may swallow `Esc`.** So a frame scene always shows a "Leave frame"
  control on the strip, which comes before the scene in the tab order: `Shift` `Tab` or a click
  always gets out.
- **A deep link** (`#story/<story>/<scene>`) opens the scene on its own: there is no Back and no
  Return, and the strip offers "Story overview" and "Start the main route" instead.
- **Reduced motion** (the system setting, or Atlas's own motion setting): every key goes to the
  same place, and the scene changes at once instead of fading in. Nothing on the page animates
  while it loads either.
- **A strip menu** (Explore with several detours, or More on a phone) hands the focus back to
  its button when it closes, without opening that button's tooltip, so the next `Esc` still
  closes the map or goes back.
- **On a phone** the strip shows Continue, Return and Map; the other controls are under More.
- **At the end of a detour** `→` goes back to the scene the detour hangs from, so one clicker
  button is enough to get back on the route; `↑` goes back at any point.
- **A detour that continues onto the route** (its own Next leads to a stop of the route)
  rejoins the route there: on that stop `↑` has nowhere to go and `→` goes on along the route.
- **Keys pressed quickly** while a scene is still coming in each wait their turn and are read
  at the place the key before them reached: `→` then `↓` at once enters the next scene's
  detour (DG-442).
- **A focused diagram node** in a story keeps none of the arrows: they move the story, not the
  focus between nodes. In a diagram outside a story, the arrows still move between nodes.
- **A slide moves the way the step goes**: along the route it comes in from the right (back:
  from the left); into a detour it pushes up from below, out of one down from above. The
  audience window plays the same.

### Present

Every new presentation has its own audience window connection. Two presenters can present the
same story independently, including in the same browser: navigation, blanking, pointers and
ending affect only their own audience. Reloading the presenter or audience keeps that pairing;
use **Open audience window** from the presenter to reopen its audience. Audience windows run
in the same browser; use a projector or screen share to show them to others.

On desktop, two edges resize the presenter (DG-439): the hairline between the scene and the
notes column, and the top edge of the story map under the scene. Drag an edge, or Tab to it
and use its arrow keys (`Home` and `End` go to its limits). While an edge has focus, it keeps the
arrow keys, `Space` and `Enter`; letters and a clicker's `Page Down` and `Page Up` still work. The sizes start where the scene fills
its area; double-click an edge to fit it again. This browser remembers the sizes you choose
for your next presentation; they never change the audience view. Phone layouts keep their
compact arrangement without these edges.

Present (DG-291) uses the keys above in the presenter view, except `M` and `Home`, and adds
these. They come from `PRESENT_KEYS` in `src/story-player/present/present-keys.ts` and follow
the same focus rules: nothing fires in the search field, a dialog or a frame, and a native scene
(a diagram) passes on only the four arrow keys.

- `PageDown` and `PageUp`: advance and go back, as `→` and `←` do. Remote clickers send these
  keys (some send `→` and `←`, which work too).
- `B`: Show the waiting screen and pause media. Navigate privately while it stays visible;
  press `B` again or choose **Resume presentation** to reveal the prepared scene. The active
  button is red, and an overlay over the presenter's current slide says "Audience is seeing
  the waiting screen." When no audience window is open, the overlay says so instead.
- `N`: move the focus to the notes of the scene, so they can be scrolled.
- `S`: Search the story's scenes. Only the presenter sees the search; the audience moves when
  you choose "Show to audience". While waiting, **Prepare slide** selects privately until you
  resume. `Esc` closes the search and does nothing else.
- In the audience window the same keys are sent to the presenter, which takes the step; the
  audience window never moves by itself.
- Hold the **right mouse button** over the current slide to point for the audience; move the
  mouse to move the highlight. Release to clear it. The pointer follows the slide in both
  windows, including when their sizes differ. It also clears when you leave the window,
  change the slide or build, show the waiting screen, or end the presentation. This gesture only
  applies to the current slide; previews and the story lane keep their usual behavior.
  Pointer motion is temporary and is never saved to the story.

### Story studio

The story studio (DG-293) edits a story's structure. Its outline is a tree: the default route
first, then the scenes off it, each opening to its scenes. The outline's keys come from
`src/story-studio/studio-outline.tsx` and the studio's own from `src/story-studio/story-studio.tsx`.
Each row also has a menu (the `…` button) that lists the same actions with their keys, so
nothing needs the keyboard. A move or a delete shows a preview first: Confirm makes the change,
Cancel or `Esc` drops it, and either way the focus goes back to the row (after a delete, to the
row in its place).

| Keys                                           | What it does                                                               |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| `↑`, `↓`, `Home`, `End`                        | Move between rows                                                          |
| `→`, `←`                                       | Open or close a group or section; move to its first row, or up             |
| `Enter`, `Space`                               | Select the scene and frame its card on the map                             |
| `Alt` `↑` / `Alt` `↓` (Mac: `⌥` `↑` / `⌥` `↓`) | Move the stop earlier or later on the route (with a preview)               |
| `F2`, or double-click                          | Rename the scene in place; `Enter` keeps it, `Esc` drops it                |
| `Delete`, `Backspace`                          | Delete the scene (with a preview)                                          |
| `Ctrl` `Enter` (Mac: `⌘` `Enter`), `Insert`    | Add a scene after this one                                                 |
| `Shift` `F10`, `Menu`                          | Open the row's menu                                                        |
| `Ctrl` `Z` (Mac: `⌘` `Z`)                      | Undo the last change in the studio                                         |
| `Ctrl` `Shift` `Z`, `Ctrl` `Y` (Mac: `⌘` …)    | Redo                                                                       |
| `Esc`                                          | Close the innermost thing: the preview, then the panel, then the selection |

- A **read-only** story (no edit right, or viewed read only) keeps the navigation keys; an
  editing key says "Read only — you can view this story" and changes nothing, and the menu's
  actions are shown but locked.
- **On a phone** the outline is where the story is edited; the map is read-only there.

The map's keys come from `src/story-studio/studio-map.tsx`. The cards and connections are one
Tab stop; the arrow keys move between them.

| Keys                              | What it does                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| `↑`, `↓`, `←`, `→`, `Home`, `End` | Move the focus between the cards and connections                                     |
| `Enter`                           | On a selected card, open it                                                          |
| Arrow keys on a selected card     | Move the card; the new place is saved when the key is let go (not in read-only mode) |
| `Enter`, `Space` on a card's port | Start a connection from that port                                                    |
| `↑`, `↓`, `←`, `→`, `Home`, `End` | While connecting: choose the target card                                             |
| `Enter`, `Space`                  | While connecting: connect to the focused card                                        |
| `Esc`                             | While connecting: cancel; otherwise close the note about a refused drop              |

- `Insert` stays for keyboards that have it; `Ctrl` / `⌘` `Enter` works on every keyboard,
  including a Mac's.

### Edit, Slides

In Edit, on the Slides surface, the keys change scene as in a slide editor (DG-381). They come
from `src/story-editor/scene-keys.ts` and work while the focus is on the slides, the story panel
beside them, or the page itself. The Previous and Next buttons under the slide do the same.

| Keys            | What it does                                                                     |
| --------------- | -------------------------------------------------------------------------------- |
| `Page Down`     | The next scene, also while a box is selected                                     |
| `Page Up`       | The previous scene, also while a box is selected                                 |
| `Home`, `End`   | The first or the last scene                                                      |
| `→`, `↓`        | The next scene, while nothing on the slide is selected                           |
| `←`, `↑`        | The previous scene, while nothing on the slide is selected                       |
| Arrows on a box | Move the selected box (`Shift`: a larger step); `Esc` clears the selection first |

- **Typing never changes scene.** A slot being edited, a text field (the Notes field among them)
  and the source editor keep every key, `Page Down` and `Page Up` included.
- **Controls with arrows of their own keep them**: the panel's tabs, menus, the beat slider and
  the panel's resize edge. `Page Down` and `Page Up` still change scene from a control that does
  not use them itself, such as the resize edge; the tabs and the beat slider use them (the first
  or last tab, a larger step), so there they do not change scene.
- **The story panel's edge.** Docked beside the slides, the panel's left edge is a separator you
  can reach with `Tab`. `←` widens the panel and `→` narrows it by 16 px, `Home` makes it its
  narrowest (its starting width) and `End` its widest (half the window). Dragged with a pointer,
  the edge follows it and letting go keeps the width. The width is yours, kept in this browser
  across scenes and reloads.
- Holding a key down moves one scene, not one per repeat.
- **The wheel over the slide changes scene too**, one scene per gesture, while nothing on the
  slide is selected: one notch of a mouse wheel, or one swipe on a trackpad with the glide that
  follows it, moves one scene (down or right the next, up or left the previous). A pause of a
  fifth of a second ends the gesture. `Ctrl` or `Cmd` with the wheel, and a pinch, stay the
  browser's zoom; over a slot being edited, the source editor, or a live figure (which zooms with
  the wheel) the wheel stays theirs. It comes from `src/story-editor/scene-wheel.ts`.

## When shortcuts are ignored

- **Inside a text field.** Nothing fires while focus is in the YAML editor (Monaco), an input,
  a textarea, a select or anything editable. This includes `Mod` `K`, because Monaco uses it
  to start a two-key chord.
- **Inside menus and dialogs.** Single letters are left alone inside a menu, a listbox or a
  dialog, so typing to jump to an item still works there.
- **Where arrows already do something.** `←` and `→` are left alone on the canvas (they move
  the selected node), in tab strips, radio groups, toolbars, sliders and menus.
- **Key repeat.** Holding a key down does not repeat the action.

## Alt and an arrow key on the canvas

On Windows and Linux, `Alt` `←` and `Alt` `→` are the browser's Back and Forward. The canvas
takes `Alt` + an arrow key only where it moves a card: in edit mode, on a focused card of a tree,
marketecture, sequence or process diagram. There every `Alt` + arrow belongs to the card, even
one that moves nothing (off the card's axis, a card already first or last, a held key), so trying
to move a card never takes you off the page. Under auto layout the first press asks "Switch to
manual layout?" once; while that question is open, the held key's repeats belong to it and ask
nothing more.

A held key stays the canvas's once the canvas has taken it. After the canvas takes an `Alt` +
arrow (on a card as above, or inside a layout question), the repeats of that same key while `Alt`
is down (without `Ctrl` or `Cmd`) are taken too, wherever they land: on the question as it closes
after you answer it, on the page, or on the workspace before focus returns to the card. This lasts
until you let go of the arrow key, press any other key afresh (pressing `Shift`, `Alt`, `Ctrl` or
`Cmd` alone does not end it), or the browser window loses focus. Only
repeats are taken this way, never a new press, so a key-up the system swallows (a key released
while `Cmd` is held on a Mac) cannot catch your next `Option` + arrow. A key the canvas never took
is never taken: a single press, or a held key that started anywhere else (holding `Option` `↓` to
scroll on a Mac, for example), stays the browser's.

`Alt` `←` and `Alt` `→` (Back and Forward) inside a layout question ("Switch to manual layout?"
or "Switch to auto layout?") are the canvas's for every kind of diagram, so they never go Back
while the question is waiting. `Alt` `↑` and `Alt` `↓` there stay the browser's, so `Option` `↑` /
`↓` still scroll the question. On architecture diagrams, moving a selected node with `Alt` + arrow
asks that question when you let go. Every other confirmation (moving a file to the trash, closing
unsaved work, restoring a version, …) leaves `Alt` + arrow to the browser.

Everywhere else the browser keeps the key: view mode, presenting, while the lens is switching or
the visual lens is showing, the live view, a drill-down, the published viewer, and architecture
and ERD diagrams. (In edit mode an arrow key on a selected architecture node, with or without
`Alt`, still moves the node, as it always has.) A text field inside a card (the same fields the shortcuts above ignore) and a
widget with its own `Alt` + arrow keys (a combobox, list box, slider, menu or menu button) keep
the key too. The rule lives in `src/interaction/card-keys.ts`.

## Why some actions have an Alt / ⌥ binding

Chromium-based browsers act on `Mod` `W` themselves: they close the browser tab. They act on
`Mod` `Shift` `[` / `]` too, switching browser tabs. All of this happens before the page sees
the key, and the page cannot stop it with `preventDefault`. So each of those three actions
also answers to `Alt` / ⌥ with the same key. The browser leaves those combinations to the
page. Where the browser does pass the `Mod` combination through (Safari, a pinned app window),
both bindings work.
