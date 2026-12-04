---
type: "Research Output"
title: "Atlas Whiteboard media, objects and precision"
description: "Launch behavior for external image import, clipboard insertion, the standard object set, universal resize, adaptive colors, grids and guides."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-04T23:19:22Z"
status: "review"
---

# Atlas Whiteboard media, objects and precision

## What to get right

The owner requires image drops from outside Atlas, clipboard images and text, standard
drawing objects, resizing for every object, and light and dark colors across the canvas.
The owner also chose to offer explicit import from public image links. These are
first-release criteria alongside board walkthroughs and Story reuse.

Direct user reports show where everyday precision breaks. Some are open issues. Others
are historical reports or requests subsequently addressed in some form. They describe
concrete failure cases to test. Named sources and their status are in ignored local
evidence.

| Reported friction | Atlas response |
| --- | --- |
| Repeated paste attempts, inconsistent screenshot size depending on position, and waiting for upload before resizing. | One clear paste outcome, predictable initial size, immediately movable and resizable placeholders, and visible retry without duplicates. |
| Grid updates left existing layouts visually off-grid. Hidden increments attracted shapes to unexpected positions. | Persist board spacing and origin. Snap to the configured grid. Settings changes leave existing geometry intact. |
| Users asked for ruler guides, exact size fields in ordinary boards, and ruled paper for handwriting. | Board-wide numeric sizing, rulers and reusable guides, with a ruled editing background and an explicit straight-line option. |
| Ink became invisible after a theme change. Palette changes made some notes hard to read. | Pair light and dark colors for every native visual role. Preserve the source pixels inside imported images. |
| Typing and movement slowed on image-heavy and frame-heavy boards. | Reserve stable geometry, load bounded preview renditions, and measure editing responsiveness before release. |

## Bring content onto the board

Show **Add image** alongside **Add Atlas asset**. Add image opens **Choose files** and
**Import from link**. The canvas accepts image drops and native paste. Desktop editors
can drop one file or a batch. Tablet editors have the file chooser and system paste
action on supported browsers. Read and Present leave the board unchanged.

| Input | Expected placement |
| --- | --- |
| Image files from a desktop or another app | Show an outer drop cue and a landing preview. Place the first image at the drop target and the rest in spaced rows, preserving the order supplied by the operating system. Highlight a frame when the drop will add the batch there. |
| Copy Image, a screenshot or an actual clipboard image | Paste a managed image at the last deliberate insertion point on the focused canvas, or the center of the visible area when there is no insertion point. Use the same sizing defaults as file drop. Preserve transparency and source proportions. |
| Plain or formatted text | Paste in an active text editor where one exists. Paste a Text object on the canvas, preserving paragraphs and line breaks. Recognize supported emphasis, lists and safe links from rich input. Offer **Paste as plain text**. |
| Paste as stickies | Choose an explicit conversion from pasted text. Preview one note per nonempty line or populated table cell in reading order. Apply places editable notes as a single batch, with one Undo step. |
| Clipboard with multiple representations | Prefer editable text when the clipboard represents the same selection as meaningful text and an image. Offer **Paste as image** when those bytes are available. Paste a screenshot supplied as image bytes directly. One action inserts one chosen representation. |
| Atlas link or copied board objects | An Atlas link can become a governed asset tile. Within-board object paste preserves supported styles and remaps internal group members and connector endpoints to the copies. |
| A drop or paste containing only a public image URL | Offer **Import image from link** alongside keeping the link. Click Import to fetch and preview a copy once, then place it through the image pipeline. If the website exposes neither usable bytes nor a public image URL, offer **Choose files** or **Paste image**. |

Capture board coordinates at the drop or paste. Scrolling during upload, or after opening
a picker, leaves the item at that captured location. An active text editor keeps ordinary text
paste behavior. If it receives image-only data, offer **Place image beside text** rather than
inserting image markup. External HTML becomes only the supported text formatting and links.
Its embedded resources do not load during paste.

### Image quality and recovery

- Show an insertion marker immediately while reading intrinsic dimensions. Then show
  the placed preview or a stable box with **Uploading**, **Importing** or **Retry**.
  Move, resize, crop or remove the pending item. Completion attaches to that placement
  identity and keeps its latest geometry.
