---
type: "Research Output"
title: "Atlas Whiteboard concept"
description: "An infinite canvas for composing governed Atlas assets, with one authored walkthrough that plays standalone and inside a Story."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-04T23:19:22Z"
status: "review"
---

# Atlas Whiteboard concept

## Product outcome

Create a Whiteboard in an Atlas folder. Arrange notes, shapes and existing assets freely on
the canvas. Save a walkthrough that moves the audience through the parts that matter.
Share and review the board through Atlas, then reuse it as a full-stage scene in any Story
the author can edit. The board's walkthrough carries into the Story automatically.

The owner chose to prioritize prepared and presented boards with Atlas sharing and review,
readable source previews with an explicit **Open asset** action, and a basic pen in the
first release. Desktop and tablet support full editing. Phones support reading, exploring
and presenting. Simultaneous editing belongs to the
[Atlas-wide collaboration roadmap](/Roadmap/DG-530-real-time-asset-collaboration/item.md).
Full asset players within tiles remain a follow-up candidate.
The [interaction concept](./2026-12-04-whiteboard-interaction-concept.md)
describes the tools and their behavior. The owner also requires external image drops,
clipboard images and text, and import from public image links. The [media and precision
concept](./2026-12-04-whiteboard-media-and-precision.md) covers the standard object set,
universal resizing, Light and Dark colors, the grid and support lines.

## What we learned from existing tools

| Reference | What to take into Atlas |
| --- | --- |
| Frame-based presentation | Let authors order and name spatial stops, rehearse the route and return to a broader canvas view. Let a frame exist independently of whether it is in the walkthrough. |
| Synchronized content previews | Treat placed content as a reference to an original. The board owns the position and size. The source owns the content and its access. |
| Spatial and ordered views | Spatial content also needs an orderly way to find and read it. Offer a board outline alongside the canvas for keyboard and screen-reader use. |
| Spatial knowledge canvases | Give existing resources first-class positions on the canvas beside locally authored notes and connections. |

Atlas adds two things to that combination. It can reproduce the exact composition an owner
reviewed, and a larger Story can navigate the board's authored walkthrough using its own
controls. Named product references, URLs and research captures belong in ignored local
evidence. Before syncing this work to GitHub, scan the outgoing files and staged diff for
those identifiers.

The [wider market comparison](./2026-12-04-whiteboard-market-patterns.md) covers fast
authoring, live workshops, linked content, guided viewing and formal board review. It
identifies prototype candidates and a comparison task for the complete Atlas journey.

## A concrete journey

A consultant prepares a migration review. They create a Whiteboard and add three frames
for **Current architecture**, **Cutover** and **Rollback**. They place an Atlas diagram in the
first, an illustration and sticky notes in the second, and a readable excerpt of the rollback
runbook in the third. An arrow connects the cutover plan to the rollback criteria. Each
embedded asset can be moved, resized and opened at its source. The board retains its own
labels, captions and annotations.

The consultant opens **Walkthrough**, selects the first two frames as stops and captures
a narrower region around the rollback criteria for the last. They add short narration,
reorder the stops in the list, and rehearse. The tool zooms the canvas to the target and
shows the step title and narration. A colleague visits the shared board and can Explore
the canvas or play the same walkthrough.

The consultant inserts the board between a title slide and a decision slide in a Story.
The audience sees the following sequence.

```text
Title slide → Whiteboard scene                         → Decision slide
              Current architecture → Cutover → Rollback
```

Each stop is one Story beat. The first stop is the opening view when stops exist. **Next**
advances through the stops before leaving the scene. **Previous** traverses them in reverse,
and returning within a session restores the saved beat and camera through the Story
controller. A board without steps opens at its saved overview and advances like an ordinary
scene. Explore can pan independently and offers a clear return to the active stop. The board
stays read-only in the Story, with the same captions and a single set of playback controls.
Embedded diagrams and Stories can be opened explicitly without creating a second
walkthrough inside this one.

## Proposed first release

