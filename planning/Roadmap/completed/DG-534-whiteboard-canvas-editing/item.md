---
type: "Roadmap Item"
title: "Whiteboard canvas editing: objects, selection, undo and saves"
description: "Authors on desktop and tablet edit a board in the hosted editor: text, stickies, shapes, connectors, groups and named frames; universal resize; click, marquee and keyboard selection; undo and redo; and saves that survive failure, a stale revision, a lost acknowledgement and revoked access without losing or duplicating an edit. Precision, line styles and arrange commands follow in DG-545."
tags: ["roadmap", "DG-534"]
timestamp: "2026-12-18T07:24:16Z"
status: "done"
depends_on: ["DG-532", "DG-533"]
mcp: "in-item"
---

# Whiteboard canvas editing: objects, selection, undo and saves

## Goal

Authors on desktop and tablet edit a board in the hosted editor: text, stickies, shapes, connectors, groups and named frames; universal resize; click, marquee and keyboard selection; undo and redo; and saves that survive failure, a stale revision, a lost acknowledgement and revoked access without losing or duplicating an edit. Precision, line styles and arrange commands follow in DG-545.

## Why it matters

This is the core of the first-release editor. The launch criteria make speed, placement accuracy and recovery acceptance conditions, so the slice carries the precision and save-failure proof, not just the features.

## Milestones

- [x] Objects: text, stickies, basic shapes, connectors with bindings, groups and named frames; universal resize with lock and aspect handling; z-order; outline for find and focus
- [x] Selection: click, marquee and keyboard agree on membership; locked and out-of-scope objects stay put with an explanation
- [x] Undo and redo: one step per command, exact coordinates and bindings restored, history kept through a failed save
- [x] Saves: local feedback during gestures; every browser save carries a retry key; failed, stale and lost-acknowledgement saves and access revoked mid-save each end with zero lost or duplicated edits
- [x] MCP: object write operations and selection by IDs or rectangle through whiteboard write, sharing the membership and geometry code with the browser
- [x] Craft review: a named reviewer checks the editor shell, selection, resize and save states against the mocks and the written states in Light and Dark, on desktop and tablet, before READY
- [x] Speed: E15 meets its thresholds on the owner's Mac (measured 2026-12-07 at 5431fb88b: production build, load 5.0 to 10.5, so not a baseline; repeated on the release head)

## Scope

- Objects: text, stickies, basic shapes, connectors with bindings, groups, named frames; universal resize with lock and aspect; z-order; outline for finding and focusing objects.
- Selection: click, marquee and keyboard with one membership rule; multi-select edits; locked and out-of-scope exclusions explained.
- Undo and redo as one operation per command.
- Save loop inside one editing session: local feedback, background saves, retry, the stale-save banner, the kept edit at session end, and a retry key on every save.
- MCP object writes sharing the membership and geometry code.
- Moved out on 2026-12-05 to [DG-545](/Roadmap/completed/DG-545-whiteboard-precision-line-styles/item.md): snapping, guides, typed geometry, line styles, Add connected item and Tidy selection, and their MCP operations. This item moves and resizes freely with the plain 8-unit grid step on arrow keys and nothing else. Paste as stickies ships with the clipboard in [DG-536](/Roadmap/completed/DG-536-whiteboard-media-clipboard-quick-actions/item.md).

### Boundary with review and recovery