- Compute initial size from oriented source dimensions within a board-unit cap, independent
  of zoom and location. Start the study with a 480 × 360 cap and preserve small source sizes.
  **Original size**, **Fit** and **Crop** let the author choose another result. Cropping
  stores reversible crop geometry. Preserve the original bytes for authorized readers.
- Reuse the managed validation pipeline for PNG, JPEG, WebP and policy-validated SVG.
  Bound uploaded bytes, decoded dimensions, batch size and concurrent uploads. Use preview
  renditions suited to the tile size. Report an unsupported, oversized or failed file
  by name and continue with valid files in the batch. One Undo can remove the batch.
  Retry updates its own slot. Undo or cancel prevents a late upload from reappearing.
- Upload and attachment use current board write authority. Stage validated bytes and
  atomically record their references in a compatible revision. Leave unresolved images
  clearly marked, and keep edits recoverable when a save conflicts or an upload fails.
  Use the existing cleanup model for abandoned uploads. A removed image is still available
  through authorized revisions that previously used it.
- **Import image from link** works on direct, anonymous public HTTPS image URLs. Use
  Atlas's existing managed public fetch policy checks on the destination and all redirects,
  with time, byte and pixel budgets and image content validation. Send no user session
  or credentials to the origin. Once imported, board and Story readers use Atlas's
  privately stored copy. When the link needs sign-in, points to a web page or fails the
  fetch policy, offer the file or clipboard path. Save a source link only as a deliberate
  author action. Asset access and export use the relevant revision's permissions.

## Standard objects and what resize means

The everyday shape menu should include **rectangle, rounded rectangle, circle, ellipse,
diamond, triangle, capsule, parallelogram and cylinder**, with a square preset and named
search or recent shapes. These cover system blocks, labels, decisions, starts and ends,
inputs and outputs, and stores. Keep the common options visible without opening a catalog.
Use the same style controls for fill, stroke, line weight and label wherever they apply.
The [line style concept](2026-12-05-whiteboard-line-styles.md) adds Clean and Sketch
treatments for board strokes and borders, with separate solid, dashed and dotted patterns.

Every native object has a meaningful resize action. Show measured size during a gesture
and expose exact fields in **Properties**. Apply validates numeric input in board units.
Keyboard and click-only alternatives use the same transform as the physical handles.

| Object | Resize behavior |
| --- | --- |
| **Sticky and Text** | Side resize wraps text. Auto height grows to fit. The height control adds space and respects the text minimum. A separate **Scale text** action changes font size within readable limits. |
| **Shapes with or without labels** | Edges and corners resize geometry. Labels wrap to the shape's new width. Preserve fixed proportions for circles, squares and a locked ratio. Show the minimum fitting size when a label limits further shrinkage. |
| **Line, arrow and connector** | Endpoints, numeric length or endpoint coordinates set size. Bound connectors stay attached while shapes resize. Elbow route handles adjust segments. A free endpoint drag changes only that end. |
| **Ink and highlight** | Scale using the bounding box with an aspect lock. Adjust stroke thickness separately. A highlighter is a translucent preset for the same pen stroke and uses the same handles. |
| **Imported image** | Corner resize preserves proportions by default. Side controls adjust the viewport through Fit or Crop. Original size and Reset crop are explicit. |
| **Atlas asset tile and link card** | Resize the box to fit the visual preview, or reflow an excerpt and header. At small sizes use a title, kind and open affordance. Keep placement identity and connector bindings. |
| **Group and multi-selection** | Scale contents and gaps together, proportionally by default. Follow member aspect and text rules, clamping at the first constrained member. Internal links move within the group. External bindings remain attached. |
| **Frame and focus area** | Resize a frame boundary independently of its items. **Scale frame and contents** scales the composition when chosen. Walkthrough focus areas use the same handles and exact fields. Membership and step identities stay stable. |
| **Grid, bento grid, card and card grid** | Resize the container or change its tracks. Recompute cell bounds within the authored layout and enforce readable minima. Text wraps, images fit by default and asset tiles retain their source action. Cell boundaries provide drop targets when editing. Board grid snapping affects the container's outer geometry. |