| Surface | Behavior |
| --- | --- |
| Create and find | **Create → Whiteboard** in ordinary asset folders. Find boards in the workspace, search and asset picker. Use existing permissions, comments, history, compare, restore, proposal and approval. |
| Start a new review | Start from blank or a small set of approved starters, initially Architecture review and Decision board. Copy an existing board as an independent draft or reuse a frame in another board. |
| Compose | Pan and zoom an infinite canvas. Add stickies, text, basic shapes, connectors, ink, groups and named frames. Select, move, align, resize, arrange and undo. Use exact size fields, independent grid and object snapping, and reusable ruler guides. An outline supports finding and focusing objects, with keyboard alternatives to dragging. |
| Style lines and borders | Set the [default line style](2026-12-05-whiteboard-line-styles.md) of the board or override it on any native object. Changing the default updates existing followers. Clean and Sketch affect the outline while retaining exact geometry and connector bindings. |
| Speed up authoring | Add and connect a labeled item in one action. Turn pasted lines or cells into stickies through an explicit preview. Tidy selected objects in a row, column or grid with preview and Undo. |
| Compose in layouts | Add a grid, bento grid, card or card grid. Place editable text, notes, images and readable Atlas asset tiles in their cells. Resize or move the layout as a unit. A layout can be included in a board walkthrough. |
| Add Atlas assets | Find an asset with the existing picker, drag it from Explorer, or paste an Atlas link. Place readable previews for diagrams, illustrations, document excerpts and images. Use a cover or compact card for Stories, and typed cards for eligible assets that have no preview renderer. Titles and previews derive from the authorized source. The board can hold multiple placements of one source, including different excerpts. |
| Import images and text | Drop external images or paste images and text. Import a stored copy from a public image link. Adjust image boxes during upload. Store imported media with board revisions. |
| Author a walkthrough | Add a step from a selected object, a frame or a drawn area. Title, narrate, reorder and preview steps. Provide an overview and optional step links using stable IDs. |
| Embed in a document | Choose the whole board, a walkthrough step or excerpt, or a selected area. Preview it in the shared reference picker and edit the scope in the document's existing figure settings. |
| Reuse in a Story | Add **Whiteboard** to the Story Studio scene picker and open the board full-stage. Support inherited steps in Present and Explore, presenter and audience views, and a permission-aware static view in thumbnails and PDF. |
| Review and recover | Share or comment at a specific place, check which assets use it before editing, and recover deleted objects or unsaved work. Reuse the review and history surfaces. |
| Export a handoff | Copy a frame or selection as PNG. Export chosen frames or walkthrough steps in a previewable PDF order. |

Proposed scope limits are one canvas and one ordered walkthrough per board, flat previews
with no recursive board or Story players, a small native toolset with whole-stroke erasing,
and hosted sharing. Use a typed card to link to another board. Standalone offline board
exports and arbitrary web embeds are candidates for later work. The proposed Story PDF
representation is one readable board view per scene, following the existing Story page plan,
with the step titles as text if space allows. Confirm the exact print composition in the
browser study.

### Review, recovery and reuse

- Add **Copy link here** and **Add comment here** for objects, frames and areas.
  A comment on an object or frame follows its stable ID. An area comment keeps its
  board coordinates. If the target is removed, keep the thread in the review list
  with its last location and an explanation. Show the starting location and the
  effective access for the intended audience before sharing. A scoped link focuses
  the reader's view. Existing board and source permissions govern what they can open.
- Extend **Used in** and readiness to identify readable Document and Story consumers
  of a board's frame, layout or step before a change invalidates the target. Flag
  live consumers that need retargeting. A pinned consumer can keep reading the
  pinned revision subject to current permissions.
- Reopening after a failed save offers recovery for the same authorized author.
  Compare board revisions visually and recover a deleted object or group without
  undoing newer work around it. Recover original IDs when available so existing
  bindings can reconnect. Preview missing dependencies, external connectors and
  targets that would need repair.
- Reuse the existing starter and **Make a copy** flows. A whole-board copy has
  independent native objects and keeps eligible Atlas references to their sources.
  Copying a frame between boards preserves layout, internal links and connector
  geometry with new local IDs. Show any excluded items or unresolved bindings before
  insertion. Copy and merge share the same object remapping and permission checks.
