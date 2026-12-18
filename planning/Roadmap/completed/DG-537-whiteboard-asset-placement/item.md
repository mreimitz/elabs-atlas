---
type: "Roadmap Item"
title: "Whiteboard governed asset placement"
description: "Authors place Atlas assets on a board from the shared asset picker, an Explorer drag or a pasted Atlas link; each placement shows readable content (diagram, illustration, document excerpt, image, Story cover, or a typed card) with an Open asset action, resolves live or approved revisions, and shows a placeholder to a reader without source access."
tags: ["roadmap", "DG-537"]
timestamp: "2026-12-18T07:24:16Z"
status: "done"
depends_on: ["DG-534"]
mcp: "in-item"
---

# Whiteboard governed asset placement

## Goal

Authors place Atlas assets on a board from the shared asset picker, an Explorer drag or a pasted Atlas link; each placement shows readable content (diagram, illustration, document excerpt, image, Story cover, or a typed card) with an Open asset action, resolves live or approved revisions, and shows a placeholder to a reader without source access.

## Why it matters

Boards earn their place in Atlas by reusing governed content rather than screenshots of it. The permission split, a reader who can see the board but not a source, must hold in every surface from the first placement on.

## Milestones

- [x] Add Atlas asset through the shared reference picker; Explorer drops and pasted Atlas links use the same governed insert path in board coordinates
- [x] Fixed-size placements load previews in visible batches with deduplicated source reads; layout stays stable when a preview or new source version arrives
- [x] Charts and single story scenes can be placed; a scene shows a flat picture of that scene, never a player
- [x] Live and approved resolution per placement; multiple placements and excerpts of one source
- [x] A reader without source access sees a placeholder, and no title, preview, search hit or MCP read reveals derived protected content
- [x] Open asset opens the source when the reader may; existing picker callers still work
- [x] Placement edges recorded at save in the part-level reference table of DG-533, so that Used in can list them
- [x] MCP: place by asset and part ID at coordinates, live or approved; read returns placement resolution and access state
- [x] Craft review: a named reviewer checks tiles, loading, placeholder and the picker against the mocks in Light and Dark before READY

## Scope

- Asset placement through the shared picker, Explorer drags and pasted Atlas links; readable previews for diagrams, charts, illustrations, document excerpts, images and single story scenes; Story covers and typed cards; live and approved resolution; placeholders; Open asset; MCP placement.

- **First part, needed for rc.5 (owner 2026-12-07):** picker, Explorer drag, real previews, the access rule and MCP placement, for charts, diagrams, documents, stories, single scenes and images. A placement shows the latest version the reader may see.
- **Second part, after rc.5:** pasted Atlas links and the choice between latest and approved version (browser and MCP). The item stays open for it.

## Dependencies

- [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md)

## Affected interfaces

Read on 2026-12-05.

- **Picker:** `ReferencePickerDialog` (props `open`, `selfId`, `onClose`, and one of `onInsert`, `choose`, `chooseReference`) and `ReferencePickerPanel` in `src/managed/reference-picker/reference-picker-dialog.tsx`; `PICKABLE` in `src/managed/reference-picker/model.ts` (diagram, component, doc, project, product, story). The board opens the dialog with `chooseReference` and its own labels ("Add Atlas asset", "Place on board") through `PICKER_LABELS`; no board-specific branch goes inside the panel. Illustrations and images are not in `PICKABLE` today: this item adds them for the board caller only, by a caller-supplied kind list, so the eight existing callers (`block-form.tsx`, `block-dialogs.tsx`, `visual-editor-inserts.tsx` twice, `authoring-aids.tsx`, `use-pick-document.tsx`, `element-links-field.tsx`, `element-edit-modal.tsx` twice) see the same list as before. `referencePickerWalk`, `referencePickerInsertWalk`, `referencePickerSourceWalk` and `referencePickerLoadingWalk` must stay green.
- **Previews:** `useFragments` and `PickPreview` in `src/managed/reference-picker/pick-preview.tsx`; the embed views `live`, `pinned`, `approved` in `src/managed/document-embeds.ts`. Board tiles fetch each source through the source's own read route, so the source's policy decides, not the board's.
- **Explorer drag:** `MANAGED_DRAG_TYPE`, `encodeDrag`, `decodeDrag` in `src/managed/drop-move.ts`. Today the only drop targets are folders (`navigation.tsx`, `folder-drop.ts`, `projects-board.tsx`); nothing drops onto an editor. The canvas becomes a new drop target that reads the same payload; `dropAllowed` and `decideDrop` (folder rules) are not reused and not changed. `explorerWalk` and `remoteMoveWalk` must stay green.
- **Pasted Atlas link:** parsed with the client grammar in `src/routes/use-hash.ts`; a link that does not resolve for the author is pasted as text. A paste is placed only when every line of it, at most 20, is an Atlas link of this page's own address; otherwise all of it is text. Links are read for at most 10 seconds.
- **Reference edges:** written in the save transaction beside `indexPublication` (`server/managed/search-text.mjs`); the table and its kind check are widened in DG-533. `SOURCE_KINDS` in `server/managed/used-in-services.mjs` gains the whiteboard in [DG-541](/Roadmap/completed/DG-541-whiteboard-review-recovery/item.md), not here.
- **Server read:** the board read answers, per placement, `access: "ok" | "restricted" | "missing"` computed with the reader's policy, and never the source's title or text (invariant 6 of DG-533 keeps them out of the source too).
- **Search:** `src/spec/search-fields.ts` for whiteboards must not index anything derived from a placed asset.
- **MCP:** `place` in `server/managed/mcp/whiteboard-tools.mjs`.
- **Tests to add:** walk step `whiteboardPlacementWalk`, DB suite `managed-whiteboard-placement`.