Offer **Match width**, **Match height**, and **Match size** using a named reference item.
Respect locked items, aspect constraints and text minima. Preview any affected subset.
Move or scale a selection with one shared transform. Scaling a group, matching a batch
and replacing an image each produce one undo step.

## Reusable freehand ink

Start the browser study with a small MIT-licensed TypeScript outline generator.
It accepts position and pressure samples and yields vector outlines that fit Atlas's
existing canvas and export pipeline. Signature-oriented Canvas engines also provide
smooth variable widths but bring their own drawing surface. A separately licensed
physical stroke model or its community TypeScript port is a fallback if stylus trials
show unacceptable jitter or lag. A BSD single-stroke template matcher is an option
if the recognized shape vocabulary grows. For straight lines and circles, use a small,
deterministic fit with conservative thresholds and an explicit hold gesture.
Keep named comparisons and license evidence in local research evidence.

Store measured points in board units, pressure where supported, and a named brush,
color and width. Handle coalesced pointer samples when available, with a normal pointer
event fallback. Use one render path for the editor, Story, and static export. Bound
point count and sampling work. Keep assist preferences out of the board revision and
record the resulting geometry of each accepted stroke with its original samples.
Test line and circle acceptance, handwriting false positives, pressure fallback,
performance and light/dark contrast before choosing a production dependency.

## Light and dark for every object

Store authored colors as named roles with paired values in Atlas Light and Dark, and
honor System mode. Start with Neutral plus Yellow, Orange, Red, Green, Blue and Violet.
Offer soft and strong fills where appropriate, with corresponding text, border and
stroke roles. Changing a viewer preference creates no board revision. The board keeps
its authored color meanings and geometry across theme and compatible palette updates.

- Use paired roles for sticky fills and text, shape labels and strokes, ink, arrows,
  connectors and their labels, frames, tile chrome, active selection, upload placeholders,
  handles, grid and support lines. Check those states during editing, reading and playback.
  Include a name, label, icon or shape wherever color conveys something important.
- Check ordinary board-authored text at 4.5:1, and essential control indicators and
  graphical boundaries at 3:1 against adjacent colors. Pair text with the selected
  surface. Test thin strokes, transparent fills, selected objects, drop cues and
  guide labels over colored objects and neutral ground.
- Keep imported image pixels intact. An **Image background** control offers Auto,
  Light, Dark or Transparent for transparent screenshots or drawings. Native Atlas
  previews can follow the active theme where their renderer supports it. Their chrome
  follows the board either way. Use the same theme resolution in Edit, Read and Story.
  Thumbnails and PDF declare the effective rendering theme.

## Grids and support lines

    View and snapping
      Background      Dots · Squares · Ruled · Hidden
      Grid spacing    16 units     Change…
      Rulers          Show         + Horizontal guide  + Vertical guide
      Snap to         □ Grid       ☑ Objects and spacing      ☑ Ruler guides
      Override        Pause snapping for next gesture

**Grid.** Give each board a stable origin and spacing. Start with dots and 16 board
units, with presets and a custom value. Changing the grid leaves existing geometry
intact. Grid display and snapping are independent. **Align selection to grid** moves
existing items deliberately and is undoable. At far zoom, de-emphasize fine marks and
label the active increment. Keep the same logical lattice and show the current landing
point during a drag. When grid snapping is active and a higher-priority candidate is
absent, snap the placement anchor or moving resize edge to the nearest lattice point.
There are no invisible sub-increments between configured grid points.

**Smart guides.** Show temporary lines for edges, centers, text baselines where
available, equal gaps and matching dimensions. Show the gap value when it applies.
Default object and spacing snapping to on and grid snapping to off. A proposed starting
capture distance is 8 screen pixels with a 12-pixel release distance. Holding a target
until it is clearly released prevents flicker between neighboring candidates.