- Use the existing figure and export rendering for PNG and PDF. Preview the exact
  scope and page order. Choose frames or walkthrough steps explicitly and label
  pages from their titles. Exclude surrounding working material. Check readable
  sizing, cropped objects, theme, and nested asset authorization in the output.

### Follow-up candidates

- Place an approved frame in another board as a scoped reference that can pick up
  an approved source update. Keep the same cycle checks and source access used for
  document embeds.
- Allow a Story scene to choose a walkthrough excerpt for its audience, using the
  same step selector as document embeds.
- Validate demand for editable cross-tool import, simple tables or CSV-driven
  content, and live facilitation tools. For migration, show the mapping and any
  objects or behavior that could not be imported.

## Reference and walkthrough rules

**Board geometry and source content have separate histories.** The board stores references
and placement data, never a copied source preview in its revision. The server resolves
references and records exact pins on save, following the existing document and Story
reference model. A live published board can show the current published version of readable
assets with change indicators. An approved view, history revision or review shows the
references recorded for that version, subject to current authorization. A Story's approved
view must apply that rule through both levels, from Story to board to source.
The active presentation resolves a consistent set of revisions so publishing a source during
the session cannot silently move the route or change the content mid-scene. Current
permissions still apply to every protected read.

**Sharing the board grants access to the board.** Check each source as the requesting person
for previews, search results, thumbnails, Story export and MCP reads. An unreadable source
keeps its space with a generic placeholder and contributes no derived name, excerpt, image,
link or search match. An unavailable board uses the Story's existing scene placeholder.
Index board-authored text for board search. Source content is discoverable on its original
asset under its own search permissions.
Apply existing rules for draft and withdrawn references. Invalidate any displayed preview on
access-change notification or revalidation, and rerun authorization before serving cached
artifacts. A scoped render grant and a final dependency recheck must cover nested reads in the
existing PDF flow.

**Use stable IDs and board coordinates.** Items, frames and walkthrough steps have independent
identities. An object or frame target uses its current bounds within the selected board
revision. An area stop has its own coordinates. Persist a fallback area with anchored stops so
an accidental deletion has a usable draft preview. Warn the author and require retargeting,
converting to an area stop or deleting the step before approval. Deep links use stable step
IDs, and the Story readiness view identifies pinned and live references whose steps have
changed. If a saved link names a removed step in a live view, show the overview and a status
message.

### Whiteboard as a document reference

Use three mutually exclusive scopes on the existing governed reference, with the
document storing its display choice and the source revision governed by the standard
document embed resolver.

| Display | What the document records |
| --- | --- |
| **Whole board** | Board reference. The figure fits the occupied board bounds of the resolved revision, including objects outside frames. |
| **Walkthrough excerpt** | Stable step IDs in excerpt order. One step is a figure with its caption, and a selected range supplies successive figures. Proposed default is to preserve the chosen steps and order if the source walkthrough is edited later. |
| **Selected area** | A stable frame or layout ID, or a finite rectangle in board coordinates saved by the document. A named target follows its bounds in the resolved revision. A drawn rectangle stays at its authored coordinates. |

Reuse live versus pinned document behavior and **Update pins**. Validate selectors
against the exact resolved source. On a deleted target, show a bounded diagnostic
and offer **Choose another part** in figure settings. A missing target never
falls back to the whole board. Preserve an approved document's pinned view subject to
current authorization. Apply nested asset access checks within the shown scope for
preview, reading, exports, and MCP. A crop controls composition and does not grant access
to the source. Resolve partial-board figures server-side so visible output, extracted
text and exports stay scoped. Preserve the existing checks for circular references.

In Web, use the document's figure and lightbox controls. A multi-step excerpt can
advance through the chosen steps there. In Pages and PDF, use static scoped figures
with captions in the selected order. Keep the existing explicit **Open asset** path
to the board, subject to authorization.

## Merge boards