## Ownership

experience-engineer for tiles and drops; platform-engineer for resolution, access and MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Asset placements show readable content with an Open asset action (owner 2026-12-05).
- Explorer drops and the asset picker are the entry points; existing picker callers keep working.

## Proposed defaults

- Flat previews only: no recursive board or Story players inside a tile. A board placed on a board shows its cover and title as a typed card.
- Default tile sizes in board units: chart 720×480, diagram and illustration 480×320, document excerpt 360×240, image at its aspect within 480×360, Story cover 320×200, typed card 280×96.
- Previews load for tiles within one viewport of the visible area, at most 6 requests in flight, one request per distinct source and revision.
- New placements are live; "Use approved version" is a per-tile choice.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

Extra fixtures: `src-diagram`, `src-doc`, `src-image`, `src-story` in a folder Author can read; `src-restricted` (a diagram) in a folder Reader cannot read; `wb-placed` = `wb-small` plus one placement of each, two placements of `src-diagram` (whole and one part) and one approved placement.

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| A1 | `wb-small`, sources above, Light | Author, pointer | Place `src-diagram` from the picker, by Explorer drag to a point, and by pasting its link | Three placements with the same stored fields except ID and box; the dragged one's centre is the drop point | Walk `whiteboardPlacementWalk` |
| A2 | same, Dark | Author, keyboard only | Open the picker from the quick menu, search, choose, "Place on board"; then Enter on the tile | Placement at the viewport centre; Enter opens the source in a tab | Walk |
| A3 | `wb-representative` | Author | Open with every preview request held; select, type, drag; release the holds one by one | Editing works throughout; each tile's box is identical before and after its preview arrives (0 units moved) | Walk with routed delays |
| A4 | `wb-placed` | Author | Count source reads while the board loads | One request per distinct source and revision, though `src-diagram` is placed twice | Walk (request log) |
| A5 | `wb-placed` | Author; then a second author saves a new revision of `src-diagram` and approval is pending | Reload the board | The live tile shows the new revision; the approved tile shows the last approved one and a quiet "Approved version" mark | Walk and DB suite `managed-whiteboard-placement` |
| A6 ◆ | `wb-placed` | Reader | Open the board; read it with the API; search for a word that appears only in `src-restricted`; fetch the tile's preview URL directly | Placeholder tile with no title; the API answer for that placement is `{id, box, access: "restricted"}`; no search hit; the preview URL answers not-found | Walk and DB suite, one assertion per surface |
| A7 ◆ | `wb-placed` | Reader's key | `whiteboard read`; `find` with the restricted word | Same placeholder state; no hit; the answer contains neither the title nor the asset ID of `src-restricted` | DB suite `managed-mcp` |
| A8 ◆ | `wb-placed` open in Reader's page with `src-doc` showing | Admin removes Reader's access to `src-doc`; Reader's page refreshes the tile | The tile becomes the placeholder and the cached preview is dropped (no image element with the old source remains) | Walk |
| A9 | `wb-placed`, then `src-image` is moved to trash | Author | Reload | The tile shows "This item is no longer available." and keeps its box; "Remove" deletes the placement | Walk |
| A10 | `wb-placed` | Author; Reader | "Open asset" on an accessible and on the restricted tile | Opens the source; on the restricted tile the action is absent | Walk |
| A11 ◆ | `wb-small` | Author in two pages | Page 2 saves; page 1 places an asset | Conflict banner; "Keep mine" stores one placement | Walk |
| A12 | `wb-small` | Author's key; Reader's key | `place` with `assetId`, `part`, `box` (second part: also `resolution`); repeat with the same retry key; `place` naming `src-restricted` with Reader's key and with a key of an author who cannot read it | One placement after the repeat; Reader refused; the author who cannot read the source is refused with the same not-found as for a missing asset | DB suite |
| A13 | `wb-placed` | n/a | Read `reference_edges` after the save | One edge per placement with its part target | DB suite |
| A14 | `wb-placed` | Reader at 390×844 | Open the board | Tiles readable; tapping an accessible tile offers "Open asset"; the placeholder is the lock on its hatching, with its sentence once the tile is large enough on screen | Walk, phone part |
| A15 | the eight existing picker callers | Author | Run their walk steps | All pass unchanged; their kind list has not grown | Existing walk steps named above |
| A16 | `wb-representative` | Author | Scripted pan across 20 tiles | Frame-interval threshold of DG-532 met while previews arrive | `whiteboard-timing.mjs` |
| A17 | `wb-small`, a story with two scenes, a line chart and a combined chart | Author | Drag the story to the board and use "Choose scene…" on its tile; add another scene with "Add Atlas asset"; place both charts | Each scene tile shows that scene as a flat picture without playback controls; each chart tile is 720×480 and has the colours of the chart's own page in the same theme | Walk; hosted comparison of tile and page |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- The log of A6 to A8 is searched for the restricted title and finds nothing.