| Situation | Owner | What exists today |
| --- | --- | --- |
| Save fails (network or server error) while the tab stays open: edits stay in memory, status line and banner, "Try again", "Download a copy" | this item | `SaveStatusLine`, `SaveProblemBanner`, `downloadCurrent` in `src/managed/editing/save-status.tsx` |
| Stale save (412 or 409) while the tab stays open: banner with "Compare…", "Keep mine", "Use theirs" | this item (banner and the two whole-board choices) | `ConflictBanner`; compare opens the existing history compare |
| Lost acknowledgement: the save reached the server, the answer did not arrive | this item | **Missing.** `send` in `src/managed/editing/managed-editing.ts` sends If-Match but no retry key, so the retry gets 412 and looks like someone else saved. This item adds the key |
| Access revoked while a save is in flight | this item | `readOnly` label "Editing stopped." |
| The session ends cleanly with unsaved edits (navigate away, sign-out) | this item, reusing `src/managed/editing/kept-edits.ts` (session storage, written at session end only) | exists for other kinds |
| Reload, crash or closed tab with unsaved edits; pending edits found on the next open; same-author check | [DG-541](/Roadmap/completed/DG-541-whiteboard-review-recovery/item.md) | **Missing.** No durable pending-edit store exists |
| Object-level compare with the head and selective restore of objects | [DG-541](/Roadmap/completed/DG-541-whiteboard-review-recovery/item.md) | **Missing.** Restore is whole-revision only |

## Dependencies

- [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md)
- [DG-533](/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md)

## Affected interfaces

Read on 2026-12-05.

- **Editor module:** the foundation chosen by [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md), in a new `src/whiteboard/` folder. No free-form canvas exists to extend.
- **Save loop:** `createManagedEditing` and `send` in `src/managed/editing/managed-editing.ts` (whole-text POST to `/documents/{id}/revisions` with If-Match), `saveCodec` (per kind; gains a whiteboard entry), `AUTOSAVE_DELAY_MS` (800) in `src/managed/editing/use-managed-editing.ts`. The retry key is added in `send` for every kind or for whiteboards only; the builder chooses the narrower change that keeps `scripts/tests/managed-editing*.test.mjs` and `editWalk` green, and says which in the log. Server side nothing changes: `retryFor` in `server/managed/content-services.mjs` already answers a keyed repeat.
- **Save wording:** `SAVE_LABELS` and `saveLabels` in `src/managed/editing/save-status.tsx` gain a `WHITEBOARD` variant like the existing document, story and image variants.
- **Canvas chrome:** `CanvasNavigation` in `src/chrome/canvas-navigation.tsx` is bound to the flow canvas; usable directly only if the study chose candidate A, otherwise the item adds a sibling with the same look and leaves this one untouched. `AssetBar` in `src/shell/asset-bar.tsx` takes the tool row in its slots unchanged.
- **Context menu:** `CanvasContextMenu` in `src/interaction/context-menu.tsx`, `registerContextAction` in `src/interaction/context-actions.ts`, target types in `src/interaction/context-targets.ts` (gains board object, board selection, board canvas). Diagram callers keep their entries; `contextMenuWalk` must stay green.
- **Shortcuts:** `SHORTCUTS` in `src/shell/keymap.ts` (kept in step with `docs/keyboard.md` and the Settings panel by a test). Shell keys E, P, L and `/` are taken; the board's tool letters avoid them. Board keys are a scoped hook like `useStoryKeys`, active only while the canvas has focus.
- **Theme:** color roles resolve through CSS variables under `data-color-scheme` (`src/themes/app-theme.ts`) and the drawing palette in `src/themes/drawing-palette.mjs`; no literal colors in board objects.
- **Spec:** the whiteboard validator in `src/spec/` from DG-533 (geometry rules), shared with MCP.
- **MCP:** `server/managed/mcp/whiteboard-tools.mjs` from DG-533 gains operations.
- **Tests to add:** `scripts/tests/whiteboard-*.test.mjs` (membership, resize, undo), walk steps `whiteboardEditWalk` and `whiteboardRecoveryWalk`, DB suite `managed-whiteboard` extended.

## Ownership

experience-engineer for the editor; platform-engineer for MCP write operations.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Universal resize for all objects; Light and Dark colors across the object set (owner approval recorded in RS-40).
- Clean and Sketch line styles with Solid, Dashed and Dotted as a separate pattern; changing the board default updates followers, overrides are kept (owner 2026-12-05).
- Add connected item, Paste as stickies and Tidy selection are part of the first release (owner).

## Proposed defaults