The owner chose consolidation into an existing target board. Atlas transfers the
source content, updates active references to the source, verifies the result and
retires the source. The target keeps its board ID. Merge applies to two boards per
operation and uses the same content transfer as cross-board copy, with dependency
updates and retirement added. Reconciling edits to a shared base revision is a
separate use of Atlas's proposal and comparison workflow.

### Transfer and map scopes

Choose an exact source revision and a writable target draft. Preview the source
in an open region of the target canvas. Move the imported content as a unit while
preserving relative geometry, object order and local relationships. Preserve target
object IDs. Allocate new IDs for transferred objects, groups, frames, layouts, cells
and steps, then remap internal connectors, links and anchors. Include unframed objects.
Use the target's board-wide grid and theme settings. Preserve imported objects' line
style through the same cross-board copy rules. Keep repeated asset placements
distinct. Show conflicts when the two boards use different pinned revisions of an
external asset and the resolver needs a common choice. Preserve authorized versions
where the reference model supports independent placements.

| Source use | Scope in the target |
| --- | --- |
| Whole-board figure or link | A saved scope containing the imported content, including unframed items. The scope has its own stable ID and can be opened or exported independently. |
| Frame, layout or object | The corresponding newly assigned target on the surviving board. |
| Drawn area or saved camera view | Translate the coordinates by the placement offset and limit the initial view or figure to the imported scope as applicable. |
| Story scene or walkthrough excerpt | The mapped steps in the same order, with their captions and targets. A source scene with zero steps uses the mapped overview. Preserve the imported sequence as a scoped excerpt and add it to the target's default walkthrough only if selected. |
| Review comment | Resolve the original thread at the mapped anchor where authorized, with original authorship and history. Keep unresolved threads accessible from the retired source's review history. |

### Update active references and retire

1. **Discover impact.** Extend the existing **Used in** reverse index to cover
   Whiteboard scope IDs and all supported consumers, including Documents, Stories,
   other Whiteboards and structured links. Check uses of both boards. Show where
   existing whole-target views will expand and offer to retain their previous scope.
   Authorize the preview per consumer.
   A server-only completeness check also accounts for uses the initiating user
   cannot see. Keep protected names, counts, content and matching scopes out of
   the preview. Offer a generic blocked state when a required update must be
   handled through someone with access.
2. **Prepare changes.** Show the target placement, the exact mapping for each
   readable use, current viewer access, and any action needed. Update ordinary
   drafts through normal revision writes. Prepare replacements for current
   publications through their own review and approval flows. Use per-asset revision
   preconditions. Detect dangling targets, references that become self-references,
   cycles, unavailable media, and destination audience changes before applying.
   Check the audience that can receive the copied content as well as the audience
   of a routed reference.
   Require source copy rights, target write rights and authority for each affected
   edit or approval. Reauthorize imported media and nested source references.
3. **Complete the handoff.** Apply the target and consumer revisions in dependency
   order. Verify that each active consumer resolves to its mapped scope with
   effective reader access. Until that holds, the source still serves the active
   references. Retry from the last confirmed step using the same merge operation
   ID. If a revision, permission or dependency changes, refresh the affected
   preview before continuing. Recheck the reference index and retirement authority
   in the retirement transaction, including late references created since preview.
4. **Retire the source.** Keep a read-only merged record, retain exact history
   and approved snapshots, and record the target, source revision, scope mapping
   and actor audit. Hide it from ordinary creation and reference pickers. Existing
   links can lead a permitted reader to the corresponding scope on the target.
   A recipient needs access to the destination as well as authority to follow the
   source link. If a link cannot resolve safely, give a scoped unavailable state.
   Historical pins continue to resolve the retained source revision under current
   permissions. An authorized rollback after publication proceeds through new
   reviewed changes, with a preview of affected consumers.

This workflow changes the target and multiple consumers through separately
authorized writes. Keep durable progress, skip work already committed on a retry,
and identify incomplete or blocked stages. Set read and write budgets, record the
operation in history and audit. Run consolidation in Atlas and record the owner's
MCP exclusion in the managed contract when the workflow is scheduled.

## Architecture recommendation