**Rulers and placed guides.** Drag from a ruler to add a horizontal or vertical line,
or use **Add guide** and enter its coordinate. Name, move, lock or hide guides. Save their
positions with the board. Guide visibility and snapping are independent. Show the
coordinate and name during a snap to a hidden guide. Guide lines, rulers and snap
feedback are editing aids. The actual Line tool adds marks that appear in a Story or PDF.
Ruled paper helps align handwriting, and Pen can explicitly constrain a straight stroke.

### Predictable behavior under the pointer

1. Compute the continuous gesture from its start and current pointer position. Pan and
   zoom change the view. They never alter the stored points.
2. For a connector endpoint, an eligible port takes precedence. For geometry, resolve
   each unconstrained axis in order: nearby placed guide, nearby object edge, center or
   baseline, equal gap, then the configured grid. Find the nearest candidate in each
   priority with a stable tie-break. Show the winning cue during movement. Use frame
   edges and eligible nearby peers in the current scope. Exclude the moving items and
   their descendants. A locked item can be an alignment reference.
3. During resize, snap the moving edge or corner and preserve the opposite anchor. With
   ratio lock, choose one driving axis and derive the other. Offer angle snapping for
   rotated lines separately. Snap groups by their outer geometry, with one transform.
   Ordinary freehand samples stay free.
4. Offer a held keyboard modifier and a **Pause snapping for next gesture** control
   that can be armed before dragging on a tablet. Apply the bypass to geometric
   snapping before evaluating candidates. The connector retains its explicit
   binding controls. Pointer release commits the visible geometry. Escape or
   interruption restores the start. Repeating a gesture after Undo produces the
   same result.

**Align**, **Distribute**, **Match size**, and **Align to grid** also work as one-shot
commands. They preserve frame membership, give a click-only path to exact results
and share the same constraints as direct manipulation. **Tidy selection** previews a
row, column or grid with authored spacing before moving eligible items. Unselected items
keep their positions. Bound connectors follow the items they connect.

## Release evidence

| Exercise | Acceptance condition |
| --- | --- |
| Paste and drop in supported browsers and devices | Clipboard screenshot, transparent image, rich text, multiline text, mixed clipboard and multiple dropped files give the expected kind and anchor. Exercise real system paste, browser Copy Image and a tablet file chooser in addition to simulated browser events. |
| Import and recover | A public image URL produces a private saved copy. Verify allowed public redirects and actionable failure for blocked or invalid destinations. Retry, cancel, undo, redo and a conflicting save preserve geometry and do not duplicate an image. |
| Resize every object | Test handles and numeric controls for every type, including a mixed group of image, sticky and bound arrow. Check text legibility, aspect lock, bindings, frame membership and restored history. |
| Snap predictably | Repeat on both sides of the origin and at 25%, 100% and 400% zoom. Cover multiple candidates, equally spaced items, locked guides, grid precedence, one moving endpoint, aspect lock and bypass. Release matches the last visible preview. |
| Verify both themes and Story parity | Switch Light, Dark and System with all object types present. Ink and editing cues stay visible. Source pixels and geometry remain stable. Compare Edit, Read, Story, thumbnails and PDF with restricted and available assets. Editing guides stay off the stage. |
| Keep a dense board responsive | Run the representative and stress fixtures in the [editor launch criteria](2026-12-05-whiteboard-editor-acceptance.md). Include gestures, typing, memory and preview requests on the named desktop and tablet. Exercise media upload and saves while editing. |

The browser study should combine these operations in a single task. Paste screenshots,
drop a second set, match sizes, align to a ruler guide, group and scale the result, switch
themes, then present it inside a Story.

# Citations

- [Whiteboard product concept](./2026-12-04-whiteboard-concept.md) and
  [interaction concept](./2026-12-04-whiteboard-interaction-concept.md).
- [Atlas design rules](../../../../DESIGN.md) and [product policies](../../../../PRODUCT.md).
- [Managed image and revision policies](../../../../docs/managed-platform-contract.md),
  [image validation](../../../../server/managed/asset-validation.mjs),
  [existing editor clipboard behavior](../../../../src/managed/authoring/images.ts), and
  [public fetch protections](../../../../server/managed/link-info.mjs).
- Direct user reports, vendor documentation, and clipboard, contrast and snapping
  references were reviewed on 2026-12-04. Named references and URLs are in ignored local evidence.