- Shape set from the RS-40 media and precision output: rectangle, rounded rectangle, ellipse, diamond, triangle, cylinder, until the study fixes it.
- Arrow keys move by 8 board units, Shift+arrow by 1.
- Tool letters as listed in the keyboard map below.
- Undo depth: 200 steps per session.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| E1 | `wb-small` | n/a | Membership of click, marquee (touching and enclosing rules) and Select all with one locked and one grouped object | The three paths return the same ID set; locked object excluded with reason `locked` | Unit |
| E2 | `wb-small` | n/a | Resize each object type from each of 8 handles, with and without aspect lock, across the origin | Exact expected boxes; a connector bound to a resized shape keeps its binding and re-routes | Unit |
| E3 | `wb-small`, Light | Author, pointer | Create one of each object, edit text, group, name a frame, reorder z, reload | Reloaded board equals the edited one object for object; outline lists every object and focuses the one chosen | Walk `whiteboardEditWalk` |
| E4 | `wb-small`, Dark | Author, keyboard only | Same as E3 with the keyboard map | Same result; focus ring visible at every step; no step needs a pointer | Walk `whiteboardEditWalk` |
| E5 | `wb-small` | Author on a touch context (`hasTouch`, 1024×768) | Tap to select, drag to move, pinch to zoom, two-finger pan, long-press for the menu | Each gesture does only its own action in 10 repetitions | Walk `whiteboardEditWalk`, touch part |
| E6 | `wb-small` | Author | 12 commands, undo 12, redo 12, reload | After undo the source equals the start byte for byte; after redo and reload it equals the edited state; each command is one step | Unit (history) and walk |
| E7 ◆ | `wb-small` | Author | Edit; the save POST is answered 500 by a routed failure (header `x-atlas-walk-routed`); "Try again" | Banner with the failure wording; edits stay on screen; after retry one new revision holds them | Walk `whiteboardRecoveryWalk` |
| E8 ◆ | `wb-small` | Author in two pages | Page 2 saves; page 1 edits and saves | Page 1 shows the conflict banner; "Keep mine" writes one revision on top of page 2's; "Use theirs" shows page 2's board; history holds both | Walk `whiteboardRecoveryWalk` |
| E9 ◆ | `wb-small` | Author | Edit; the save reaches the server (`route.fetch`) and the response is aborted; the client retries | No conflict banner; status returns to saved; exactly one new revision; object count equals the edited count | Walk `whiteboardRecoveryWalk`; DB assertion on the revision count |
| E10 ◆ | `wb-small` | Author; Admin | The save POST is held; Admin removes Author's edit right; the POST is released | Server refuses; the editor shows "Editing stopped." with "Download a copy"; no revision; the downloaded file holds the edits | Walk `whiteboardRecoveryWalk` |
| E11 | `wb-small` | Reader | Open the board; then force a save with the API | No tool row, no handles, no edit menu entries; the forced save is refused and writes nothing | Walk and DB suite `managed-write-routes` |
| E12 | `wb-small` | Outsider | Force a save and a read with the API | Not-found on both; nothing written | DB suite |
| E13 | `wb-small` | Author's key; Reader's key | `whiteboard write` with `add`, `update`, `remove`, `reorder`, `group`, `select` by rectangle | Author: the stored geometry equals E2's unit expectations; Reader: refused, nothing stored | `managed-mcp.test.mjs`, DB suite `managed-mcp` |
| E14 ◆ | `wb-small` | Author's key | `write` with an old etag; `write` repeated after a dropped response with the same retry key | Conflict naming the live revision; one revision after the repeat | DB suite |
| E15 | `wb-representative` | Author | Scripted select, type, drag and marquee | Feedback p95 at most 50 ms and frame interval p95 at most 20 ms on the owner's Mac (thresholds fixed 2026-12-07, see DG-532) | `scripts/tests/whiteboard-timing.mjs` |
| E16 | `wb-small` | Author, reduced motion | Create, delete, open menus | No transition longer than 1 ms is observed on the board's own elements | Walk (`emulateMedia`) |
| E17 | server log of E10 to E12 | n/a | Search the log for the sticky texts and the title | Neither appears | DB suite assertion |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- Phone: this item adds no phone surface; the read-only phone view is proved in DG-533 (K15).