Add a managed `whiteboard` kind with versioned exact YAML describing ordered objects,
connections, frames, layouts, saved overview and ordered steps. Give layout cells stable
IDs and keep authored membership, track sizes and spans in the revision. Share the
calculation of cell bounds across hit testing, connector endpoints, rendering and focus.
Keep presence, selection and transient
viewport outside revision data. Validate geometry and references on the server, keep undo local,
and use Atlas revision preconditions so a stale editor can recover its work without
overwriting another save. Reuse the asset registries, revision store, reference resolver and
publication services. The [MCP concept](2026-12-05-whiteboard-mcp.md) defines action
parity through core discovery, shared lifecycle tools and an opt-in Whiteboard tool.
It covers scoped reads, typed editing, preview and export, Document embeds and Story
navigation under the same actor checks. Board consolidation and sending sharing
emails run in Atlas.

Use one board renderer for the board reader and a native Story adapter. The editor adds
selection and edit commands. The adapter supplies step count, step IDs, captions and camera
capture to the existing Story navigation contract. Keep preview selection, ACL checks, and
revision resolution on the server. Load lightweight previews in batches for visible tiles,
deduplicate source reads, and use a fixed rectangle for each tile so loading or a new source
version leaves the layout stable. Bound object count, reference fan-out, nesting and render
scope before release. Measure load and transition times without logging source content.

| Canvas approach | Trade-off |
| --- | --- |
| Atlas editor on the existing canvas primitives | Reuses Atlas controls, custom DOM nodes and camera machinery. Good first candidate for reference tiles and spatial notes. General-purpose sketching, selection polish and accessible resize commands require Atlas work. |
| Embeddable sketch editor | Strong start for pen, shapes and sketch workflows. Validate the supported seams for rich Atlas tiles, keyboard editing and camera integration, and budget for mapping its scene model to Atlas revisions. |
| Dedicated infinite-canvas SDK | Full canvas tooling and custom shapes are attractive. Production license keys introduce a downstream operating requirement for open self-hosting. |

Start with a small study using the canvas primitives already in Atlas. It should demonstrate
a pen stroke and erase gesture, two preview types, a frame, stable keyboard interaction,
image drop and paste, snapping and resizing across zoom levels, Light and Dark colors,
and three stops inside the Story stage. Compare with a sketch editor if that study shows
limitations that affect the first-release journey. Keep persisted source and permissions
independent of the interaction library.

### Reuse inventory

Start each implementation slice with the existing Atlas component or service in the
table. Where an existing caller couples shared behavior to a document or diagram
format, extend the shared boundary narrowly and exercise the current callers.

| Existing Atlas capability | Whiteboard work |
| --- | --- |
| [Reference picker](../../../../src/managed/reference-picker/reference-picker-dialog.tsx) and its governed insert search | Route Add Atlas asset and Replace asset through the picker. Provide eligible kinds and board identity. Adapt its selected reference and preview options to a tile and captured position. Keep search, permissions, exclusions and responsive picker behavior shared. |
| [Explorer drag format and in-page session](../../../../src/managed/drop-move.ts) | Reuse the managed asset identity at the canvas drop target. Permit copy and move effects only as applicable to the authorized row and destination. Keep folder drops on their existing move handler. Canvas drops call the governed reference insertion path and use board coordinates. |
| [Document embed preview and configuration](../../../../src/managed/reference-picker/pick-preview.tsx), [figure lightbox](../../../../src/managed/figures/figure-lightbox.tsx) and existing embed pins | Add a Whiteboard scope selector, area chooser and scoped figure rendering. Reuse the insert, edit, open source and update pins flows. |
| [Asset bar](../../../../src/shell/asset-bar.tsx) and [canvas navigation](../../../../src/chrome/canvas-navigation.tsx) | Use the shared shell and navigation controls. Supply the board camera and editing commands. |
| [Canvas context menu](../../../../src/interaction/context-menu.tsx) and [shared entries](../../../../src/interaction/context-menu-entries.tsx) | Use the same menu primitives and keyboard conventions with board targets and commands. Run the same insertion actions from toolbar, menu and shortcuts. |
| [Managed upload dialog](../../../../src/managed/authoring/media-upload-dialog.tsx) and [image authoring](../../../../src/managed/authoring/images.ts) | Reuse file selection, image type and upload rules, and managed attachment APIs. Add point placement and board batch behavior, with a caller adapter for code that currently inserts document text. |
| Shared Card and BentoGrid components, used in [workspace cards](../../../../src/home/landing-parts.tsx) and [document galleries](../../../../src/managed/blocks/gallery-block.tsx) | Reuse shared card surfaces, themes and grid presentation where they take authored cell geometry. Add board-space tracks, memberships, hit testing and editing. Keep document figure behavior in the document renderer. |
| [Story scene adapters](../../../../src/story-player/adapter.ts) | Add board rendering and step lookup to the existing playback contract. |
| [Copy flow](../../../../src/managed/copy-document.ts), [starter loading](../../../../src/managed/document-create-templates.ts) and [Used in](../../../../server/managed/used-in-services.mjs) | Extend copy and starter behavior for board content and scope dependency lookups to the affected target IDs. |
| [Comment anchor geometry](../../../../src/comments/marks/use-anchor-geometry.ts), [revision comparison](../../../../src/history/compare/visual-tab.tsx) and [export controls](../../../../src/io/export-menu.tsx) | Adapt the shared review, history and export flows to board objects, regions and step order. |