Proof needed: walk step `whiteboardPlacementWalk`, DB suite `managed-whiteboard-placement` (resolution, access, edges), MCP parity and negative access, existing picker walk steps, timing script.

## MCP slice

- **Operation added to `whiteboard write`:** `place` (`assetId`, optional `part`, and either `box` or `at`; placing into a layout cell belongs to [DG-538](/Roadmap/completed/DG-538-whiteboard-layouts/item.md)), `update` on a placement, `remove`. In rc.5 `place` always makes a live placement. From MCP 4.48.0 `place` takes an optional `resolution` (`live`, the default, or `approved`), and `update` changes it with `set: {resolution}`; calls that leave it out mean what they meant.
- **`read`** answers each placement with `asset` (the field of the board's file; only `place` calls it `assetId`), `part`, `resolution`, `resolvedRevisionId`, `access`; for `restricted` only `id`, `box` and `access`.
- **A caller who cannot read the source cannot place it:** same not-found as for a missing asset, so placement is not an existence oracle. `approved` for a readable source without an approved version is refused with "this item has no approved version yet."
- **Docs rows:** operation, the access states and the negative cases in `docs/managed-mcp.md`, regenerated.
- **Versions:** MCP contract next minor; API contract next minor (placement access state in the board read).
- **Budget:** nothing in the default list; about 1,200 bytes in the `whiteboards` group.

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

**Picker** (mock: asset-picker): the shared dialog titled "Add Atlas asset" with the search field "Search Atlas assets…", a result list (name and a kind line), a preview pane on the right, "Cancel" and the primary "Place on board". Focus starts in the search field; arrow keys move in the list; Enter places; Escape closes. Loading, empty ("No assets match.") and error states are the picker's own.

**Explorer drag** (mock: explorer-asset-drop): while an Explorer row is dragged over the canvas, a dashed accent outline of the default tile size follows the pointer with the asset's name inside; the canvas does not pan. Release places; Escape or leaving the canvas cancels. A row the board cannot place (a folder) shows the not-allowed cursor and no outline. Touch has no Explorer drag; the picker is the path.

**Tile**

| State | What shows |
| --- | --- |
| Loading | A soft area of the final size, without an outline, with the kind icon and the asset's title; a thin progress line at the top edge |
| Ready | The content directly on the board, filling its box: no card, outline or title bar. A document shows its title above its text. On hover or focus an "Open asset" button at the top right |
| Partial | Text of a document excerpt shows before its pictures; missing pictures are grey blocks of the right size |
| Error | A soft area with a warning icon, the asset's title, "This preview could not be loaded." and "Try again" |
| Updated | When a live source changes while the board is open, the preview swaps without moving anything; no toast |
| Approved | A small "Approved version" mark beside the kind on a typed card. On a tile with content the mark shows only while the tile is pointed at, focused or selected, at the top left in the row of "Open asset", and goes when there is no room; the tile's accessible name always says it |
| Restricted | A hatched surface tile with a lock icon and "You do not have access to this item."; too small on screen for words, only the lock. No title, no kind, no preview |
| Missing | "This item is no longer available." with "Remove" for authors |
| Read-only board | Tiles as above; no resize handles |

- Previews fade in over `--t-base`; the swap on update is instant.
- Resize keeps the aspect for diagrams, illustrations and images; a document excerpt reflows its text.
- Double-click or Enter on a tile opens the asset; it never enters an inline editor.

**Exact wording:** "Add Atlas asset", "Search Atlas assets…", "Place on board", "Open asset", "Approved version", "Use approved version", "Use latest version", "You do not have access to this item.", "This item is no longer available.", "This preview could not be loaded."

## Visual states

- Asset picker (mock: asset-picker): dialog "Add Atlas asset", search field, list with kind lines, preview pane, Cancel and "Place on board".
- Explorer drop (mock: explorer-asset-drop): dashed green outline with the asset's name at the board point.
- Tile states (loading, error, approved, restricted, missing) have no mock; the table above is the specification and the craft reviewer checks each in both themes.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [interaction concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
