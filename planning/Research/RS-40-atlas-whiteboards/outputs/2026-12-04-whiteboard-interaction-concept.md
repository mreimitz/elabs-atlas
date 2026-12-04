---
type: "Research Output"
title: "Atlas Whiteboard interaction concept"
description: "The authoring and reader experience for drawing, writing, organizing, referencing Atlas assets, and presenting a spatial walkthrough."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-04T23:07:56Z"
status: "review"
---

# Atlas Whiteboard interaction concept

## The job

A board starts as a place to think and becomes a place to explain. A consultant can sketch
two versions of a system, collect decisions on stickies, place the authoritative diagram
beside the sketch, and arrange the result for a review. A colleague can explore it alone or
follow the same guided route as part of a Story.

The owner chose prepared boards with Atlas sharing and review, readable asset tiles with an
explicit **Open asset** action, a basic pen in the first release, and full editing on desktop
and tablet. Phone users can read, explore and present. The product and permission model
are covered in the [Whiteboard concept](./2026-12-04-whiteboard-concept.md). The [media and
precision concept](./2026-12-04-whiteboard-media-and-precision.md) expands the standard object
set and defines resize behavior, image ingestion, themed colors, the grid and placed guides.

## Research findings and design choices

| Pattern found in published product documentation | Whiteboard design |
| --- | --- |
| One-shot placement tools make it easy to switch back to manipulation. Continuous ink tools stay ready for the next stroke. | Keep Pen, Eraser and Hand active. Text, Sticky, Shape, Connector, Frame and Asset return to Select when placed. Show the active tool in the dock and in the cursor when a pointer is available. |
| Short notes can grow to fit text. Resizing width is a separate action. | Start typing immediately after placement. Wrap at the chosen width and grow in height. Give longer content its own Text tool. |
| Invisible groups, visible sections and ordered presentations solve different problems. | Use a Group for moving items together, a Frame for a named area with membership, and a Step for what the audience visits. |
| Bound connectors maintain relationships as items move. | Show a clear attach target during authoring. Offer From and To pickers for keyboard and click-only use. |
| A linear outline helps people find information on a spatial board. | Keep Outline and Canvas selection synchronized, with search and a fit action for each row. |
| Dragging and tiny handles exclude users even when keyboard alternatives exist. | Provide click-to-place, Move here, size fields and reorder buttons. Use space around controls and larger touch targets in tablet editing. |

Reviewed sources and screenshots containing identifiable product names belong in ignored
local evidence. The findings above are documentation-based. They inform the proposals
below and the tasks to try in a usability study.

## 1. Where things go

```text
Atlas workspace     Projects / Migration review       All changes saved   Share   Present
─────────────────────────────────────────────────────────────────────────────────────────
Select  Hand │ Sticky  Text  Shape  Connector  Pen  Layout │ + Image  + Atlas asset   Undo
───────────────────────────────────────────────────────────────┬─────────────────────────
                                                               │ Outline │ Walkthrough
   ┌─ Current architecture ──────┐    ┌─ Cutover ─────────┐     │
   │ [Atlas diagram preview]     │    │ [Rollback if…]   │     │ ▾ Current architecture
   │ [Traffic enters here] ──────────▶│ [Atlas runbook]  │     │    Diagram
   └─────────────────────────────┘    └──────────────────┘     │    Traffic enters here
                                                               │ ▾ Cutover
                               Fit selection · −  75%  +      │    Rollback if…
                                                               │    Runbook excerpt
```

The workspace Explorer, header, title, sharing and review actions use the Atlas shell.
The horizontal tool row sits at the top of the canvas on desktop, works even when the
right panel is closed, and keeps **+ Image** and **+ Atlas asset** visible. Less-used variants
sit under the tool they belong to. **Pen** offers Eraser and stroke choices. **Shape** offers
the common shape presets. The canvas uses the existing dot ground and navigation controls. Show the
minimap on a wide canvas when content extends beyond the viewport.