Board-specific work includes object geometry and commands, canvas clipboard payloads
and placement, tile presentation, and the Whiteboard Story adapter. Prove that one
asset selection flow is shared across board entry points and that existing asset
picker callers still work.

## Sequence and release evidence

1. Prove the editor and Story interaction in a small hosted browser study. Include
   Add connected item, Paste as stickies and Tidy selection in the same authoring task.
   Use the [editor launch criteria](2026-12-05-whiteboard-editor-acceptance.md) for
   the desktop and tablet study. Validate interaction budgets and precision before
   choosing an editor foundation and rerun them on the release build.
2. Add the asset kind, source contract, normal creation and revision flows, the core
   canvas controls, layout containers, and the three planned authoring shortcuts.
   Verify stale saves leave recoverable edits.
3. Add governed placement and live and approved resolution. Exercise both a reader who can
   see a tile and one who can see the board only.
4. Deliver walkthrough authoring and the Story adapter together, including PDF and
   thumbnail permission propagation for the board scene. Run the mixed-asset journey through
   review, presentation and history. Compare the live and approved Story routes after
   a source update, using two readers with different source permissions.
5. Complete the focused review, selective recovery, copy and scoped export flows
   before first-release acceptance. Use the cutover board to verify the same location,
   revision and audience across a shared link, an embedded document and a Story.
6. Build consolidation on validated cross-board copy, scoped dependency discovery
   and the ordinary review flows. Prove the target update and each active
   reference update before enabling retirement.

Deliver MCP in the same slices as the shared hosted capabilities. Walk one authored
board and its scopes across MCP, the editor, a Document embed and a Story route.
Run consolidation in Atlas and verify that MCP readers can resolve permitted old
links and pins after the move. Test the managed contract's exclusion of merge actions.