Proof needed: unit (membership, resize, history), walk steps `whiteboardEditWalk` and `whiteboardRecoveryWalk`, DB (save preconditions, retry, refusals), MCP parity, timing script.

## MCP slice

- **Operations added to `whiteboard write`** (each an entry in `operations`, at most 64 per call): `add` (`type`, `box`, `text`, `style`, optional `frameId`, optional client `ref` so later operations in the same call can name the new object), `update` (`id`, any of `box`, `text`, `style`, `locked`), `remove` (`ids`), `reorder` (`ids`, `to`: front, back, forward, backward), `group` and `ungroup` (`ids`), `frame` (`id` or new, `title`, `box`, `members`), `connect` (`from`, `to`, each an object ID with anchor or a free point).
- **`read` gains** `select`: `{ids}` or `{rect}` with `mode` touching or enclosing, answering the same membership as the browser's marquee.
- **Docs rows:** the operation table of the `whiteboard` section in `docs/managed-mcp.md` (regenerated), one worked example in the guide section.
- **Versions:** MCP contract next minor at landing; the API contract only if a schema changes.
- **Budget:** nothing in the default list. Estimated growth of the `whiteboards` group: about 3,500 bytes (operation schemas are the bulk); the group test of DG-533 (K13) must stay under its ceiling.

## Interaction specification

Tokens: durations `--t-fast` (120 ms), `--t-base` (160 ms), `--t-slow` (200 ms) and easings `--ease-standard`, `--ease-entrance`, `--ease-exit` from `src/index.css`; under reduced motion (`prefersReducedMotion` in `src/motion.ts`) every transition below is instant. Components come from the brand-ui packages already in Atlas (buttons, menus, popovers, tooltips, the sonner toast); the board adds no new primitive without the craft reviewer's agreement.

**States**

| State | What the author sees |
| --- | --- |
| Empty | DG-533's hint "Double-click to add a note, or pick a tool." |
| Loading | Shell at once; canvas skeleton; tools disabled until the board is interactive |
| Partial | Objects render before previews; an unresolved preview is a tile with the asset's icon and title on the surface color, never a blank box |
| Saving | Status line "Saving…" then "All changes saved"; no spinner on the canvas; gestures never wait for a save |
| Save failed | Banner above the canvas: "Not saved." with the reason line, "Try again" and "Download a copy"; the board stays editable |
| Offline or retrying | The bar keeps "Saving…", as it does for a story, while the loop retries with back-off; after the third failure, about 3 seconds plus the requests themselves, the "Not saved." banner appears |
| Stale | Banner title "Someone else saved this whiteboard while you were editing", body "Your changes are still here and are not saved. Compare the two versions, then keep yours or take theirs. Both stay in the history.", actions "Compare…", "Keep mine", "Use theirs" |
| Read-only | No tool row; the shared "View only" plate among the bar's actions, as on every other asset; pan, zoom, outline and select-to-read stay |
| Editing stopped | Banner "Editing stopped." with "You no longer have edit access to this whiteboard." and "Download a copy"; the canvas becomes read-only in place, nothing is discarded |
| Restricted placeholder | Defined in [DG-537](/Roadmap/completed/DG-537-whiteboard-asset-placement/item.md); this item renders any object it cannot draw as a neutral box with its ID in the outline, never drops it |

**Focus order:** breadcrumb and title, tool row left to right, canvas (one tab stop), floating selection bar when a selection exists, right panel tabs, panel content, zoom control. Escape from any panel field returns focus to the canvas with the selection intact.

**Keyboard map** (canvas focused; Mod is Command or Control)