The right panel switches between **Outline** and **Walkthrough**. Outline has board search,
named frames and expandable groups, and lists unframed items at the board level. On-board
search finds authored text and currently authorized tile titles. Activating a row selects
and centers the item. A compact context bar near a selection offers the actions
that fit it, such as Edit text, Color, Group, Frame selection, or Open asset. Put size and
position fields and secondary actions under **Properties**. Display the context bar above or
beside the selection where it fits, with a consistent entry in the Outline when it cannot.

In **Properties**, **Line style** offers **Follow board**, **Clean** and **Sketch**
with samples. A mixed selection can apply an override or reset to the board style
in one command. **Board settings** previews changes to the default on all followers.
The [line style concept](2026-12-05-whiteboard-line-styles.md) defines the authored
strokes and borders affected by each control.

**Layout** opens a small preset menu in the tool row and on right-click. It includes
the existing Frame tool and the arrangement options below.

An empty board opens in Select with two actions beside the canvas center, **Add a sticky**
and **Add Atlas asset**. The prompts leave once content exists. The same tools remain directly
available from the tool row. A blank board can also be read or shared with its empty state.

An icon rail gives a wide screen more uninterrupted vertical space. A top row fits Atlas's
existing canvas layout and keeps tool groups in the same order as the tablet dock. Start with
the top row. On tablet, move those tools to a bottom dock and open panels as dismissible
drawers so the canvas still has room for two-handed gestures.

## 2. Navigate and select

- **Camera.** Hand or Space-drag pans with a pointer. On a tablet, two fingers pan or pinch.
  Zoom buttons, a percentage menu, **Fit board**, **Fit selection**, and **Overview** let
  someone recover their orientation without gestures. Fit board uses the occupied bounds.
  Overview returns to the author's saved opening view, or fits content until one is saved.
  Camera changes stay out of edit history unless the author chooses **Set as overview**.
- **Selection.** A click selects the topmost item. Ctrl-click, Cmd-click on Mac,
  or Shift-click toggles an item in the selection. Reserve Ctrl with the primary
  button for selection on the canvas. The secondary button opens the context menu,
  and active text fields keep the browser's text menu. With Select
  active, drag a rectangle from empty canvas in any direction. It selects objects
  fully enclosed within the current scope. Hold the same modifier to add the enclosed
  objects to what is already selected. The rectangle previews the affected objects and
  count. Escape during the drag restores the starting selection. Click empty canvas
  to clear. Keep unopened groups together and allow selection of their members inside
  the group. Mirror selected objects in the Outline, where keyboard and pointer users can
  reach objects that are obscured or outside the viewport.
- **Select versus edit.** Enter or double-click edits a selected text-bearing item. On
  tablet, select then tap **Edit text**, also available by double-tap. Clicking a preview
  selects the tile. Use **Open asset** to navigate. A press in text starts caret placement
  after editing begins. Dragging the selected item's border still moves it.
- **Transform.** Objects move directly with the pointer or nudge with arrow keys when the
  canvas selection owns focus. Larger nudges use Shift. Resize handles and Properties
  share the same allowed dimensions. Guides appear as edges and centers align. Align,
  Distribute when three or more items qualify, Move forward, Send backward, Lock, Duplicate
  and Delete live under the selection menu. Show the number of eligible items for a bulk
  action when locked or incompatible items are selected.
- **Recover.** Escape cancels an active placement or gesture, exits text editing with
  completed typing intact, then clears selection on a subsequent press. Undo restores one
  completed movement, stroke, placement or batch action at a time. A canceled drag restores
  the exact starting state. An empty new text item disappears on blur and has no saved
  revision. The board preserves the camera while an edit and its inverse are applied.

## 3. Draw and write