| Acceptance case | Observable result |
| --- | --- |
| Save, review, publish and restore | Reopening and restoring reproduce object positions, connection targets and step order. A stale save cannot overwrite a newer revision. |
| Author and tidy a selection | Add a connected item with focus ready to type. Paste multiline or tabular text as editable stickies. Preview a tidy layout that changes only eligible selected items. Each action supports keyboard and pointer input and undoes as one operation. |
| Reuse a published source | Publish a Story containing the approved board, then update a referenced asset. An authorized reader sees the source update in the live route and the reviewed revision in the approved route. Another reader who can open the Story and board but lacks source access sees a placeholder in both routes. Both readers can advance through the walkthrough. |
| Source access changes | A reader can still move through a permitted board with a placeholder. Fresh browser reads, MCP reads, search, previews, thumbnails and PDF reveal no derived protected content. Revocation during export triggers the existing recheck and discards the affected output. |
| Embed three views of one board | Insert the whole board, a two-step excerpt and a crop in one document. Edit one embed without changing the others. Verify exact scope and caption order in Web, Pages and PDF. Rename or reorder a step, then remove a referenced target and exercise live and pinned reads, Update pins, and a reader with reduced source access. |
| Present an authored route | Start a Story before the three-stop board. Advance through all three stops before the next scene. Step back, jump by a stable step ID, and explore and return. Repeat with a zero-step board and with an unavailable board. |
| Move or delete a focus target | Moving a frame moves the focus target with it. Removing the target produces a clear editor diagnostic and a usable draft fallback. |
| Review a specific place | A reviewer opens a link on a phone, lands at the intended spot and adds an anchored comment. Moving the target moves its marker. Deleting the target keeps the comment discoverable and shows affected readable Document and Story consumers. |
| Recover a partial edit | Reload after a save failure and recover the authorized author's pending edits. Restore a deleted group with its internal connectors from history and preserve later changes elsewhere. |
| Reuse a board or frame | Create a second review from a starter or an independent copy. Copy a frame across boards, move it, and verify that internal arrows still attach while unchanged sources retain their reference behavior. |
| Share a scoped artifact | Copy a selection as PNG. Reorder two frames or steps in the export preview, then verify the PDF order, readable page sizing and exclusion of material beyond the chosen scope. Repeat for a reader whose view includes a restricted tile. |
| Operate without a pointer | Keyboard users can insert an asset, focus and position it, order and play steps, and navigate the Story. Test visible focus, announcements, reduced motion, light and dark themes, and a phone-sized reader. |
| Keep the editor fast and precise | Run the 100-object representative and 500-object stress fixtures. Measure board open, typing and gestures under active preview loading and saves. Verify committed placement, exact undo and recovery through the editor launch criteria. |
| Edit around embedded boards | Repeat document typing and figure navigation with six scoped embeds, including repeated views of one board. Measure document input latency as the number of embeds grows and verify that hidden previews stay out of the editing path. |
| Consolidate two boards | Merge boards with overlapping coordinates, duplicate local IDs, layouts, an image, a group and an internal connector. The target retains its own identities. Imported content stays editable. Update a whole-board embed, a frame embed, a crop and a Story excerpt to equivalent scopes. Verify the original Story order, comment anchoring, a safe old link and an exact historical pin. |
| Complete or resume consolidation | Hold a consumer approval, revoke one source permission and introduce a late reference in separate cases. Retirement stays pending while a blocker remains. The preview omits protected metadata. Retry after fixing a blocker and confirm one set of imported objects, one final retirement record and accurate audit history. |

The owner approved the first use case, preview interaction depth, basic pen support,
supported devices, clipboard and image import scope, resizing for all objects, and
light and dark colors across the object set. The owner added connected creation,
Paste as stickies and Tidy selection to the Whiteboard plan. Shape choices, snap defaults and capacity
fixtures are proposed defaults. The browser study still needs to verify performance, accessible
editing, the presenter-to-audience camera handoff and the render service's treatment of nested
references. The research compares documented capabilities and checked-in contracts.

# Citations

- Published product and editor documentation was reviewed for this concept. The named
  sources and URLs are recorded in ignored local research evidence.
- [Atlas product policies](../../../../PRODUCT.md), including exact source, folder access,
  accessibility, revision history and publish-time pins.
- [Managed platform contract](../../../../docs/managed-platform-contract.md), sections on document
  references, the Story session manifest, and Story PDF and thumbnails.
- [Story envelope](../../../../docs/story-envelope.md) and
  [diagram walkthrough format](../../../../docs/dialect-v1.md#stories).
- [Asset kind registry](../../../../server/managed/asset-kinds.mjs) and
  [Story scene adapter](../../../../src/story-player/adapter.ts).
- [Native Story scene adapters](/Roadmap/completed/DG-290-native-scene-adapters/item.md) and
  [stale embed pins](/Roadmap/completed/DG-469-stale-embed-pins/item.md).