| Key | Action |
| --- | --- |
| V, H | Select tool, Hand tool |
| N, T, R, C, F | Sticky, Text, Shape (last used), Connector, Frame |
| Enter with a creation tool on | Place the object at the view's centre at its default size. Frame: around the selection, if there is one. Connector: between the two selected objects, or from the one selected object |
| Enter or F2 with the Select tool | Edit text of the selected object; Escape leaves text and keeps the selection |
| Shift+Enter on an Outline entry | Add the object to the selection or take it out; focus stays in the Outline |
| Tab, Shift+Tab | Next and previous object in outline order |
| Arrows; Shift+arrows | Move by 8 units; by 1 unit |
| Mod+arrows | Resize from the bottom-right handle by 8 units; with Shift by 1 |
| Mod+A; Escape | Select all eligible; clear selection, cancel a gesture in progress and restore the start geometry |
| Mod+Z; Mod+Shift+Z | Undo; redo |
| Mod+D; Delete or Backspace | Duplicate with a 16-unit offset; delete |
| Mod+G; Mod+Shift+G | Group; ungroup |
| ] and [; with Mod | Forward and backward; to front and to back |
| Mod+0; Mod+1; Mod+plus and minus | Fit board; 100%; zoom |
| Space held | Temporary Hand |
| Shift+F10 or the menu key | Context menu at the selection |

Letter keys do nothing while a text field has focus. E, P, L and `/` keep their shell meaning.

**Pointer, touch and stylus**

- Mouse: click selects, drag on an object moves, drag on empty canvas draws the marquee, wheel pans, Mod+wheel zooms at the cursor, middle-drag or Space-drag pans, double-click on empty canvas adds a sticky with the caret in it.
- Touch: tap selects, drag on an object moves, one-finger drag on empty canvas pans (marquee is a tool-row toggle on touch), two fingers pan and pinch-zoom, long-press (500 ms) opens the context menu. Handles and targets are at least 44 px.
- Stylus: with the Select tool a pen behaves like a mouse; palm contact is ignored while a pen is in range. Drawing belongs to [DG-535](/Roadmap/completed/DG-535-whiteboard-ink/item.md).

**Feedback**

- Hover: object outline at 1 px in the accent color after 0 ms (no delay, no animation); handles appear on selection only.
- Press: tools show the pressed state at once; the cursor changes with the tool (crosshair for creation, grab and grabbing for Hand).
- Drag: the object follows the pointer in the same frame; a 4 px threshold separates click from drag (8 px on touch); a soft shadow marks the lifted object; Escape returns it.
- Selection: one bounding box with eight handles; multi-selection shows one box and a count chip ("3 selected"); the marquee is a translucent accent rectangle with a 1 px border in both themes.
- Locked or out-of-scope objects in a marquee flash a lock badge for `--t-slow` and the status line says "1 locked item was not moved."
- Motion: object creation fades in over `--t-fast`; delete has no animation; panel and menu open over `--t-base`; zoom-to-fit animates the viewport over `--t-slow`. Nothing animates during a drag.

**Exact wording** (new strings; existing save strings come from `SAVE_LABELS`)

- "View only"
- "1 locked item was not moved." and "{n} locked items were not moved."
- "This whiteboard could not be saved. Your changes are still here." (reason line of the failure banner)
- "You no longer have edit access to this whiteboard."
- "Nothing to undo." and "Nothing to redo." (status line, when the stack is empty)

## Visual states

- Editor shell, Light and Dark, desktop and tablet: as described in [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md) (mocks: editor-light, editor-dark, tablet-editor).
- Multi-selection: one bounding box with handles and a count chip; marquee as a translucent rectangle in both themes (no mock; described above).
- Save failure, stale and editing-stopped banners: the existing banner pattern above the canvas, full width of the canvas pane, never covering the tool row (no mock; the diagram editor's banners are the reference).
- The tidy preview and line style control moved to [DG-545](/Roadmap/completed/DG-545-whiteboard-precision-line-styles/item.md).

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [interaction concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md), [media and precision](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-media-and-precision.md), [line styles](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-line-styles.md), [editor launch acceptance](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-editor-acceptance.md)