| Tool | Create | Edit and recover |
| --- | --- | --- |
| **Sticky** | Choose Sticky and click or tap to place. The caret starts immediately. A named color and compact default width provide a quick starting point for ideas or decisions. | Width is adjustable. Height grows as text wraps. Enter starts a new line. Keep a practical default font size. Color, text and size can be edited separately. The Outline reads the note's text independently of color. |
| **Text** | Place on the canvas for a heading, label or short written note. Click-drag for a specific width or use a readable default. | Offer heading, body and caption styles with simple emphasis, list and safe-link controls. Changing width reflows text. Use the formatting controls only with an active text field or text selection. |
| **Shape** | Choose a common shape such as Rectangle, Circle or Diamond. Tap for the default size or drag to set bounds. Constrain proportions with a modifier on desktop or a setting in Properties. | Set fill and stroke from a small palette, or select no fill. Enter adds a centered label. Resize changes geometry and reflows the label. |
| **Connector** | Drag from a visible connection handle or click two endpoints. Each endpoint can bind to an eligible item or use a board location. Straight and elbow lines cover notes and simple flows. | Bound ends follow their items. Select a connector to change its label, route type, direction or ends. If one endpoint item is deleted, keep the other binding and preserve the deleted end's last position for quick reconnect. Undo restores the binding. |
| **Pen** | Select Pen and draw with mouse, stylus or touch. A stroke appears under the pointer while drawing and is one editable item on release. Choose a brush, width and theme-aware color. Pen stays selected for the next stroke. | Select and move a completed stroke. Eraser previews and removes whole ink strokes on contact. One erase gesture is one undo action. Shapes, text, assets and frames keep their normal Delete action. |
| **Image** | Drop image files, paste an image, choose a file, or import a copy from a public image link. | Position and resize before upload completes. Fit or crop while retaining the original. |
| **Frame** | Draw a named area or use **Frame selection**. A frame can start empty. | Select the titled border to move or resize the frame. Click inside to edit the content. The membership rules below determine which items move with it. |

For writing several ideas in a row, offer **Add another sticky** in the note toolbar. It
finishes the current edit, places a new note alongside it with the same style, and starts
typing there. Keep the first note available for editing through the normal Select tool.

**Add connected item** appears for eligible shapes and stickies. Choose a direction and
create a shape or sticky beside the selected object with a bound connector. Place keyboard
focus in the new label so typing can begin immediately. Item creation and the connection
are one undoable action.

Use shape and line tools to create structured drawing with keyboard or simple taps. Freehand
ink depends on a gesture path. Add an optional accessible label when the stroke communicates
meaning, such as a handwritten question or a circle around a decision. Presenters can express
the same information as a note or step caption.

Give drawing and text a clear focus boundary. Canvas shortcuts pause while someone is typing
or interacting with an Atlas picker. Support input composition for accented and non-Latin
text. Maintain text selection when the formatting bar is used. Prefer standard browser
clipboard controls in text fields. On the canvas, text pastes as a Text object, an image
pastes as a managed attachment, an eligible Atlas URL offers a tile, and items copied
within the board paste as items. The media concept specifies mixed clipboard content and
external image-link import.

**Pen controls.** Selecting Pen brings up a small toolbar with Pencil, Fine pen,
Brush, Marker and Highlighter. Pencil is narrow and pressure-sensitive. Fine pen has
a steady round width. Brush tapers and varies strongly with pressure. Marker is broad
and opaque, and Highlighter remains translucent. Offer named palette colors with
light and dark values, width presets, and precise width in board units. Remember the
settings for each brush and retain the style of each stroke through undo and export.

**Smart assist.** Offer one switch in the pen controls, off by default in the study.
With it off, retain freehand geometry. With it on, soften small wobbles while
preserving corners. For a straight line or circle, pause at the end while the pointer
is down to preview a fit. Release to accept or keep drawing to dismiss the fit.
Keep ambiguous strokes freehand. Preserve original samples so **Keep freehand** can
restore an accepted stroke. Keep the outline library, shape fitting and grid snapping
independent.

On tablet, a pen draws only with the Pen tool active. A finger pans in Hand and works with the
active creation tool in other modes. Two-finger navigation takes priority over an unfinished
touch gesture. Cancel any uncommitted stroke or shape cleanly on interruption. Test stylus
and touch contention on a real tablet before promising pressure sensitivity or palm rejection.

### Quick actions on the canvas

Right-click empty canvas to open the Atlas context menu at the pointer. Put **Paste**
and **Paste as stickies** first, then **Sticky note**, **Text**, **Shape**, **Layout**,
**Add Atlas asset** and **Image**. Shape and Image open the same choices as their
toolbar controls. Sticky note and Text open for typing immediately. The toolbar
remains the discoverable path for first use and tools that stay active, such as Pen.

- Capture the insertion point in board coordinates when the menu opens. A picker,
  upload or clipboard prompt uses that location even if the camera changes. Opening
  or canceling a canvas menu preserves the current selection. A successful insertion
  selects the new items and can be undone in one action.
- Right-click an object to see actions for that object or its active selection.
  For example, offer Edit or Add connected item for a sticky, Open asset for a
  reference, and Group or Tidy selection for a compatible selection. Preserve a
  multiple selection when the clicked object belongs to it. A text editor keeps its
  ordinary text menu and paste behavior.
- Open the same menu with Shift+F10 or the Context Menu key on a focused item or the
  canvas. When only the canvas has focus, anchor at the viewport center. On tablet,
  test long press without movement in Select. Cancel it on movement, a second
  contact or an active drawing gesture. Retain the visible tools as a tap-only path.
- Read the clipboard only after choosing Paste. Menu paste and native paste use
  the same content rules. If a browser blocks menu paste, focus a paste target with
  instructions for the device's Paste action and keep the captured position. Cancel
  and unsupported content leave the board intact. Paste as stickies opens the existing
  board conversion flow with the same anchor and one undoable batch.

## 4. Place assets where they belong

**Add Atlas asset → Find → Choose a preview → Place**.

Drag an asset from the left Explorer tree directly onto the canvas. Show its tile
footprint at the pointer and highlight a frame or empty layout cell that will receive
it. A drop creates a reference and selects the new tile. The original asset stays
in its folder. Use the same default preview and placement command as the picker.
Offer **Change preview** after placement and keep the picker as the keyboard and
tap-only route. If a cell is occupied, keep its contents and show another eligible
target. The canvas accepts readable, referenceable assets and declines folders and
the current board. Recheck board write access and source eligibility at commit.

1. Open the shared Atlas reference picker from toolbar, canvas menu or Replace asset.
   Carry the board identity and eligible kinds into the existing governed reference
   lookup. Reuse Recent, search, folder navigation and kind controls as appropriate
   to the picker mode. Return focus to the invoking surface on cancel. An eligible
   pasted Atlas link can use the same preview choice.
2. Choose a tile representation appropriate to the asset. A diagram can use its technical
   view or illustration. A document can show a heading or a bounded excerpt. An image shows
   its picture and description. Stories show a cover and title. Boards, projects, products
   and other eligible types can show compact cards when a richer preview is unavailable.
3. Place at the captured position when the picker was opened from the canvas menu.
   From the toolbar, show a preview under the pointer, or place it at the viewport
   center by clicking **Place here** or pressing Enter. With a frame active in the
   Outline, toolbar placement starts inside that frame. Leave the new tile selected
   and announce its type and title. Press Escape to cancel before committing placement.
4. Resize or move the tile like other board objects. A title and kind label remain legible
   when zooming out. Preview content loads in place as available space grows. A read action
   can show a larger authorized preview with accessible text. **Open asset** opens the source
   in Atlas and leaves the board camera available when the user returns.
5. **Change preview** keeps the tile position, frame membership and links to the tile.
   **Replace asset** confirms the proposed new source while preserving the placement identity.
   **Remove from board** removes the placement and leaves the source asset in its folder.
   Multiple placements can use different views of the same source.

For loading and temporary failures, keep the tile footprint and show **Loading preview**
or **Try again**. For restricted or missing sources, use **Asset unavailable** and omit
derived content. Board editors can move, remove or replace that placement. The board's own
notes remain visible according to its permissions. Sharing, review and export follow the
[revision and permissions concept](./2026-12-04-whiteboard-concept.md#reference-and-walkthrough-rules).

## 5. Group, frame and arrange

| Structure | How to make it | What moves or changes |
| --- | --- | --- |
| **Selection** | Click individual items or box-select. | Temporary. Align or move the items once. Click outside to release. |
| **Group** | Select two or more eligible items at the same board or frame level and choose **Group**. | Items move, scale, lock and duplicate together. The group draws an outline while selected and has a name in the Outline. Enter the group with Enter or its Outline disclosure, then select an individual member. Ungroup keeps item positions and links. |
| **Frame** | Draw a visible rectangle, or choose **Frame selection**. Give it a title. | Moving the titled border carries its assigned members. Resizing changes the boundary and keeps item size and position. **Fit frame to content** expands or contracts the boundary. Remove frame releases the items in place. |
| **Layout** | Choose a preset from the toolbar or canvas menu. | Keeps assigned items in cells. Moving the container carries them, and resizing recalculates their boxes. |
| **Walkthrough step** | In Walkthrough, add the selected object, layout, group or frame, or draw an area. | Controls the presentation's view and captions. Reorder or remove a step without altering the board layout. |

A single kind of container would give authors fewer commands. It would tie together the
purposes of moving items as a unit, making a visible region and deciding what to present.
The recommended model gives each purpose a visible action. For example, an author can group
a sticky and a diagram inside a **Current architecture** frame and present the frame general
view first, then a close-up of that group.

**Membership is predictable.** Frame selection captures the selected items. Drawing a frame
around existing items offers **Add contained items** for fully enclosed, unassigned items.
New objects placed inside one clear frame join it. Existing items keep their membership when
dragged. **Move to frame** in the selection menu, or a drop on a named Outline frame row,
changes membership. Show the prospective frame name before it is changed. If the frame shrinks
or a member is dragged outside, keep the member visible and offer **Fit frame to content** or
**Remove from frame**. Overlap alone has no membership effect.

The first model supports frames containing items, single-level groups and layouts. Each item
or group belongs to at most one frame. A layout member inherits the layout's frame.
Keep frames at the board level. Use adjacent frame areas to tell more
detailed stories. Present steps can target any area, including across frames. Duplicate a
frame with its members and rewrite internal connector
endpoints to the new copies. Existing walkthrough stops remain attached to the original
objects. For a group, the **Ungroup** and **Delete group and items** actions say what they do.
For a frame, Delete invokes **Remove frame**. Deleting its contents is a separate named action
with the affected item count and walkthrough warning. One Undo restores the prior structure.

**Tidy selection** previews arranging the selected items into a row, column or grid. The
preview shows order, spacing and any items excluded by a lock, incompatible frame
or existing layout cell assignment.
Applying it preserves item size, frame membership, asset references and connector bindings.
Items outside the selection stay in place. Cancel leaves the layout intact. One Undo
restores all moved items together.

For bigger boards, let authors **Select similar** by object kind or note color,
apply common style to eligible members, and lock or unlock a background selection.
Keep these actions in the same selection menu and announce the number of items
eligible for the action. The Outline can find and focus a locked or obscured item.

### Layout containers

| Preset | Initial arrangement | Example |
| --- | --- | --- |
| **Grid** | Equal cells with adjustable columns, rows and gap. | Compare images, diagrams or notes evenly. |
| **Bento grid** | A lead cell and smaller cells using track spans. Start with a few predictable arrangements. | Pair a runbook excerpt with a chart and the sentence that explains it. |
| **Card** | One titled surface with a body that accepts text or a preview. | Write a decision or put a heading over an Atlas asset. |
| **Card grid** | Repeated titled cards in equal columns. Each card keeps its own body and heading when moved. | Compare risks, potential solutions or source assets. |

Use one layout model with named presets and stable cell IDs. Cards share the same
content placement model as plain cells. A first implementation can use one primary item
per cell, with optional heading or caption on cards. Eligible items include editable
text and stickies, images, shapes and governed Atlas asset tiles. Layouts can sit inside
a frame. Defer arbitrary nested layouts until the editor and Story renderer can handle
them predictably.

1. Insert a layout, then choose an empty cell to type or add content. Dragging an
   existing item highlights the destination and previews its size. Offer **Move to
   cell** in the Outline for keyboard and click-only use. Use the shared Atlas picker
   when adding an asset, and the existing paste or image upload flow for media.
2. Keep the cell visibly reserved while a picker or upload is open. If it becomes
   occupied, retain the pending content and offer another cell or canvas placement.
   An occupied cell offers explicit swap or move actions. Existing objects keep their
   IDs, connectors and references when they enter, move within or leave a layout.
3. Show size, gap, padding and applicable track settings in **Properties**. Resize
   within minimum content constraints. Text wraps, images fit by default, and small
   asset tiles can fall back to their title and source action. Before a track change
   would remove a populated cell, show where its content will go. Camera zoom and
   device width preserve the board's authored spatial arrangement.
4. **Remove from layout** releases a child at its visible position. **Remove layout**
   releases all children in place. Layout edits commit together and undo together.
   Layouts, cells and their contents appear in the Outline. Use the same themed
   renderer in edit, read and Story views, with empty insertion controls visible to
   editors. A walkthrough can focus the layout or an individual child and should
   follow it after reflow.

## 6. Go from a board to a guided Story

```text
Walkthrough
────────────────────────────────────
1  Current architecture    Frame
2  Cutover plan             Frame
3  Rollback threshold       Area

+ Add step       Preview walkthrough
────────────────────────────────────
Rollback threshold
Focus     [Change focus] [Show area]
Caption   If lag exceeds the threshold…
Order     [Move up] [Move down]
```

Open **Walkthrough** and choose **Add step**. If a target is selected, preview its fitted view
and suggest its title. Otherwise choose **Draw focus area** or **Use current view**. Let the
author set title and narration, adjust the focus, drag to reorder or use Move up and Move down,
and replay from the selected step. The canvas shows the selected step's boundary in edit mode.
Area steps share the board's position and size controls for precise focus without dragging.
Camera zoom and dwell are optional details outside the main step form.

The reader opens to the saved overview with **Start walkthrough** if steps exist. During
playback, one caption region shows the step and **Previous**, **Next**, and **Explore**.
Explore allows pan and zoom and offers **Return to step**. Fitting a step reserves space
for captions and uses padding so highlights and text stay in view. On phones, the caption and
object details can open in a sheet while the main controls remain reachable.

In Story Studio, add a **Whiteboard** scene. Show its preview and the count of inherited steps.
The Story stage takes over the controls. Enter on the first step, advance through those steps
before continuing the Story, and support reverse navigation and direct step links. A Story
scene with zero board steps uses the board overview. The existing Story audience and
presenter views own synchronization. Reduced motion changes camera fits to immediate jumps.

If a target is moved, fit its current geometry within the chosen revision. If a target is
deleted, show a missing-target state in Walkthrough and offer **Choose another target** or
**Use last area**. Draft preview can use the stored last area during repair. Review surfaces
the unresolved step. If an individual preview becomes unavailable at playback, keep the step
and its authored caption. If the board itself becomes unavailable, use the Story placeholder.

### Show a Whiteboard in a document

From the document's **Insert reference** flow, choose the Whiteboard using the
shared picker. The existing preview pane presents three choices.

1. **Whole board** fits the entire canvas content in one figure. Offer the same
   enlarge and **Open asset** actions as other figures.
2. **Walkthrough excerpt** lists the authored steps by title. Choose one step
   or set a start and end. Preview the chosen scope with the step captions.
   For a board with no steps, leave this choice unavailable and explain why.
3. **Selected area** can follow a named frame or layout, or capture a custom
   rectangle. Offer drag-to-select and exact position and size fields. Preview
   the crop as it will appear in the document. Save a custom crop with the
   embed, so someone editing the document can use it without saving the board.

**Insert** adds the figure at the document cursor. The existing **Edit embed**
action reopens the scope picker. A change only affects that reference. Cancel
returns to the document unchanged. On narrow screens use the existing pick,
configure and confirm sequence so the preview and area selector have room.

### Review and hand off a board

Use the selection menu for **Copy link here**, **Add comment here** and **Used in**.
Return someone who opens a link to the selected target within their authorized
revision. Put unresolved comments in the existing comment panel and jump to
their anchors when selected. A share preview identifies the intended view and
missing source previews without identifying protected assets to unauthorized users.

Use the existing export menu with **Selection** for PNG and explicit **Frames**
or **Walkthrough steps** for PDF. Show the selected page thumbnails and let the
author confirm or change their order. Provide a preview before download at the
same scope, theme and permission context as the final artifact.

### Merge boards into a target

Open **Merge boards** from the target's existing asset menu. Choose the board
to retire and its revision using Atlas search. The preview opens on a side-by-side
comparison with the imported content placed in a clear region of the target.
Reposition that region by dragging or by entering coordinates.

The impact list shows readable references with their proposed new scope and
their status. Distinguish changes that can be saved, changes that need approval
and references that need someone to resolve a conflict. Show how the imported
walkthrough and comment anchors map. Let an author inspect the mapped whole board
scope, a cropped figure and a Story excerpt before preparing changes.

The apply confirmation names the target, source and conditions for retirement.
Progress stays available when the author closes the screen. When all updates
are verified, the source is retired and permitted visitors to its old link
can open the matching place in the target. For recoverable failures, show the
next action and return to the confirmed placement and mapping on retry.
The [merge concept](./2026-12-04-whiteboard-concept.md#merge-boards) defines
the reference, access and history rules.

## 7. Read, save and operate with different inputs

- **Desktop and tablet.** Editing tools and feedback work with a mouse, trackpad, touch,
  keyboard and stylus where supported. Drawers, popovers and the virtual keyboard leave
  the active text or control in view. Side panels can close without changing selection or
  camera. Zoom buttons can be used with one finger. A phone reader starts in a canvas view
  or accessible Outline and keeps Share, Explore and presentation controls reachable.
- **Keyboard and single pointer.** Use a named, arrow-key-operable toolbar and move focus
  among toolbar, canvas, Outline and inspector. Tab can leave the canvas. Offer click-to-place,
  tap-to-select then **Move here**, position and size fields, typed coordinates or object
  selection for connector endpoints, and step reorder buttons. Every core workflow works
  without dragging. Freehand is a supplementary drawing path.
- **Screen reader and themes.** Outline rows announce item type, accessible name, membership,
  and selection. Selecting a row focuses the right item. The ordered list stays available
  regardless of canvas zoom. Announce committed changes, save failures and walkthrough
  steps with concise text. Use the Atlas theme's ground, surface, focus, and typography
  tokens, with contrast for authored note colors in light and dark. At high browser zoom,
  keep the tools and Outline scrollable and usable.
- **Persistence.** A completed manipulation or text edit is one undoable command. Autosave
  follows completed commands and retains local edits through a temporary failure. If another
  author saved first, show a compare and recovery workflow before replacing any state. Save
  status belongs in the header. During read-only or revoked access, remove editing affordances
  and show what actions remain available to that user.

## 8. What the interface study must prove

Use one representative board rather than disconnected samples. The task is to draw the
cutover plan, insert a diagram and runbook, group related notes, frame two areas, and
present three steps inside a Story. Proposed pass criteria follow.

| Task | Observable result |
| --- | --- |
| First minute from a blank board | A person can place a sticky, type a decision and find Add Atlas asset through visible controls. |
| Draw and correct a workflow | Draw several strokes, erase a stroke and undo the erase. Place two shapes and label a connector. Move one shape and see its attached end follow. Repeat with mouse and tablet. |
| Use pen settings and assist | Change brush, color and width, then check earlier strokes keep their style. Draw hand lettering and a short open arc without conversion. With assist on, pause on a rough line and closed circle, see each fit before release, then recover a freehand version. Check theme switch and Story rendering, and exercise pressure and latency on a real stylus. |
| Organize and recover | Group two items, enter and edit one, ungroup, then frame the same items. Moving the frame carries its members. An overlapping unassigned item stays where it sits. Removing the frame retains its contents. |
| Select several objects | Toggle two objects with Ctrl-click or Cmd-click. Draw the rectangle from either direction, with another item partly outside, and compare the result with the Outline. Add to the selection with a modifier, cancel a drag with Escape, then move or group the selected objects as one undoable edit. Verify that using Hand still pans the board. |
| Build a layout | Place an Atlas diagram, an image and editable text in a bento. Resize the layout, move an item to a different cell, then remove the layout and undo. Verify the same references, item IDs and connector endpoints, with no item lost. Repeat insertion using the Outline and compare the rendered arrangement inside a Story. |
| Capture and tidy quickly | Create a six-node flow with Add connected item. Turn ten pasted lines into ten editable stickies and tidy them as an evenly spaced selection. Inspect the preview, cancel once, then apply and undo. Repeat without dragging. |
| Insert from the canvas menu | At two zoom levels, right-click empty canvas, add a sticky, paste text or an image and choose an Atlas asset. Each first item lands at the clicked board point. Deny clipboard access, complete native paste at the same point and undo in one action. Cancel once and verify no board change. Repeat with the keyboard menu and exercise long press on a real tablet. |
| Place governed content | Pick one diagram and one document excerpt, resize and rearrange both, then replace a source while retaining its position and attached arrow. An authorized reader gets the content. Another reader gets a stable placeholder. |
| Drag an asset from Explorer | Drop a diagram on open canvas and a runbook in an empty layout cell. Each creates one reference in the previewed spot. Undo restores the prior board. A drop on an occupied cell leaves both items intact. A tree-to-folder drag still follows the existing move flow. |
| Move from board to Story | Add a frame step, object step and area step, reorder them with buttons, and navigate them in both directions inside one Story scene. Repeat with a board that has zero steps. |
| Reference a board in a document | Insert the same board as a whole board, a single walkthrough step, a two-step excerpt and a custom rectangle. The step preview and inserted figure agree. Resize the document window and verify the rectangle stays at the same board coordinates. Change one scope through figure settings and verify the other embeds retain their choices. |
| Operate without drag | Complete structured drawing, text, asset placement, grouping, frame assignment, step ordering and playback with keyboard alone. Repeat with a click-only pointer path for each drag-based action. |
| Keep the view usable | Check light and dark, keyboard focus and text contrast, zoomed browser chrome, tablet touch and stylus, and phone reading and presentation. Exercise a restricted tile, failed preview, save retry and stale revision conflict. |

The research supports this interaction model as a starting point. The open technical
questions are tactile pen behavior, touch and camera conflicts, legibility of mixed previews,
and focus restoration across editing and presentation. Use those outcomes to select the
canvas engine and tune the layout before production development.

# Citations

- [Atlas design system](../../../../DESIGN.md) for the shared drafting surface, layout,
  controls, focus and theme rules.
- [Existing canvas navigation](../../../../src/chrome/canvas-navigation.tsx),
  [Atlas reference chooser](../../../../src/managed/reference-picker/reference-picker-dialog.tsx),
  [save feedback](../../../../src/managed/editing/save-status.tsx), and
  [Story studio shell](../../../../src/story-studio/story-studio.tsx).
- [Atlas canvas context menu](../../../../src/interaction/context-menu.tsx),
  [shared menu entries](../../../../src/interaction/context-menu-entries.tsx) and
  [document paste handling](../../../../src/interaction/document-targets.ts).
- [Atlas document gallery](../../../../src/managed/blocks/gallery-block.tsx) for
  the shared grid and bento presentation patterns.
- [Document reference preview](../../../../src/managed/reference-picker/pick-preview.tsx)
  and [Story figure step model](../../../../src/managed/figures/story-figure-model.ts).
- [Explorer drag payload and session](../../../../src/managed/drop-move.ts) and
  [sidebar document rows](../../../../src/managed/navigation.tsx).
- [Story Studio selection keys](../../../../src/story-studio/studio-map.tsx) for
  the existing multi-selection convention.
- [Story scene controls and capabilities](../../../../src/story-player/adapter.ts) and the
  [Whiteboard product and permission concept](./2026-12-04-whiteboard-concept.md).
- External tool behavior, accessibility guidance and traceable sources were reviewed on
  2026-12-04. Identifiable source notes are in ignored local evidence.
